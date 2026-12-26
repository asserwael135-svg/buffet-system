/* Static Demo API adapter for GitHub Pages / Laptop preview ONLY.
 * Mirrors window.BuffetAPI using browser localStorage so friends can test all roles
 * without running Node.js or SQL Server. NOT used by the production Express server.
 */
window.BuffetAPI = (function () {
  const PREFIX = 'buffet_demo_v1_';
  const SESSION_KEY = PREFIX + 'current_user';

  const DEFAULT_BUFFETS = [
    'Alex 1', 'Alex 3', 'Alex 5', 'Alex 6', 'Alex 7', 'Alex 8',
    'Alex 9', 'Alex 10', 'Alex 11', 'Alex 12', 'Export', 'Land Mark', 'Chap'
  ];

  const DEFAULT_SUGAR = [
    'بدون سكر', 'نص معلقة', 'معلقة', 'معلقة ونص', 'معلقتين', 'معلقتين ونص', 'تلت معالق'
  ];

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function nowTimeStr() {
    return new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  }

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function write(key, val) {
    localStorage.setItem(PREFIX + key, JSON.stringify(val));
  }

  function seedIfNeeded() {
    if (localStorage.getItem(PREFIX + 'seeded')) return;

    const today = todayStr();
    write('buffets', DEFAULT_BUFFETS);
    write('categories', [
      { id: 1, name: 'مشروبات ساخنة', icon: '☕' },
      { id: 2, name: 'مشروبات باردة وعصائر', icon: '🧃' },
      { id: 3, name: 'مأكولات وسناكس', icon: '🥐' }
    ]);
    write('users', [
      { id: 1, fingerprint: '000', password: '123', name: 'المدير العام', dept: 'الإدارة العليا', role: 'super_admin', buffet: 'الكل' },
      { id: 2, fingerprint: '111', password: '123', name: 'مدير أليكس 1', dept: 'إدارة أليكس', role: 'manager', buffet: 'Alex 1' },
      { id: 3, fingerprint: '222', password: '123', name: 'محمود عامل البوفيه', dept: 'البوفيه', role: 'buffet', buffet: 'Alex 1' },
      { id: 4, fingerprint: '333', password: '123', name: 'أحمد علي', dept: 'الحسابات', role: 'employee', buffet: 'Alex 1' },
      { id: 5, fingerprint: '444', password: '123', name: 'سارة حسن', dept: 'المبيعات', role: 'general_employee', buffet: 'Alex 1' }
    ]);
    write('menu', [
      { id: 1, categoryId: 1, category: 'مشروبات ساخنة', name: 'شاي أحمر', price: 10, icon: '☕', hasSugar: true, sugarOptions: [...DEFAULT_SUGAR], hasMilk: true },
      { id: 2, categoryId: 1, category: 'مشروبات ساخنة', name: 'قهوة', price: 20, icon: '☕', hasSugar: true, sugarOptions: [...DEFAULT_SUGAR], hasMilk: false },
      { id: 3, categoryId: 1, category: 'مشروبات ساخنة', name: 'نسكافيه', price: 25, icon: '🥛', hasSugar: true, sugarOptions: [...DEFAULT_SUGAR], hasMilk: true },
      { id: 4, categoryId: 2, category: 'مشروبات باردة وعصائر', name: 'ماء معدني', price: 5, icon: '💧', hasSugar: false, sugarOptions: [], hasMilk: false },
      { id: 5, categoryId: 3, category: 'مأكولات وسناكس', name: 'كرواسون', price: 30, icon: '🥐', hasSugar: false, sugarOptions: [], hasMilk: false }
    ]);
    write('personal', []);
    write('orders', [
      {
        id: 101, userId: 4, employeeFp: '333', employee: 'أحمد علي', dept: 'الحسابات',
        buffet: 'Alex 1', managerBuffet: null, category: 'مشروبات ساخنة', item: 'شاي أحمر',
        price: 10, sugarVal: 'معلقتين', milkVal: 'بدون حليب', details: 'معلقتين - بدون حليب',
        notes: 'كوباية زجاج من فضلك', status: 'قيد الانتظار', isGuest: false,
        createdAt: new Date().toISOString(), executedAt: null, date: today, time: nowTimeStr(), executedTime: '-'
      },
      {
        id: 102, userId: 2, employeeFp: '111', employee: 'مدير أليكس 1', dept: 'إدارة أليكس',
        buffet: 'Alex 1', managerBuffet: 'Alex 1', category: 'ضيافة', item: '🚨 ضيافة (لم يتم التسجيل بعد)',
        price: 0, sugarVal: 'غير متاح', milkVal: 'غير متاح', details: 'ضيافة مطلوبة في مكتب: مدير أليكس 1 (إدارة أليكس)',
        notes: '', status: 'قيد الانتظار', isGuest: true,
        createdAt: new Date().toISOString(), executedAt: null, date: today, time: nowTimeStr(), executedTime: '-'
      }
    ]);
    localStorage.setItem(PREFIX + 'seeded', '1');
  }

  function stripPass(u) {
    const { password, ...rest } = u;
    return rest;
  }

  function getCurrentUser() {
    seedIfNeeded();
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) throw new Error('يجب تسجيل الدخول أولاً');
    return JSON.parse(raw);
  }

  function filterOrders(user, dateFilter) {
    const all = read('orders', []);
    return all.filter((o) => {
      if (dateFilter && dateFilter !== 'all' && o.date !== dateFilter) return false;
      if (user.role === 'super_admin') return true;
      if (user.role === 'buffet') return o.buffet === user.buffet && !['جاهز للاستلام', 'تم الاستلام', 'مرفوض'].includes(o.status);
      if (['manager', 'admin', 'manager_employee'].includes(user.role)) {
        return o.buffet === user.buffet || o.managerBuffet === user.buffet || o.employeeFp === user.fingerprint;
      }
      return o.employeeFp === user.fingerprint;
    });
  }

  function csvCell(v) {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  }

  seedIfNeeded();

  return {
    isDemo: true,
    async login(fp, pass) {
      seedIfNeeded();
      const u = read('users', []).find((x) => x.fingerprint === String(fp).trim() && x.password === String(pass));
      if (!u) throw new Error('رقم البصمة أو كلمة المرور غير صحيحة');
      const safe = stripPass(u);
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(safe));
      return { user: safe };
    },
    async logout() {
      sessionStorage.removeItem(SESSION_KEY);
      return { ok: true };
    },
    async me() {
      return { user: getCurrentUser() };
    },
    async bootstrap(date) {
      const user = getCurrentUser();
      const today = todayStr();
      const df = date || today;
      const allOrders = read('orders', []);
      return {
        user,
        today,
        defaultSugarOptions: DEFAULT_SUGAR,
        buffets: read('buffets', DEFAULT_BUFFETS),
        categories: read('categories', []),
        menuItems: read('menu', []),
        personalMenuItems: read('personal', []).filter((p) => p.ownerId === user.id),
        orders: filterOrders(user, user.role === 'buffet' ? 'all' : df),
        myActiveOrders: user.role === 'buffet' ? [] : allOrders.filter((o) => o.employeeFp === user.fingerprint && !['تم الاستلام', 'مرفوض'].includes(o.status)),
        users: ['super_admin', 'manager', 'admin'].includes(user.role) ? read('users', []).map(stripPass) : []
      };
    },
    async uploadImage(dataUrl) {
      return { url: dataUrl };
    },
    async getCategories() { return { categories: read('categories', []) }; },
    async createCategory(payload) {
      const cats = read('categories', []);
      if (cats.some((c) => c.name === payload.name)) throw new Error('هذا التصنيف موجود بالفعل');
      const next = { id: Date.now(), name: payload.name, icon: payload.icon || '🍽️' };
      cats.push(next);
      write('categories', cats);
      return { category: next };
    },
    async deleteCategory(id) {
      const cats = read('categories', []);
      if (cats.length <= 1) throw new Error('يجب أن يبقى تصنيف واحد على الأقل');
      const remaining = cats.filter((c) => c.id !== id);
      const fallback = remaining[0];
      const menu = read('menu', []).map((m) => m.categoryId === id ? { ...m, categoryId: fallback.id, category: fallback.name } : m);
      write('categories', remaining);
      write('menu', menu);
      return { ok: true };
    },
    async getMenu() { return { menuItems: read('menu', []) }; },
    async createMenuItem(payload) {
      const cats = read('categories', []);
      const cat = cats.find((c) => c.id === payload.categoryId) || cats[0];
      const menu = read('menu', []);
      const id = Date.now();
      menu.push({ ...payload, id, categoryId: cat.id, category: cat.name });
      write('menu', menu);
      return { id };
    },
    async updateMenuItem(id, payload) {
      const cats = read('categories', []);
      const cat = cats.find((c) => c.id === payload.categoryId) || cats[0];
      const menu = read('menu', []).map((m) => m.id === id ? { ...m, ...payload, id, categoryId: cat.id, category: cat.name } : m);
      write('menu', menu);
      return { ok: true };
    },
    async toggleMenuItem(id, field) {
      const menu = read('menu', []).map((m) => {
        if (m.id !== id) return m;
        const next = !Boolean(m[field]);
        return { ...m, [field]: next, ...(field === 'hasSugar' && next && (!m.sugarOptions || !m.sugarOptions.length) ? { sugarOptions: [...DEFAULT_SUGAR] } : {}) };
      });
      write('menu', menu);
      return { ok: true };
    },
    async deleteMenuItem(id) {
      write('menu', read('menu', []).filter((m) => m.id !== id));
      return { ok: true };
    },
    async getPersonalMenu() {
      const user = getCurrentUser();
      return { personalMenuItems: read('personal', []).filter((p) => p.ownerId === user.id) };
    },
    async createPersonalItem(payload) {
      const user = getCurrentUser();
      const list = read('personal', []);
      const item = {
        id: Date.now(), ownerId: user.id, name: payload.name, category: 'مشروباتي الخاصة',
        price: Number(payload.price) || 0, icon: payload.icon || '⭐',
        hasSugar: payload.hasSugar !== false, sugarOptions: payload.hasSugar !== false ? [...DEFAULT_SUGAR] : [],
        hasMilk: payload.hasMilk !== false
      };
      list.push(item);
      write('personal', list);
      return { item };
    },
    async deletePersonalItem(id) {
      const user = getCurrentUser();
      write('personal', read('personal', []).filter((p) => !(p.id === id && p.ownerId === user.id)));
      return { ok: true };
    },
    async getOrders(date) {
      const user = getCurrentUser();
      const all = read('orders', []);
      return {
        orders: filterOrders(user, user.role === 'buffet' ? 'all' : (date || todayStr())),
        myActiveOrders: user.role === 'buffet' ? [] : all.filter((o) => o.employeeFp === user.fingerprint && !['تم الاستلام', 'مرفوض'].includes(o.status))
      };
    },
    async createOrder(payload) {
      const user = getCurrentUser();
      const item = payload.isPersonal
        ? read('personal', []).find((m) => m.id === payload.itemId && m.ownerId === user.id)
        : read('menu', []).find((m) => m.id === payload.itemId);
      if (!item) throw new Error('الصنف المختار غير موجود');
      const allowSugar = item.hasSugar !== false;
      const allowMilk = item.hasMilk !== false;
      const sugarVal = allowSugar ? (payload.sugarVal || 'معلقتين') : 'غير متاح';
      const milkVal = allowMilk ? (payload.milkVal || 'بدون حليب') : 'غير متاح';
      const details = [allowSugar ? sugarVal : null, allowMilk ? milkVal : null].filter(Boolean).join(' - ') || 'بدون إضافات';
      const targetBuffet = (user.role === 'general_employee' || user.buffet === 'الكل') ? (payload.buffet || 'Alex 1') : user.buffet;
      const order = {
        id: Date.now(), userId: user.id, employeeFp: user.fingerprint, employee: user.name,
        dept: user.dept, buffet: targetBuffet, managerBuffet: null,
        category: payload.isPersonal ? 'مشروب خاص ⭐' : (item.category || 'عام'),
        item: payload.isPersonal ? `${item.name} ⭐` : item.name,
        price: item.price, sugarVal, milkVal, details, notes: payload.notes || '',
        status: 'قيد الانتظار', isGuest: false,
        createdAt: new Date().toISOString(), executedAt: null, date: todayStr(), time: nowTimeStr(), executedTime: '-'
      };
      const all = read('orders', []);
      all.unshift(order);
      write('orders', all);
      return { order };
    },
    async createGuestAlert(buffet) {
      const user = getCurrentUser();
      const order = {
        id: Date.now(), userId: user.id, employeeFp: user.fingerprint, employee: user.name,
        dept: user.dept, buffet, managerBuffet: user.buffet,
        category: 'ضيافة', item: '🚨 ضيافة (لم يتم التسجيل بعد)', price: 0,
        sugarVal: 'غير متاح', milkVal: 'غير متاح',
        details: `ضيافة مطلوبة في مكتب: ${user.name} (${user.dept})`, notes: '',
        status: 'قيد الانتظار', isGuest: true,
        createdAt: new Date().toISOString(), executedAt: null, date: todayStr(), time: nowTimeStr(), executedTime: '-'
      };
      const all = read('orders', []);
      all.unshift(order);
      write('orders', all);
      return { order };
    },
    async updateOrderStatus(id, status) {
      write('orders', read('orders', []).map((o) => {
        if (o.id !== id) return o;
        const patch = { status };
        if (status === 'جاهز للاستلام' || (status === 'تم الاستلام' && !o.executedAt)) {
          patch.executedAt = new Date().toISOString();
          patch.executedTime = nowTimeStr();
        }
        return { ...o, ...patch };
      }));
      return { ok: true };
    },
    async completeGuestOrder(id, drinks) {
      const all = read('orders', []);
      const idx = all.findIndex((o) => o.id === id);
      if (idx === -1) throw new Error('طلب الضيافة غير موجود');
      const orig = all[idx];
      const menu = read('menu', []);
      const created = drinks.map((d, i) => {
        const m = menu.find((x) => x.id === d.menuItemId);
        if (!m) throw new Error('أحد الأصناف المختارة غير موجود');
        const allowSugar = m.hasSugar !== false;
        const allowMilk = m.hasMilk !== false;
        const sugarVal = allowSugar ? (d.sugarVal || 'معلقتين') : 'غير متاح';
        const milkVal = allowMilk ? (d.milkVal || 'بدون حليب') : 'غير متاح';
        return {
          id: Date.now() + i + 1, userId: orig.userId, employeeFp: orig.employeeFp,
          employee: `${orig.employee} (ضيوف)`, dept: orig.dept, buffet: orig.buffet,
          managerBuffet: orig.managerBuffet, category: m.category || 'ضيافة',
          item: m.name, price: m.price, sugarVal, milkVal,
          details: ['ضيافة', allowSugar ? sugarVal : null, allowMilk ? milkVal : null].filter(Boolean).join(' - '),
          notes: d.notes || '', status: 'تم الاستلام', isGuest: true,
          createdAt: orig.createdAt, executedAt: new Date().toISOString(),
          date: orig.date, time: orig.time, executedTime: nowTimeStr()
        };
      });
      all.splice(idx, 1, ...created);
      write('orders', all);
      return { ok: true };
    },
    downloadExport(dateFilter) {
      const user = getCurrentUser();
      const rows = filterOrders(user, dateFilter);
      const sugarToNum = (s) => {
        const map = {
          'بدون سكر': 0, 'نص معلقة': 0.5, 'معلقة': 1, 'معلقة ونص': 1.5,
          'معلقتين': 2, 'معلقتين ونص': 2.5, 'تلت معالق': 3, 'غير متاح': '-'
        };
        return Object.prototype.hasOwnProperty.call(map, s) ? map[s] : (s || '-');
      };
      let csv = '\uFEFFالتاريخ,ميعاد الطلب,ميعاد التنفيذ,اسم الموظف,الإدارة,البوفيه,التصنيف,الصنف,ملاحظات,كمية السكر (ملاعق),حليب,السعر (ج.م),حالة الطلب\n';
      rows.forEach((o) => {
        csv += [o.date, o.time, o.executedTime || '-', o.employee, o.dept, o.buffet, o.category, o.item, o.notes || '', sugarToNum(o.sugarVal), o.milkVal || '-', o.price, o.status].map(csvCell).join(',') + '\n';
      });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `buffet-demo-report-${dateFilter}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    async getUsers() { return { users: read('users', []).map(stripPass) }; },
    async createUser(payload) {
      const list = read('users', []);
      if (list.some((u) => u.fingerprint === payload.fingerprint)) throw new Error('رقم البصمة مسجل مسبقاً');
      const created = { id: Date.now(), ...payload };
      list.push(created);
      write('users', list);
      return { user: stripPass(created) };
    },
    async updateUser(id, payload) {
      const list = read('users', []).map((u) => {
        if (u.id !== id) return u;
        return { ...u, ...payload, id, password: payload.password ? payload.password : u.password };
      });
      write('users', list);
      const updated = list.find((u) => u.id === id);
      return { user: updated ? stripPass(updated) : null };
    },
    async deleteUser(id) {
      write('users', read('users', []).filter((u) => u.id !== id));
      return { ok: true };
    }
  };
})();
