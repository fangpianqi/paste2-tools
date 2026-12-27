import test from 'node:test';
import assert from 'node:assert/strict';
import '../markdown-extract.js';

const extractor = globalThis.Paste2Extractor;

test('buildPaste2ImportUrl creates valid client-only #import= URL', () => {
  const url = extractor.buildPaste2ImportUrl('Architecture Review', '# Overview\n\n- Step 1\n- Step 2', 'https://paste2.md');
  assert.ok(url.startsWith('https://paste2.md/#import='));
  const encoded = url.split('#import=')[1];
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const decoded = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
  assert.equal(decoded.title, 'Architecture Review');
  assert.equal(decoded.content, '# Overview\n\n- Step 1\n- Step 2');
});

test('nodeToMarkdown preserves headings, code fences, and inline code from DOM-like tree', () => {
  const fakeDom = {
    nodeType: 1,
    tagName: 'DIV',
    childNodes: [
      {
        nodeType: 1,
        tagName: 'H2',
        childNodes: [{ nodeType: 3, nodeValue: 'Summary' }]
      },
      {
        nodeType: 1,
        tagName: 'P',
        childNodes: [
          { nodeType: 3, nodeValue: 'Run ' },
          { nodeType: 1, tagName: 'CODE', textContent: 'paste2 README.md', childNodes: [] },
          { nodeType: 3, nodeValue: ' to publish.' }
        ]
      },
      {
        nodeType: 1,
        tagName: 'PRE',
        querySelector: () => ({
          className: 'language-mermaid',
          textContent: 'graph TD\n  A-->B\n'
        }),
        childNodes: []
      }
    ]
  };
  const md = extractor.cleanMarkdown(extractor.nodeToMarkdown(fakeDom));
  assert.equal(md, '## Summary\n\nRun `paste2 README.md` to publish.\n\n```mermaid\ngraph TD\n  A-->B\n```');
});
