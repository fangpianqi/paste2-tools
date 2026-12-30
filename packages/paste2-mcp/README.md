# paste2-mcp — CLI & MCP Server for paste2.md

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-fangpianqi-paste2-tools-6f1ed8b6/badge.svg)](https://www.tensorblock.co/mcp/servers/github-fangpianqi-paste2-tools-6f1ed8b6)

Zero-dependency Node.js CLI and Model Context Protocol (MCP) server for [paste2.md](https://paste2.md).

Share Markdown reports, code snippets, logs, and Mermaid diagrams from your terminal or AI coding agent as clean, unlisted, auto-expiring links — no account required.

## Quick CLI usage

```bash
# Pipe command output or an AI report straight to a 24h link
cat audit-report.md | npx paste2-mcp --title "Deploy Audit" --redact

# Publish a file with 1-hour expiry and burn-after-read
npx paste2-mcp notes.md --expires 1 --burn

# Open in the browser editor first (client-only #import= fragment, never hits server logs)
npx paste2-mcp draft.md --open

# Fetch raw UTF-8 text (accepts paste2.md or p2.md short links) or delete immediately
npx paste2-mcp read https://p2.md/<slug>
npx paste2-mcp delete https://paste2.md/p/<slug>/delete/<token>

# Or pipe directly with curl (no Node.js required)
cat deploy.log | curl --data-binary @- https://p2.md
```

## MCP Server setup (Claude Code, Cursor, Claude Desktop, Windsurf, Antigravity)

Add this entry to your MCP configuration (`~/.claude.json`, `.cursor/mcp.json`, or `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "paste2": {
      "command": "npx",
      "args": ["-y", "paste2-mcp", "--mcp"]
    }
  }
}
```

Or run locally directly from the repository:

```json
{
  "mcpServers": {
    "paste2": {
      "command": "node",
      "args": ["/path/to/paste2.md/packages/paste2-mcp/bin/paste2-mcp.mjs"]
    }
  }
}
```

### Exposed MCP Tools

| Tool | What it does |
| --- | --- |
| `create_paste` | Creates a temporary Markdown/code/Mermaid paste (`1h`, `24h`, `7d`, `30d`), redacting common API keys/tokens locally by default (`redactSecrets: true`), and returns `url`, `shortUrl` (`https://p2.md/<slug>`), `rawUrl`, `downloadUrl`, and `deleteUrl`. |
| `read_paste` | Reads the exact UTF-8 `/raw` content of an existing `paste2.md` link, `p2.md` short link, or bare slug. |
| `delete_paste` | Permanently deletes a paste using its one-time private `deleteUrl`. |

## Privacy & Security

- Zero runtime dependencies (Node.js 18+ built-in `fetch` only).
- `redactSecrets` runs locally before any network request leaves your machine.
- `--open` encodes content into the client-only URL `#import=` fragment, which browsers never send to servers or proxy logs.
- Supports `PASTE2_BASE_URL` for self-hosted or local instances.

## Run tests

```bash
npm test
```
