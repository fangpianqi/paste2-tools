import { createPaste, readPaste, deletePaste, DEFAULT_BASE_URL, PACKAGE_VERSION } from './client.mjs';

const SERVER_INFO = {
  name: 'paste2-mcp',
  version: PACKAGE_VERSION
};

const PROTOCOL_VERSION = '2024-11-05';

export const MCP_TOOLS = [
  {
    name: 'create_paste',
    description: 'Publish Markdown, code, logs, JSON/YAML, or Mermaid diagrams to paste2.md as a clean, no-login temporary link (including https://p2.md/<slug> shortUrl, /raw access, and an instant delete URL).',
    inputSchema: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: 'Markdown, code, config, log, or Mermaid content to publish (max 1 MB UTF-8).'
        },
        title: {
          type: 'string',
          description: 'Optional short title shown at the top of the paste (max 160 chars).'
        },
        expiresInHours: {
          type: 'integer',
          enum: [1, 24, 168, 720],
          default: 24,
          description: 'Expiration window in hours: 1 (1 hour), 24 (24 hours), 168 (7 days), or 720 (30 days).'
        },
        burnAfterRead: {
          type: 'boolean',
          default: false,
          description: 'If true, the paste deletes permanently right after its first successful read.'
        },
        password: {
          type: 'string',
          description: 'Optional password to protect the paste (max 72 UTF-8 bytes).'
        },
        redactSecrets: {
          type: 'boolean',
          default: true,
          description: 'Redact common API keys, tokens, JWTs, private keys, and URL passwords locally before uploading (default: true).'
        }
      },
      required: ['content']
    }
  },
  {
    name: 'read_paste',
    description: 'Fetch the exact raw UTF-8 Markdown or source text of an existing public/unlisted paste2.md or p2.md link via its /raw endpoint.',
    inputSchema: {
      type: 'object',
      properties: {
        paste: {
          type: 'string',
          description: 'Full paste2.md URL (https://paste2.md/p/<slug>), p2.md short URL (https://p2.md/<slug>), or bare slug.'
        }
      },
      required: ['paste']
    }
  },
  {
    name: 'delete_paste',
    description: 'Permanently delete a paste2.md paste immediately using its one-time private deleteUrl.',
    inputSchema: {
      type: 'object',
      properties: {
        deleteUrl: {
          type: 'string',
          description: 'Private delete URL returned by create_paste (https://paste2.md/p/<slug>/delete/<token>).'
        }
      },
      required: ['deleteUrl']
    }
  }
];

export async function handleJsonRpcMessage(message, {
  baseUrl = process.env.PASTE2_BASE_URL || DEFAULT_BASE_URL,
  shortBaseUrl = process.env.PASTE2_SHORT_BASE_URL,
  fetchImpl = globalThis.fetch
} = {}) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
    return {
      jsonrpc: '2.0',
      id: message?.id ?? null,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' }
    };
  }

  const { id, method, params = {} } = message;
  const isNotification = id === undefined || id === null;

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {
          tools: {}
        },
        serverInfo: SERVER_INFO
      }
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS }
    };
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = params?.arguments || {};
    try {
      let data;
      if (toolName === 'create_paste') {
        data = await createPaste({
          content: args.content,
          title: args.title || '',
          expiresInHours: args.expiresInHours ?? 24,
          burnAfterRead: Boolean(args.burnAfterRead),
          password: args.password || '',
          redact: args.redactSecrets !== false,
          baseUrl,
          shortBaseUrl,
          fetchImpl
        });
      } else if (toolName === 'read_paste') {
        data = await readPaste(args.paste, { baseUrl, shortBaseUrl, fetchImpl });
      } else if (toolName === 'delete_paste') {
        data = await deletePaste(args.deleteUrl, { baseUrl, fetchImpl });
      } else {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` }
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
          structuredContent: data
        }
      };
    } catch (error) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: error?.message || String(error) }]
        }
      };
    }
  }

  if (isNotification) return null;
  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` }
  };
}

const DEFAULT_MAX_MESSAGE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_HEADER_BYTES = 8 * 1024;

export function startMcpStdioServer({
  input = process.stdin,
  output = process.stdout,
  baseUrl = process.env.PASTE2_BASE_URL || DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
  maxMessageBytes = DEFAULT_MAX_MESSAGE_BYTES,
  maxHeaderBytes = DEFAULT_MAX_HEADER_BYTES,
  initialBuffer = null,
  inputEnded = false
} = {}) {
  let buffer = initialBuffer && initialBuffer.length > 0
    ? Buffer.from(initialBuffer)
    : Buffer.alloc(0);
  let writeChain = Promise.resolve();

  const sendReply = (reply, framed) => {
    if (!reply) return;
    const payload = JSON.stringify(reply);
    if (framed) {
      const byteLen = Buffer.byteLength(payload, 'utf8');
      output.write(`Content-Length: ${byteLen}\r\n\r\n${payload}`);
    } else {
      output.write(`${payload}\n`);
    }
  };

  const sendProtocolError = (message, framed) => {
    writeChain = writeChain.then(() => {
      sendReply({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message }
      }, framed);
    });
  };

  const dispatchMessage = (rawJson, framed) => {
    writeChain = writeChain.then(async () => {
      let parsed;
      try {
        parsed = JSON.parse(rawJson);
      } catch (_err) {
        sendReply({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' }
        }, framed);
        return;
      }
      const reply = await handleJsonRpcMessage(parsed, { baseUrl, fetchImpl });
      sendReply(reply, framed);
    });
  };

  const processBuffer = () => {
    while (buffer.length > 0) {
      // Skip leading blank lines between frames
      while (buffer.length > 0 && (buffer[0] === 0x0a || buffer[0] === 0x0d)) {
        buffer = buffer.subarray(1);
      }
      if (buffer.length === 0) return;

      // Mode 1: Content-Length header framing (LSP / classic MCP)
      const headPreview = buffer.subarray(0, 32).toString('ascii');
      if (/^Content-Length:/i.test(headPreview)) {
        const headerEnd = buffer.indexOf('\r\n\r\n');
        const altHeaderEnd = headerEnd === -1 ? buffer.indexOf('\n\n') : -1;
        const sepIdx = headerEnd !== -1 ? headerEnd : altHeaderEnd;
        const sepLen = headerEnd !== -1 ? 4 : 2;
        if (sepIdx === -1) {
          if (buffer.length > maxHeaderBytes) {
            buffer = Buffer.alloc(0);
            sendProtocolError(`Frame header exceeds ${maxHeaderBytes} bytes`, true);
          }
          return;
        }
        if (sepIdx > maxHeaderBytes) {
          buffer = Buffer.alloc(0);
          sendProtocolError(`Frame header exceeds ${maxHeaderBytes} bytes`, true);
          return;
        }
        const headerText = buffer.subarray(0, sepIdx).toString('ascii');
        const lenMatch = /Content-Length:\s*(\d+)/i.exec(headerText);
        if (!lenMatch) {
          buffer = Buffer.alloc(0);
          sendProtocolError('Invalid Content-Length header', true);
          return;
        }
        const contentLength = Number(lenMatch[1]);
        if (!Number.isSafeInteger(contentLength) || contentLength < 0 || contentLength > maxMessageBytes) {
          buffer = Buffer.alloc(0);
          sendProtocolError(`Content-Length exceeds maximum allowed ${maxMessageBytes} bytes`, true);
          return;
        }
        const totalNeeded = sepIdx + sepLen + contentLength;
        if (buffer.length < totalNeeded) return;
        const body = buffer.subarray(sepIdx + sepLen, totalNeeded).toString('utf8');
        buffer = buffer.subarray(totalNeeded);
        dispatchMessage(body, true);
        continue;
      }

      // Mode 2: Newline-delimited JSON-RPC (NDJSON MCP stdio)
      const nlIdx = buffer.indexOf(0x0a);
      if (nlIdx === -1) {
        if (buffer.length > maxMessageBytes) {
          buffer = Buffer.alloc(0);
          sendProtocolError(`Message exceeds maximum allowed ${maxMessageBytes} bytes`, false);
        }
        return;
      }
      if (nlIdx > maxMessageBytes) {
        buffer = buffer.subarray(nlIdx + 1);
        sendProtocolError(`Message exceeds maximum allowed ${maxMessageBytes} bytes`, false);
        continue;
      }
      const line = buffer.subarray(0, nlIdx).toString('utf8').trim();
      buffer = buffer.subarray(nlIdx + 1);
      if (line) dispatchMessage(line, false);
    }
  };

  const flushTrailingBuffer = () => {
    while (buffer.length > 0 && (buffer[0] === 0x0a || buffer[0] === 0x0d)) {
      buffer = buffer.subarray(1);
    }
    if (buffer.length === 0) return;
    const headPreview = buffer.subarray(0, 32).toString('ascii');
    if (/^Content-Length:/i.test(headPreview)) return;
    if (buffer.length > maxMessageBytes) {
      buffer = Buffer.alloc(0);
      sendProtocolError(`Message exceeds maximum allowed ${maxMessageBytes} bytes`, false);
      return;
    }
    const line = buffer.toString('utf8').trim();
    buffer = Buffer.alloc(0);
    if (line) dispatchMessage(line, false);
  };

  if (buffer.length > 0) {
    processBuffer();
    if (inputEnded) {
      flushTrailingBuffer();
    }
  }

  if (!inputEnded) {
    input.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      buffer = Buffer.concat([buffer, buf]);
      processBuffer();
    });
    input.on('end', () => {
      flushTrailingBuffer();
    });
  }

  return {
    flush: () => writeChain
  };
}
