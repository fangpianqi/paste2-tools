import { redactSecrets } from './redact.mjs';

export const PACKAGE_VERSION = '1.0.2';
export const DEFAULT_BASE_URL = 'https://paste2.md';
export const DEFAULT_SHORT_BASE_URL = 'https://p2.md';
const DEFAULT_UA = `paste2-mcp/${PACKAGE_VERSION} (+https://paste2.md/docs/cli-mcp-browser-extension)`;
const ALLOWED_EXPIRY_HOURS = new Set([1, 24, 168, 720]);

export function normalizeBaseUrl(baseUrl = DEFAULT_BASE_URL) {
  const raw = String(baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported base URL protocol: ${parsed.protocol}`);
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

export function resolveShortBaseUrl(baseUrl = DEFAULT_BASE_URL, shortBaseUrl = undefined) {
  if (shortBaseUrl !== undefined && shortBaseUrl !== null) {
    const trimmed = String(shortBaseUrl).trim();
    return trimmed ? normalizeBaseUrl(trimmed) : null;
  }
  try {
    const parsed = new URL(normalizeBaseUrl(baseUrl));
    if (parsed.origin === DEFAULT_BASE_URL && !parsed.pathname.replace(/\/+$/, '')) {
      return DEFAULT_SHORT_BASE_URL;
    }
  } catch (_err) {
    return null;
  }
  return null;
}

export function extractSlug(slugOrUrl) {
  const value = String(slugOrUrl || '').trim();
  if (!value) throw new Error('Paste slug or URL is required.');
  const pathMatch = /\/p\/([A-Za-z0-9_-]{4,64})(?:\/(?:raw|download))?(?:[?#].*)?$/.exec(value);
  if (pathMatch) return pathMatch[1];
  const shortMatch = /^https?:\/\/(?:www\.)?p2\.md\/([A-Za-z0-9_-]{4,64})(?:\/(?:raw|download))?(?:[?#].*)?$/i.exec(value);
  if (shortMatch) return shortMatch[1];
  if (/^[A-Za-z0-9_-]{4,64}$/.test(value)) return value;
  throw new Error(`Could not extract a valid paste2.md slug from: ${value}`);
}

export function buildImportUrl({ title = '', content = '', baseUrl = DEFAULT_BASE_URL } = {}) {
  const base = normalizeBaseUrl(baseUrl);
  const text = String(content || '');
  if (!text.trim()) throw new Error('Content is required to build an import URL.');
  const payload = JSON.stringify({
    title: String(title || '').trim().slice(0, 160),
    content: text
  });
  const encoded = Buffer.from(payload, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  if (encoded.length > 250000) {
    throw new Error('Content is too large for a browser URL fragment import (limit ~180 KB). Use direct upload instead.');
  }
  return `${base}/#import=${encoded}`;
}

export async function createPaste({
  content,
  title = '',
  expiresInHours = 24,
  burnAfterRead = false,
  password = '',
  redact = false,
  baseUrl = DEFAULT_BASE_URL,
  shortBaseUrl = undefined,
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch is unavailable. Node.js 18+ is required.');
  }
  let bodyContent = String(content ?? '');
  if (!bodyContent.trim()) {
    throw new Error('Paste content must not be empty.');
  }
  let redactedCount = 0;
  if (redact) {
    const res = redactSecrets(bodyContent);
    bodyContent = res.text;
    redactedCount = res.redactedCount;
  }

  const parsedHours = Number(expiresInHours ?? 24);
  if (!Number.isInteger(parsedHours) || parsedHours < 1 || parsedHours > 720) {
    throw new Error('expiresInHours must be an integer between 1 and 720 (standard options: 1, 24, 168, 720).');
  }

  const base = normalizeBaseUrl(baseUrl);
  const origin = new URL(base).origin;
  const form = new URLSearchParams();
  form.set('format', 'MARKDOWN');
  form.set('content', bodyContent);
  form.set('expiresInHours', String(parsedHours));
  if (title && String(title).trim()) {
    form.set('title', String(title).trim().slice(0, 160));
  }
  if (burnAfterRead) {
    form.set('burnAfterRead', 'true');
  }
  if (password && String(password).length > 0) {
    form.set('password', String(password));
  }

  const response = await fetchImpl(`${base}/pastes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
      'Origin': origin,
      'Referer': `${base}/`,
      'User-Agent': DEFAULT_UA
    },
    body: form.toString(),
    redirect: 'manual'
  });

  if (response.status === 429) {
    const retryAfter = response.headers.get('retry-after') || '60';
    throw new Error(`Rate limited by paste2.md (HTTP 429). Retry after ${retryAfter}s.`);
  }
  if (response.status === 413) {
    throw new Error('Paste content exceeds the 1 MB server size limit (HTTP 413).');
  }

  let slug = '';
  let deleteToken = '';

  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location') || '';
    const match = /\/p\/([A-Za-z0-9_-]+)\/created\/([A-Za-z0-9_-]+)/.exec(location);
    if (!match) {
      throw new Error(`Unexpected redirect location from paste2.md: ${location}`);
    }
    slug = match[1];
    deleteToken = match[2];
  } else if (response.ok) {
    const finalUrl = response.url || '';
    const urlMatch = /\/p\/([A-Za-z0-9_-]+)\/created\/([A-Za-z0-9_-]+)/.exec(finalUrl);
    if (urlMatch) {
      slug = urlMatch[1];
      deleteToken = urlMatch[2];
    } else {
      const html = await response.text();
      const shareMatch = /id="created-share-url"[^>]*value="[^"]*\/p\/([A-Za-z0-9_-]+)"/.exec(html);
      const delMatch = /id="created-delete-url"[^>]*value="[^"]*\/p\/[A-Za-z0-9_-]+\/delete\/([A-Za-z0-9_-]+)"/.exec(html);
      if (shareMatch && delMatch) {
        slug = shareMatch[1];
        deleteToken = delMatch[1];
      }
    }
  } else {
    const errText = await response.text().catch(() => '');
    if (errText.includes('cf-turnstile')) {
      throw new Error('paste2.md requested human verification (Turnstile) for this content. Use --open to publish in your browser.');
    }
    throw new Error(`paste2.md rejected the paste (HTTP ${response.status}).`);
  }

  if (!slug || !deleteToken) {
    throw new Error('Could not parse paste slug and delete token from paste2.md response.');
  }

  const shortBase = resolveShortBaseUrl(base, shortBaseUrl);
  return {
    slug,
    url: `${base}/p/${slug}`,
    ...(shortBase ? { shortUrl: `${shortBase}/${slug}` } : {}),
    rawUrl: `${base}/p/${slug}/raw`,
    downloadUrl: `${base}/p/${slug}/download`,
    deleteUrl: `${base}/p/${slug}/delete/${deleteToken}`,
    expiresInHours: parsedHours,
    standardExpiry: ALLOWED_EXPIRY_HOURS.has(parsedHours),
    burnAfterRead: Boolean(burnAfterRead),
    passwordProtected: Boolean(password),
    redactedCount
  };
}

export async function readPaste(slugOrUrl, {
  baseUrl = DEFAULT_BASE_URL,
  shortBaseUrl = undefined,
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch is unavailable. Node.js 18+ is required.');
  }
  const slug = extractSlug(slugOrUrl);
  const base = normalizeBaseUrl(baseUrl);
  const shortBase = resolveShortBaseUrl(base, shortBaseUrl);
  const rawUrl = `${base}/p/${slug}/raw`;
  const response = await fetchImpl(rawUrl, {
    method: 'GET',
    headers: { 'User-Agent': DEFAULT_UA }
  });
  if (response.status === 404 || response.status === 410) {
    throw new Error(`Paste ${slug} was not found or has expired (HTTP ${response.status}).`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(`Paste ${slug} is password-protected and cannot be read anonymously via /raw (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    throw new Error(`Failed to read paste ${slug} (HTTP ${response.status}).`);
  }
  const content = await response.text();
  return {
    slug,
    url: `${base}/p/${slug}`,
    ...(shortBase ? { shortUrl: `${shortBase}/${slug}` } : {}),
    rawUrl,
    content
  };
}

export async function deletePaste(deleteUrl, {
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch is unavailable. Node.js 18+ is required.');
  }
  const base = normalizeBaseUrl(baseUrl);
  const expected = new URL(base);
  const expectedPathPrefix = expected.pathname.replace(/\/+$/, '');
  const raw = String(deleteUrl || '').trim();
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported delete URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Invalid deleteUrl: embedded credentials, query parameters, and fragments are not allowed.');
  }
  if (parsed.origin !== expected.origin) {
    throw new Error(`Refusing to send delete request to unexpected origin ${parsed.origin} (expected ${expected.origin}).`);
  }
  if (expectedPathPrefix && !parsed.pathname.startsWith(`${expectedPathPrefix}/`)) {
    throw new Error(`Invalid deleteUrl: path must stay under ${expectedPathPrefix}.`);
  }
  const relativePath = expectedPathPrefix ? parsed.pathname.slice(expectedPathPrefix.length) : parsed.pathname;
  const match = /^\/p\/([A-Za-z0-9_-]+)\/delete\/([A-Za-z0-9_-]+)$/.exec(relativePath);
  if (!match) {
    throw new Error(`Invalid deleteUrl. Expected format: ${base}/p/<slug>/delete/<token>`);
  }
  const response = await fetchImpl(parsed.toString(), {
    method: 'POST',
    headers: {
      'Origin': expected.origin,
      'Referer': parsed.toString(),
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': DEFAULT_UA
    },
    body: '',
    redirect: 'manual'
  });
  if (response.status === 404 || response.status === 410) {
    return { deleted: false, status: response.status, slug: match[1], message: 'Paste already deleted or expired.' };
  }
  if (response.status >= 200 && response.status < 400) {
    return { deleted: true, status: response.status, slug: match[1] };
  }
  throw new Error(`Failed to delete paste ${match[1]} (HTTP ${response.status}).`);
}
