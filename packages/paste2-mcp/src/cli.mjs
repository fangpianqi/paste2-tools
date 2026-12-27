import fs from 'node:fs';
import { execFile } from 'node:child_process';
import {
  createPaste,
  readPaste,
  deletePaste,
  buildImportUrl,
  DEFAULT_BASE_URL,
  PACKAGE_VERSION
} from './client.mjs';
import { startMcpStdioServer } from './mcp-server.mjs';

const MAX_SNIFF_BYTES = 64 * 1024;
const CONTENT_LENGTH_PREFIX = 'content-length:';

export function formatHelp(commandName = 'paste2') {
  return `${commandName} — Share Markdown, code, logs, and Mermaid diagrams via paste2.md

Usage:
  ${commandName} <file> [options]          Publish a file to paste2.md
  cat report.md | ${commandName} [options] Publish stdin to paste2.md
  ${commandName} read <slug|url>           Fetch raw UTF-8 content from /raw
  ${commandName} delete <delete-url>       Delete a paste immediately
  ${commandName} --mcp                     Run as a stdio MCP Server (Claude Code / Cursor / Codex)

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
  -v, --version             Show version
  -h, --help                Show this help
`;
}

function openInBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  execFile(cmd, args, () => {});
}

async function readStreamToString(input, initialBuffer = null) {
  const chunks = [];
  if (initialBuffer && initialBuffer.length > 0) {
    chunks.push(Buffer.isBuffer(initialBuffer) ? initialBuffer : Buffer.from(initialBuffer));
  }
  for await (const chunk of input) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function classifyStdioBuffer(buf, ended) {
  let start = 0;
  while (
    start < buf.length &&
    (buf[start] === 0x20 || buf[start] === 0x09 || buf[start] === 0x0a || buf[start] === 0x0d)
  ) {
    start += 1;
  }

  if (start === buf.length) {
    if (ended || buf.length >= MAX_SNIFF_BYTES) return 'cli';
    return 'undecided';
  }

  const trimmed = buf.subarray(start);

  // 1) Content-Length framed MCP JSON-RPC
  const prefixLen = Math.min(trimmed.length, CONTENT_LENGTH_PREFIX.length);
  const headLower = trimmed.subarray(0, prefixLen).toString('ascii').toLowerCase();
  if (trimmed.length >= CONTENT_LENGTH_PREFIX.length && headLower === CONTENT_LENGTH_PREFIX) {
    return 'mcp';
  }
  if (trimmed.length < CONTENT_LENGTH_PREFIX.length && CONTENT_LENGTH_PREFIX.startsWith(headLower)) {
    return ended ? 'cli' : 'undecided';
  }

  // 2) NDJSON MCP JSON-RPC 2.0 object on the first non-blank line
  if (trimmed[0] === 0x7b) {
    const nlIdx = trimmed.indexOf(0x0a);
    if (nlIdx !== -1) {
      const firstLine = trimmed.subarray(0, nlIdx).toString('utf8').trim();
      try {
        const parsed = JSON.parse(firstLine);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.jsonrpc === '2.0') {
          return 'mcp';
        }
      } catch (_err) {
        // Not a valid single-line JSON-RPC object (e.g. pretty-printed JSON file).
      }
      return 'cli';
    }
    if (ended) {
      try {
        const parsed = JSON.parse(trimmed.toString('utf8').trim());
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.jsonrpc === '2.0') {
          return 'mcp';
        }
      } catch (_err) {
        // Plain text or non-JSON-RPC payload.
      }
      return 'cli';
    }
    if (trimmed.length > MAX_SNIFF_BYTES) {
      return 'cli';
    }
    return 'undecided';
  }

  return 'cli';
}

function sniffStdin(input) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalLen = 0;
    let settled = false;

    const cleanup = () => {
      input.off('data', onData);
      input.off('end', onEnd);
      input.off('error', onError);
    };

    const finish = (decision, initialBuffer, ended) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ decision, initialBuffer, ended });
    };

    const onError = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onData = (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      chunks.push(buf);
      totalLen += buf.length;
      const combined = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, totalLen);
      const decision = classifyStdioBuffer(combined, false);
      if (decision !== 'undecided') {
        if (typeof input.pause === 'function') input.pause();
        finish(decision, combined, false);
      }
    };

    const onEnd = () => {
      const combined = chunks.length === 0
        ? Buffer.alloc(0)
        : chunks.length === 1
          ? chunks[0]
          : Buffer.concat(chunks, totalLen);
      const decision = classifyStdioBuffer(combined, true);
      finish(decision === 'mcp' ? 'mcp' : 'cli', combined, true);
    };

    input.on('data', onData);
    input.on('end', onEnd);
    input.on('error', onError);
  });
}

export function parseArgs(argv, env = process.env) {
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
    version: false,
    hasCliIntent: false,
    baseUrl: env.PASTE2_BASE_URL || DEFAULT_BASE_URL
  };

  let positionalOnly = false;
  const takeValue = (flag, inlineValue, idxRef) => {
    if (inlineValue !== null) return inlineValue;
    if (idxRef.i + 1 >= argv.length) {
      throw new Error(`Option ${flag} requires a value.`);
    }
    idxRef.i += 1;
    return argv[idxRef.i];
  };

  const idxRef = { i: 0 };
  for (; idxRef.i < argv.length; idxRef.i += 1) {
    const rawArg = argv[idxRef.i];
    if (positionalOnly) {
      opts.positional.push(rawArg);
      opts.hasCliIntent = true;
      continue;
    }
    if (rawArg === '--') {
      positionalOnly = true;
      opts.hasCliIntent = true;
      continue;
    }
    if (rawArg === '-') {
      opts.positional.push(rawArg);
      opts.hasCliIntent = true;
      continue;
    }

    let flag = rawArg;
    let inlineValue = null;
    if (rawArg.startsWith('--') && rawArg.includes('=')) {
      const eqIdx = rawArg.indexOf('=');
      flag = rawArg.slice(0, eqIdx);
      inlineValue = rawArg.slice(eqIdx + 1);
    }

    if (flag === '-h' || flag === '--help') {
      opts.help = true;
    } else if (flag === '-v' || flag === '--version') {
      opts.version = true;
    } else if (flag === '--mcp') {
      opts.mcp = true;
    } else if (flag === '-b' || flag === '--burn') {
      opts.burnAfterRead = true;
      opts.hasCliIntent = true;
    } else if (flag === '-r' || flag === '--redact') {
      opts.redact = true;
      opts.hasCliIntent = true;
    } else if (flag === '-o' || flag === '--open') {
      opts.open = true;
      opts.hasCliIntent = true;
    } else if (flag === '-j' || flag === '--json') {
      opts.json = true;
      opts.hasCliIntent = true;
    } else if (flag === '-t' || flag === '--title') {
      opts.title = takeValue(flag, inlineValue, idxRef);
      opts.hasCliIntent = true;
    } else if (flag === '-e' || flag === '--expires') {
      opts.expiresInHours = Number(takeValue(flag, inlineValue, idxRef));
      opts.hasCliIntent = true;
    } else if (flag === '-p' || flag === '--password') {
      opts.password = takeValue(flag, inlineValue, idxRef);
      opts.hasCliIntent = true;
    } else if (flag === '--base-url') {
      opts.baseUrl = takeValue(flag, inlineValue, idxRef) || DEFAULT_BASE_URL;
    } else if (rawArg.startsWith('-')) {
      throw new Error(`Unknown option: ${rawArg}. Run with --help for usage.`);
    } else {
      opts.positional.push(rawArg);
      opts.hasCliIntent = true;
    }
  }
  return opts;
}

export async function runCli({
  argv = process.argv.slice(2),
  commandName = 'paste2',
  preferMcpWhenAuto = false,
  input = process.stdin,
  output = process.stdout,
  stderr = process.stderr,
  env = process.env,
  fetchImpl = globalThis.fetch,
  openBrowserImpl = openInBrowser
} = {}) {
  const opts = parseArgs(argv, env);
  if (opts.help) {
    output.write(formatHelp(commandName));
    return { mode: 'help', exitCode: 0 };
  }
  if (opts.version) {
    output.write(`${PACKAGE_VERSION}\n`);
    return { mode: 'version', exitCode: 0 };
  }
  if (opts.mcp) {
    const server = startMcpStdioServer({
      input,
      output,
      baseUrl: opts.baseUrl,
      fetchImpl
    });
    return { mode: 'mcp', exitCode: 0, server };
  }

  const [cmd, arg1] = opts.positional;
  if (cmd === 'read') {
    if (!arg1) {
      throw new Error(`Usage: ${commandName} read <slug|url>`);
    }
    const res = await readPaste(arg1, {
      baseUrl: opts.baseUrl,
      shortBaseUrl: env.PASTE2_SHORT_BASE_URL,
      fetchImpl
    });
    if (opts.json) output.write(`${JSON.stringify(res, null, 2)}\n`);
    else output.write(res.content);
    return { mode: 'read', exitCode: 0, result: res };
  }
  if (cmd === 'delete') {
    if (!arg1) {
      throw new Error(`Usage: ${commandName} delete <delete-url>`);
    }
    const res = await deletePaste(arg1, { baseUrl: opts.baseUrl, fetchImpl });
    if (opts.json) output.write(`${JSON.stringify(res, null, 2)}\n`);
    else output.write(res.deleted ? `Deleted ${res.slug}\n` : `${res.message}\n`);
    return { mode: 'delete', exitCode: 0, result: res };
  }

  let content = '';
  let inferredTitle = opts.title;
  if (cmd && cmd !== '-') {
    content = fs.readFileSync(cmd, 'utf8');
    if (!inferredTitle) {
      inferredTitle = cmd.split(/[\\/]/).pop() || '';
    }
  } else if (!input.isTTY) {
    if (preferMcpWhenAuto && !opts.hasCliIntent) {
      const sniffed = await sniffStdin(input);
      if (sniffed.decision === 'mcp') {
        const server = startMcpStdioServer({
          input,
          output,
          baseUrl: opts.baseUrl,
          fetchImpl,
          initialBuffer: sniffed.initialBuffer,
          inputEnded: sniffed.ended
        });
        return { mode: 'mcp', exitCode: 0, server };
      }
      content = sniffed.ended
        ? sniffed.initialBuffer.toString('utf8')
        : await readStreamToString(input, sniffed.initialBuffer);
    } else {
      content = await readStreamToString(input);
    }
  } else {
    stderr.write(formatHelp(commandName));
    return { mode: 'help', exitCode: 1 };
  }

  if (opts.open) {
    const importUrl = buildImportUrl({
      title: inferredTitle,
      content,
      baseUrl: opts.baseUrl
    });
    if (opts.json) {
      output.write(`${JSON.stringify({ importUrl }, null, 2)}\n`);
    } else {
      output.write(`${importUrl}\n`);
    }
    openBrowserImpl(importUrl);
    return { mode: 'open', exitCode: 0, importUrl };
  }

  const result = await createPaste({
    title: inferredTitle,
    content,
    expiresInHours: opts.expiresInHours,
    burnAfterRead: opts.burnAfterRead,
    password: opts.password,
    redact: opts.redact,
    baseUrl: opts.baseUrl,
    shortBaseUrl: env.PASTE2_SHORT_BASE_URL,
    fetchImpl
  });

  if (opts.json) {
    output.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    output.write(`Share URL:  ${result.url}\n`);
    if (result.shortUrl) {
      output.write(`Short URL:  ${result.shortUrl}\n`);
    }
    output.write(`Raw URL:    ${result.rawUrl}\n`);
    output.write(`Delete URL: ${result.deleteUrl}\n`);
    if (result.redactedCount > 0) {
      stderr.write(`Redacted ${result.redactedCount} secret pattern(s) locally before upload.\n`);
    }
  }
  return { mode: 'create', exitCode: 0, result };
}
