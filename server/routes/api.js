const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('../config');
const { sql, getPool } = require('../db');
const { DEFAULT_SUGAR_OPTIONS } = require('../initDb');
const {
  isAdminLikeRole,
  canManageUsersRole,
  isProtectedAdminRole,
  hashPassword,
  verifyPassword,
  setSessionCookie,
  clearSessionCookie,
  createSession,
  deleteSession,
  requireAuth,
  requireRole
} = require('../auth');
const { addClient, broadcast } = require('../events');

const router = express.Router();

const VALID_ROLES = ['employee', 'general_employee', 'manager_employee', 'buffet', 'manager', 'admin', 'super_admin'];
const ALLOWED_IMAGE_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif'
};
const MAX_UPLOAD_BYTES = 500 * 1024;
const MAX_GUEST_DRINKS = 50;

function parseSugarOptions(raw, hasSugar) {
  if (!hasSugar) return [];
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((s) => String(s).trim()).filter(Boolean);
    }
  } catch { /* fallback below */ }
  return [...DEFAULT_SUGAR_OPTIONS];
}

function sanitizeIcon(icon, fallback = '🍽️') {
  const val = String(icon || '').trim();
  if (!val) return fallback;
  if (/^\/uploads\/[a-f0-9-]+\.(png|jpg|webp|gif)$/i.test(val)) return val;
  if (val.length <= 16 && !/[<>'"`]/.test(val)) return val;
  return fallback;
}

function formatDateLocal(d) {
  const dt = d instanceof Date ? d : new Date(d);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatTimeLocal(d) {
  const dt = d instanceof Date ? d : new Date(d);
  return dt.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function mapMenuRow(row) {
  return {
    id: row.id,
    categoryId: row.category_id,
    category: row.category_name,
    name: row.name,
    price: Number(row.price),
    icon: row.icon,
    hasSugar: Boolean(row.has_sugar),
    sugarOptions: parseSugarOptions(row.sugar_options, Boolean(row.has_sugar)),
    hasMilk: Boolean(row.has_milk)
  };
}

function mapPersonalRow(row) {
  return {
    id: row.id,
    ownerId: row.user_id,
    name: row.name,
    category: 'مشروباتي الخاصة',
    price: Number(row.price),
    icon: row.icon,
    hasSugar: Boolean(row.has_sugar),
    sugarOptions: parseSugarOptions(row.sugar_options, Boolean(row.has_sugar)),
    hasMilk: Boolean(row.has_milk)
  };
}

function mapOrderRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    employeeFp: row.employee_fp,
    employee: row.employee_name,
    dept: row.dept,
    buffet: row.buffet,
    managerBuffet: row.manager_buffet,
    category: row.category,
    item: row.item_name,
    price: Number(row.price),
    sugarVal: row.sugar_val,
    milkVal: row.milk_val,
    details: row.details,
    notes: row.notes,
    status: row.status,
    isGuest: Boolean(row.is_guest),
    createdAt: row.created_at,
    executedAt: row.executed_at || null,
    date: formatDateLocal(row.created_at),
    time: formatTimeLocal(row.created_at),
    executedTime: row.executed_at ? formatTimeLocal(row.executed_at) : '-'
  };
}

function csvCell(value) {
  let str = String(value ?? '');
  // Neutralize Excel formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

/* ==================== AUTH ==================== */

// Simple in-memory sliding-window rate limiter for login brute-force protection
const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 15;

function getClientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
}

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now - entry.firstAt > LOGIN_WINDOW_MS) {
    return true;
  }
  return entry.count < LOGIN_MAX_ATTEMPTS;
}

function recordLoginFailure(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now - entry.firstAt > LOGIN_WINDOW_MS) {
    loginAttempts.set(ip, { count: 1, firstAt: now });
  } else {
    entry.count += 1;
  }
}

router.post('/auth/login', asyncHandler(async (req, res) => {
  const ip = getClientIp(req);
  if (!checkLoginRateLimit(ip)) {
    return res.status(429).json({ error: 'محاولات دخول كثيرة جداً، يرجى الانتظار 15 دقيقة والمحاولة مرة أخرى' });
  }

  const fingerprint = String(req.body?.fingerprint || '').trim().slice(0, 50);
  const password = String(req.body?.password || '');

  if (!fingerprint || !password) {
    return res.status(400).json({ error: 'برجاء إدخال رقم البصمة وكلمة المرور' });
  }

  const pool = await getPool();
  const result = await pool.request()
    .input('fp', sql.NVarChar(50), fingerprint)
    .query('SELECT id, fingerprint, name, dept, password_hash, role, buffet, must_change_password FROM dbo.users WHERE fingerprint = @fp');

  const user = result.recordset[0];
  if (!user || !verifyPassword(password, user.password_hash)) {
    recordLoginFailure(ip);
    return res.status(401).json({ error: 'رقم البصمة أو كلمة المرور غير صحيحة' });
  }

  loginAttempts.delete(ip);
  const token = await createSession(user.id);
  setSessionCookie(res, token);

  return res.json({
    user: {
      id: user.id,
      fingerprint: user.fingerprint,
      name: user.name,
      dept: user.dept,
      role: user.role,
      buffet: user.buffet,
      mustChangePassword: Boolean(user.must_change_password)
    }
  });
}));

router.post('/auth/change-password', requireAuth, asyncHandler(async (req, res) => {
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل' });
  }
  if (req.user.mustChangePassword && newPassword === config.seed.superAdminPass) {
    return res.status(400).json({ error: 'لا يمكنك إعادة استخدام كلمة المرور المؤقتة، اختر كلمة مرور جديدة' });
  }

  const pool = await getPool();
  await pool.request()
    .input('id', sql.Int, req.user.id)
    .input('hash', sql.NVarChar(255), hashPassword(newPassword))
    .query('UPDATE dbo.users SET password_hash = @hash, must_change_password = 0, updated_at = SYSDATETIME() WHERE id = @id');

  return res.json({ ok: true });
}));

router.post('/auth/logout', asyncHandler(async (req, res) => {
  const { parseCookies } = require('../auth');
  const token = parseCookies(req.headers.cookie)[config.sessionCookieName];
  if (token) await deleteSession(token);
  clearSessionCookie(res);
  return res.json({ ok: true });
}));

router.get('/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// Enforce one-time password change server-side before allowing any non-auth actions
router.use((req, res, next) => {
  if (
    req.path === '/auth/login' ||
    req.path === '/auth/logout' ||
    req.path === '/auth/me' ||
    req.path === '/auth/change-password' ||
    req.path === '/bootstrap' ||
    req.path === '/events'
  ) {
    return next();
  }
  return requireAuth(req, res, () => {
    if (req.user && req.user.mustChangePassword) {
      return res.status(403).json({ error: 'يجب تغيير كلمة المرور المؤقتة أولاً قبل المتابعة' });
    }
    return next();
  });
});

/* ==================== REAL-TIME SSE ==================== */

router.get('/events', requireAuth, (req, res) => {
  addClient(req, res);
});

/* ==================== UPLOADS ==================== */

router.post('/uploads/image', requireAuth, asyncHandler(async (req, res) => {
  const dataUrl = String(req.body?.dataUrl || '');
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return res.status(400).json({ error: 'صيغة الصورة غير مدعومة (PNG, JPG, WEBP, GIF فقط)' });
  }

  const mime = match[1];
  const ext = ALLOWED_IMAGE_MIME[mime];
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length === 0 || buf.length > MAX_UPLOAD_BYTES) {
    return res.status(400).json({ error: 'حجم الصورة كبير جداً (الحد الأقصى 500KB)' });
  }

  fs.mkdirSync(config.uploadDir, { recursive: true });
  const filename = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(config.uploadDir, filename), buf);

  return res.status(201).json({ url: `/uploads/${filename}` });
}));

/* ==================== BOOTSTRAP ==================== */

async function fetchOrdersForUser(pool, user, dateFilter, maxRows = 500) {
  const safeTop = Math.min(Math.max(1, parseInt(maxRows, 10) || 500), 25000);
  const request = pool.request();
  const conditions = [];

  if (dateFilter && dateFilter !== 'all' && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter)) {
    const start = new Date(`${dateFilter}T00:00:00`);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    request.input('startDate', sql.DateTime2, start);
    request.input('endDate', sql.DateTime2, end);
    conditions.push('created_at >= @startDate AND created_at < @endDate');
  }

  if (user.role === 'super_admin') {
    // Sees all orders
  } else if (user.role === 'buffet') {
    request.input('buffet', sql.NVarChar(100), user.buffet);
    conditions.push(`buffet = @buffet AND status NOT IN (N'جاهز للاستلام', N'تم الاستلام', N'مرفوض')`);
  } else if (isAdminLikeRole(user.role)) {
    request.input('buffet', sql.NVarChar(100), user.buffet);
    request.input('empFp', sql.NVarChar(50), user.fingerprint);
    conditions.push('(buffet = @buffet OR manager_buffet = @buffet OR employee_fp = @empFp)');
  } else {
    request.input('empFp', sql.NVarChar(50), user.fingerprint);
    conditions.push('employee_fp = @empFp');
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const result = await request.query(`
    SELECT TOP ${safeTop}
      id, user_id, employee_fp, employee_name, dept, buffet, manager_buffet,
      category, item_name, price, sugar_val, milk_val, details, notes, status, is_guest, created_at, executed_at
    FROM dbo.orders
    ${where}
    ORDER BY created_at DESC, id DESC
  `);
  return result.recordset.map(mapOrderRow);
}

router.get('/bootstrap', requireAuth, asyncHandler(async (req, res) => {
  const pool = await getPool();
  const today = formatDateLocal(new Date());
  const dateFilter = String(req.query.date || today);

  const [buffetsRes, catsRes, menuRes, personalRes, orders] = await Promise.all([
    pool.request().query('SELECT name FROM dbo.buffets ORDER BY id ASC'),
    pool.request().query('SELECT id, name, icon, sort_order FROM dbo.categories ORDER BY sort_order ASC, id ASC'),
    pool.request().query(`
      SELECT m.id, m.category_id, c.name AS category_name, m.name, m.price, m.icon,
             m.has_sugar, m.sugar_options, m.has_milk
      FROM dbo.menu_items m
      INNER JOIN dbo.categories c ON c.id = m.category_id
      ORDER BY c.sort_order ASC, m.id ASC
    `),
    pool.request()
      .input('userId', sql.Int, req.user.id)
      .query('SELECT id, user_id, name, price, icon, has_sugar, sugar_options, has_milk FROM dbo.personal_menu_items WHERE user_id = @userId ORDER BY id ASC'),
    fetchOrdersForUser(pool, req.user, req.user.role === 'buffet' ? 'all' : dateFilter)
  ]);

  let users = [];
  if (canManageUsersRole(req.user.role)) {
    const usersRes = await pool.request().query('SELECT id, fingerprint, name, dept, role, buffet, created_at FROM dbo.users ORDER BY id ASC');
    users = usersRes.recordset;
  }

  // Also include the employee's active orders across dates so nothing gets stuck overnight
  let myActiveOrders = [];
  if (req.user.role !== 'buffet') {
    const activeRes = await pool.request()
      .input('empFp', sql.NVarChar(50), req.user.fingerprint)
      .query(`
        SELECT id, user_id, employee_fp, employee_name, dept, buffet, manager_buffet,
               category, item_name, price, sugar_val, milk_val, details, notes, status, is_guest, created_at, executed_at
        FROM dbo.orders
        WHERE employee_fp = @empFp AND status NOT IN (N'تم الاستلام', N'مرفوض')
        ORDER BY created_at DESC, id DESC
      `);
    myActiveOrders = activeRes.recordset.map(mapOrderRow);
  }

  res.json({
    user: req.user,
    today,
    defaultSugarOptions: DEFAULT_SUGAR_OPTIONS,
    buffets: buffetsRes.recordset.map((b) => b.name),
    categories: catsRes.recordset.map((c) => ({ id: c.id, name: c.name, icon: c.icon })),
    menuItems: menuRes.recordset.map(mapMenuRow),
    personalMenuItems: personalRes.recordset.map(mapPersonalRow),
    orders,
    myActiveOrders,
    users
  });
}));

/* ==================== CATEGORIES ==================== */

router.get('/categories', requireAuth, asyncHandler(async (_req, res) => {
  const pool = await getPool();
  const result = await pool.request().query('SELECT id, name, icon FROM dbo.categories ORDER BY sort_order ASC, id ASC');
  res.json({ categories: result.recordset });
}));

router.post('/categories', requireAuth, requireRole((r) => r === 'super_admin'), asyncHandler(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const icon = sanitizeIcon(req.body?.icon, '🍽️');
  if (!name || name.length > 150) {
    return res.status(400).json({ error: 'برجاء إدخال اسم تصنيف صحيح' });
  }

  const pool = await getPool();
  const existing = await pool.request()
    .input('name', sql.NVarChar(150), name)
    .query('SELECT id FROM dbo.categories WHERE name = @name');
  if (existing.recordset.length > 0) {
    return res.status(409).json({ error: 'هذا التصنيف موجود بالفعل' });
  }

  const inserted = await pool.request()
    .input('name', sql.NVarChar(150), name)
    .input('icon', sql.NVarChar(500), icon)
    .query(`
      INSERT INTO dbo.categories (name, icon, sort_order)
      OUTPUT INSERTED.id, INSERTED.name, INSERTED.icon
      VALUES (@name, @icon, (SELECT ISNULL(MAX(sort_order), 0) + 1 FROM dbo.categories))
    `);

  broadcast({ type: 'categories' });
  res.status(201).json({ category: inserted.recordset[0] });
}));

router.delete('/categories/:id', requireAuth, requireRole((r) => r === 'super_admin'), asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'معرف التصنيف غير صحيح' });

  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const allCats = (await new sql.Request(tx).query('SELECT id, name FROM dbo.categories ORDER BY sort_order ASC, id ASC')).recordset;
    if (allCats.length <= 1) {
      await tx.rollback();
      return res.status(400).json({ error: 'يجب أن يبقى تصنيف واحد على الأقل' });
    }
    const target = allCats.find((c) => c.id === id);
    if (!target) {
      await tx.rollback();
      return res.status(404).json({ error: 'التصنيف غير موجود' });
    }
    const fallback = allCats.find((c) => c.id !== id);
    await new sql.Request(tx)
      .input('fallbackId', sql.Int, fallback.id)
      .input('targetId', sql.Int, id)
      .query('UPDATE dbo.menu_items SET category_id = @fallbackId WHERE category_id = @targetId');
    await new sql.Request(tx)
      .input('targetId', sql.Int, id)
      .query('DELETE FROM dbo.categories WHERE id = @targetId');
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }

  broadcast({ type: 'menu' });
  broadcast({ type: 'categories' });
  res.json({ ok: true });
}));

/* ==================== MENU ITEMS ==================== */

router.get('/menu', requireAuth, asyncHandler(async (_req, res) => {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT m.id, m.category_id, c.name AS category_name, m.name, m.price, m.icon,
           m.has_sugar, m.sugar_options, m.has_milk
    FROM dbo.menu_items m
    INNER JOIN dbo.categories c ON c.id = m.category_id
    ORDER BY c.sort_order ASC, m.id ASC
  `);
  res.json({ menuItems: result.recordset.map(mapMenuRow) });
}));

router.post('/menu', requireAuth, requireRole((r) => r === 'super_admin'), asyncHandler(async (req, res) => {
  const categoryId = parseInt(req.body?.categoryId, 10);
  const name = String(req.body?.name || '').trim();
  const price = Number(req.body?.price);
  const icon = sanitizeIcon(req.body?.icon, '☕');
  const hasSugar = req.body?.hasSugar !== false;
  const hasMilk = req.body?.hasMilk !== false;
  const sugarOptions = hasSugar && Array.isArray(req.body?.sugarOptions) && req.body.sugarOptions.length > 0
    ? req.body.sugarOptions.map((s) => String(s).trim()).filter(Boolean).slice(0, 20)
    : (hasSugar ? [...DEFAULT_SUGAR_OPTIONS] : []);

  if (!categoryId || !name || Number.isNaN(price) || price < 0) {
    return res.status(400).json({ error: 'بيانات الصنف غير مكتملة أو غير صحيحة' });
  }

  const pool = await getPool();
  const inserted = await pool.request()
    .input('categoryId', sql.Int, categoryId)
    .input('name', sql.NVarChar(150), name)
    .input('price', sql.Decimal(10, 2), price)
    .input('icon', sql.NVarChar(500), icon)
    .input('hasSugar', sql.Bit, hasSugar ? 1 : 0)
    .input('sugarOptions', sql.NVarChar(sql.MAX), JSON.stringify(sugarOptions))
    .input('hasMilk', sql.Bit, hasMilk ? 1 : 0)
    .query(`
      INSERT INTO dbo.menu_items (category_id, name, price, icon, has_sugar, sugar_options, has_milk)
      OUTPUT INSERTED.id
      VALUES (@categoryId, @name, @price, @icon, @hasSugar, @sugarOptions, @hasMilk)
    `);

  broadcast({ type: 'menu' });
  res.status(201).json({ id: inserted.recordset[0].id });
}));

router.put('/menu/:id', requireAuth, requireRole((r) => r === 'super_admin'), asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const categoryId = parseInt(req.body?.categoryId, 10);
  const name = String(req.body?.name || '').trim();
  const price = Number(req.body?.price);
  const icon = sanitizeIcon(req.body?.icon, '☕');
  const hasSugar = req.body?.hasSugar !== false;
  const hasMilk = req.body?.hasMilk !== false;
  const sugarOptions = hasSugar && Array.isArray(req.body?.sugarOptions) && req.body.sugarOptions.length > 0
    ? req.body.sugarOptions.map((s) => String(s).trim()).filter(Boolean).slice(0, 20)
    : (hasSugar ? [...DEFAULT_SUGAR_OPTIONS] : []);

  if (Number.isNaN(id) || !categoryId || !name || Number.isNaN(price) || price < 0) {
    return res.status(400).json({ error: 'بيانات الصنف غير صحيحة' });
  }

  const pool = await getPool();
  const result = await pool.request()
    .input('id', sql.Int, id)
    .input('categoryId', sql.Int, categoryId)
    .input('name', sql.NVarChar(150), name)
    .input('price', sql.Decimal(10, 2), price)
    .input('icon', sql.NVarChar(500), icon)
    .input('hasSugar', sql.Bit, hasSugar ? 1 : 0)
    .input('sugarOptions', sql.NVarChar(sql.MAX), JSON.stringify(sugarOptions))
    .input('hasMilk', sql.Bit, hasMilk ? 1 : 0)
    .query(`
      UPDATE dbo.menu_items
      SET category_id = @categoryId, name = @name, price = @price, icon = @icon,
          has_sugar = @hasSugar, sugar_options = @sugarOptions, has_milk = @hasMilk
      WHERE id = @id
    `);

  if (result.rowsAffected[0] === 0) return res.status(404).json({ error: 'الصنف غير موجود' });
  broadcast({ type: 'menu' });
  res.json({ ok: true });
}));

router.patch('/menu/:id/toggle', requireAuth, requireRole((r) => r === 'super_admin'), asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const field = req.body?.field;
  if (Number.isNaN(id) || (field !== 'hasSugar' && field !== 'hasMilk')) {
    return res.status(400).json({ error: 'طلب غير صالح' });
  }

  const pool = await getPool();
  const existing = (await pool.request().input('id', sql.Int, id).query('SELECT has_sugar, sugar_options, has_milk FROM dbo.menu_items WHERE id = @id')).recordset[0];
  if (!existing) return res.status(404).json({ error: 'الصنف غير موجود' });

  if (field === 'hasSugar') {
    const nextVal = !Boolean(existing.has_sugar);
    const nextOpts = nextVal ? JSON.stringify(parseSugarOptions(existing.sugar_options, true)) : existing.sugar_options;
    await pool.request()
      .input('id', sql.Int, id)
      .input('val', sql.Bit, nextVal ? 1 : 0)
      .input('opts', sql.NVarChar(sql.MAX), nextOpts)
      .query('UPDATE dbo.menu_items SET has_sugar = @val, sugar_options = @opts WHERE id = @id');
  } else {
    await pool.request()
      .input('id', sql.Int, id)
      .input('val', sql.Bit, existing.has_milk ? 0 : 1)
      .query('UPDATE dbo.menu_items SET has_milk = @val WHERE id = @id');
  }

  broadcast({ type: 'menu' });
  res.json({ ok: true });
}));

router.delete('/menu/:id', requireAuth, requireRole((r) => r === 'super_admin'), asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'معرف الصنف غير صحيح' });

  const pool = await getPool();
  await pool.request().input('id', sql.Int, id).query('DELETE FROM dbo.menu_items WHERE id = @id');
  broadcast({ type: 'menu' });
  res.json({ ok: true });
}));

/* ==================== PERSONAL MENU ==================== */

router.get('/personal-menu', requireAuth, asyncHandler(async (req, res) => {
  const pool = await getPool();
  const result = await pool.request()
    .input('userId', sql.Int, req.user.id)
    .query('SELECT id, user_id, name, price, icon, has_sugar, sugar_options, has_milk FROM dbo.personal_menu_items WHERE user_id = @userId ORDER BY id ASC');
  res.json({ personalMenuItems: result.recordset.map(mapPersonalRow) });
}));

router.post('/personal-menu', requireAuth, asyncHandler(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const price = Math.max(0, Number(req.body?.price) || 0);
  const icon = sanitizeIcon(req.body?.icon, '⭐');
  const hasSugar = req.body?.hasSugar !== false;
  const hasMilk = req.body?.hasMilk !== false;
  if (!name || name.length > 150) {
    return res.status(400).json({ error: 'برجاء إدخال اسم المشروب الخاص' });
  }

  const pool = await getPool();
  const inserted = await pool.request()
    .input('userId', sql.Int, req.user.id)
    .input('name', sql.NVarChar(150), name)
    .input('price', sql.Decimal(10, 2), price)
    .input('icon', sql.NVarChar(500), icon)
    .input('hasSugar', sql.Bit, hasSugar ? 1 : 0)
    .input('sugarOptions', sql.NVarChar(sql.MAX), JSON.stringify(hasSugar ? DEFAULT_SUGAR_OPTIONS : []))
    .input('hasMilk', sql.Bit, hasMilk ? 1 : 0)
    .query(`
      INSERT INTO dbo.personal_menu_items (user_id, name, price, icon, has_sugar, sugar_options, has_milk)
      OUTPUT INSERTED.id, INSERTED.user_id, INSERTED.name, INSERTED.price, INSERTED.icon,
             INSERTED.has_sugar, INSERTED.sugar_options, INSERTED.has_milk
      VALUES (@userId, @name, @price, @icon, @hasSugar, @sugarOptions, @hasMilk)
    `);

  res.status(201).json({ item: mapPersonalRow(inserted.recordset[0]) });
}));

router.delete('/personal-menu/:id', requireAuth, asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'معرف الصنف غير صحيح' });

  const pool = await getPool();
  await pool.request()
    .input('id', sql.Int, id)
    .input('userId', sql.Int, req.user.id)
    .query('DELETE FROM dbo.personal_menu_items WHERE id = @id AND user_id = @userId');
  res.json({ ok: true });
}));

/* ==================== ORDERS ==================== */

router.get('/orders', requireAuth, asyncHandler(async (req, res) => {
  const pool = await getPool();
  const today = formatDateLocal(new Date());
  const dateFilter = String(req.query.date || today);
  const orders = await fetchOrdersForUser(pool, req.user, req.user.role === 'buffet' ? 'all' : dateFilter);

  let myActiveOrders = [];
  if (req.user.role !== 'buffet') {
    const activeRes = await pool.request()
      .input('empFp', sql.NVarChar(50), req.user.fingerprint)
      .query(`
        SELECT id, user_id, employee_fp, employee_name, dept, buffet, manager_buffet,
               category, item_name, price, sugar_val, milk_val, details, notes, status, is_guest, created_at, executed_at
        FROM dbo.orders
        WHERE employee_fp = @empFp AND status NOT IN (N'تم الاستلام', N'مرفوض')
        ORDER BY created_at DESC, id DESC
      `);
    myActiveOrders = activeRes.recordset.map(mapOrderRow);
  }

  res.json({ orders, myActiveOrders });
}));

router.post('/orders', requireAuth, requireRole((r) => r !== 'buffet'), asyncHandler(async (req, res) => {
  const itemId = parseInt(req.body?.itemId, 10);
  const isPersonal = Boolean(req.body?.isPersonal);
  const notes = String(req.body?.notes || '').trim().slice(0, 500);
  const pool = await getPool();

  let item = null;
  if (isPersonal) {
    const pRes = await pool.request()
      .input('id', sql.Int, itemId)
      .input('userId', sql.Int, req.user.id)
      .query('SELECT id, name, price, has_sugar, sugar_options, has_milk FROM dbo.personal_menu_items WHERE id = @id AND user_id = @userId');
    if (pRes.recordset[0]) {
      item = { ...pRes.recordset[0], category_name: 'مشروب خاص ⭐', displayName: `${pRes.recordset[0].name} ⭐` };
    }
  } else {
    const mRes = await pool.request()
      .input('id', sql.Int, itemId)
      .query(`
        SELECT m.id, m.name, m.price, m.has_sugar, m.sugar_options, m.has_milk, c.name AS category_name
        FROM dbo.menu_items m
        INNER JOIN dbo.categories c ON c.id = m.category_id
        WHERE m.id = @id
      `);
    if (mRes.recordset[0]) {
      item = { ...mRes.recordset[0], displayName: mRes.recordset[0].name };
    }
  }

  if (!item) return res.status(404).json({ error: 'الصنف المختار غير موجود' });

  const allowSugar = Boolean(item.has_sugar);
  const allowMilk = Boolean(item.has_milk);
  const allowedSugars = parseSugarOptions(item.sugar_options, allowSugar);
  const rawSugar = String(req.body?.sugarVal || '').trim();
  const rawMilk = String(req.body?.milkVal || '').trim();

  const sugarVal = allowSugar
    ? (allowedSugars.includes(rawSugar) ? rawSugar : (allowedSugars[0] || 'معلقتين'))
    : 'غير متاح';
  const milkVal = allowMilk
    ? (rawMilk === 'مع حليب' ? 'مع حليب' : 'بدون حليب')
    : 'غير متاح';

  const detailsParts = [];
  if (allowSugar) detailsParts.push(sugarVal);
  if (allowMilk) detailsParts.push(milkVal);
  const detailsText = detailsParts.length > 0 ? detailsParts.join(' - ') : 'بدون إضافات';

  let targetBuffet = req.user.buffet;
  if (req.user.role === 'general_employee' || req.user.buffet === 'الكل') {
    const requestedBuffet = String(req.body?.buffet || '').trim();
    const buffetCheck = await pool.request()
      .input('name', sql.NVarChar(100), requestedBuffet)
      .query('SELECT name FROM dbo.buffets WHERE name = @name');
    if (buffetCheck.recordset.length > 0) {
      targetBuffet = buffetCheck.recordset[0].name;
    } else if (targetBuffet === 'الكل') {
      const firstBuffet = (await pool.request().query('SELECT TOP 1 name FROM dbo.buffets ORDER BY id ASC')).recordset[0];
      targetBuffet = firstBuffet ? firstBuffet.name : 'Alex 1';
    }
  }

  const inserted = await pool.request()
    .input('userId', sql.Int, req.user.id)
    .input('empFp', sql.NVarChar(50), req.user.fingerprint)
    .input('empName', sql.NVarChar(150), req.user.name)
    .input('dept', sql.NVarChar(150), req.user.dept)
    .input('buffet', sql.NVarChar(100), targetBuffet)
    .input('category', sql.NVarChar(150), item.category_name || 'عام')
    .input('itemName', sql.NVarChar(150), item.displayName)
    .input('price', sql.Decimal(10, 2), item.price)
    .input('sugarVal', sql.NVarChar(80), sugarVal)
    .input('milkVal', sql.NVarChar(80), milkVal)
    .input('details', sql.NVarChar(400), detailsText)
    .input('notes', sql.NVarChar(500), notes)
    .input('status', sql.NVarChar(40), 'قيد الانتظار')
    .query(`
      INSERT INTO dbo.orders (
        user_id, employee_fp, employee_name, dept, buffet, category, item_name,
        price, sugar_val, milk_val, details, notes, status, is_guest
      )
      OUTPUT INSERTED.*
      VALUES (
        @userId, @empFp, @empName, @dept, @buffet, @category, @itemName,
        @price, @sugarVal, @milkVal, @details, @notes, @status, 0
      )
    `);

  const order = mapOrderRow(inserted.recordset[0]);
  broadcast({ type: 'orders', buffet: targetBuffet }, (u) => u.role === 'super_admin' || u.buffet === targetBuffet || u.fingerprint === req.user.fingerprint);
  res.status(201).json({ order });
}));

router.post('/orders/guest', requireAuth, requireRole(isAdminLikeRole), asyncHandler(async (req, res) => {
  const selectedBuffet = String(req.body?.buffet || '').trim();
  const pool = await getPool();
  const bCheck = await pool.request()
    .input('name', sql.NVarChar(100), selectedBuffet)
    .query('SELECT name FROM dbo.buffets WHERE name = @name');
  if (bCheck.recordset.length === 0) {
    return res.status(400).json({ error: 'برجاء اختيار بوفيه صحيح' });
  }

  const inserted = await pool.request()
    .input('userId', sql.Int, req.user.id)
    .input('empFp', sql.NVarChar(50), req.user.fingerprint)
    .input('empName', sql.NVarChar(150), req.user.name)
    .input('dept', sql.NVarChar(150), req.user.dept)
    .input('buffet', sql.NVarChar(100), selectedBuffet)
    .input('managerBuffet', sql.NVarChar(100), req.user.buffet)
    .input('category', sql.NVarChar(150), 'ضيافة')
    .input('itemName', sql.NVarChar(150), '🚨 ضيافة (لم يتم التسجيل بعد)')
    .input('details', sql.NVarChar(400), `ضيافة مطلوبة في مكتب: ${req.user.name} (${req.user.dept})`)
    .input('status', sql.NVarChar(40), 'قيد الانتظار')
    .query(`
      INSERT INTO dbo.orders (
        user_id, employee_fp, employee_name, dept, buffet, manager_buffet, category, item_name,
        price, sugar_val, milk_val, details, notes, status, is_guest
      )
      OUTPUT INSERTED.*
      VALUES (
        @userId, @empFp, @empName, @dept, @buffet, @managerBuffet, @category, @itemName,
        0, N'غير متاح', N'غير متاح', @details, N'', @status, 1
      )
    `);

  const order = mapOrderRow(inserted.recordset[0]);
  broadcast({ type: 'orders', buffet: selectedBuffet }, (u) => u.role === 'super_admin' || u.buffet === selectedBuffet || u.buffet === req.user.buffet || u.fingerprint === req.user.fingerprint);
  res.status(201).json({ order });
}));

router.patch('/orders/:id/status', requireAuth, asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const newStatus = String(req.body?.status || '').trim();
  const validStatuses = ['قيد الانتظار', 'جاري التحضير', 'جاهز للاستلام', 'تم الاستلام', 'مرفوض'];
  if (Number.isNaN(id) || !validStatuses.includes(newStatus)) {
    return res.status(400).json({ error: 'بيانات تحديث الحالة غير صالحة' });
  }

  const pool = await getPool();
  const order = (await pool.request().input('id', sql.Int, id).query('SELECT * FROM dbo.orders WHERE id = @id')).recordset[0];
  if (!order) return res.status(404).json({ error: 'الطلب غير موجود' });

  const isOwner = order.employee_fp === req.user.fingerprint;
  const isBuffetStaff = req.user.role === 'buffet' && order.buffet === req.user.buffet;
  const isSuper = req.user.role === 'super_admin';

  if (newStatus === 'تم الاستلام' && (isOwner || isSuper)) {
    // Allowed
  } else if ((isBuffetStaff || isSuper) && ['جاري التحضير', 'جاهز للاستلام', 'مرفوض'].includes(newStatus)) {
    // Allowed
  } else {
    return res.status(403).json({ error: 'ليس لديك صلاحية تغيير حالة هذا الطلب' });
  }

  const request = pool.request()
    .input('id', sql.Int, id)
    .input('status', sql.NVarChar(40), newStatus);

  let executedClause = '';
  if (newStatus === 'جاهز للاستلام') {
    executedClause = ', executed_at = SYSDATETIME()';
  } else if (newStatus === 'تم الاستلام') {
    executedClause = ', executed_at = ISNULL(executed_at, SYSDATETIME())';
  }

  await request.query(`UPDATE dbo.orders SET status = @status${executedClause} WHERE id = @id`);

  broadcast({ type: 'orders', buffet: order.buffet }, (u) => u.role === 'super_admin' || u.buffet === order.buffet || u.fingerprint === order.employee_fp);
  res.json({ ok: true });
}));

router.post('/orders/:id/guest-complete', requireAuth, requireRole((r) => r === 'buffet' || r === 'super_admin'), asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const drinks = Array.isArray(req.body?.drinks) ? req.body.drinks : [];
  if (Number.isNaN(id) || drinks.length < 1 || drinks.length > MAX_GUEST_DRINKS) {
    return res.status(400).json({ error: `عدد المشروبات يجب أن يكون بين 1 و ${MAX_GUEST_DRINKS}` });
  }

  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const orig = (await new sql.Request(tx)
      .input('id', sql.Int, id)
      .query(`SELECT * FROM dbo.orders WHERE id = @id AND is_guest = 1 AND status <> N'تم الاستلام'`)).recordset[0];
    if (!orig) {
      await tx.rollback();
      return res.status(404).json({ error: 'طلب الضيافة غير موجود أو تم تسجيله بالفعل' });
    }
    if (req.user.role === 'buffet' && orig.buffet !== req.user.buffet) {
      await tx.rollback();
      return res.status(403).json({ error: 'هذا الطلب تابع لبوفيه آخر' });
    }

    const menuRes = await new sql.Request(tx).query(`
      SELECT m.id, m.name, m.price, m.has_sugar, m.sugar_options, m.has_milk, c.name AS category_name
      FROM dbo.menu_items m
      INNER JOIN dbo.categories c ON c.id = m.category_id
    `);
    const menuMap = new Map(menuRes.recordset.map((m) => [m.id, m]));

    for (const d of drinks) {
      const mItem = menuMap.get(parseInt(d?.menuItemId, 10));
      if (!mItem) {
        await tx.rollback();
        return res.status(400).json({ error: 'أحد الأصناف المختارة غير موجود أو تم حذفه، يرجى إعادة فتح النافذة' });
      }
      const allowSugar = Boolean(mItem.has_sugar);
      const allowMilk = Boolean(mItem.has_milk);
      const allowedSugars = parseSugarOptions(mItem.sugar_options, allowSugar);
      const sugarVal = allowSugar
        ? (allowedSugars.includes(String(d.sugarVal || '').trim()) ? String(d.sugarVal).trim() : (allowedSugars[0] || 'معلقتين'))
        : 'غير متاح';
      const milkVal = allowMilk
        ? (d.milkVal === 'مع حليب' ? 'مع حليب' : 'بدون حليب')
        : 'غير متاح';
      const notesVal = String(d.notes || '').trim().slice(0, 500);
      const detailsParts = ['ضيافة'];
      if (allowSugar) detailsParts.push(sugarVal);
      if (allowMilk) detailsParts.push(milkVal);

      await new sql.Request(tx)
        .input('userId', sql.Int, orig.user_id)
        .input('empFp', sql.NVarChar(50), orig.employee_fp)
        .input('empName', sql.NVarChar(150), `${orig.employee_name} (ضيوف)`)
        .input('dept', sql.NVarChar(150), orig.dept)
        .input('buffet', sql.NVarChar(100), orig.buffet)
        .input('managerBuffet', sql.NVarChar(100), orig.manager_buffet)
        .input('category', sql.NVarChar(150), mItem.category_name || 'ضيافة')
        .input('itemName', sql.NVarChar(150), mItem.name)
        .input('price', sql.Decimal(10, 2), mItem.price)
        .input('sugarVal', sql.NVarChar(80), sugarVal)
        .input('milkVal', sql.NVarChar(80), milkVal)
        .input('details', sql.NVarChar(400), detailsParts.join(' - '))
        .input('notes', sql.NVarChar(500), notesVal)
        .input('status', sql.NVarChar(40), 'تم الاستلام')
        .input('createdAt', sql.DateTime2, orig.created_at)
        .query(`
          INSERT INTO dbo.orders (
            user_id, employee_fp, employee_name, dept, buffet, manager_buffet, category, item_name,
            price, sugar_val, milk_val, details, notes, status, is_guest, created_at, executed_at
          )
          VALUES (
            @userId, @empFp, @empName, @dept, @buffet, @managerBuffet, @category, @itemName,
            @price, @sugarVal, @milkVal, @details, @notes, @status, 1, @createdAt, SYSDATETIME()
          )
        `);
    }

    await new sql.Request(tx).input('id', sql.Int, id).query('DELETE FROM dbo.orders WHERE id = @id');
    await tx.commit();

    broadcast({ type: 'orders', buffet: orig.buffet }, (u) => u.role === 'super_admin' || u.buffet === orig.buffet || u.buffet === orig.manager_buffet || u.fingerprint === orig.employee_fp);
    res.json({ ok: true });
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}));

router.get('/orders/export', requireAuth, requireRole(isAdminLikeRole), asyncHandler(async (req, res) => {
  const pool = await getPool();
  const today = formatDateLocal(new Date());
  const dateFilter = String(req.query.date || today);
  const rows = await fetchOrdersForUser(pool, req.user, dateFilter, 25000);

  const sugarToNum = (s) => {
    const map = {
      'بدون سكر': 0,
      'نص معلقة': 0.5,
      'معلقة': 1,
      'معلقة ونص': 1.5,
      'معلقتين': 2,
      'معلقتين ونص': 2.5,
      'تلت معالق': 3,
      'غير متاح': '-'
    };
    return Object.prototype.hasOwnProperty.call(map, s) ? map[s] : (s || '-');
  };

  let csv = '\uFEFF';
  csv += 'التاريخ,ميعاد الطلب,ميعاد التنفيذ,اسم الموظف,الإدارة,البوفيه,التصنيف,الصنف,ملاحظات,كمية السكر (ملاعق),حليب,السعر (ج.م),حالة الطلب\n';
  for (const o of rows) {
    csv += [
      csvCell(o.date),
      csvCell(o.time),
      csvCell(o.executedTime || '-'),
      csvCell(o.employee),
      csvCell(o.dept),
      csvCell(o.buffet),
      csvCell(o.category || 'عام'),
      csvCell(o.item),
      csvCell(o.notes || ''),
      csvCell(sugarToNum(o.sugarVal)),
      csvCell(o.milkVal || '-'),
      csvCell(o.price),
      csvCell(o.status)
    ].join(',') + '\n';
  }

  const label = dateFilter === 'all' ? 'all' : dateFilter;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="buffet-report-${label}.csv"`);
  res.send(csv);
}));

/* ==================== USERS ==================== */

router.get('/users', requireAuth, requireRole(canManageUsersRole), asyncHandler(async (_req, res) => {
  const pool = await getPool();
  const result = await pool.request().query('SELECT id, fingerprint, name, dept, role, buffet, created_at FROM dbo.users ORDER BY id ASC');
  res.json({ users: result.recordset });
}));

router.post('/users', requireAuth, requireRole(canManageUsersRole), asyncHandler(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const dept = String(req.body?.dept || '').trim();
  const fingerprint = String(req.body?.fingerprint || '').trim();
  const password = String(req.body?.password || '');
  const role = String(req.body?.role || '').trim();
  let buffet = String(req.body?.buffet || '').trim();

  if (!name || !dept || !fingerprint || !password || !VALID_ROLES.includes(role)) {
    return res.status(400).json({ error: 'برجاء استكمال جميع البيانات بشكل صحيح' });
  }
  if (password.length < 3) {
    return res.status(400).json({ error: 'كلمة المرور قصيرة جداً' });
  }
  if (req.user.role !== 'super_admin' && isProtectedAdminRole(role)) {
    return res.status(403).json({ error: 'ليس لديك صلاحية إنشاء حساب مدير' });
  }
  if (role === 'super_admin' && !buffet) buffet = 'الكل';

  const pool = await getPool();
  const dup = await pool.request()
    .input('fp', sql.NVarChar(50), fingerprint)
    .query('SELECT id FROM dbo.users WHERE fingerprint = @fp');
  if (dup.recordset.length > 0) {
    return res.status(409).json({ error: 'رقم البصمة مسجل مسبقاً' });
  }

  const inserted = await pool.request()
    .input('fp', sql.NVarChar(50), fingerprint)
    .input('name', sql.NVarChar(150), name)
    .input('dept', sql.NVarChar(150), dept)
    .input('hash', sql.NVarChar(255), hashPassword(password))
    .input('role', sql.NVarChar(30), role)
    .input('buffet', sql.NVarChar(100), buffet || 'Alex 1')
    .query(`
      INSERT INTO dbo.users (fingerprint, name, dept, password_hash, role, buffet)
      OUTPUT INSERTED.id, INSERTED.fingerprint, INSERTED.name, INSERTED.dept, INSERTED.role, INSERTED.buffet
      VALUES (@fp, @name, @dept, @hash, @role, @buffet)
    `);

  broadcast({ type: 'users' }, (u) => canManageUsersRole(u.role));
  res.status(201).json({ user: inserted.recordset[0] });
}));

router.put('/users/:id', requireAuth, requireRole(canManageUsersRole), asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const name = String(req.body?.name || '').trim();
  const dept = String(req.body?.dept || '').trim();
  const fingerprint = String(req.body?.fingerprint || '').trim();
  const password = String(req.body?.password || '');
  const role = String(req.body?.role || '').trim();
  const buffet = String(req.body?.buffet || '').trim();

  if (Number.isNaN(id) || !name || !dept || !fingerprint || !VALID_ROLES.includes(role)) {
    return res.status(400).json({ error: 'بيانات المستخدم غير صالحة' });
  }

  const pool = await getPool();
  const target = (await pool.request().input('id', sql.Int, id).query('SELECT * FROM dbo.users WHERE id = @id')).recordset[0];
  if (!target) return res.status(404).json({ error: 'المستخدم غير موجود' });

  if (req.user.role !== 'super_admin' && (isProtectedAdminRole(target.role) || isProtectedAdminRole(role))) {
    return res.status(403).json({ error: 'ليس لديك صلاحية تعديل هذا الحساب أو تعيين هذه الصلاحية' });
  }

  const dup = await pool.request()
    .input('fp', sql.NVarChar(50), fingerprint)
    .input('id', sql.Int, id)
    .query('SELECT id FROM dbo.users WHERE fingerprint = @fp AND id <> @id');
  if (dup.recordset.length > 0) {
    return res.status(409).json({ error: 'رقم البصمة مستخدم بالفعل لحساب آخر' });
  }

  const request = pool.request()
    .input('id', sql.Int, id)
    .input('fp', sql.NVarChar(50), fingerprint)
    .input('name', sql.NVarChar(150), name)
    .input('dept', sql.NVarChar(150), dept)
    .input('role', sql.NVarChar(30), role)
    .input('buffet', sql.NVarChar(100), buffet || target.buffet);

  let setPass = '';
  if (password) {
    if (password.length < 3) return res.status(400).json({ error: 'كلمة المرور قصيرة جداً' });
    request.input('hash', sql.NVarChar(255), hashPassword(password));
    setPass = ', password_hash = @hash';
  }

  const updated = await request.query(`
    UPDATE dbo.users
    SET fingerprint = @fp, name = @name, dept = @dept, role = @role, buffet = @buffet, updated_at = SYSDATETIME()${setPass}
    OUTPUT INSERTED.id, INSERTED.fingerprint, INSERTED.name, INSERTED.dept, INSERTED.role, INSERTED.buffet
    WHERE id = @id
  `);

  // Keep order employee_fp in sync if fingerprint changed
  if (target.fingerprint !== fingerprint) {
    await pool.request()
      .input('oldFp', sql.NVarChar(50), target.fingerprint)
      .input('newFp', sql.NVarChar(50), fingerprint)
      .query('UPDATE dbo.orders SET employee_fp = @newFp WHERE employee_fp = @oldFp');
  }

  broadcast({ type: 'users' }, (u) => canManageUsersRole(u.role));
  res.json({ user: updated.recordset[0] });
}));

router.delete('/users/:id', requireAuth, requireRole(canManageUsersRole), asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'معرف المستخدم غير صحيح' });
  if (id === req.user.id) return res.status(400).json({ error: 'لا يمكنك حذف حسابك الحالي' });

  const pool = await getPool();
  const target = (await pool.request().input('id', sql.Int, id).query('SELECT role FROM dbo.users WHERE id = @id')).recordset[0];
  if (!target) return res.status(404).json({ error: 'المستخدم غير موجود' });

  if (req.user.role !== 'super_admin' && isProtectedAdminRole(target.role)) {
    return res.status(403).json({ error: 'ليس لديك صلاحية حذف هذا الحساب' });
  }

  await pool.request().input('id', sql.Int, id).query('DELETE FROM dbo.users WHERE id = @id');
  broadcast({ type: 'users' }, (u) => canManageUsersRole(u.role));
  res.json({ ok: true });
}));

/* ==================== ERROR HANDLER ==================== */

router.use((err, _req, res, _next) => {
  console.error('[API Error]', err);
  res.status(500).json({ error: 'حدث خطأ داخلي في الخادم، يرجى المحاولة لاحقاً' });
});

module.exports = router;
