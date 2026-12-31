# paste2.md Browser Extension (Chrome / Edge Manifest V3)

Send ChatGPT, Claude, DeepSeek, or Gemini Markdown replies — or any selected text on the web — straight to [paste2.md](https://paste2.md) for clean sharing, local secret redaction, Mermaid diagram rendering, and 2x HD PNG export.

## Privacy design

- **No silent uploads**: clicking **"Share on paste2.md"** or right-clicking **"Send selection to paste2.md"** encodes the content into the client-only URL fragment (`https://paste2.md/#import=...`). Browsers never send `#fragment` data to servers or proxy logs, so you can review and run local **Redact secrets** before publishing.
- **No analytics or third-party scripts** inside the extension.
- **Minimal permissions**: `activeTab`, `contextMenus`, `scripting`, and `https://paste2.md/*` only.

## Install from Chrome Web Store

Install the official release in one click from the **[Chrome Web Store](https://chromewebstore.google.com/detail/paste2md-%E2%80%94-share-ai-markd/lilbohabfhlbnbfmdnocjfdaacliakfg)** (supports Chrome, Edge, Brave, Arc, and other Chromium browsers).

## Load locally in Chrome / Edge (for development)

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this `packages/browser-extension/` folder.

## Supported AI chat UIs

- ChatGPT (`chatgpt.com`, `chat.openai.com`)
- Claude (`claude.ai`)
- DeepSeek (`chat.deepseek.com`)
- Gemini (`gemini.google.com`)
- Any website via right-click **"Send selection to paste2.md"** or the toolbar popup.
