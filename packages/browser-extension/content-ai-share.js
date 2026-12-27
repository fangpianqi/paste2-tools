(() => {
  if (window.__paste2AiShareMounted) return;
  window.__paste2AiShareMounted = true;

  const extractor = window.Paste2Extractor;
  if (!extractor) return;

  const DISMISS_KEY = 'paste2.ext.dismissed';

  function getSelectedOrLatestMarkdown() {
    const selection = window.getSelection()?.toString()?.trim();
    if (selection && selection.length >= 4) {
      return { source: 'selection', content: selection };
    }
    const latest = extractor.extractLatestAiMessage(document);
    if (latest) {
      return { source: 'assistant', content: latest };
    }
    return { source: 'none', content: '' };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'PASTE2_EXTRACT') {
      const title = (document.title || '').replace(/\s*[|\-—]\s*(ChatGPT|Claude|DeepSeek|Gemini).*$/i, '').trim();
      const extracted = getSelectedOrLatestMarkdown();
      sendResponse({ title, ...extracted });
      return true;
    }
    return false;
  });

  try {
    if (window.sessionStorage?.getItem(DISMISS_KEY) === '1') return;
  } catch (_err) {}

  const host = document.createElement('div');
  host.id = 'paste2-share-fab-host';
  host.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483000;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      .wrap{display:inline-flex;align-items:center;gap:4px;padding:4px 6px 4px 10px;border-radius:999px;border:1px solid rgba(29,107,88,.32);background:rgba(252,251,248,.96);color:#1b1916;box-shadow:0 8px 24px rgba(27,25,22,.14);backdrop-filter:blur(8px);font-size:12px;line-height:1;}
      @media (prefers-color-scheme:dark){
        .wrap{background:rgba(28,26,23,.95);color:#ece8df;border-color:rgba(94,194,166,.38);box-shadow:0 10px 28px rgba(0,0,0,.45);}
      }
      button{border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:4px 4px;border-radius:999px;}
      .go:hover{color:#1d6b58;}
      @media (prefers-color-scheme:dark){.go:hover{color:#5ec2a6;}}
      .dot{width:7px;height:7px;border-radius:999px;background:#1d6b58;flex:0 0 auto;}
      @media (prefers-color-scheme:dark){.dot{background:#5ec2a6;}}
      .close{width:22px;height:22px;justify-content:center;color:#787064;font-size:14px;}
      .close:hover{background:rgba(120,112,100,.14);color:inherit;}
    </style>
    <div class="wrap">
      <button type="button" class="go" title="Open latest AI response or selection in paste2.md (nothing uploaded until you publish)">
        <span class="dot"></span>
        <span>Share on paste2.md</span>
      </button>
      <button type="button" class="close" aria-label="Hide button" title="Hide for this tab">×</button>
    </div>
  `;

  shadow.querySelector('.go').addEventListener('click', () => {
    const { content } = getSelectedOrLatestMarkdown();
    if (!content) {
      window.open('https://paste2.md/', '_blank', 'noopener');
      return;
    }
    const title = (document.title || '').replace(/\s*[|\-—]\s*(ChatGPT|Claude|DeepSeek|Gemini).*$/i, '').trim();
    const importUrl = extractor.buildPaste2ImportUrl(title, content, 'https://paste2.md') || 'https://paste2.md/';
    window.open(importUrl, '_blank', 'noopener');
  });

  shadow.querySelector('.close').addEventListener('click', () => {
    try { window.sessionStorage?.setItem(DISMISS_KEY, '1'); } catch (_err) {}
    host.remove();
  });

  document.documentElement.appendChild(host);
})();
