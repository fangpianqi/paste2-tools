const MENU_ID = 'paste2-send-selection';

function encodeBase64UrlUtf8(str) {
  const bytes = new TextEncoder().encode(String(str || ''));
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function buildImportUrl(title, content) {
  const payload = JSON.stringify({
    title: String(title || '').trim().slice(0, 160),
    content: String(content || '')
  });
  const encoded = encodeBase64UrlUtf8(payload);
  if (encoded.length > 250000) return 'https://paste2.md/';
  return `https://paste2.md/#import=${encoded}`;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: 'Send selection to paste2.md',
    contexts: ['selection']
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID) return;
  const text = String(info.selectionText || '').trim();
  if (!text) return;
  const title = tab?.title ? String(tab.title).replace(/\s*[|\-—]\s*(ChatGPT|Claude|DeepSeek|Gemini).*$/i, '').trim() : '';
  const url = buildImportUrl(title, text);
  chrome.tabs.create({ url });
});
