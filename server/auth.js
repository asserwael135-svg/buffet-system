const crypto = require('crypto');
const config = require('./config');
const { sql, getPool } = require('./db');

const ROLE_LABELS = {
  super_admin: 'Super Admin (مدير عام)',
  manager: 'Admin (مدير بوفيه)',
  admin: 'Admin (مدير بوفيه)',
  manager_employee: 'Manager Employee (موظف بصلاحيات مدير)',
  buffet: 'Buffet (عامل بوفيه)',
  general_employee: 'General Employee (موظف متنقل)',
  employee: 'Employee (موظف)'
};

function isAdminLikeRole(role) {
  return role === 'super_admin' || role === 'manager' || role === 'admin' || role === 'manager_employee';
}

function canManageUsersRole(role) {
  return role === 'super_admin' || role === 'manager' || role === 'admin';
}

function isProtectedAdminRole(role) {
  return role === 'super_admin' || role === 'manager' || role === 'admin';
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(String(password), salt, keyBuf.length);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  });
  return cookies;
}

function setSessionCookie(res, token) {
  const maxAgeSec = config.sessionTtlHours * 3600;
  const parts = [
    `${config.sessionCookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`
  ];
  if (config.cookieSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  const parts = [
    `${config.sessionCookieName}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (config.cookieSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600 * 1000);
  const pool = await getPool();
  await pool.request()
    .input('tokenHash', sql.Char(64), tokenHash)
    .input('userId', sql.Int, userId)
    .input('expiresAt', sql.DateTime2, expiresAt)
    .query('INSERT INTO dbo.sessions (token_hash, user_id, expires_at) VALUES (@tokenHash, @userId, @expiresAt)');
  return token;
}

async function deleteSession(token) {
  if (!token) return;
  const pool = await getPool();
  await pool.request()
    .input('tokenHash', sql.Char(64), hashToken(token))
    .query('DELETE FROM dbo.sessions WHERE token_hash = @tokenHash');
}

async function cleanupExpiredSessions() {
  try {
    const pool = await getPool();
    await pool.request().query('DELETE FROM dbo.sessions WHERE expires_at <= SYSDATETIME()');
  } catch (err) {
    console.error('[Auth] Session cleanup error:', err.message);
  }
}

async function getUserFromRequest(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[config.sessionCookieName];
  if (!token) return null;

  const pool = await getPool();
  const result = await pool.request()
    .input('tokenHash', sql.Char(64), hashToken(token))
    .query(`
      SELECT u.id, u.fingerprint, u.name, u.dept, u.role, u.buffet, u.must_change_password
      FROM dbo.sessions s
      INNER JOIN dbo.users u ON u.id = s.user_id
      WHERE s.token_hash = @tokenHash AND s.expires_at > SYSDATETIME()
    `);

  if (result.recordset.length === 0) return null;
  const row = result.recordset[0];
  req.sessionToken = token;
  return {
    id: row.id,
    fingerprint: row.fingerprint,
    name: row.name,
    dept: row.dept,
    role: row.role,
    buffet: row.buffet,
    mustChangePassword: Boolean(row.must_change_password)
  };
}

async function requireAuth(req, res, next) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) return res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });
    req.user = user;
    return next();
  } catch (err) {
    console.error('[Auth] Middleware error:', err.message);
    return res.status(500).json({ error: 'خطأ في التحقق من الجلسة' });
  }
}

function requireRole(checkFn, message = 'ليس لديك صلاحية تنفيذ هذا الإجراء') {
  return (req, res, next) => {
    if (!req.user || !checkFn(req.user.role)) {
      return res.status(403).json({ error: message });
    }
    return next();
  };
}

module.exports = {
  ROLE_LABELS,
  isAdminLikeRole,
  canManageUsersRole,
  isProtectedAdminRole,
  hashPassword,
  verifyPassword,
  parseCookies,
  setSessionCookie,
  clearSessionCookie,
  createSession,
  deleteSession,
  cleanupExpiredSessions,
  getUserFromRequest,
  requireAuth,
  requireRole
};
