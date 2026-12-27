---
name: paste2-share
description: Publish Markdown reports, code diffs, logs, configs, and Mermaid diagrams to paste2.md as clean, no-login temporary links with automatic local secret redaction, or fetch /raw text and delete links. Use when the user asks to share a long report, architecture diagram, code snippet, log output, or AI response as a web link, pastebin, or expiring private link.
---

# paste2-share

Turn long Markdown documents, code snippets, logs, configs, and Mermaid diagrams into clean, unlisted, auto-expiring links on [paste2.md](https://paste2.md) — with zero login and automatic local secret redaction before upload.

## When to Use This Skill

- The user wants a shareable link for a long analysis, audit report, migration checklist, diff, or build log instead of pasting hundreds of lines into chat.
- The user wants to share a Mermaid flowchart, sequence diagram, or architecture diagram rendered cleanly on desktop and mobile (with 2x HD PNG and PDF export on the reading page).
- The user wants a short-lived (`1h`, `24h`, `7d`, `30d`), optional password-protected, or burn-after-read link without creating an account.
- The user gives you a `https://paste2.md/p/<slug>` or `https://p2.md/<slug>` link to read via `/raw`, or a `deleteUrl` to remove an existing paste.

## Commands

Run the bundled zero-dependency Node.js (18+) helper located next to this `SKILL.md` at `scripts/paste2.mjs`:

### 1. Publish a file or stdin (local secret redaction ON by default)

```bash
# Publish from a file (24h expiry, local secret redaction enabled by default)
node <skill_dir>/scripts/paste2.mjs publish --file report.md --title "Architecture Review" --expires 24 --json

# Publish from stdin
cat deploy.log | node <skill_dir>/scripts/paste2.mjs publish --title "Deploy Log" --expires 1 --json

# One-time burn-after-read link
node <skill_dir>/scripts/paste2.mjs publish --file handoff.md --expires 1 --burn --json
```

### 2. Build a zero-upload browser editor link (`#import=`)

When content is sensitive and the user wants to inspect or edit before uploading, generate a client-only `#import=` URL (browsers never send URL fragments to servers or HTTP logs):

```bash
node <skill_dir>/scripts/paste2.mjs import-url --file draft.md --title "Draft Notes"
```

### 3. Read `/raw` content from an existing paste

```bash
node <skill_dir>/scripts/paste2.mjs read https://p2.md/<slug>
# Also accepts https://paste2.md/p/<slug> or a bare slug
```

### 4. Delete a paste immediately

```bash
node <skill_dir>/scripts/paste2.mjs delete https://paste2.md/p/<slug>/delete/<token> --json
```

## Safety & Privacy Rules

1. **Keep secret redaction enabled (`--redact`, on by default)** whenever publishing logs, configs, or code; only pass `--no-redact` if the user explicitly asks to preserve literal dummy tokens.
2. **Never upload `.env` files, private keys, or credentials** without explicit user confirmation.
3. **Choose the shortest practical expiry**: `1` hour for debugging logs or one-off handoffs, `24` hours for daily reviews, `168` (7 days) for team RFCs, `720` (30 days) only when explicitly requested.
4. **Always present the output clearly**: give the user the shareable `shortUrl` (`https://p2.md/<slug>`) and `url`, `rawUrl`, expiration window, and any `redactedCount`; hand back `deleteUrl` privately with a reminder not to share it publicly.

## Options Reference

- `--file <path>`: Read content from a UTF-8 file instead of stdin.
- `--title <text>`: Optional title (max 160 characters).
- `--expires <1|24|168|720>`: Expiration window in hours (default `24`).
- `--burn`: Delete permanently right after the first successful view.
- `--password <secret>`: Optional password protection (max 72 UTF-8 bytes; share the password via a separate channel).
- `--redact` / `--no-redact`: Scrub AWS keys, GitHub tokens, OpenAI/Anthropic keys, Slack tokens, JWTs, Bearer headers, private keys, URL passwords, and `.env` secret assignments locally before upload (default: `--redact`).
- `--json`: Output structured JSON (`slug`, `url`, `shortUrl`, `rawUrl`, `downloadUrl`, `deleteUrl`, `redactedCount`).
- `--base-url <url>`: Override target host (default `https://paste2.md` or `PASTE2_BASE_URL`).
