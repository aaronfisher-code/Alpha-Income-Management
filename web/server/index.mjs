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
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const mockHandler = MOCK_MODE ? createMockApiHandler() : null;
// Server-side HttpOnly session map: cookieId -> { userId, alphaSession, expiresAt }
const sessions = new Map();
// Track users currently completing a null-password initial setup
const pendingPasswordSetupUsers = new Map();

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return out;
}

function getValidSession(req) {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies.alpha_web_session;
  if (!sid) return null;
  const entry = sessions.get(sid);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    sessions.delete(sid);
    return null;
  }
  return { sid, ...entry };
}

function createSessionCookie(userId, alphaSession, req) {
  const sid = crypto.randomBytes(24).toString('hex');
  sessions.set(sid, { userId, alphaSession: alphaSession || null, expiresAt: Date.now() + SESSION_TTL_MS });
  const isHttps = req.headers['x-forwarded-proto'] === 'https';
  return `alpha_web_session=${sid}; HttpOnly; SameSite=Lax; Path=/${isHttps ? '; Secure' : ''}`;
}

function isPreAuthRoute(method, apiPath) {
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

async function forwardApiCall(req, apiPath, search, query, bodyBuf, session) {
  if (MOCK_MODE && mockHandler) {
    return captureResponse((fakeRes) =>
      mockHandler(req.method || 'GET', apiPath, query, bodyBuf, req.headers, fakeRes)
    );
  }

  const targetUrl = `${API_BASE_URL}${apiPath}${search}`;
  const headers = {
    Authorization: `Bearer ${API_TOKEN}`,
  };
  if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
  const alphaSession = req.headers['x-alpha-session'] || session?.alphaSession;
  if (alphaSession) headers['X-Alpha-Session'] = String(alphaSession);
  if (req.headers['accept']) headers['Accept'] = req.headers['accept'];

  const upstream = await fetch(targetUrl, {
    method: req.method,
    headers,
    body: bodyBuf.length > 0 ? bodyBuf : undefined,
  });

  const outHeaders = {};
  for (const h of ['content-type', 'x-alpha-session', 'content-disposition']) {
    const v = upstream.headers.get(h);
    if (v) outHeaders[h] = v;
  }
  const buf = Buffer.from(await upstream.arrayBuffer());
  return { status: upstream.status, headers: outHeaders, body: buf };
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
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const { pathname, search } = urlObj;
  const method = req.method || 'GET';

  if (pathname === '/api/client-config') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        zLiveEnabled: MOCK_MODE ? true : Z_LIVE_ENABLED,
        version: APP_VERSION,
        mockMode: MOCK_MODE,
      })
    );
    return;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const existing = getValidSession(req);
    if (existing) sessions.delete(existing.sid);
    res.writeHead(200, {
      'Set-Cookie': 'alpha_web_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
    });
    res.end();
    return;
  }

  if (pathname.startsWith('/api/')) {
    const apiPath = pathname.slice(4);
    const session = getValidSession(req);
    if (!session && !isPreAuthRoute(method, apiPath)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Authentication required' }));
      return;
    }

    const bodyBuf = ['GET', 'HEAD'].includes(method) ? Buffer.alloc(0) : await readBody(req);

    try {
      const result = await forwardApiCall(req, apiPath, search, urlObj.searchParams, bodyBuf, session);
      const outHeaders = { ...result.headers };

      // Issue HttpOnly session cookie only on verified active accounts with a password
      if (method === 'POST' && /^\/users\/[^/]+\/verify-password$/.test(apiPath) && result.status === 200) {
        try {
          const parsed = JSON.parse(result.body.toString('utf8'));
          if (parsed && typeof parsed.userID === 'number') {
            if (parsed.inactiveDate) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ message: 'This account is inactive. Please contact your administrator.' }));
              return;
            }
            if (parsed.password !== null) {
              const alphaSess =
                outHeaders['X-Alpha-Session'] || outHeaders['x-alpha-session'] || null;
              outHeaders['Set-Cookie'] = createSessionCookie(parsed.userID, alphaSess, req);
              pendingPasswordSetupUsers.delete(parsed.userID);
            }
            // Never return password hash to browser
            result.body = Buffer.from(
              JSON.stringify({ ...parsed, password: parsed.password === null ? null : '[REDACTED]' }),
              'utf8'
            );
          }
        } catch {
          // non-JSON or empty login response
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
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: 'Alpha API unreachable',
          message: `Could not reach Alpha API at ${API_BASE_URL}: ${err instanceof Error ? err.message : String(err)}`,
        })
      );
    }
    return;
  }

  serveStatic(req, res, pathname);
});

server.listen(PORT, HOST, () => {
  console.log(
    `Alpha Income Web server listening on http://${HOST}:${PORT} (mode=${MOCK_MODE ? 'mock' : `proxy -> ${API_BASE_URL}`})`
  );
});
