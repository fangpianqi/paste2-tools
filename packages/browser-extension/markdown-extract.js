(function (root) {
  function encodeBase64UrlUtf8(str) {
    const bytes = new TextEncoder().encode(String(str || ''));
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function buildPaste2ImportUrl(title, content, baseUrl) {
    const base = String(baseUrl || 'https://paste2.md').replace(/\/+$/, '');
    const payload = JSON.stringify({
      title: String(title || '').trim().slice(0, 160),
      content: String(content || '')
    });
    const encoded = encodeBase64UrlUtf8(payload);
    if (encoded.length > 250000) return null;
    return `${base}/#import=${encoded}`;
  }

  function extractLanguage(el) {
    const cls = `${el.className || ''} ${el.parentElement?.className || ''}`;
    const match = /\blanguage-([a-zA-Z0-9_+#.-]+)\b/.exec(cls);
    return match ? match[1].toLowerCase() : '';
  }

  function nodeToMarkdown(node, depth = 0) {
    if (!node) return '';
    if (node.nodeType === 3) {
      return node.nodeValue || '';
    }
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toUpperCase();
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BUTTON' || tag === 'SVG' || tag === 'NAV') {
      return '';
    }

    const childrenMd = () => Array.from(node.childNodes).map((c) => nodeToMarkdown(c, depth)).join('');

    if (/^H[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const text = childrenMd().replace(/\s+/g, ' ').trim();
      return text ? `\n\n${'#'.repeat(level)} ${text}\n\n` : '';
    }
    if (tag === 'PRE') {
      const codeEl = node.querySelector('code') || node;
      const lang = extractLanguage(codeEl);
      const raw = (codeEl.textContent || '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
      const fence = raw.includes('```') ? '````' : '```';
      return `\n\n${fence}${lang}\n${raw}\n${fence}\n\n`;
    }
    if (tag === 'CODE') {
      const raw = (node.textContent || '').replace(/\r\n?/g, ' ');
      if (!raw) return '';
      if (raw.includes('`')) return `\`\` ${raw} \`\``;
      return `\`${raw}\``;
    }
    if (tag === 'STRONG' || tag === 'B') {
      const text = childrenMd().trim();
      return text ? `**${text}**` : '';
    }
    if (tag === 'EM' || tag === 'I') {
      const text = childrenMd().trim();
      return text ? `*${text}*` : '';
    }
    if (tag === 'DEL' || tag === 'S') {
      const text = childrenMd().trim();
      return text ? `~~${text}~~` : '';
    }
    if (tag === 'A') {
      const href = (node.getAttribute('href') || '').trim();
      const text = childrenMd().trim();
      if (!text) return '';
      if (/^https?:\/\/|^mailto:/i.test(href)) return `[${text}](${href})`;
      return text;
    }
    if (tag === 'BR') return '\n';
    if (tag === 'HR') return '\n\n---\n\n';
    if (tag === 'BLOCKQUOTE') {
      const inner = childrenMd().trim();
      if (!inner) return '';
      return `\n\n${inner.split('\n').map((l) => `> ${l}`).join('\n')}\n\n`;
    }
    if (tag === 'UL' || tag === 'OL') {
      const ordered = tag === 'OL';
      const items = Array.from(node.children).filter((c) => c.tagName && c.tagName.toUpperCase() === 'LI');
      const lines = items.map((li, idx) => {
        const prefix = ordered ? `${idx + 1}. ` : '- ';
        const indent = '  '.repeat(depth);
        const inner = Array.from(li.childNodes).map((c) => nodeToMarkdown(c, depth + 1)).join('').trim().replace(/\n+/g, `\n${indent}  `);
        return `${indent}${prefix}${inner}`;
      });
      return `\n\n${lines.join('\n')}\n\n`;
    }
    if (tag === 'TABLE') {
      const rows = Array.from(node.querySelectorAll('tr')).map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((cell) =>
          cell.textContent.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()
        )
      ).filter((r) => r.length > 0);
      if (!rows.length) return '';
      const colCount = Math.max(...rows.map((r) => r.length));
      const padRow = (r) => Array.from({ length: colCount }, (_, i) => r[i] || '');
      const head = padRow(rows[0]);
      const sep = head.map(() => '---');
      const body = rows.slice(1).map(padRow);
      const mdRows = [
        `| ${head.join(' | ')} |`,
        `| ${sep.join(' | ')} |`,
        ...body.map((r) => `| ${r.join(' | ')} |`)
      ];
      return `\n\n${mdRows.join('\n')}\n\n`;
    }
    if (tag === 'P' || tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
      const inner = childrenMd().trim();
      return inner ? `\n\n${inner}\n\n` : '';
    }
    return childrenMd();
  }

  function cleanMarkdown(md) {
    return String(md || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function extractLatestAiMessage(doc) {
    const selectors = [
      '[data-message-author-role="assistant"] .markdown',
      '[data-message-author-role="assistant"]',
      '.font-claude-response',
      '.font-claude-message',
      '[data-testid="assistant-message"]',
      '.ds-markdown',
      'model-response .markdown',
      'message-content .markdown'
    ];
    for (const sel of selectors) {
      const nodes = doc.querySelectorAll(sel);
      if (nodes.length > 0) {
        const latest = nodes[nodes.length - 1];
        const md = cleanMarkdown(nodeToMarkdown(latest));
        if (md.length >= 4) return md;
      }
    }
    return '';
  }

  const api = {
    encodeBase64UrlUtf8,
    buildPaste2ImportUrl,
    nodeToMarkdown,
    cleanMarkdown,
    extractLatestAiMessage
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.Paste2Extractor = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
