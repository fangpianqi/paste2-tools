import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { redactSecrets } from '../src/redact.mjs';
import { createPaste, readPaste, deletePaste, buildImportUrl, extractSlug, resolveShortBaseUrl, PACKAGE_VERSION } from '../src/client.mjs';
import { handleJsonRpcMessage, startMcpStdioServer } from '../src/mcp-server.mjs';
import { parseArgs, classifyStdioBuffer } from '../src/cli.mjs';

const BIN_PASTE2_MCP = fileURLToPath(new URL('../bin/paste2-mcp.mjs', import.meta.url));
const BIN_PASTE2 = fileURLToPath(new URL('../bin/paste2.mjs', import.meta.url));
const PKG_JSON_PATH = fileURLToPath(new URL('../package.json', import.meta.url));
const SERVER_JSON_PATH = fileURLToPath(new URL('../server.json', import.meta.url));
const README_PATH = fileURLToPath(new URL('../README.md', import.meta.url));

function spawnCli(binPath, args, { stdinChunks = null, closeStdin = true } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [binPath, ...args], {
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));

    if (stdinChunks !== null) {
      const list = Array.isArray(stdinChunks) ? stdinChunks : [stdinChunks];
      let idx = 0;
      const writeNext = () => {
        if (idx < list.length) {
          child.stdin.write(list[idx]);
          idx += 1;
          setTimeout(writeNext, 10);
        } else if (closeStdin) {
          child.stdin.end();
        }
      };
      writeNext();
    } else if (closeStdin) {
      child.stdin.end();
    }
  });
}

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

test('extractSlug parses full URLs, /raw URLs, p2.md short URLs, and bare slugs', () => {
  assert.equal(extractSlug('https://paste2.md/p/abc123XYZ'), 'abc123XYZ');
  assert.equal(extractSlug('https://paste2.md/p/abc123XYZ/raw'), 'abc123XYZ');
  assert.equal(extractSlug('https://p2.md/abc123XYZ'), 'abc123XYZ');
  assert.equal(extractSlug('https://p2.md/abc123XYZ/raw'), 'abc123XYZ');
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

test('PACKAGE_VERSION matches package.json and server.json versions', () => {
  const pkg = JSON.parse(fs.readFileSync(PKG_JSON_PATH, 'utf8'));
  const srv = JSON.parse(fs.readFileSync(SERVER_JSON_PATH, 'utf8'));
  assert.equal(PACKAGE_VERSION, pkg.version);
  assert.equal(srv.version, pkg.version);
  assert.equal(srv.packages[0].version, pkg.version);
});

test('resolveShortBaseUrl enables https://p2.md for paste2.md and omits it for custom hosts unless overridden', async () => {
  assert.equal(resolveShortBaseUrl('https://paste2.md'), 'https://p2.md');
  assert.equal(resolveShortBaseUrl('https://paste2.md', ''), null);
  assert.equal(resolveShortBaseUrl('http://127.0.0.1:52001'), null);
  assert.equal(resolveShortBaseUrl('http://127.0.0.1:52001', 'https://p2.md'), 'https://p2.md');

  const fakeFetch = async (url) => {
    if (String(url).endsWith('/pastes')) {
      return {
        status: 303,
        ok: false,
        headers: new Headers({ location: '/p/shortslug1/created/deltok1' })
      };
    }
    return { status: 200, ok: true, text: async () => '# hi' };
  };

  const created = await createPaste({ content: '# hi', baseUrl: 'https://paste2.md', fetchImpl: fakeFetch });
  assert.equal(created.shortUrl, 'https://p2.md/shortslug1');

  const selfHosted = await createPaste({ content: '# hi', baseUrl: 'https://internal.example', fetchImpl: fakeFetch });
  assert.equal(selfHosted.shortUrl, undefined);

  const fetched = await readPaste('https://p2.md/shortslug1', { baseUrl: 'https://paste2.md', fetchImpl: fakeFetch });
  assert.equal(fetched.slug, 'shortslug1');
  assert.equal(fetched.shortUrl, 'https://p2.md/shortslug1');
});

test('parseArgs supports inline = values, -- separator, - stdin, and rejects unknown flags', () => {
  const parsed = parseArgs(['--title=Deploy Audit', '--expires=1', '--redact', '--burn', '--json'], {});
  assert.equal(parsed.title, 'Deploy Audit');
  assert.equal(parsed.expiresInHours, 1);
  assert.equal(parsed.redact, true);
  assert.equal(parsed.burnAfterRead, true);
  assert.equal(parsed.json, true);
  assert.equal(parsed.hasCliIntent, true);

  const baseOnly = parseArgs(['--base-url=http://127.0.0.1:9999'], {});
  assert.equal(baseOnly.baseUrl, 'http://127.0.0.1:9999');
  assert.equal(baseOnly.hasCliIntent, false);

  const dashFile = parseArgs(['--', '-weird-name.md'], {});
  assert.deepEqual(dashFile.positional, ['-weird-name.md']);
  assert.equal(dashFile.hasCliIntent, true);

  const explicitStdin = parseArgs(['-'], {});
  assert.deepEqual(explicitStdin.positional, ['-']);
  assert.equal(explicitStdin.hasCliIntent, true);

  assert.throws(() => parseArgs(['--unknown-flag'], {}), /Unknown option/);
  assert.throws(() => parseArgs(['--title'], {}), /requires a value/);
});

test('classifyStdioBuffer accurately separates MCP JSON-RPC frames from Markdown and plain JSON', () => {
  assert.equal(classifyStdioBuffer(Buffer.from('# README\nHello world\n'), false), 'cli');
  assert.equal(classifyStdioBuffer(Buffer.from('{\n  "name": "paste2-mcp"\n}\n'), false), 'cli');
  assert.equal(classifyStdioBuffer(Buffer.from('{"hello":"world"}\n'), false), 'cli');
  assert.equal(classifyStdioBuffer(Buffer.from('Content-Le'), false), 'undecided');
  assert.equal(classifyStdioBuffer(Buffer.from('Content-Le'), true), 'cli');
  assert.equal(classifyStdioBuffer(Buffer.from('Content-Length: 42\r\n\r\n{}'), false), 'mcp');
  assert.equal(classifyStdioBuffer(Buffer.from('{"jsonrpc":"2.0","id":1,"method":"ping"}\n'), false), 'mcp');
  assert.equal(classifyStdioBuffer(Buffer.from('{"jsonrpc":"2.0","id":1,"method":"ping"}'), false), 'undecided');
  assert.equal(classifyStdioBuffer(Buffer.from('{"jsonrpc":"2.0","id":1,"method":"ping"}'), true), 'mcp');
});

test('bin/paste2-mcp.mjs handles CLI flags, bare piped Markdown/JSON, files, read/delete, and MCP stdio modes', async () => {
  const store = new Map();
  let seq = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      if (req.method === 'POST' && req.url === '/pastes') {
        seq += 1;
        const params = new URLSearchParams(body);
        const slug = `cli000${seq}`;
        const token = `deltok00${seq}`;
        store.set(slug, {
          title: params.get('title') || '',
          content: params.get('content') || '',
          expiresInHours: params.get('expiresInHours'),
          burnAfterRead: params.get('burnAfterRead') === 'true',
          token
        });
        res.writeHead(303, { Location: `/p/${slug}/created/${token}` });
        res.end();
        return;
      }
      const rawMatch = /^\/p\/([A-Za-z0-9_-]+)\/raw$/.exec(req.url || '');
      if (req.method === 'GET' && rawMatch) {
        const entry = store.get(rawMatch[1]);
        if (!entry) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(entry.content);
        return;
      }
      const delMatch = /^\/p\/([A-Za-z0-9_-]+)\/delete\/([A-Za-z0-9_-]+)$/.exec(req.url || '');
      if (req.method === 'POST' && delMatch) {
        const entry = store.get(delMatch[1]);
        if (!entry || entry.token !== delMatch[2]) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        store.delete(delMatch[1]);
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
    // 1) Exact user repro: cat README.md | npx paste2-mcp --redact
    const readmeText = fs.readFileSync(README_PATH, 'utf8');
    const pipeWithRedact = await spawnCli(
      BIN_PASTE2_MCP,
      ['--redact', '--base-url', baseUrl],
      { stdinChunks: `${readmeText}\nTOKEN=ghp_1234567890abcdefghijklmnop\n` }
    );
    assert.equal(pipeWithRedact.code, 0, pipeWithRedact.stderr);
    assert.match(pipeWithRedact.stdout, /Share URL:\s+http:\/\/127\.0\.0\.1:\d+\/p\/cli0001/);
    assert.match(pipeWithRedact.stderr, /Redacted 1 secret pattern/);
    assert.ok(!store.get('cli0001').content.includes('ghp_1234567890abcdefghijklmnop'));
    assert.ok(store.get('cli0001').content.includes('[REDACTED_GITHUB_TOKEN]'));

    // 2) Bare piped Markdown with NO CLI flags
    const bareMarkdown = await spawnCli(
      BIN_PASTE2_MCP,
      ['--base-url', baseUrl],
      { stdinChunks: ['# Bare Pipe\n', 'Line two\n'] }
    );
    assert.equal(bareMarkdown.code, 0, bareMarkdown.stderr);
    assert.match(bareMarkdown.stdout, /Share URL:.*\/p\/cli0002/);
    assert.equal(store.get('cli0002').content, '# Bare Pipe\nLine two\n');

    // 3) Bare piped pretty-printed JSON with NO CLI flags
    const pkgText = fs.readFileSync(PKG_JSON_PATH, 'utf8');
    const bareJson = await spawnCli(
      BIN_PASTE2_MCP,
      ['--base-url', baseUrl],
      { stdinChunks: pkgText }
    );
    assert.equal(bareJson.code, 0, bareJson.stderr);
    assert.match(bareJson.stdout, /Share URL:.*\/p\/cli0003/);
    assert.equal(store.get('cli0003').content, pkgText);

    // 4) File argument + options + read + delete
    const fromFile = await spawnCli(
      BIN_PASTE2_MCP,
      [README_PATH, '--expires', '1', '--burn', '--json', '--base-url', baseUrl]
    );
    assert.equal(fromFile.code, 0, fromFile.stderr);
    const createdJson = JSON.parse(fromFile.stdout);
    assert.equal(createdJson.expiresInHours, 1);
    assert.equal(createdJson.burnAfterRead, true);
    assert.equal(store.get(createdJson.slug).title, 'README.md');

    const readRes = await spawnCli(BIN_PASTE2_MCP, ['read', createdJson.url, '--base-url', baseUrl]);
    assert.equal(readRes.code, 0, readRes.stderr);
    assert.equal(readRes.stdout, readmeText);

    const delRes = await spawnCli(BIN_PASTE2_MCP, ['delete', createdJson.deleteUrl, '--base-url', baseUrl]);
    assert.equal(delRes.code, 0, delRes.stderr);
    assert.match(delRes.stdout, new RegExp(`Deleted ${createdJson.slug}`));
    assert.equal(store.has(createdJson.slug), false);

    // 5) Explicit '-' forces CLI publish even for JSON-RPC text
    const rawRpcLog = '{"jsonrpc":"2.0","id":1,"method":"ping"}\n';
    const dashRes = await spawnCli(
      BIN_PASTE2_MCP,
      ['-', '--base-url', baseUrl],
      { stdinChunks: rawRpcLog }
    );
    assert.equal(dashRes.code, 0, dashRes.stderr);
    assert.match(dashRes.stdout, /Share URL:/);

    // 6) Explicit MCP mode (--mcp) with NDJSON
    const explicitMcp = await spawnCli(
      BIN_PASTE2_MCP,
      ['--mcp', '--base-url', baseUrl],
      { stdinChunks: '{"jsonrpc":"2.0","id":7,"method":"initialize","params":{}}\n' }
    );
    assert.equal(explicitMcp.code, 0, explicitMcp.stderr);
    const initReply = JSON.parse(explicitMcp.stdout.trim());
    assert.equal(initReply.id, 7);
    assert.equal(initReply.result.serverInfo.name, 'paste2-mcp');
    assert.equal(initReply.result.serverInfo.version, PACKAGE_VERSION);

    // 7) Auto-detected MCP mode (no --mcp flag, e.g. node bin/paste2-mcp.mjs in MCP config) with split NDJSON
    const autoNdjson = await spawnCli(
      BIN_PASTE2_MCP,
      ['--base-url', baseUrl],
      {
        stdinChunks: [
          '{"jsonrpc":"2.0","id":8,',
          '"method":"tools/list"}\n',
          '{"jsonrpc":"2.0","id":9,"method":"ping"}\n'
        ]
      }
    );
    assert.equal(autoNdjson.code, 0, autoNdjson.stderr);
    const lines = autoNdjson.stdout.trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 2);
    assert.equal(lines[0].id, 8);
    assert.equal(lines[0].result.tools.length, 3);
    assert.equal(lines[1].id, 9);

    // 8) Auto-detected MCP mode with split Content-Length header
    const rpcBody = JSON.stringify({ jsonrpc: '2.0', id: 12, method: 'ping' });
    const framed = `Content-Length: ${Buffer.byteLength(rpcBody, 'utf8')}\r\n\r\n${rpcBody}`;
    const autoFramed = await spawnCli(
      BIN_PASTE2_MCP,
      ['--base-url', baseUrl],
      { stdinChunks: [framed.slice(0, 7), framed.slice(7, 20), framed.slice(20)] }
    );
    assert.equal(autoFramed.code, 0, autoFramed.stderr);
    assert.match(autoFramed.stdout, /Content-Length:/);
    assert.match(autoFramed.stdout, /"id":12,"result":\{\}/);

    // 9) --version and --help on both binaries
    const verRes = await spawnCli(BIN_PASTE2_MCP, ['--version']);
    assert.equal(verRes.code, 0);
    assert.equal(verRes.stdout.trim(), PACKAGE_VERSION);

    const paste2Res = await spawnCli(
      BIN_PASTE2,
      ['--redact', '--base-url', baseUrl],
      { stdinChunks: '# Via paste2 bin\n' }
    );
    assert.equal(paste2Res.code, 0, paste2Res.stderr);
    assert.match(paste2Res.stdout, /Share URL:/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
