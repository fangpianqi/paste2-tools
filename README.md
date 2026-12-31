# paste2.md Tools — Agent Skill, CLI, MCP Server & Browser Extension

Official open-source integrations for **[paste2.md](https://paste2.md)** (and short domain **[p2.md](https://p2.md)**) — share Markdown reports, code diffs, logs, configs, and Mermaid diagrams as clean, unlisted, auto-expiring links with local secret redaction and 2x HD PNG export. No account required.

## 0. Zero-install `curl` pipe (`p2.md`)

On any server without Node.js or a CLI install, pipe stdin directly to `p2.md`:

```bash
cat deploy.log | curl --data-binary @- https://p2.md
```

Returns a clean `https://p2.md/<slug>` reading link, UTF-8 `/raw` URL, and one-time private delete URL.

## 1. Agent Skill (`paste2-share`)

Install across Claude Code, Cursor, Codex, Antigravity, Windsurf, and any agent supporting the open `SKILL.md` format:

```bash
npx skills add fangpianqi/paste2-tools
```

Includes a zero-dependency Node 18+ helper (`skills/paste2-share/scripts/paste2.mjs`) with automatic local secret redaction (`--redact` enabled by default).

## 2. Terminal CLI & MCP Server (`paste2-mcp`)

Published on npm as **[paste2-mcp](https://www.npmjs.com/package/paste2-mcp)** and listed in the **Official MCP Registry** as [`io.github.fangpianqi/paste2-mcp`](https://registry.modelcontextprotocol.io/v0.1/servers?search=paste2) (zero runtime dependencies, Node 18+).

```bash
# Pipe logs, diffs, or reports straight to a 24h link (with local secret redaction)
cat audit-report.md | npx paste2-mcp --title "Deploy Audit" --redact

# 1-hour burn-after-read link
npx paste2-mcp notes.md --expires 1 --burn

# Open in the browser editor first via client-only #import= (never hits server logs)
npx paste2-mcp draft.md --open
```

### MCP Configuration (Claude Code, Cursor, Claude Desktop, Windsurf, Antigravity)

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

Exposes three focused tools: `create_paste` (local secret redaction on by default), `read_paste`, and `delete_paste`.

## 3. Chrome / Edge Extension (Manifest V3)

Install directly from the **[Chrome Web Store](https://chromewebstore.google.com/detail/paste2md-%E2%80%94-share-ai-markd/lilbohabfhlbnbfmdnocjfdaacliakfg)** (works on Chrome, Edge, Brave, Arc, and other Chromium browsers). Source in [`packages/browser-extension/`](packages/browser-extension/) and pre-packed zip in [Releases](https://github.com/fangpianqi/paste2-tools/releases):

- One-click capture of the latest AI reply on ChatGPT, Claude, DeepSeek, and Gemini (tables, fenced code blocks, and Mermaid diagrams intact).
- Right-click **"Send selection to paste2.md"** on any webpage.
- Passes content strictly via the client-only `#import=` URL fragment — nothing uploads until you review, redact secrets, and publish.

## Privacy & Links

- Live site: [https://paste2.md](https://paste2.md) · Short link: [https://p2.md](https://p2.md)
- Chrome Web Store: [paste2.md — Share AI Markdown & Diagrams](https://chromewebstore.google.com/detail/paste2md-%E2%80%94-share-ai-markd/lilbohabfhlbnbfmdnocjfdaacliakfg)
- Official MCP Registry: [`io.github.fangpianqi/paste2-mcp`](https://registry.modelcontextprotocol.io/v0.1/servers?search=paste2)
- Full workflow guide: [https://paste2.md/docs/cli-mcp-browser-extension](https://paste2.md/docs/cli-mcp-browser-extension)
- Privacy policy: [https://paste2.md/privacy](https://paste2.md/privacy)
- License: MIT
