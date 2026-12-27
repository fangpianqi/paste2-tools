#!/usr/bin/env node
import fs from 'node:fs';

const DEFAULT_BASE_URL = 'https://paste2.md';
const DEFAULT_SHORT_BASE_URL = 'https://p2.md';
const DEFAULT_UA = 'paste2-share-skill/1.0.2 (+https://paste2.md/docs/cli-mcp-browser-extension)';

const SECRET_PATTERNS = [
  {
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: '[REDACTED_PRIVATE_KEY]'
  },
  {
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replace: '[REDACTED_AWS_KEY]'
  },
  {
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replace: '[REDACTED_GITHUB_TOKEN]'
  },
  {
    regex: /\bsk-(?:ant-[A-Za-z0-9_-]{16,}|proj-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{20,})\b/g,
    replace: '[REDACTED_API_KEY]'
  },
  {
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replace: '[REDACTED_SLACK_TOKEN]'
  },
  {
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replace: '[REDACTED_JWT]'
  },
  {
    regex: /(\bAuthorization\s*:\s*Bearer\s+)[^\s"'`]+/gi,
    replace: '$1[REDACTED_TOKEN]'
  },
  {
    regex: /\b([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)([^/\s@]+)(@)/gi,
    replace: '$1[REDACTED]$3'
  },
  {
    regex: /^(\s*(?:export\s+)?[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY)[A-Z0-9_]*\s*=\s*)(["']?)(?!\[REDACTED)([^"'\s#]{6,})\2/gm,
    replace: '$1$2[REDACTED]$2'
  }
];

function redactSecrets(input) {
  let output = String(input ?? '');
  let count = 0;
  for (const rule of SECRET_PATTERNS) {
    output = output.replace(rule.regex, (...args) => {
      count += 1;
      return rule.replace.replace(/\$(\d+)/g, (_m, idx) => args[Number(idx)] ?? '');
    });
  }
  return { text: output, redactedCount: count };
}

function normalizeBaseUrl(raw = DEFAULT_BASE_URL) {
  const parsed = new URL(String(raw || DEFAULT_BASE_URL).trim().replace(/\/+$/, ''));
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported base URL protocol: ${parsed.protocol}`);
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

function resolveShortBaseUrl(base, rawOverride = process.env.PASTE2_SHORT_BASE_URL) {
  if (rawOverride !== undefined) {
    const trimmed = String(rawOverride).trim();
    return trimmed ? normalizeBaseUrl(trimmed) : null;
  }
  try {
    const parsed = new URL(base);
    if (parsed.origin === DEFAULT_BASE_URL && !parsed.pathname.replace(/\/+$/, '')) {
      return DEFAULT_SHORT_BASE_URL;
    }
  } catch (_err) {
    return null;
  }
  return null;
}

function extractSlug(slugOrUrl) {
  const value = String(slugOrUrl || '').trim();
  const m = /\/p\/([A-Za-z0-9_-]{4,64})(?:\/(?:raw|download))?(?:[?#].*)?$/.exec(value);
  if (m) return m[1];
  const shortMatch = /^https?:\/\/(?:www\.)?p2\.md\/([A-Za-z0-9_-]{4,64})(?:\/(?:raw|download))?(?:[?#].*)?$/i.exec(value);
  if (shortMatch) return shortMatch[1];
  if (/^[A-Za-z0-9_-]{4,64}$/.test(value)) return value;
  throw new Error(`Could not extract paste slug from: ${value}`);
}

function buildImportUrl({ title = '', content = '', baseUrl = DEFAULT_BASE_URL }) {
  const base = normalizeBaseUrl(baseUrl);
  const payload = JSON.stringify({
    title: String(title || '').trim().slice(0, 160),
    content: String(content || '')
  });
  const encoded = Buffer.from(payload, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  if (encoded.length > 250000) {
    throw new Error('Content exceeds ~180 KB limit for client-only #import= URL.');
  }
  return `${base}/#import=${encoded}`;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseArgs(argv) {
  const opts = {
    cmd: '',
    positional: [],
    file: '',
    title: '',
    expires: 24,
    burn: false,
    password: '',
    redact: true,
    json: false,
    baseUrl: process.env.PASTE2_BASE_URL || DEFAULT_BASE_URL
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--file' || a === '-f') opts.file = argv[++i] || '';
    else if (a === '--title' || a === '-t') opts.title = argv[++i] || '';
    else if (a === '--expires' || a === '-e') opts.expires = Number(argv[++i]);
    else if (a === '--burn' || a === '-b') opts.burn = true;
    else if (a === '--password' || a === '-p') opts.password = argv[++i] || '';
    else if (a === '--redact' || a === '-r') opts.redact = true;
    else if (a === '--no-redact') opts.redact = false;
    else if (a === '--json' || a === '-j') opts.json = true;
    else if (a === '--base-url') opts.baseUrl = argv[++i] || DEFAULT_BASE_URL;
    else if (!opts.cmd) opts.cmd = a;
    else opts.positional.push(a);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const base = normalizeBaseUrl(opts.baseUrl);

  if (opts.cmd === 'read') {
    const target = opts.positional[0];
    if (!target) throw new Error('Usage: paste2.mjs read <url-or-slug>');
    const slug = extractSlug(target);
    const shortBase = resolveShortBaseUrl(base);
    const res = await fetch(`${base}/p/${slug}/raw`, { headers: { 'User-Agent': DEFAULT_UA } });
    if (!res.ok) throw new Error(`Failed to read ${slug} (HTTP ${res.status})`);
    const content = await res.text();
    if (opts.json) {
      process.stdout.write(`${JSON.stringify({
        slug,
        url: `${base}/p/${slug}`,
        ...(shortBase ? { shortUrl: `${shortBase}/${slug}` } : {}),
        rawUrl: `${base}/p/${slug}/raw`,
        content
      }, null, 2)}\n`);
    } else {
      process.stdout.write(content);
    }
    return;
  }

  if (opts.cmd === 'delete') {
    const deleteUrl = opts.positional[0];
    if (!deleteUrl) throw new Error('Usage: paste2.mjs delete <delete-url>');
    const expected = new URL(base);
    const expectedPathPrefix = expected.pathname.replace(/\/+$/, '');
    const parsed = new URL(deleteUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error(`Unsupported delete URL protocol: ${parsed.protocol}`);
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error('Invalid delete URL: embedded credentials, query parameters, and fragments are not allowed.');
    }
    if (parsed.origin !== expected.origin) {
      throw new Error(`Refusing to send delete request to unexpected origin ${parsed.origin} (expected ${expected.origin}).`);
    }
    if (expectedPathPrefix && !parsed.pathname.startsWith(`${expectedPathPrefix}/`)) {
      throw new Error(`Invalid delete URL: path must stay under ${expectedPathPrefix}.`);
    }
    const relativePath = expectedPathPrefix ? parsed.pathname.slice(expectedPathPrefix.length) : parsed.pathname;
    const m = /^\/p\/([A-Za-z0-9_-]+)\/delete\/([A-Za-z0-9_-]+)$/.exec(relativePath);
    if (!m) throw new Error('Invalid delete URL format.');
    const res = await fetch(parsed.toString(), {
      method: 'POST',
      headers: {
        Origin: expected.origin,
        Referer: parsed.toString(),
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': DEFAULT_UA
      },
      body: '',
      redirect: 'manual'
    });
    const out = {
      deleted: res.status >= 200 && res.status < 400,
      status: res.status,
      slug: m[1]
    };
    if (opts.json) process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
    else process.stdout.write(out.deleted ? `Deleted ${m[1]}\n` : `Not deleted (HTTP ${res.status})\n`);
    return;
  }

  if (opts.cmd === 'publish' || opts.cmd === 'import-url') {
    let content = opts.file ? fs.readFileSync(opts.file, 'utf8') : await readStdin();
    if (!content.trim()) throw new Error('Content is empty. Pass --file <path> or pipe via stdin.');
    let redactedCount = 0;
    if (opts.redact) {
      const r = redactSecrets(content);
      content = r.text;
      redactedCount = r.redactedCount;
    }

    if (opts.cmd === 'import-url') {
      const url = buildImportUrl({ title: opts.title, content, baseUrl: base });
      if (opts.json) process.stdout.write(`${JSON.stringify({ importUrl: url, redactedCount }, null, 2)}\n`);
      else process.stdout.write(`${url}\n`);
      return;
    }

    if (!Number.isInteger(opts.expires) || opts.expires < 1 || opts.expires > 720) {
      throw new Error('--expires must be an integer between 1 and 720 (standard: 1, 24, 168, 720).');
    }

    const origin = new URL(base).origin;
    const form = new URLSearchParams();
    form.set('format', 'MARKDOWN');
    form.set('content', content);
    form.set('expiresInHours', String(opts.expires));
    if (opts.title.trim()) form.set('title', opts.title.trim().slice(0, 160));
    if (opts.burn) form.set('burnAfterRead', 'true');
    if (opts.password) form.set('password', opts.password);

    const res = await fetch(`${base}/pastes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
        Origin: origin,
        Referer: `${base}/`,
        'User-Agent': DEFAULT_UA
      },
      body: form.toString(),
      redirect: 'manual'
    });

    if (res.status === 429) {
      throw new Error(`Rate limited (HTTP 429). Retry after ${res.headers.get('retry-after') || '60'}s.`);
    }
    if (res.status === 413) {
      throw new Error('Content exceeds 1 MB limit (HTTP 413).');
    }

    let slug = '';
    let token = '';
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location') || '';
      const m = /\/p\/([A-Za-z0-9_-]+)\/created\/([A-Za-z0-9_-]+)/.exec(loc);
      if (m) {
        slug = m[1];
        token = m[2];
      }
    }
    if (!slug || !token) {
      const body = await res.text().catch(() => '');
      if (body.includes('cf-turnstile')) {
        throw new Error('Human verification required for this content; use import-url to open in browser.');
      }
      throw new Error(`Publish failed (HTTP ${res.status}).`);
    }

    const shortBase = resolveShortBaseUrl(base);
    const result = {
      slug,
      url: `${base}/p/${slug}`,
      ...(shortBase ? { shortUrl: `${shortBase}/${slug}` } : {}),
      rawUrl: `${base}/p/${slug}/raw`,
      downloadUrl: `${base}/p/${slug}/download`,
      deleteUrl: `${base}/p/${slug}/delete/${token}`,
      expiresInHours: opts.expires,
      burnAfterRead: opts.burn,
      passwordProtected: Boolean(opts.password),
      redactedCount
    };

    if (opts.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(`Share URL:  ${result.url}\n`);
      if (result.shortUrl) process.stdout.write(`Short URL:  ${result.shortUrl}\n`);
      process.stdout.write(`Raw URL:    ${result.rawUrl}\nDelete URL: ${result.deleteUrl}\n`);
    }
    return;
  }

  process.stderr.write('Usage: paste2.mjs <publish|read|delete|import-url> [options]\n');
  process.exitCode = 1;
}

main().catch((err) => {
  process.stderr.write(`paste2-share error: ${err?.message || err}\n`);
  process.exitCode = 1;
});
