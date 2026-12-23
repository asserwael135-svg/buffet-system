const fs = require('fs');
const path = require('path');
const config = require('./config');
const { sql, getPool, closePool } = require('./db');
const { hashPassword } = require('./auth');

const DEFAULT_BUFFETS = [
  'Alex 1', 'Alex 3', 'Alex 5', 'Alex 6', 'Alex 7', 'Alex 8',
  'Alex 9', 'Alex 10', 'Alex 11', 'Alex 12', 'Export', 'Land Mark', 'Chap'
];

const DEFAULT_SUGAR_OPTIONS = [
  'بدون سكر',
  'نص معلقة',
  'معلقة',
  'معلقة ونص',
  'معلقتين',
  'معلقتين ونص',
  'تلت معالق'
];

const DEFAULT_CATEGORIES = [
  { name: 'مشروبات ساخنة', icon: '☕', sortOrder: 1 },
  { name: 'مشروبات باردة وعصائر', icon: '🧃', sortOrder: 2 },
  { name: 'مأكولات وسناكس', icon: '🥐', sortOrder: 3 }
];

const DEFAULT_MENU_ITEMS = [
  { name: 'شاي أحمر', category: 'مشروبات ساخنة', price: 10, icon: '☕', hasSugar: true, sugarOptions: DEFAULT_SUGAR_OPTIONS, hasMilk: true },
  { name: 'قهوة', category: 'مشروبات ساخنة', price: 20, icon: '☕', hasSugar: true, sugarOptions: DEFAULT_SUGAR_OPTIONS, hasMilk: false },
  { name: 'نسكافيه', category: 'مشروبات ساخنة', price: 25, icon: '🥛', hasSugar: true, sugarOptions: DEFAULT_SUGAR_OPTIONS, hasMilk: true },
  { name: 'ماء معدني', category: 'مشروبات باردة وعصائر', price: 5, icon: '💧', hasSugar: false, sugarOptions: [], hasMilk: false },
  { name: 'كرواسون', category: 'مأكولات وسناكس', price: 30, icon: '🥐', hasSugar: false, sugarOptions: [], hasMilk: false }
];

async function initDatabase() {
  fs.mkdirSync(config.uploadDir, { recursive: true });
  const pool = await getPool();

  // Execute schema statements
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  await pool.request().batch(schemaSql);

  // Seed buffets if empty
  const buffetCount = (await pool.request().query('SELECT COUNT(*) AS cnt FROM dbo.buffets')).recordset[0].cnt;
  if (buffetCount === 0) {
    for (const name of DEFAULT_BUFFETS) {
      await pool.request()
        .input('name', sql.NVarChar(100), name)
        .query('INSERT INTO dbo.buffets (name) VALUES (@name)');
    }
    console.log(`[DB] Seeded ${DEFAULT_BUFFETS.length} buffets.`);
  }

  // Seed categories if empty
  const catCount = (await pool.request().query('SELECT COUNT(*) AS cnt FROM dbo.categories')).recordset[0].cnt;
  if (catCount === 0) {
    for (const cat of DEFAULT_CATEGORIES) {
      await pool.request()
        .input('name', sql.NVarChar(150), cat.name)
        .input('icon', sql.NVarChar(500), cat.icon)
        .input('sortOrder', sql.Int, cat.sortOrder)
        .query('INSERT INTO dbo.categories (name, icon, sort_order) VALUES (@name, @icon, @sortOrder)');
    }
    console.log(`[DB] Seeded ${DEFAULT_CATEGORIES.length} categories.`);
  }

  // Seed menu items if empty
  const menuCount = (await pool.request().query('SELECT COUNT(*) AS cnt FROM dbo.menu_items')).recordset[0].cnt;
  if (menuCount === 0) {
    const cats = (await pool.request().query('SELECT id, name FROM dbo.categories')).recordset;
    const catMap = new Map(cats.map((c) => [c.name, c.id]));
    for (const item of DEFAULT_MENU_ITEMS) {
      const catId = catMap.get(item.category) || cats[0].id;
      await pool.request()
        .input('categoryId', sql.Int, catId)
        .input('name', sql.NVarChar(150), item.name)
        .input('price', sql.Decimal(10, 2), item.price)
        .input('icon', sql.NVarChar(500), item.icon)
        .input('hasSugar', sql.Bit, item.hasSugar ? 1 : 0)
        .input('sugarOptions', sql.NVarChar(sql.MAX), JSON.stringify(item.sugarOptions))
        .input('hasMilk', sql.Bit, item.hasMilk ? 1 : 0)
        .query(`
          INSERT INTO dbo.menu_items (category_id, name, price, icon, has_sugar, sugar_options, has_milk)
          VALUES (@categoryId, @name, @price, @icon, @hasSugar, @sugarOptions, @hasMilk)
        `);
    }
    console.log(`[DB] Seeded ${DEFAULT_MENU_ITEMS.length} menu items.`);
  }

  // Seed default accounts ONLY if users table is empty
  const userCount = (await pool.request().query('SELECT COUNT(*) AS cnt FROM dbo.users')).recordset[0].cnt;
  if (userCount === 0) {
    const superHash = hashPassword(config.seed.superAdminPass);
    const mgrHash = hashPassword(config.seed.managerPass);

    await pool.request()
      .input('fp', sql.NVarChar(50), config.seed.superAdminFp)
      .input('name', sql.NVarChar(150), 'المدير العام')
      .input('dept', sql.NVarChar(150), 'الإدارة العليا')
      .input('hash', sql.NVarChar(255), superHash)
      .input('role', sql.NVarChar(30), 'super_admin')
      .input('buffet', sql.NVarChar(100), 'الكل')
      .query(`
        INSERT INTO dbo.users (fingerprint, name, dept, password_hash, role, buffet)
        VALUES (@fp, @name, @dept, @hash, @role, @buffet)
      `);

    await pool.request()
      .input('fp', sql.NVarChar(50), config.seed.managerFp)
      .input('name', sql.NVarChar(150), 'مدير أليكس 1')
      .input('dept', sql.NVarChar(150), 'إدارة اليكس')
      .input('hash', sql.NVarChar(255), mgrHash)
      .input('role', sql.NVarChar(30), 'manager')
      .input('buffet', sql.NVarChar(100), 'Alex 1')
      .query(`
        INSERT INTO dbo.users (fingerprint, name, dept, password_hash, role, buffet)
        VALUES (@fp, @name, @dept, @hash, @role, @buffet)
      `);

    console.warn(`[DB] Seeded initial admin accounts (FP: ${config.seed.superAdminFp}, ${config.seed.managerFp}). Change their passwords immediately!`);
  }
}

if (require.main === module) {
  initDatabase()
    .then(async () => {
      console.log('[DB] Initialization completed successfully.');
      await closePool();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('[DB] Initialization failed:', err);
      await closePool().catch(() => {});
      process.exit(1);
    });
}

module.exports = { initDatabase, DEFAULT_SUGAR_OPTIONS };
