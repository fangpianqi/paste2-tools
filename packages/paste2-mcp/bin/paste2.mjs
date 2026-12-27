#!/usr/bin/env node
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { createPaste, readPaste, deletePaste, buildImportUrl, DEFAULT_BASE_URL } from '../src/client.mjs';
import { startMcpStdioServer } from '../src/mcp-server.mjs';

const HELP = `paste2 — Share Markdown, code, logs, and Mermaid diagrams via paste2.md

Usage:
  paste2 <file> [options]          Publish a file to paste2.md
  cat report.md | paste2 [options] Publish stdin to paste2.md
  paste2 read <slug|url>           Fetch raw UTF-8 content from /raw
  paste2 delete <delete-url>       Delete a paste immediately
  paste2 --mcp                     Run as a stdio MCP Server (Claude Code / Cursor / Codex)

Options:
  -t, --title <text>        Optional title (max 160 chars)
  -e, --expires <hours>     1, 24 (default), 168 (7d), or 720 (30d)
  -b, --burn                Enable burn-after-read (deletes after first view)
  -p, --password <secret>   Optional password protection
  -r, --redact              Redact common API keys, tokens, and passwords locally first
  -o, --open                Open in paste2.md browser editor via client-only #import= (no upload)
  -j, --json                Print machine-readable JSON output
      --base-url <url>      Override host (default: https://paste2.md or PASTE2_BASE_URL)
      --mcp                 Start stdio Model Context Protocol server
  -h, --help                Show this help
`;

function openInBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  execFile(cmd, args, () => {});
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
    positional: [],
    title: '',
    expiresInHours: 24,
    burnAfterRead: false,
    password: '',
    redact: false,
    open: false,
    json: false,
    mcp: false,
    help: false,
    baseUrl: process.env.PASTE2_BASE_URL || DEFAULT_BASE_URL
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '--mcp') opts.mcp = true;
    else if (arg === '-b' || arg === '--burn') opts.burnAfterRead = true;
    else if (arg === '-r' || arg === '--redact') opts.redact = true;
    else if (arg === '-o' || arg === '--open') opts.open = true;
    else if (arg === '-j' || arg === '--json') opts.json = true;
    else if (arg === '-t' || arg === '--title') opts.title = argv[++i] || '';
    else if (arg === '-e' || arg === '--expires') opts.expiresInHours = Number(argv[++i]);
    else if (arg === '-p' || arg === '--password') opts.password = argv[++i] || '';
    else if (arg === '--base-url') opts.baseUrl = argv[++i] || DEFAULT_BASE_URL;
    else opts.positional.push(arg);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(HELP);
    return;
  }
  if (opts.mcp) {
    startMcpStdioServer({ baseUrl: opts.baseUrl });
    return;
  }

  const [cmd, arg1] = opts.positional;
  if (cmd === 'read' && arg1) {
    const res = await readPaste(arg1, { baseUrl: opts.baseUrl });
    if (opts.json) process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    else process.stdout.write(res.content);
    return;
  }
  if (cmd === 'delete' && arg1) {
    const res = await deletePaste(arg1, { baseUrl: opts.baseUrl });
    if (opts.json) process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    else process.stdout.write(res.deleted ? `Deleted ${res.slug}\n` : `${res.message}\n`);
    return;
  }

  let content = '';
  let inferredTitle = opts.title;
  if (cmd && cmd !== '-') {
    content = fs.readFileSync(cmd, 'utf8');
    if (!inferredTitle) {
      inferredTitle = cmd.split(/[\\/]/).pop() || '';
    }
  } else if (!process.stdin.isTTY) {
    content = await readStdin();
  } else {
    process.stderr.write(HELP);
    process.exitCode = 1;
    return;
  }

  if (opts.open) {
    const importUrl = buildImportUrl({
      title: inferredTitle,
      content,
      baseUrl: opts.baseUrl
    });
    if (opts.json) {
      process.stdout.write(`${JSON.stringify({ importUrl }, null, 2)}\n`);
    } else {
      process.stdout.write(`${importUrl}\n`);
    }
    openInBrowser(importUrl);
    return;
  }

  const result = await createPaste({
    title: inferredTitle,
    content,
    expiresInHours: opts.expiresInHours,
    burnAfterRead: opts.burnAfterRead,
    password: opts.password,
    redact: opts.redact,
    baseUrl: opts.baseUrl
  });

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`Share URL:  ${result.url}\n`);
    process.stdout.write(`Raw URL:    ${result.rawUrl}\n`);
    process.stdout.write(`Delete URL: ${result.deleteUrl}\n`);
    if (result.redactedCount > 0) {
      process.stderr.write(`Redacted ${result.redactedCount} secret pattern(s) locally before upload.\n`);
    }
  }
}

main().catch((error) => {
  process.stderr.write(`paste2 error: ${error?.message || error}\n`);
  process.exitCode = 1;
});
