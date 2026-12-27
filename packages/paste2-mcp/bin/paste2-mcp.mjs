#!/usr/bin/env node
import { startMcpStdioServer } from '../src/mcp-server.mjs';
import { DEFAULT_BASE_URL } from '../src/client.mjs';

startMcpStdioServer({
  baseUrl: process.env.PASTE2_BASE_URL || DEFAULT_BASE_URL
});
