import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { fail } from './validation.js';

export const SESSION_COOKIE = 'shiguang_session';
export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
export const COOKIE_OPTIONS = { httpOnly: true, sameSite: 'strict', secure: false, path: '/' };

// Prehashing prevents bcrypt's 72-byte truncation from ignoring long-password suffixes.
function passwordMaterial(password) {
  return createHash('sha256').update(password, 'utf8').digest('base64');
}

export function hashPassword(password) {
  return bcrypt.hash(passwordMaterial(password), 12);
}

export function verifyPassword(password, hash) {
  return bcrypt.compare(passwordMaterial(password), hash);
}

export function hashToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export const APP_ORIGINS = new Set(['capacitor://localhost', 'https://localhost', 'chrome-extension://mfmoadilnndobhldegmlhonalgcpbehe']);
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function cookieToken(req) {
  const token = req.cookies?.[SESSION_COOKIE];
  return typeof token === 'string' && TOKEN_PATTERN.test(token) ? token : null;
}

// App and mini program clients opt into bearer tokens; browsers keep the HttpOnly cookie.
export function usesTokenTransport(req) {
  return req.get('authorization') !== undefined || req.get('x-shiguang-auth')?.toLowerCase() === 'token';
}

export function requestToken(req) {
  if (!usesTokenTransport(req)) return cookieToken(req);
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('authorization') ?? '');
  return match ? match[1] : null;
}

export function appCors(req, res, next) {
  const origin = req.get('origin');
  if (!origin || !APP_ORIGINS.has(origin) || !req.path.startsWith('/api/')) return next();
  res.set('Access-Control-Allow-Origin', origin);
  res.append('Vary', 'Origin');
  if (req.method !== 'OPTIONS') return next();
  res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE');
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Shiguang-Auth, Idempotency-Key');
  res.set('Access-Control-Max-Age', '600');
  res.status(204).end();
}

export async function issueSession(connection, userId, previousToken) {
  await connection.execute(
    'DELETE FROM sessions WHERE user_id = ? AND expires_at <= UTC_TIMESTAMP(3)', [userId],
  );
  if (previousToken) {
    await connection.execute('DELETE FROM sessions WHERE user_id = ? AND token_hash = ?', [userId, hashToken(previousToken)]);
  }
  const token = randomBytes(32).toString('base64url');
  await connection.execute(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
    [hashToken(token), userId, new Date(Date.now() + SESSION_LIFETIME_MS)],
  );
  return token;
}

// Secure follows the actual (or trusted-proxy) scheme so plain-HTTP LAN deployments keep working.
function cookieOptions(res) {
  return { ...COOKIE_OPTIONS, secure: res.req?.secure === true };
}

export function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(res), maxAge: SESSION_LIFETIME_MS });
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, cookieOptions(res));
}

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1'];

function hostName(host) {
  const match = /^(?:\[([0-9a-f:.]+)\]|([a-z0-9.-]+))(?::\d{1,5})?$/.exec(host);
  return match ? match[1] ?? match[2] : null;
}

export function createRequestGuard({ allowedHosts = [] } = {}) {
  const allowed = new Set([...LOOPBACK_HOSTS, ...allowedHosts]);
  return function protectRequests(req, res, next) {
    // Listening address alone does not prevent DNS rebinding, so every Host must be listed.
    // req.host honours X-Forwarded-Host only from proxies configured in trust proxy.
    const host = req.host?.toLowerCase();
    if (!host || !allowed.has(hostName(host))) {
      fail('不允许的访问地址', 403);
    }
    if (['POST', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = req.get('origin');
      if (origin !== undefined) {
        // Bundled app pages run on a fixed local origin and carry no ambient credentials.
        let accepted = APP_ORIGINS.has(origin) && usesTokenTransport(req);
        if (!accepted) try {
          const url = new URL(origin);
          const validOrigin = ['http:', 'https:'].includes(url.protocol) && url.origin === origin;
          const viteOrigin = origin === 'http://127.0.0.1:5173' || origin === 'http://localhost:5173';
          accepted = validOrigin && (url.host.toLowerCase() === host || viteOrigin);
        } catch {
          // Invalid, opaque and multi-valued origins are never accepted.
        }
        if (!accepted) fail('请求来源不被允许', 403);
      }
      if (req.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
        fail('请求必须使用 application/json', 415);
      }
    }
    next();
  };
}

export function ipRateLimit({ maximum, windowMs }) {
  const buckets = new Map();
  return (req, res, next) => {
    const now = Date.now();
    // req.ip only uses X-Forwarded-For from proxies listed in trust proxy.
    const key = req.ip || 'unknown';
    let bucket = buckets.get(key);
    if (!bucket || bucket.expires <= now) {
      for (const [ip, entry] of buckets) if (entry.expires <= now) buckets.delete(ip);
      if (buckets.size >= 1024) {
        res.set('Retry-After', String(Math.ceil(windowMs / 1000)));
        return res.status(429).json({ message: '请求过于频繁，请稍后再试' });
      }
      bucket = { count: 0, expires: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > maximum) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((bucket.expires - now) / 1000))));
      return res.status(429).json({ message: '请求过于频繁，请稍后再试' });
    }
    next();
  };
}
