import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createMockApiHandler } from './mockApi.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');
const distDir = path.join(webRoot, 'dist');
const repoPropsPath = path.resolve(webRoot, '../src/main/resources/application.properties');

function readPropertiesFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

const fileProps = readPropertiesFile(repoPropsPath);
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const API_BASE_URL = (process.env.ALPHA_API_BASE_URL || fileProps['api.base.url'] || 'http://127.0.0.1:8080').replace(/\/$/, '');
const API_TOKEN = process.env.ALPHA_API_TOKEN || fileProps['api.token'] || 'alpha-local-development';
const Z_LIVE_ENABLED = (process.env.ALPHA_Z_LIVE_ENABLED ?? fileProps['z.live.enabled'] ?? 'false').toLowerCase() === 'true';
const APP_VERSION = process.env.ALPHA_VERSION || fileProps['VERSION'] || '2.0.30-web';
const MOCK_MODE = process.env.ALPHA_MOCK_API === '1' || process.env.ALPHA_MOCK_API === 'true';

// mTLS + Passkey policy configuration
const MTLS_REQUIRED_FOR_PASSWORD =
  (process.env.ALPHA_MTLS_REQUIRED_FOR_PASSWORD ?? (MOCK_MODE ? 'false' : 'true')).toLowerCase() !== 'false';
const MTLS_SHARED_SECRET = process.env.ALPHA_MTLS_SHARED_SECRET || '';
const MTLS_DEVICE_HEADER = (process.env.ALPHA_MTLS_DEVICE_HEADER || 'x-alpha-shop-device').toLowerCase();
const WEBAUTHN_RP_ID = (process.env.ALPHA_WEBAUTHN_RP_ID || '').trim();
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SHOP_IDLE_TIMEOUT_MS = Number(process.env.ALPHA_SHOP_IDLE_TIMEOUT_MS || 15 * 60 * 1000);

const mockHandler = MOCK_MODE ? createMockApiHandler() : null;

// Server-side HttpOnly session cache: cookieToken -> { userId, alphaSession, isShopDevice, shopDeviceLabel, expiresAt }
const sessions = new Map();
// Track users currently completing a null-password initial setup (shop PC only)
const pendingPasswordSetupUsers = new Map();
// Simple sliding-window login failure tracker: key -> number[] timestamps
const loginFailures = new Map();
const LOGIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_RATE_MAX_FAILURES = 10;

function timingSafeEquals(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const rawVal = part.slice(eq + 1).trim();
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function isHttpsRequest(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return forwarded === 'https' || Boolean(req.socket?.encrypted);
}

function getClientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || req.socket?.remoteAddress || 'unknown';
}

function resolveRequestOrigin(req) {
  const proto = isHttpsRequest(req) ? 'https' : 'http';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
  const computed = `${proto}://${host}`;
  const headerOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (headerOrigin) {
    try {
      const parsed = new URL(headerOrigin);
      if (parsed.host.toLowerCase() === host.toLowerCase()) {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // ignore invalid Origin header
    }
  }
  return computed;
}

function resolveRpIdForOrigin(origin) {
  if (!WEBAUTHN_RP_ID) return null;
  try {
    const host = new URL(origin).hostname.toLowerCase();
    const rp = WEBAUTHN_RP_ID.toLowerCase();
    if (host === rp || host.endsWith(`.${rp}`)) return rp;
  } catch {
    // ignore
  }
  return null;
}

function extractMtlsDeviceLabel(rawSubject) {
  const value = String(rawSubject || '').trim();
  if (!value) return null;
  const cnMatch = value.match(/(?:^|[,/]\s*)CN=([^,/]+)/i);
  return cnMatch ? cnMatch[1].trim() : value;
}

function hasValidMtlsHeader(req) {
  const verified = String(req.headers['x-alpha-mtls-verified'] || '').trim().toLowerCase();
  const rawDevice = req.headers[MTLS_DEVICE_HEADER];
  if (verified !== 'true' || !rawDevice) return null;
  if (MTLS_SHARED_SECRET) {
    const presentedSecret = String(req.headers['x-alpha-proxy-secret'] || '');
    if (!timingSafeEquals(presentedSecret, MTLS_SHARED_SECRET)) {
      return null;
    }
  }
  return extractMtlsDeviceLabel(rawDevice);
}

async function resolveShopContext(req) {
  if (MOCK_MODE) {
    return {
      isShopDevice: true,
      allowPasswordLogin: true,
      shopAuthMethod: 'mock',
      shopDeviceLabel: 'Mock Shop PC',
      fallbackExpiresAt: null,
    };
  }

  const mtlsLabel = hasValidMtlsHeader(req);
  if (mtlsLabel) {
    return {
      isShopDevice: true,
      allowPasswordLogin: true,
      shopAuthMethod: 'mtls',
      shopDeviceLabel: mtlsLabel,
      fallbackExpiresAt: null,
    };
  }

  const cookies = parseCookies(req.headers.cookie);
  const fallbackToken = cookies.alpha_shop_fallback;
  if (fallbackToken) {
    try {
      const res = await callAlphaApi('POST', '/web-auth/shop-fallbacks/validate', {
        body: JSON.stringify({ token: fallbackToken }),
        contentType: 'application/json',
      });
      if (res.status === 200) {
        const parsed = JSON.parse(res.body.toString('utf8'));
        if (parsed && parsed.valid) {
          return {
            isShopDevice: true,
            allowPasswordLogin: true,
            shopAuthMethod: 'fallback',
            shopDeviceLabel: parsed.label || 'Temporary Shop Fallback',
            fallbackExpiresAt: parsed.expiresAt || null,
          };
        }
      }
    } catch {
      // Fallback validation failed; fail closed to Passkey-only
    }
  }

  if (!MTLS_REQUIRED_FOR_PASSWORD) {
    return {
      isShopDevice: false,
      allowPasswordLogin: true,
      shopAuthMethod: null,
      shopDeviceLabel: null,
      fallbackExpiresAt: null,
    };
  }

  return {
    isShopDevice: false,
    allowPasswordLogin: false,
    shopAuthMethod: null,
    shopDeviceLabel: null,
    fallbackExpiresAt: null,
  };
}

function buildSessionCookieHeader(cookieToken, req, isShopDevice) {
  const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
  // Shop computers get browser-session cookies (no Max-Age); remote passkey devices persist 24h
  const maxAgeAttr = isShopDevice ? '' : `; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
  return `alpha_web_session=${encodeURIComponent(cookieToken)}; HttpOnly; SameSite=Lax; Path=/${maxAgeAttr}${secureAttr}`;
}

function buildClearSessionCookieHeader(req) {
  const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
  return `alpha_web_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureAttr}`;
}

function buildFallbackCookieHeader(token, expiresAtIso, req) {
  const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
  let maxAgeSec = 24 * 60 * 60;
  if (expiresAtIso) {
    const remainingMs = Date.parse(expiresAtIso) - Date.now();
    if (Number.isFinite(remainingMs) && remainingMs > 0) {
      maxAgeSec = Math.ceil(remainingMs / 1000);
    }
  }
  return `alpha_shop_fallback=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${secureAttr}`;
}

function buildClearFallbackCookieHeader(req) {
  const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
  return `alpha_shop_fallback=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureAttr}`;
}

function createSessionCookie(userId, alphaSession, req, shopCtx) {
  const cookieToken = !MOCK_MODE && alphaSession ? alphaSession : crypto.randomBytes(24).toString('hex');
  sessions.set(cookieToken, {
    userId,
    alphaSession: alphaSession || null,
    isShopDevice: Boolean(shopCtx?.isShopDevice),
    shopDeviceLabel: shopCtx?.shopDeviceLabel || null,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return buildSessionCookieHeader(cookieToken, req, Boolean(shopCtx?.isShopDevice));
}

async function resolveSession(req) {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies.alpha_web_session;
  if (!sid) return null;

  const cached = sessions.get(sid);
  if (cached) {
    if (cached.expiresAt < Date.now()) {
      sessions.delete(sid);
    } else {
      return { sid, ...cached };
    }
  }

  // Re-hydrate from Alpha-API MySQL alpha_user_sessions after a BFF restart
  if (!MOCK_MODE) {
    try {
      const meRes = await callAlphaApi('GET', '/web-auth/session/me', { alphaSession: sid });
      if (meRes.status === 200) {
        const parsed = JSON.parse(meRes.body.toString('utf8'));
        if (parsed?.user?.userID) {
          const entry = {
            userId: parsed.user.userID,
            alphaSession: sid,
            isShopDevice: false,
            shopDeviceLabel: null,
            expiresAt: Date.now() + SESSION_TTL_MS,
          };
          sessions.set(sid, entry);
          return { sid, ...entry };
        }
      }
    } catch {
      // ignore hydration failure
    }
  }

  return null;
}

function evictSessionsForUser(userId) {
  for (const [key, val] of sessions.entries()) {
    if (val.userId === userId) sessions.delete(key);
  }
}

function checkLoginRateLimit(clientIp, username) {
  const key = `${clientIp}:${String(username || '').toLowerCase()}`;
  const now = Date.now();
  const entries = (loginFailures.get(key) || []).filter((ts) => now - ts < LOGIN_RATE_WINDOW_MS);
  loginFailures.set(key, entries);
  return entries.length < LOGIN_RATE_MAX_FAILURES;
}

function recordLoginFailure(clientIp, username) {
  const key = `${clientIp}:${String(username || '').toLowerCase()}`;
  const now = Date.now();
  const entries = (loginFailures.get(key) || []).filter((ts) => now - ts < LOGIN_RATE_WINDOW_MS);
  entries.push(now);
  loginFailures.set(key, entries);
}

function clearLoginFailures(clientIp, username) {
  loginFailures.delete(`${clientIp}:${String(username || '').toLowerCase()}`);
}

function isPasswordPreAuthRoute(method, apiPath) {
  if (method === 'POST' && /^\/users\/[^/]+\/verify-password$/.test(apiPath)) return true;
  if (method === 'GET' && /^\/users\/by-username\/[^/]+$/.test(apiPath)) return true;
  if (method === 'PUT' && /^\/users\/(\d+)\/password$/.test(apiPath)) {
    const uid = Number(apiPath.match(/^\/users\/(\d+)\/password$/)?.[1]);
    const exp = pendingPasswordSetupUsers.get(uid);
    return Boolean(exp && exp > Date.now());
  }
  return false;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...extraHeaders });
  res.end(JSON.stringify(payload));
}

function captureResponse(handler) {
  return new Promise((resolve, reject) => {
    let statusCode = 200;
    let headersObj = {};
    const chunks = [];
    const fakeRes = {
      writeHead(code, hdrs = {}) {
        statusCode = code;
        headersObj = { ...hdrs };
      },
      end(chunk) {
        if (chunk !== undefined && chunk !== null) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
        }
        resolve({ status: statusCode, headers: headersObj, body: Buffer.concat(chunks) });
      },
    };
    Promise.resolve(handler(fakeRes)).catch(reject);
  });
}

async function callAlphaApi(method, apiPathWithSearch, { body, contentType, alphaSession, accept } = {}) {
  const targetUrl = `${API_BASE_URL}${apiPathWithSearch}`;
  const headers = {
    Authorization: `Bearer ${API_TOKEN}`,
  };
  if (contentType) headers['Content-Type'] = contentType;
  if (alphaSession) headers['X-Alpha-Session'] = String(alphaSession);
  if (accept) headers['Accept'] = accept;

  const upstream = await fetch(targetUrl, {
    method,
    headers,
    body: body !== undefined && body !== null && body.length > 0 ? body : undefined,
  });

  const outHeaders = {};
  for (const h of ['content-type', 'x-alpha-session', 'content-disposition']) {
    const v = upstream.headers.get(h);
    if (v) outHeaders[h] = v;
  }
  const buf = Buffer.from(await upstream.arrayBuffer());
  return { status: upstream.status, headers: outHeaders, body: buf };
}

async function forwardApiCall(req, apiPath, search, query, bodyBuf, session) {
  if (MOCK_MODE && mockHandler) {
    return captureResponse((fakeRes) =>
      mockHandler(req.method || 'GET', apiPath, query, bodyBuf, req.headers, fakeRes)
    );
  }
  return callAlphaApi(req.method || 'GET', `${apiPath}${search}`, {
    body: bodyBuf,
    contentType: req.headers['content-type'],
    alphaSession: req.headers['x-alpha-session'] || session?.alphaSession,
    accept: req.headers['accept'],
  });
}

function serveStatic(req, res, pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }

  const safePath = path.normalize(decodedPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(distDir, safePath === '/' ? 'index.html' : safePath);

  if (!filePath.startsWith(distDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(distDir, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Web UI has not been built yet. Run "npm run build" in web/.');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const relPath = path.relative(distDir, filePath).replace(/\\/g, '/');
  const headers = { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' };
  if (relPath === 'sw.js' || relPath === 'manifest.webmanifest' || relPath === 'index.html') {
    headers['Cache-Control'] = 'no-cache';
  } else if (relPath.startsWith('assets/')) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  } else if (relPath.startsWith('icons/') || relPath.startsWith('images/') || relPath.startsWith('fonts/')) {
    headers['Cache-Control'] = 'public, max-age=86400';
  }
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}

async function handleWebAuthRoutes(req, res, pathname, urlObj, method, shopCtx) {
  if (MOCK_MODE) {
    if (pathname === '/api/auth/me' && method === 'GET') {
      sendJson(res, 401, { error: 'Not authenticated' });
      return true;
    }
    return false;
  }

  // ---- Session hydration on page load ----
  if (pathname === '/api/auth/me' && method === 'GET') {
    const session = await resolveSession(req);
    if (!session || !session.alphaSession) {
      sendJson(res, 401, { error: 'Not authenticated' });
      return true;
    }
    const result = await callAlphaApi('GET', '/web-auth/session/me', {
      alphaSession: session.alphaSession,
    });
    if (result.status !== 200) {
      sessions.delete(session.sid);
      res.writeHead(401, {
        'Content-Type': 'application/json',
        'Set-Cookie': buildClearSessionCookieHeader(req),
      });
      res.end(JSON.stringify({ error: 'Session expired' }));
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(result.body);
    return true;
  }

  // ---- Passkey Login Options (Pre-auth, allowed from ANY device) ----
  if (pathname === '/api/auth/passkey/login/options' && method === 'POST') {
    const bodyBuf = await readBody(req);
    let parsed = {};
    try {
      if (bodyBuf.length > 0) parsed = JSON.parse(bodyBuf.toString('utf8'));
    } catch {
      sendJson(res, 400, { message: 'Invalid JSON body' });
      return true;
    }
    const origin = resolveRequestOrigin(req);
    const payload = {
      username: typeof parsed.username === 'string' ? parsed.username.trim() : null,
      origin,
      rpId: resolveRpIdForOrigin(origin),
    };
    const result = await callAlphaApi('POST', '/web-auth/passkeys/login/options', {
      body: JSON.stringify(payload),
      contentType: 'application/json',
    });
    res.writeHead(result.status, { 'Content-Type': result.headers['content-type'] || 'application/json' });
    res.end(result.body);
    return true;
  }

  // ---- Passkey Login Verify (Pre-auth, issues HttpOnly cookie + X-Alpha-Session) ----
  if (pathname === '/api/auth/passkey/login/verify' && method === 'POST') {
    const bodyBuf = await readBody(req);
    const result = await callAlphaApi('POST', '/web-auth/passkeys/login/verify', {
      body: bodyBuf,
      contentType: 'application/json',
    });
    const outHeaders = { 'Content-Type': result.headers['content-type'] || 'application/json' };
    if (result.status === 200) {
      try {
        const user = JSON.parse(result.body.toString('utf8'));
        const alphaSess = result.headers['x-alpha-session'] || null;
        if (user && typeof user.userID === 'number' && alphaSess) {
          outHeaders['Set-Cookie'] = createSessionCookie(user.userID, alphaSess, req, shopCtx);
        }
      } catch {
        // ignore parse errors
      }
    }
    res.writeHead(result.status, outHeaders);
    res.end(result.body);
    return true;
  }

  // ---- One-Time Invite Preview (Pre-auth) ----
  if (pathname === '/api/auth/invites/preview' && method === 'GET') {
    const token = urlObj.searchParams.get('token') || '';
    const result = await callAlphaApi('GET', `/web-auth/invites/preview?token=${encodeURIComponent(token)}`);
    res.writeHead(result.status, { 'Content-Type': result.headers['content-type'] || 'application/json' });
    res.end(result.body);
    return true;
  }

  // ---- Passkey Register Options (Pre-auth with inviteToken OR authenticated self-service) ----
  if (pathname === '/api/auth/passkey/register/options' && method === 'POST') {
    const bodyBuf = await readBody(req);
    let parsed = {};
    try {
      if (bodyBuf.length > 0) parsed = JSON.parse(bodyBuf.toString('utf8'));
    } catch {
      sendJson(res, 400, { message: 'Invalid JSON body' });
      return true;
    }
    const session = await resolveSession(req);
    if (!parsed.inviteToken && !session) {
      sendJson(res, 401, { message: 'Sign in or provide a valid Passkey invite link.' });
      return true;
    }
    const origin = resolveRequestOrigin(req);
    const payload = {
      inviteToken: typeof parsed.inviteToken === 'string' ? parsed.inviteToken.trim() : null,
      deviceName: typeof parsed.deviceName === 'string' ? parsed.deviceName.trim() : null,
      origin,
      rpId: resolveRpIdForOrigin(origin),
    };
    const result = await callAlphaApi('POST', '/web-auth/passkeys/register/options', {
      body: JSON.stringify(payload),
      contentType: 'application/json',
      alphaSession: session?.alphaSession || null,
    });
    res.writeHead(result.status, { 'Content-Type': result.headers['content-type'] || 'application/json' });
    res.end(result.body);
    return true;
  }

  // ---- Passkey Register Verify (Pre-auth with inviteToken OR authenticated self-service) ----
  if (pathname === '/api/auth/passkey/register/verify' && method === 'POST') {
    const bodyBuf = await readBody(req);
    let parsed = {};
    try {
      if (bodyBuf.length > 0) parsed = JSON.parse(bodyBuf.toString('utf8'));
    } catch {
      sendJson(res, 400, { message: 'Invalid JSON body' });
      return true;
    }
    const session = await resolveSession(req);
    if (!parsed.inviteToken && !session) {
      sendJson(res, 401, { message: 'Sign in or provide a valid Passkey invite link.' });
      return true;
    }
    const result = await callAlphaApi('POST', '/web-auth/passkeys/register/verify', {
      body: bodyBuf,
      contentType: 'application/json',
      alphaSession: session?.alphaSession || null,
    });
    const outHeaders = { 'Content-Type': result.headers['content-type'] || 'application/json' };
    if (result.status === 200) {
      const alphaSess = result.headers['x-alpha-session'] || null;
      if (alphaSess) {
        try {
          const data = JSON.parse(result.body.toString('utf8'));
          if (data?.user?.userID) {
            outHeaders['Set-Cookie'] = createSessionCookie(data.user.userID, alphaSess, req, shopCtx);
          }
        } catch {
          // ignore
        }
      }
    }
    res.writeHead(result.status, outHeaders);
    res.end(result.body);
    return true;
  }

  // ---- Remote-Triage Shop Fallback Redeem (Pre-auth, sets HttpOnly fallback cookie) ----
  if (pathname === '/api/auth/shop-fallback/redeem' && method === 'POST') {
    const bodyBuf = await readBody(req);
    let parsed = {};
    try {
      if (bodyBuf.length > 0) parsed = JSON.parse(bodyBuf.toString('utf8'));
    } catch {
      sendJson(res, 400, { message: 'Invalid JSON body' });
      return true;
    }
    const token = typeof parsed.token === 'string' ? parsed.token.trim() : '';
    if (!token) {
      sendJson(res, 400, { message: 'Missing fallback token' });
      return true;
    }
    const result = await callAlphaApi('POST', '/web-auth/shop-fallbacks/validate', {
      body: JSON.stringify({ token }),
      contentType: 'application/json',
    });
    if (result.status !== 200) {
      sendJson(res, 403, { message: 'Shop fallback link is invalid or expired.' });
      return true;
    }
    const data = JSON.parse(result.body.toString('utf8'));
    if (!data?.valid) {
      sendJson(res, 403, { message: 'Shop fallback link is invalid, revoked, or expired.' });
      return true;
    }
    sendJson(
      res,
      200,
      { valid: true, label: data.label, expiresAt: data.expiresAt },
      { 'Set-Cookie': buildFallbackCookieHeader(token, data.expiresAt, req) }
    );
    return true;
  }

  if (pathname === '/api/auth/shop-fallback/clear' && method === 'POST') {
    sendJson(res, 200, { cleared: true }, { 'Set-Cookie': buildClearFallbackCookieHeader(req) });
    return true;
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const { pathname, search } = urlObj;
  const method = req.method || 'GET';

  if (pathname === '/api/client-config') {
    const shopCtx = await resolveShopContext(req);
    sendJson(res, 200, {
      zLiveEnabled: MOCK_MODE ? true : Z_LIVE_ENABLED,
      version: APP_VERSION,
      mockMode: MOCK_MODE,
      isShopDevice: shopCtx.isShopDevice,
      allowPasswordLogin: shopCtx.allowPasswordLogin,
      shopAuthMethod: shopCtx.shopAuthMethod,
      shopDeviceLabel: shopCtx.shopDeviceLabel,
      fallbackExpiresAt: shopCtx.fallbackExpiresAt,
      passkeyEnabled: !MOCK_MODE,
      shopIdleTimeoutMs: shopCtx.isShopDevice && !MOCK_MODE ? SHOP_IDLE_TIMEOUT_MS : 0,
    });
    return;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const existing = await resolveSession(req);
    if (existing) {
      sessions.delete(existing.sid);
      if (!MOCK_MODE && existing.alphaSession) {
        callAlphaApi('POST', '/web-auth/session/logout', { alphaSession: existing.alphaSession }).catch(() => {});
      }
    }
    res.writeHead(200, {
      'Set-Cookie': buildClearSessionCookieHeader(req),
    });
    res.end();
    return;
  }

  if (pathname.startsWith('/api/auth/')) {
    try {
      const shopCtx = await resolveShopContext(req);
      const handled = await handleWebAuthRoutes(req, res, pathname, urlObj, method, shopCtx);
      if (handled) return;
    } catch (err) {
      sendJson(res, 502, {
        error: 'Alpha API unreachable',
        message: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  if (pathname.startsWith('/api/')) {
    const apiPath = pathname.slice(4);
    const session = await resolveSession(req);
    const isPasswordPreAuth = isPasswordPreAuthRoute(method, apiPath);

    if (!session && !isPasswordPreAuth) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }

    let shopCtx = null;
    if (!session && isPasswordPreAuth) {
      shopCtx = await resolveShopContext(req);
      if (!shopCtx.allowPasswordLogin) {
        sendJson(res, 403, {
          error: 'Passkey required',
          message:
            'Direct password sign-in is only enabled on mTLS-authorized shop computers. Please sign in with a Passkey.',
        });
        return;
      }

      // Check per-user require_passkey_always policy and rate limit for password login attempts
      const verifyMatch = apiPath.match(/^\/users\/([^/]+)\/verify-password$/);
      const lookupMatch = apiPath.match(/^\/users\/by-username\/([^/]+)$/);
      const targetUsername = verifyMatch
        ? decodeURIComponent(verifyMatch[1])
        : lookupMatch
          ? decodeURIComponent(lookupMatch[1])
          : null;

      if (verifyMatch && !checkLoginRateLimit(getClientIp(req), targetUsername)) {
        sendJson(res, 429, {
          error: 'Too many login attempts',
          message: 'Too many failed password attempts. Please wait 15 minutes before trying again.',
        });
        return;
      }

      if (!MOCK_MODE && targetUsername) {
        try {
          const policyRes = await callAlphaApi(
            'GET',
            `/web-auth/users/by-username/${encodeURIComponent(targetUsername)}/policy`
          );
          if (policyRes.status === 200) {
            const policy = JSON.parse(policyRes.body.toString('utf8'));
            if (policy && policy.requirePasskeyAlways) {
              sendJson(res, 403, {
                error: 'Passkey required for account',
                message: 'This account is configured to require Passkey sign-in, even on shop computers.',
              });
              return;
            }
          }
        } catch {
          // If policy check fails unexpectedly, continue only if API itself is reachable
        }
      }
    }

    const bodyBuf = ['GET', 'HEAD'].includes(method) ? Buffer.alloc(0) : await readBody(req);

    try {
      const result = await forwardApiCall(req, apiPath, search, urlObj.searchParams, bodyBuf, session);
      const outHeaders = { ...result.headers };

      // Evict BFF session cache when an admin revokes all sessions for a user
      const revokeMatch = method === 'POST' && apiPath.match(/^\/web-auth\/users\/(\d+)\/revoke-sessions$/);
      if (revokeMatch && result.status >= 200 && result.status < 300) {
        evictSessionsForUser(Number(revokeMatch[1]));
      }

      // Issue HttpOnly session cookie only on verified active accounts with a password
      const verifyMatch = method === 'POST' && apiPath.match(/^\/users\/([^/]+)\/verify-password$/);
      if (verifyMatch && result.status === 200) {
        const attemptedUser = decodeURIComponent(verifyMatch[1]);
        const clientIp = getClientIp(req);
        try {
          const text = result.body.toString('utf8').trim();
          const parsed = text ? JSON.parse(text) : null;
          if (parsed && typeof parsed.userID === 'number') {
            if (parsed.inactiveDate) {
              recordLoginFailure(clientIp, attemptedUser);
              sendJson(res, 403, { message: 'This account is inactive. Please contact your administrator.' });
              return;
            }
            clearLoginFailures(clientIp, attemptedUser);
            if (parsed.password !== null) {
              const alphaSess = outHeaders['X-Alpha-Session'] || outHeaders['x-alpha-session'] || null;
              const effectiveShopCtx = shopCtx || (await resolveShopContext(req));
              outHeaders['Set-Cookie'] = createSessionCookie(parsed.userID, alphaSess, req, effectiveShopCtx);
              pendingPasswordSetupUsers.delete(parsed.userID);
            }
            // Never return password hash to browser
            result.body = Buffer.from(
              JSON.stringify({ ...parsed, password: parsed.password === null ? null : '[REDACTED]' }),
              'utf8'
            );
          } else {
            recordLoginFailure(clientIp, attemptedUser);
          }
        } catch {
          recordLoginFailure(clientIp, attemptedUser);
        }
      }

      // Pre-auth username lookup: expose ONLY minimal password-setup indicator, never password hashes
      if (!session && method === 'GET' && /^\/users\/by-username\/[^/]+$/.test(apiPath) && result.status === 200) {
        try {
          const parsed = JSON.parse(result.body.toString('utf8'));
          if (parsed && typeof parsed.userID === 'number') {
            if (parsed.password === null && !parsed.inactiveDate) {
              pendingPasswordSetupUsers.set(parsed.userID, Date.now() + 10 * 60 * 1000);
            }
            result.body = Buffer.from(
              JSON.stringify({
                userID: parsed.userID,
                username: parsed.username,
                password: parsed.password === null ? null : '[REDACTED]',
                inactiveDate: parsed.inactiveDate ?? null,
              }),
              'utf8'
            );
          }
        } catch {
          // ignore
        }
      }

      res.writeHead(result.status, outHeaders);
      res.end(result.body);
    } catch (err) {
      sendJson(res, 502, {
        error: 'Alpha API unreachable',
        message: `Could not reach Alpha API at ${API_BASE_URL}: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    return;
  }

  serveStatic(req, res, pathname);
});

server.listen(PORT, HOST, () => {
  console.log(
    `Alpha Income Web server listening on http://${HOST}:${PORT} ` +
      `(mode=${MOCK_MODE ? 'mock' : `proxy -> ${API_BASE_URL}`}, mtlsRequiredForPassword=${MTLS_REQUIRED_FOR_PASSWORD})`
  );
});
