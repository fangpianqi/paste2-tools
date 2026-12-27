import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import { redactSecrets } from '../src/redact.mjs';
import { createPaste, readPaste, deletePaste, buildImportUrl, extractSlug } from '../src/client.mjs';
import { handleJsonRpcMessage, startMcpStdioServer } from '../src/mcp-server.mjs';

test('redactSecrets masks common keys, tokens, JWTs, and URL passwords locally', () => {
  const sample = [
    'AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE',
    'GITHUB_TOKEN=ghp_1234567890abcdefghijklmnop',
    'OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456',
    'Authorization: Bearer super_secret_bearer_token_99',
    'DATABASE_URL=postgres://admin:s3cr3tpass@db.internal:5432/app'
  ].join('\n');

  const { text, redactedCount } = redactSecrets(sample);
  assert.ok(redactedCount >= 5);
  assert.ok(!text.includes('AKIAIOSFODNN7EXAMPLE'));
  assert.ok(!text.includes('ghp_1234567890abcdefghijklmnop'));
  assert.ok(!text.includes('sk-proj-abcdefghijklmnopqrstuvwxyz123456'));
  assert.ok(!text.includes('super_secret_bearer_token_99'));
  assert.ok(!text.includes('s3cr3tpass'));
});

test('buildImportUrl encodes title and content into client-only #import= fragment', () => {
  const url = buildImportUrl({
    title: 'Deploy Plan',
    content: '# Hello\n\n```mermaid\ngraph TD; A-->B;\n```',
    baseUrl: 'https://paste2.md'
  });
  assert.ok(url.startsWith('https://paste2.md/#import='));
  const encoded = url.split('#import=')[1];
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const parsed = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
  assert.equal(parsed.title, 'Deploy Plan');
  assert.ok(parsed.content.includes('graph TD; A-->B;'));
});

test('extractSlug parses full URLs, /raw URLs, and bare slugs', () => {
  assert.equal(extractSlug('https://paste2.md/p/abc123XYZ'), 'abc123XYZ');
  assert.equal(extractSlug('https://paste2.md/p/abc123XYZ/raw'), 'abc123XYZ');
  assert.equal(extractSlug('abc123XYZ'), 'abc123XYZ');
});

test('createPaste, readPaste, deletePaste, and MCP stdio server work end-to-end against mock server', async () => {
  const store = new Map();
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      if (req.method === 'POST' && req.url === '/pastes') {
        assert.ok(req.headers.origin?.startsWith('http://127.0.0.1:'));
        const params = new URLSearchParams(body);
        const slug = 'testslug01';
        const token = 'tokentest99';
        store.set(slug, {
          title: params.get('title') || '',
          content: params.get('content') || '',
          token
        });
        res.writeHead(303, { Location: `/p/${slug}/created/${token}` });
        res.end();
        return;
      }
      if (req.method === 'GET' && req.url === '/p/testslug01/raw') {
        const entry = store.get('testslug01');
        if (!entry) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(entry.content);
        return;
      }
      if (req.method === 'POST' && req.url === '/p/testslug01/delete/tokentest99') {
        store.delete('testslug01');
        res.writeHead(303, { Location: '/deleted' });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end('Not Found');
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Direct client API
    const created = await createPaste({
      title: 'Audit',
      content: '# Report\nAPI_KEY=sk-proj-1234567890abcdefghijklmno',
      redact: true,
      baseUrl
    });
    assert.equal(created.slug, 'testslug01');
    assert.equal(created.url, `${baseUrl}/p/testslug01`);
    assert.equal(created.redactedCount, 1);

    const fetched = await readPaste(created.url, { baseUrl });
    assert.ok(!fetched.content.includes('sk-proj-1234567890'));
    assert.ok(fetched.content.includes('[REDACTED_API_KEY]'));

    const deleted = await deletePaste(created.deleteUrl, { baseUrl });
    assert.equal(deleted.deleted, true);

    // MCP JSON-RPC direct handler
    const initReply = await handleJsonRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { baseUrl });
    assert.equal(initReply.result.serverInfo.name, 'paste2-mcp');

    const toolsReply = await handleJsonRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { baseUrl });
    assert.equal(toolsReply.result.tools.length, 3);

    // MCP stdio framing (NDJSON + Content-Length)
    const input = new PassThrough();
    const output = new PassThrough();
    const received = [];
    output.on('data', (d) => received.push(d.toString('utf8')));
    const stdio = startMcpStdioServer({ input, output, baseUrl });

    // 1) NDJSON message
    input.write(`${JSON.stringify({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'create_paste',
        arguments: { title: 'MCP Test', content: '# From MCP', expiresInHours: 1 }
      }
    })}\n`);

    // 2) Content-Length framed message
    const req2 = JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'ping' });
    input.write(`Content-Length: ${Buffer.byteLength(req2, 'utf8')}\r\n\r\n${req2}`);

    await stdio.flush();
    const combined = received.join('');
    assert.ok(combined.includes('"id":10'));
    assert.ok(combined.includes('/p/testslug01'));
    assert.ok(combined.includes('Content-Length:'));
    assert.ok(combined.includes('"id":11'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('deletePaste rejects cross-origin, downgraded, credentialed, query, fragment, and subpath-escaping URLs before fetch', async () => {
  let fetchCalls = 0;
  const guardFetch = async () => {
    fetchCalls += 1;
    throw new Error('fetch should not be called');
  };

  const invalidUrls = [
    'https://attacker.example/p/abcd1234/delete/token9999',
    'http://127.0.0.1:8080/p/abcd1234/delete/token9999',
    'http://paste2.md/p/abcd1234/delete/token9999',
    'https://paste2.md:8443/p/abcd1234/delete/token9999',
    'https://user:pass@paste2.md/p/abcd1234/delete/token9999',
    'https://paste2.md/p/abcd1234/delete/token9999?redirect=1',
    'https://paste2.md/p/abcd1234/delete/token9999#frag',
    'file:///p/abcd1234/delete/token9999',
    'https://paste2.md//p/abcd1234/delete/token9999',
    'https://paste2.md/p/abcd1234/delete/tok%2F..%2Fevil'
  ];

  for (const badUrl of invalidUrls) {
    await assert.rejects(
      () => deletePaste(badUrl, { baseUrl: 'https://paste2.md', fetchImpl: guardFetch }),
      /origin|protocol|credentials|Invalid deleteUrl/i,
      badUrl
    );
  }

  await assert.rejects(
    () => deletePaste('https://paste2.md/p/abcd1234/delete/token9999', {
      baseUrl: 'https://paste2.md/subpath',
      fetchImpl: guardFetch
    }),
    /subpath/i
  );

  const mcpError = await handleJsonRpcMessage({
    jsonrpc: '2.0',
    id: 99,
    method: 'tools/call',
    params: {
      name: 'delete_paste',
      arguments: { deleteUrl: 'http://169.254.169.254/p/abcd1234/delete/token9999' }
    }
  }, { baseUrl: 'https://paste2.md', fetchImpl: guardFetch });

  assert.equal(mcpError.result.isError, true);
  assert.match(mcpError.result.content[0].text, /unexpected origin/i);
  assert.equal(fetchCalls, 0);
});

test('startMcpStdioServer rejects oversized Content-Length, headers, and unbounded NDJSON frames cleanly', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks = [];
  output.on('data', (d) => chunks.push(d.toString('utf8')));

  const stdio = startMcpStdioServer({
    input,
    output,
    maxMessageBytes: 256,
    maxHeaderBytes: 64
  });

  // 1) Oversized Content-Length
  input.write('Content-Length: 999999999\r\n\r\n{}');
  // 2) Unbounded header without delimiter
  input.write(`Content-Length: 10\r\nX-Pad: ${'a'.repeat(100)}`);
  // 3) Unbounded incomplete NDJSON line without newline
  input.write(`{"jsonrpc":"2.0","pad":"${'b'.repeat(300)}"`);
  // 4) Subsequent valid NDJSON ping still works after buffer resets
  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'ping' })}\n`);

  await stdio.flush();
  const combined = chunks.join('');
  assert.match(combined, /Content-Length exceeds maximum allowed 256 bytes/);
  assert.match(combined, /Frame header exceeds 64 bytes/);
  assert.match(combined, /Message exceeds maximum allowed 256 bytes/);
  assert.match(combined, /"id":42,"result":\{\}/);
});
