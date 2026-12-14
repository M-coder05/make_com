/**
 * Hasi-style User Details Form — lightweight Node.js backend.
 *
 * Serves the static site (index.html / styles.css / app.js) and exposes:
 *   POST /api/submit  -> validates the form, forwards it to Make.com.
 *
 * Uses only built-in Node.js modules. Requires Node 20.6+ so that the
 * webhook secret can be loaded with `node --env-file=.env server.js`.
 * The webhook URL is never sent to the browser.
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

// --------------------------------------------------
// Configuration
// --------------------------------------------------
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const ROOT_DIR = __dirname;

const MAKE_WEBHOOK_URL = (process.env.MAKE_WEBHOOK_URL || '').trim();

const MAX_BODY_BYTES = 16 * 1024; // 16 KB is plenty for 4 short fields
const WEBHOOK_TIMEOUT_MS = 10_000;
const DUPLICATE_WINDOW_MS = 2 * 60 * 1000; // 2 minutes
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQUESTS = 10;

const ALLOWED_STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/styles.css', { file: 'styles.css', type: 'text/css; charset=utf-8' }],
  ['/app.js', { file: 'app.js', type: 'text/javascript; charset=utf-8' }],
]);

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cache-Control': 'no-store',
};

// --------------------------------------------------
// Helpers
// --------------------------------------------------
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...BASE_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, status, message, extra = {}) {
  sendJson(res, status, { ok: false, error: { message, ...extra } });
}

function serveStatic(res, entry) {
  const filePath = path.join(ROOT_DIR, entry.file);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      sendError(res, 500, 'Could not load the page.');
      return;
    }
    res.writeHead(200, {
      ...BASE_HEADERS,
      'Content-Type': entry.type,
      'Content-Length': data.length,
    });
    res.end(data);
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const declaredLength = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      reject(Object.assign(new Error('Payload too large.'), { status: 413, tooLarge: true }));
      return;
    }

    let received = 0;
    const chunks = [];
    let tooLarge = false;

    req.on('data', (chunk) => {
      if (tooLarge) return;
      received += chunk.length;
      if (received > MAX_BODY_BYTES) {
        tooLarge = true;
        reject(Object.assign(new Error('Payload too large.'), { status: 413, tooLarge: true }));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        reject(Object.assign(new Error('Request body is empty.'), { status: 400 }));
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }));
      }
    });

    req.on('error', () => {
      if (tooLarge) return;
      reject(Object.assign(new Error('Could not read the request.'), { status: 400 }));
    });
  });
}

function isWebhookConfigured() {
  if (!MAKE_WEBHOOK_URL) return { ok: false, reason: 'missing' };
  try {
    const parsed = new URL(MAKE_WEBHOOK_URL);
    if (parsed.protocol !== 'https:') return { ok: false, reason: 'protocol' };
    if (!parsed.hostname.endsWith('make.com')) return { ok: false, reason: 'host' };
    return { ok: true };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

// --------------------------------------------------
// Validation (mirrors the browser rules)
// --------------------------------------------------
const EMAIL_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

function toText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeIndianMobile(value) {
  const raw = toText(value);
  const compact = raw.replace(/[\s-]/g, '');
  let national = compact;
  if (compact.startsWith('+91')) national = compact.slice(3);
  else if (compact.length === 12 && compact.startsWith('91')) national = compact.slice(2);
  return { raw, national };
}

function validateImageUrl(value) {
  const raw = toText(value);
  if (!raw) return { valid: false, message: 'Image URL is required.' };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { valid: false, message: 'Enter a valid image URL (e.g. https://example.com/photo.jpg).' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, message: 'Image URL must start with http:// or https://.' };
  }
  if (!parsed.hostname || !parsed.hostname.includes('.')) {
    return { valid: false, message: 'Enter a valid image URL with a domain name.' };
  }
  const pathname = parsed.pathname.toLowerCase();
  if (/\.([a-z0-9]{2,5})$/i.test(pathname)) {
    if (!/\.(jpg|jpeg|png|gif|webp|avif|bmp|svg)$/i.test(pathname)) {
      return { valid: false, message: 'Use an image URL ending in .jpg, .png, .gif, .webp, .avif, or .svg.' };
    }
  }
  return { valid: true, value: parsed.href };
}

function validateSubmission(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const name = toText(raw.name);
  const email = toText(raw.email).toLowerCase();
  const { raw: contactRaw, national } = normalizeIndianMobile(raw.contact);
  const image = validateImageUrl(raw.image_url);

  const errors = {};

  if (!name) errors.name = 'Name is required.';
  else if (name.length < 2) errors.name = 'Name must be at least 2 characters.';
  else if (name.length > 100) errors.name = 'Name must be under 100 characters.';

  if (!email) errors.email = 'Email ID is required.';
  else if (email.length > 254) errors.email = 'Email ID is too long.';
  else if (!EMAIL_PATTERN.test(email)) errors.email = 'Enter a valid email address.';

  if (!contactRaw) errors.contact = 'Contact number is required.';
  else if (!/^\+?\d+(?:[ -]\d+)*$/.test(contactRaw) || !/^[6-9]\d{9}$/.test(national)) {
    errors.contact = 'Enter a valid 10-digit Indian mobile number (starting 6-9).';
  }

  if (!image.valid) errors.image_url = image.message;

  return {
    errors,
    data: {
      name,
      email,
      contact: national,
      image_url: image.valid ? image.value : toText(raw.image_url),
    },
  };
}

// --------------------------------------------------
// Abuse guards (best-effort, in-memory)
// --------------------------------------------------
const recentSubmissions = new Map(); // "email|contact" -> timestamp
const rateBuckets = new Map(); // ip -> { count, resetAt }

function clientIp(req) {
  return req.socket.remoteAddress || 'unknown';
}

function isRateLimited(ip) {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  bucket.count += 1;
  return bucket.count > RATE_MAX_REQUESTS;
}

function isDuplicate(data) {
  const now = Date.now();
  for (const [key, timestamp] of recentSubmissions) {
    if (now - timestamp > DUPLICATE_WINDOW_MS) recentSubmissions.delete(key);
  }
  const key = `${data.email}|${data.contact}`;
  const lastSeen = recentSubmissions.get(key);
  return Boolean(lastSeen && now - lastSeen < DUPLICATE_WINDOW_MS);
}

function markSubmitted(data) {
  const key = `${data.email}|${data.contact}`;
  recentSubmissions.set(key, Date.now());

  // Keep the map bounded.
  if (recentSubmissions.size > 500) {
    const oldest = [...recentSubmissions.entries()].sort((a, b) => a[1] - b[1])[0];
    if (oldest) recentSubmissions.delete(oldest[0]);
  }
}

// --------------------------------------------------
// Webhook forwarding
// --------------------------------------------------
async function forwardToMake(payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);

  try {
    const upstream = await fetch(MAKE_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!upstream.ok) {
      const text = await upstream.text().catch(() => '');
      console.error('[make] webhook responded with', upstream.status, text.slice(0, 300));
      return { ok: false, status: 502, message: 'We could not submit your details right now. Please try again.' };
    }

    await upstream.text().catch(() => '');
    return { ok: true };
  } catch (err) {
    const aborted = err && typeof err === 'object' && err.name === 'AbortError';
    console.error('[make] webhook error:', aborted ? 'timeout' : err.message);
    return {
      ok: false,
      status: 502,
      message: aborted
        ? 'The submission took too long. Please try again.'
        : 'We could not submit your details right now. Please try again.',
    };
  } finally {
    clearTimeout(timer);
  }
}

// --------------------------------------------------
// API handler
// --------------------------------------------------
async function handleSubmit(req, res) {
  if (isRateLimited(clientIp(req))) {
    sendError(res, 429, 'Too many submissions. Please wait a minute and try again.');
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendError(res, err.status || 400, err.message || 'Could not read the request.');
    return;
  }

  const { errors, data } = validateSubmission(body);
  if (Object.keys(errors).length > 0) {
    sendError(res, 400, 'Please check the highlighted fields.', { fields: errors });
    return;
  }

  if (!isWebhookConfigured().ok) {
    console.error('[config] MAKE_WEBHOOK_URL is missing or invalid.');
    sendError(res, 500, 'Submission service is not configured. Please contact the site owner.');
    return;
  }

  if (isDuplicate(data)) {
    sendError(res, 409, 'These details were already submitted recently. Please wait a moment.');
    return;
  }

  const result = await forwardToMake({
    name: data.name,
    email: data.email,
    contact: data.contact,
    image_url: data.image_url,
  });

  if (!result.ok) {
    sendError(res, result.status, result.message);
    return;
  }

  markSubmitted(data);

  sendJson(res, 200, {
    ok: true,
    message: 'Details submitted successfully.',
    entry: {
      name: data.name,
      email: data.email,
      contact: data.contact,
      image_url: data.image_url,
    },
  });
}

// --------------------------------------------------
// Server
// --------------------------------------------------
function createServer() {
  return http.createServer((req, res) => {
    let pathname;
    try {
      pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
    } catch {
      sendError(res, 400, 'Bad request.');
      return;
    }

    if (pathname === '/api/submit') {
      // Allow POST only. CORS is intentionally not enabled: the frontend
      // is served from this same origin.
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        sendError(res, 405, 'Method not allowed.');
        return;
      }
      handleSubmit(req, res).catch((err) => {
        console.error('[api] unexpected error:', err);
        sendError(res, 500, 'Something went wrong. Please try again.');
      });
      return;
    }

    if (pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        webhookConfigured: isWebhookConfigured().ok,
      });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'Method not allowed.');
      return;
    }

    const staticEntry = ALLOWED_STATIC_FILES.get(pathname);
    if (staticEntry) {
      serveStatic(res, staticEntry);
      return;
    }

    sendError(res, 404, 'Page not found.');
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`\n  User Details Form running at http://${HOST}:${PORT}`);
    console.log(`  Make.com webhook configured: ${isWebhookConfigured().ok ? 'yes' : 'NO (check .env)'}\n`);
  });
}

module.exports = { createServer, validateSubmission };
