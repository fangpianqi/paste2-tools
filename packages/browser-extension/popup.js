const titleInput = document.getElementById('title-input');
const contentInput = document.getElementById('content-input');
const grabBtn = document.getElementById('grab-btn');
const copyMdBtn = document.getElementById('copy-md-btn');
const openEditorBtn = document.getElementById('open-editor-btn');
const statusLine = document.getElementById('status-line');

function setStatus(text, isError = false) {
  statusLine.textContent = text;
  statusLine.classList.toggle('is-error', isError);
}

async function grabFromActiveTab() {
  setStatus('Reading active tab...');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      setStatus('No active tab found.', true);
      return;
    }
    try {
      const response = await chrome.tabs.sendMessage(tab.id, { type: 'PASTE2_EXTRACT' });
      if (response?.content) {
        if (!titleInput.value && response.title) titleInput.value = response.title;
        contentInput.value = response.content;
        setStatus(response.source === 'selection' ? 'Loaded selected text.' : 'Loaded latest AI reply as Markdown.');
        return;
      }
    } catch (_noContentScript) {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => ({
          title: document.title || '',
          content: (window.getSelection()?.toString() || '').trim()
        })
      });
      const res = results?.[0]?.result;
      if (res?.content) {
        if (!titleInput.value && res.title) titleInput.value = res.title;
        contentInput.value = res.content;
        setStatus('Loaded selected text.');
        return;
      }
    }
    setStatus('Select text on the page or open an AI chat reply first.', true);
  } catch (err) {
    setStatus(`Could not read tab: ${err?.message || err}`, true);
  }
}

grabBtn.addEventListener('click', grabFromActiveTab);

copyMdBtn.addEventListener('click', async () => {
  const content = contentInput.value;
  if (!content.trim()) {
    setStatus('Nothing to copy yet.', true);
    return;
  }
  try {
    await navigator.clipboard.writeText(content);
    setStatus('Copied clean Markdown to clipboard.');
  } catch (_err) {
    setStatus('Clipboard access denied. Copy manually from the box above.', true);
  }
});

openEditorBtn.addEventListener('click', () => {
  const content = contentInput.value.trim();
  if (!content) {
    chrome.tabs.create({ url: 'https://paste2.md/' });
    return;
  }
  const url = window.Paste2Extractor.buildPaste2ImportUrl(titleInput.value, content, 'https://paste2.md');
  if (!url) {
    setStatus('Content exceeds ~180 KB browser URL limit. Copy Markdown and paste directly on paste2.md.', true);
    return;
  }
  chrome.tabs.create({ url });
});
