/* Smart Buffet Internal App — Client Logic (SQL Server Backend Edition) */

const API = window.BuffetAPI;

let currentUser = null;
let buffets = [];
let categories = [];
let menuItems = [];
let personalMenuItems = [];
let orders = [];
let myActiveOrders = [];
let users = [];
let defaultSugarOptions = [
    'بدون سكر',
    'نص معلقة',
    'معلقة',
    'معلقة ونص',
    'معلقتين',
    'معلقتين ونص',
    'تلت معالق'
];

let todayStr = '';
let selectedDateFilter = '';
let selectedKioskItemId = null;
let selectedKioskIsPersonal = false;
let selectedKioskCategory = 'ALL';
let currentGuestOrderId = null;
let sseSource = null;
let activeUploadCount = 0;

let addSugarBuilderState = { all: [...defaultSugarOptions], selected: [...defaultSugarOptions] };
let editSugarBuilderState = { all: [...defaultSugarOptions], selected: [...defaultSugarOptions] };

const AVAILABLE_EMOJIS = [
    '☕', '🍵', '🥛', '🥤', '🧃', '🧊',
    '💧', '🍋', '🍊', '🍓', '🥭', '🍌',
    '🍫', '🧋', '🧉', '🫖', '🥐', '🥪',
    '🍰', '🍪', '🍩', '🥨', '🧁', '🥗',
    '🍔', '🍕', '🍟', '🌮', '🌯', '🍿',
    '🍦', '🍯', '🥜', '🍎', '🍇', '⭐'
];

/* ================= Utilities (XSS-safe, Toasts, Confirm, Visibility) ================= */

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function setVisible(el, show, displayClass = 'block') {
    if (!el) return;
    if (show) {
        el.classList.remove('hidden');
        if (displayClass && displayClass !== 'block') el.classList.add(displayClass);
    } else {
        el.classList.add('hidden');
        if (displayClass && displayClass !== 'block') el.classList.remove(displayClass);
    }
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const styles = {
        success: 'bg-emerald-600 text-white border-emerald-700',
        error: 'bg-red-600 text-white border-red-700',
        info: 'bg-slate-900 text-white border-slate-700',
        warning: 'bg-orange-500 text-white border-orange-600'
    };

    const toast = document.createElement('div');
    toast.className = `pointer-events-auto toast-enter px-4 py-3 rounded-2xl border shadow-xl text-sm font-bold flex items-center justify-between gap-3 ${styles[type] || styles.info}`;
    toast.innerHTML = `<span class="flex-1">${escapeHtml(message)}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.25s ease';
        setTimeout(() => toast.remove(), 260);
    }, 3200);
}

function showConfirm(message) {
    return new Promise((resolve) => {
        const modal = document.getElementById('confirmModal');
        const msgEl = document.getElementById('confirmModalMessage');
        const yesBtn = document.getElementById('confirmModalYes');
        const noBtn = document.getElementById('confirmModalNo');
        if (!modal || !msgEl || !yesBtn || !noBtn) {
            resolve(false);
            return;
        }

        msgEl.textContent = message;
        setVisible(modal, true, 'flex');

        const cleanup = (result) => {
            setVisible(modal, false, 'flex');
            yesBtn.removeEventListener('click', onYes);
            noBtn.removeEventListener('click', onNo);
            modal.removeEventListener('click', onBackdrop);
            resolve(result);
        };
        const onYes = () => cleanup(true);
        const onNo = () => cleanup(false);
        const onBackdrop = (e) => { if (e.target === modal) cleanup(false); };

        yesBtn.addEventListener('click', onYes);
        noBtn.addEventListener('click', onNo);
        modal.addEventListener('click', onBackdrop);
    });
}

function getRoleLabel(role) {
    const labels = {
        super_admin: 'Super Admin (مدير عام)',
        manager: 'Admin (مدير بوفيه)',
        admin: 'Admin (مدير بوفيه)',
        manager_employee: 'Manager Employee (موظف بصلاحيات مدير)',
        buffet: 'Buffet (عامل بوفيه)',
        general_employee: 'General Employee (موظف متنقل)',
        employee: 'Employee (موظف)'
    };
    return labels[role] || role;
}

function isAdminLikeRole(role) {
    return role === 'super_admin' || role === 'manager' || role === 'admin' || role === 'manager_employee';
}

function canManageUsersRole(role) {
    return role === 'super_admin' || role === 'manager' || role === 'admin';
}

function canOrderKioskRole(role) {
    return role !== 'buffet';
}

function isImageIcon(icon) {
    return typeof icon === 'string' && (
        /^\/uploads\/[a-f0-9-]+\.(png|jpg|webp|gif)$/i.test(icon) ||
        (API.isDemo && /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(icon))
    );
}

function renderIconHtml(icon, imgSizeClass = 'w-6 h-6') {
    if (isImageIcon(icon)) {
        return `<img src="${escapeHtml(icon)}" alt="icon" loading="lazy" decoding="async" class="${imgSizeClass} object-cover rounded-lg inline-block shrink-0">`;
    }
    return `<span class="inline-flex items-center justify-center leading-none">${escapeHtml(icon || '🍽️')}</span>`;
}

function setConnectionBadge(state) {
    const badge = document.getElementById('connStatus');
    if (!badge) return;
    if (state === 'online') {
        badge.className = 'hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap';
        badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-500"></span> متصل';
    } else {
        badge.className = 'hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap';
        badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span> إعادة اتصال';
    }
}

function updateUploadSubmitLocks() {
    const busy = activeUploadCount > 0;
    ['addCatSubmitBtn', 'addMenuSubmitBtn', 'personalSubmitBtn', 'editMenuSubmitBtn'].forEach((id) => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = busy;
    });
}

function openModal(id) {
    setVisible(document.getElementById(id), true, 'flex');
}

function closeModal(id) {
    if (id === 'guestOrderModal') currentGuestOrderId = null;
    setVisible(document.getElementById(id), false, 'flex');
}

/* ================= Initialization & Real-Time SSE ================= */

document.addEventListener('DOMContentLoaded', async () => {
    bindStaticEvents();

    try {
        const data = await API.bootstrap();
        currentUser = data.user;
        todayStr = data.today;
        selectedDateFilter = data.today;
        defaultSugarOptions = data.defaultSugarOptions || defaultSugarOptions;
        buffets = data.buffets || [];
        categories = data.categories || [];
        menuItems = data.menuItems || [];
        personalMenuItems = data.personalMenuItems || [];
        orders = data.orders || [];
        myActiveOrders = data.myActiveOrders || [];
        users = data.users || [];

        addSugarBuilderState = { all: [...defaultSugarOptions], selected: [...defaultSugarOptions] };
        editSugarBuilderState = { all: [...defaultSugarOptions], selected: [...defaultSugarOptions] };

        initUIForRole();
        if (currentUser.mustChangePassword) {
            openModal('forcePasswordModal');
        } else {
            connectRealTimeEvents();
        }
    } catch (err) {
        if (!window.location.pathname.endsWith('index.html')) {
            showToast(err.message || 'تعذر تحميل البيانات من الخادم', 'error');
        }
    }
});

function initUIForRole() {
    document.getElementById('loggedUserName').textContent = currentUser.name;

    const guestBuffetSelect = document.getElementById('guestBuffet');
    if (guestBuffetSelect) {
        guestBuffetSelect.innerHTML = buffets.map((b) => `<option value="${escapeHtml(b)}">بوفيه ${escapeHtml(b)}</option>`).join('');
    }

    const kioskTargetBuffet = document.getElementById('kioskTargetBuffet');
    if (kioskTargetBuffet) {
        kioskTargetBuffet.innerHTML = buffets.map((b) => {
            const sel = b === currentUser.buffet ? 'selected' : '';
            return `<option value="${escapeHtml(b)}" ${sel}>بوفيه ${escapeHtml(b)}</option>`;
        }).join('');
    }

    const role = currentUser.role;

    if (role === 'buffet') {
        document.getElementById('userRoleTitle').textContent = `${getRoleLabel(role)} - (${currentUser.buffet})`;
        setVisible(document.getElementById('viewBuffet'), true, 'block');
        renderBuffetQueue();
    } else if (role === 'employee' || role === 'general_employee') {
        const subTitle = role === 'general_employee'
            ? `${getRoleLabel(role)} - ${currentUser.dept}`
            : `${getRoleLabel(role)} - ${currentUser.dept} (${currentUser.buffet})`;
        document.getElementById('userRoleTitle').textContent = subTitle;

        const guestSection = document.getElementById('guestRequestSection');
        if (guestSection) guestSection.remove();

        if (role === 'general_employee') {
            setVisible(document.getElementById('kioskBuffetSelectorWrapper'), true, 'block');
        }

        setVisible(document.getElementById('viewKiosk'), true, 'grid');
        renderKiosk();
        renderMyOrders();
        renderOrderHistory();
    } else if (isAdminLikeRole(role)) {
        const siteLabel = role === 'super_admin' ? '' : ` - (${currentUser.buffet})`;
        document.getElementById('userRoleTitle').textContent = `${getRoleLabel(role)}${siteLabel}`;

        setVisible(document.getElementById('guestRequestSection'), true, 'block');
        document.getElementById('guestDescText').textContent = 'سيتم إرسال طلب الضيافة مباشرة إلى البوفيه المختار.';

        if (currentUser.buffet === 'الكل') {
            setVisible(document.getElementById('kioskBuffetSelectorWrapper'), true, 'block');
        }

        setVisible(document.getElementById('viewKiosk'), true, 'grid');
        setVisible(document.getElementById('viewManager'), true, 'block');
        setupManagerUI();
        renderKiosk();
        renderMyOrders();
        renderOrderHistory();
        renderManagerDashboard();
        if (canManageUsersRole(role)) renderUsersList();
    }
}

function connectRealTimeEvents() {
    if (API.isDemo || typeof EventSource === 'undefined') {
        setConnectionBadge('online');
        return;
    }
    if (sseSource) sseSource.close();

    sseSource = new EventSource('/api/events');
    sseSource.onopen = () => setConnectionBadge('online');
    sseSource.onerror = () => setConnectionBadge('reconnecting');

    sseSource.onmessage = async (event) => {
        try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'connected') {
                setConnectionBadge('online');
                return;
            }
            if (msg.type === 'orders') {
                await refreshOrders();
            } else if (msg.type === 'categories') {
                await refreshCategoriesAndMenu();
            } else if (msg.type === 'menu') {
                await refreshMenuOnly();
            } else if (msg.type === 'users' && canManageUsersRole(currentUser.role)) {
                await refreshUsers();
            }
        } catch {
            // ignore malformed event
        }
    };

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && currentUser) {
            refreshOrders();
        }
    });
}

async function refreshOrders() {
    try {
        const data = await API.getOrders(selectedDateFilter);
        orders = data.orders || [];
        myActiveOrders = data.myActiveOrders || [];
        if (canOrderKioskRole(currentUser.role)) {
            renderMyOrders();
            renderOrderHistory();
        }
        if (currentUser.role === 'buffet') renderBuffetQueue();
        if (isAdminLikeRole(currentUser.role)) renderManagerDashboard();
    } catch { /* silent background sync */ }
}

async function refreshCategoriesAndMenu() {
    try {
        const [cData, mData] = await Promise.all([API.getCategories(), API.getMenu()]);
        categories = cData.categories || [];
        menuItems = mData.menuItems || [];
        if (canOrderKioskRole(currentUser.role)) renderKiosk();
        if (currentUser.role === 'super_admin') {
            renderCategoryDropdowns();
            renderManagerCategories();
            renderManagerMenu();
        }
    } catch { /* ignore */ }
}

async function refreshMenuOnly() {
    try {
        const mData = await API.getMenu();
        menuItems = mData.menuItems || [];
        if (canOrderKioskRole(currentUser.role)) renderKiosk();
        if (currentUser.role === 'super_admin') renderManagerMenu();
    } catch { /* ignore */ }
}

async function refreshPersonalMenu() {
    try {
        const pData = await API.getPersonalMenu();
        personalMenuItems = pData.personalMenuItems || [];
        if (canOrderKioskRole(currentUser.role)) renderKiosk();
    } catch { /* ignore */ }
}

async function refreshUsers() {
    try {
        const uData = await API.getUsers();
        users = uData.users || [];
        if (canManageUsersRole(currentUser.role)) renderUsersList();
    } catch { /* ignore */ }
}

/* ================= Static Event Bindings ================= */

function bindStaticEvents() {
    document.getElementById('logoutBtn')?.addEventListener('click', logout);
    document.getElementById('forcePasswordForm')?.addEventListener('submit', handleForcePasswordChange);
    document.getElementById('openPersonalDrinkBtn')?.addEventListener('click', openPersonalDrinkModal);
    document.getElementById('employeeOrderForm')?.addEventListener('submit', handleEmployeeOrder);
    document.getElementById('sendGuestAlertBtn')?.addEventListener('click', sendGuestAlert);

    document.getElementById('tabActive')?.addEventListener('click', () => switchKioskTab('active'));
    document.getElementById('tabHistory')?.addEventListener('click', () => switchKioskTab('history'));

    document.getElementById('mgrTabDashboard')?.addEventListener('click', () => switchManagerTab('dashboard'));
    document.getElementById('mgrTabMenu')?.addEventListener('click', () => switchManagerTab('menu'));
    document.getElementById('mgrTabUsers')?.addEventListener('click', () => switchManagerTab('users'));

    document.getElementById('mgrDateFilter')?.addEventListener('change', async (e) => {
        selectedDateFilter = e.target.value || todayStr;
        updateReportHeading();
        await refreshOrders();
    });
    document.getElementById('mgrDateTodayBtn')?.addEventListener('click', async () => {
        selectedDateFilter = todayStr;
        document.getElementById('mgrDateFilter').value = todayStr;
        updateReportHeading();
        await refreshOrders();
    });
    document.getElementById('mgrDateAllBtn')?.addEventListener('click', async () => {
        selectedDateFilter = 'all';
        document.getElementById('mgrDateFilter').value = '';
        updateReportHeading();
        await refreshOrders();
    });
    document.getElementById('exportExcelBtn')?.addEventListener('click', exportToExcel);

    // Category form
    document.getElementById('addCategoryForm')?.addEventListener('submit', handleAddCategory);
    document.getElementById('catModeEmojiBtn')?.addEventListener('click', () => switchIconInputMode('cat', 'emoji'));
    document.getElementById('catModeImageBtn')?.addEventListener('click', () => switchIconInputMode('cat', 'image'));
    document.getElementById('catImageFile')?.addEventListener('change', (e) => handleIconFileUpload(e, 'newCatIcon', 'catImagePreview'));

    // Add menu item form
    document.getElementById('addMenuItemForm')?.addEventListener('submit', handleAddMenuItem);
    document.getElementById('addModeEmojiBtn')?.addEventListener('click', () => switchIconInputMode('add', 'emoji'));
    document.getElementById('addModeImageBtn')?.addEventListener('click', () => switchIconInputMode('add', 'image'));
    document.getElementById('addMImageFile')?.addEventListener('change', (e) => handleIconFileUpload(e, 'addMIcon', 'addImagePreview'));
    document.getElementById('addMHasSugar')?.addEventListener('change', () => toggleSugarBuilder('add'));
    document.getElementById('addCustomSugarBtn')?.addEventListener('click', () => addCustomSugarOption('add'));

    // Edit menu item form
    document.getElementById('editMenuForm')?.addEventListener('submit', saveEditedMenuItem);
    document.getElementById('editModeEmojiBtn')?.addEventListener('click', () => switchIconInputMode('edit', 'emoji'));
    document.getElementById('editModeImageBtn')?.addEventListener('click', () => switchIconInputMode('edit', 'image'));
    document.getElementById('editMImageFile')?.addEventListener('change', (e) => handleIconFileUpload(e, 'editMIcon', 'editImagePreview'));
    document.getElementById('editMHasSugar')?.addEventListener('change', () => toggleSugarBuilder('edit'));
    document.getElementById('editCustomSugarBtn')?.addEventListener('click', () => addCustomSugarOption('edit'));

    // Personal drink modal
    document.getElementById('personalDrinkForm')?.addEventListener('submit', handleAddPersonalDrink);
    document.getElementById('personalModeEmojiBtn')?.addEventListener('click', () => switchIconInputMode('personal', 'emoji'));
    document.getElementById('personalModeImageBtn')?.addEventListener('click', () => switchIconInputMode('personal', 'image'));
    document.getElementById('personalMImageFile')?.addEventListener('change', (e) => handleIconFileUpload(e, 'personalMIcon', 'personalImagePreview'));

    // User forms
    document.getElementById('createUserForm')?.addEventListener('submit', handleCreateUser);
    document.getElementById('addURole')?.addEventListener('change', (e) => {
        if (e.target.value === 'super_admin') {
            document.getElementById('addUBuffet').value = 'الكل';
        }
    });
    document.getElementById('editUserForm')?.addEventListener('submit', saveEditedUser);

    // Guest modal
    document.getElementById('generateGuestFormsBtn')?.addEventListener('click', generateGuestForms);
    document.getElementById('saveGuestOrderBtn')?.addEventListener('click', submitGuestOrder);

    // Modal close buttons + backdrop click
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
        btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });
    ['personalDrinkModal', 'editUserModal', 'editMenuModal', 'guestOrderModal'].forEach((id) => {
        const modal = document.getElementById(id);
        modal?.addEventListener('click', (e) => { if (e.target === modal) closeModal(id); });
    });

    // Close topmost open modal on Escape key (desktop accessibility)
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        for (const id of ['guestOrderModal', 'editMenuModal', 'editUserModal', 'personalDrinkModal']) {
            const modal = document.getElementById(id);
            if (modal && !modal.classList.contains('hidden')) {
                closeModal(id);
                break;
            }
        }
    });

    // Delegated click handlers (zero XSS / quote issues)
    document.getElementById('kioskCategoryTabs')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-cat-name]');
        if (!btn) return;
        selectedKioskCategory = btn.getAttribute('data-cat-name');
        renderKiosk();
    });

    document.getElementById('kioskItemsGrid')?.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-delete-personal-id]');
        if (delBtn) {
            e.stopPropagation();
            deletePersonalDrink(Number(delBtn.getAttribute('data-delete-personal-id')));
            return;
        }
        const card = e.target.closest('[data-item-id]');
        if (!card) return;
        selectedKioskItemId = Number(card.getAttribute('data-item-id'));
        selectedKioskIsPersonal = card.getAttribute('data-is-personal') === '1';
        renderKiosk();
    });

    document.getElementById('employeeOrderTracker')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-confirm-order-id]');
        if (btn) confirmReceipt(Number(btn.getAttribute('data-confirm-order-id')));
    });

    document.getElementById('buffetOrdersContainer')?.addEventListener('click', (e) => {
        const guestBtn = e.target.closest('[data-open-guest-id]');
        if (guestBtn) {
            openGuestModal(Number(guestBtn.getAttribute('data-open-guest-id')));
            return;
        }
        const statusBtn = e.target.closest('[data-order-id][data-new-status]');
        if (statusBtn) {
            updateOrderStatus(Number(statusBtn.getAttribute('data-order-id')), statusBtn.getAttribute('data-new-status'));
        }
    });

    document.getElementById('managerCategoriesList')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-delete-cat-id]');
        if (btn) deleteCategory(Number(btn.getAttribute('data-delete-cat-id')));
    });

    document.getElementById('managerMenuGrid')?.addEventListener('click', (e) => {
        const editBtn = e.target.closest('[data-edit-menu-id]');
        if (editBtn) { openEditMenuModal(Number(editBtn.getAttribute('data-edit-menu-id'))); return; }
        const delBtn = e.target.closest('[data-delete-menu-id]');
        if (delBtn) { deleteMenuItem(Number(delBtn.getAttribute('data-delete-menu-id'))); return; }
        const toggleBtn = e.target.closest('[data-toggle-menu-id][data-toggle-field]');
        if (toggleBtn) {
            toggleMenuItemOption(Number(toggleBtn.getAttribute('data-toggle-menu-id')), toggleBtn.getAttribute('data-toggle-field'));
        }
    });

    document.getElementById('managerUsersTableList')?.addEventListener('click', (e) => {
        const editBtn = e.target.closest('[data-edit-user-id]');
        if (editBtn) { openEditUserModal(Number(editBtn.getAttribute('data-edit-user-id'))); return; }
        const delBtn = e.target.closest('[data-delete-user-id]');
        if (delBtn) { deleteUser(Number(delBtn.getAttribute('data-delete-user-id'))); }
    });
}

async function handleForcePasswordChange(e) {
    e.preventDefault();
    const errBox = document.getElementById('forcePassError');
    const btn = document.getElementById('forcePassSubmitBtn');
    const newPass = document.getElementById('forceNewPassword').value;
    const confirmPass = document.getElementById('forceConfirmPassword').value;

    errBox.classList.add('hidden');
    if (newPass.length < 6) {
        errBox.textContent = 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل';
        errBox.classList.remove('hidden');
        return;
    }
    if (newPass !== confirmPass) {
        errBox.textContent = 'كلمة المرور غير متطابقة، يرجى التأكد';
        errBox.classList.remove('hidden');
        return;
    }

    btn.disabled = true;
    try {
        await API.changePassword(newPass);
        currentUser.mustChangePassword = false;
        closeModal('forcePasswordModal');
        document.getElementById('forcePasswordForm').reset();
        showToast('تم تعيين كلمة المرور الجديدة بنجاح ✅');
        connectRealTimeEvents();
    } catch (err) {
        errBox.textContent = err.message || 'تعذر تغيير كلمة المرور';
        errBox.classList.remove('hidden');
    } finally {
        btn.disabled = false;
    }
}

async function logout() {
    try {
        if (sseSource) sseSource.close();
        await API.logout();
    } catch { /* ignore */ }
    window.location.href = 'index.html';
}

/* ================= Personal Drinks ================= */

function openPersonalDrinkModal() {
    document.getElementById('personalMName').value = '';
    document.getElementById('personalMPrice').value = 0;
    document.getElementById('personalMHasSugar').checked = true;
    document.getElementById('personalMHasMilk').checked = true;
    document.getElementById('personalMImageFile').value = '';
    document.getElementById('personalImagePreview').innerHTML = '🖼️';

    switchIconInputMode('personal', 'emoji');
    renderEmojiPicker('personalEmojiPicker', 'personalMIcon', '⭐');
    openModal('personalDrinkModal');
}

async function handleAddPersonalDrink(e) {
    e.preventDefault();
    if (activeUploadCount > 0) return showToast('جاري رفع الصورة، يرجى الانتظار لحظة', 'warning');

    const payload = {
        name: document.getElementById('personalMName').value.trim(),
        price: Number(document.getElementById('personalMPrice').value) || 0,
        icon: document.getElementById('personalMIcon').value || '⭐',
        hasSugar: document.getElementById('personalMHasSugar').checked,
        hasMilk: document.getElementById('personalMHasMilk').checked
    };

    try {
        const data = await API.createPersonalItem(payload);
        personalMenuItems.push(data.item);
        closeModal('personalDrinkModal');
        selectedKioskItemId = data.item.id;
        selectedKioskIsPersonal = true;
        renderKiosk();
        showToast('⭐ تم إضافة مشروبك الخاص بنجاح! (يظهر لك أنت فقط)');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function deletePersonalDrink(id) {
    const ok = await showConfirm('حذف هذا المشروب من قائمة مشروباتك الخاصة؟');
    if (!ok) return;
    try {
        await API.deletePersonalItem(id);
        personalMenuItems = personalMenuItems.filter((p) => p.id !== id);
        if (selectedKioskIsPersonal && selectedKioskItemId === id) {
            selectedKioskItemId = null;
            selectedKioskIsPersonal = false;
        }
        renderKiosk();
        showToast('تم حذف المشروب الخاص');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

/* ================= Kiosk View ================= */

function switchKioskTab(tabName) {
    const tabActive = document.getElementById('tabActive');
    const tabHistory = document.getElementById('tabHistory');
    const contentActive = document.getElementById('kioskActiveContent');
    const contentHistory = document.getElementById('kioskHistoryContent');

    if (tabName === 'active') {
        tabActive.className = 'flex-1 py-3.5 text-sm font-black border-b-2 border-orange-500 text-orange-600 bg-white min-h-[48px]';
        tabHistory.className = 'flex-1 py-3.5 text-sm font-black border-b-2 border-transparent text-slate-500 hover:bg-slate-100 min-h-[48px]';
        setVisible(contentActive, true, 'block');
        setVisible(contentHistory, false, 'block');
    } else {
        tabHistory.className = 'flex-1 py-3.5 text-sm font-black border-b-2 border-orange-500 text-orange-600 bg-white min-h-[48px]';
        tabActive.className = 'flex-1 py-3.5 text-sm font-black border-b-2 border-transparent text-slate-500 hover:bg-slate-100 min-h-[48px]';
        setVisible(contentHistory, true, 'block');
        setVisible(contentActive, false, 'block');
    }
}

function buildKioskItemVisual(icon) {
    if (isImageIcon(icon)) {
        return `<div class="w-16 h-16 mx-auto mb-2 rounded-2xl overflow-hidden border border-slate-100 shadow-sm"><img src="${escapeHtml(icon)}" alt="item" loading="lazy" decoding="async" class="w-full h-full object-cover"></div>`;
    }
    return `<div class="text-3xl mb-1">${escapeHtml(icon || '☕')}</div>`;
}

function renderKiosk() {
    const tabsContainer = document.getElementById('kioskCategoryTabs');
    const grid = document.getElementById('kioskItemsGrid');
    if (!grid || !tabsContainer) return;

    const prevScrollLeft = tabsContainer.scrollLeft;

    const allCats = [
        { name: 'ALL', icon: '🍽️', label: 'الكل' },
        ...(personalMenuItems.length > 0 ? [{ name: 'PERSONAL', icon: '⭐', label: 'مشروباتي الخاصة' }] : []),
        ...categories.map((c) => ({ name: c.name, icon: c.icon, label: c.name }))
    ];

    if (selectedKioskCategory === 'PERSONAL' && personalMenuItems.length === 0) {
        selectedKioskCategory = 'ALL';
    }
    if (selectedKioskCategory !== 'ALL' && selectedKioskCategory !== 'PERSONAL' && !categories.some((c) => c.name === selectedKioskCategory)) {
        selectedKioskCategory = 'ALL';
    }

    tabsContainer.innerHTML = allCats.map((c) => {
        const active = selectedKioskCategory === c.name;
        return `
        <button type="button" data-cat-name="${escapeHtml(c.name)}" class="flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-xl text-xs font-black whitespace-nowrap shrink-0 transition-all ${active ? 'bg-orange-500 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}">
            ${renderIconHtml(c.icon, 'w-5 h-5')}
            <span>${escapeHtml(c.label)}</span>
        </button>`;
    }).join('');
    tabsContainer.scrollLeft = prevScrollLeft;

    let html = '';

    // 1. Personal drinks section
    if (personalMenuItems.length > 0 && (selectedKioskCategory === 'ALL' || selectedKioskCategory === 'PERSONAL')) {
        html += `<div class="space-y-2.5">
            <h3 class="font-black text-sm text-amber-800 flex items-center justify-between bg-amber-50 px-3 py-2 rounded-xl border border-amber-200">
                <span>⭐ مشروباتي الخاصة (تظهر لك فقط)</span>
                <span class="text-[11px] text-amber-600">(${personalMenuItems.length})</span>
            </h3>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
                ${personalMenuItems.map((item) => {
                    const isSelected = selectedKioskIsPersonal && selectedKioskItemId === item.id;
                    return `
                    <div data-item-id="${item.id}" data-is-personal="1" class="relative cursor-pointer p-3.5 sm:p-4 rounded-2xl border text-center transition-all flex flex-col justify-center min-h-[112px] ${
                        isSelected ? 'bg-amber-50 border-amber-500 ring-2 ring-amber-200 font-bold shadow-md' : 'bg-amber-50/40 border-amber-200 hover:bg-amber-50'
                    }">
                        <button type="button" data-delete-personal-id="${item.id}" class="absolute top-1.5 left-1.5 w-8 h-8 rounded-full bg-red-100 hover:bg-red-500 text-red-600 hover:text-white text-sm font-black flex items-center justify-center transition-all" title="حذف">&times;</button>
                        ${buildKioskItemVisual(item.icon)}
                        <div class="text-sm text-slate-800 break-words">${escapeHtml(item.name)}</div>
                        <div class="text-[11px] text-amber-700 font-bold mt-0.5">${item.price > 0 ? `${item.price} ج.م` : 'مشروب خاص'}</div>
                    </div>`;
                }).join('')}
            </div>
        </div>`;
    }

    // 2. General menu items grouped by category
    if (selectedKioskCategory !== 'PERSONAL') {
        const targetCats = selectedKioskCategory === 'ALL'
            ? categories
            : categories.filter((c) => c.name === selectedKioskCategory);

        targetCats.forEach((cat) => {
            const catItems = menuItems.filter((m) => m.categoryId === cat.id || m.category === cat.name);
            if (catItems.length === 0) return;

            html += `<div class="space-y-2.5">
                <h3 class="font-black text-sm text-slate-700 flex items-center gap-2 bg-slate-50 px-3 py-2 rounded-xl border border-slate-100">
                    ${renderIconHtml(cat.icon, 'w-6 h-6')}
                    <span>${escapeHtml(cat.name)}</span>
                    <span class="text-[11px] text-slate-400">(${catItems.length})</span>
                </h3>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    ${catItems.map((item) => {
                        const isSelected = !selectedKioskIsPersonal && selectedKioskItemId === item.id;
                        return `
                        <div data-item-id="${item.id}" data-is-personal="0" class="cursor-pointer p-3.5 sm:p-4 rounded-2xl border text-center transition-all flex flex-col justify-center min-h-[112px] ${
                            isSelected ? 'bg-orange-50 border-orange-500 ring-2 ring-orange-200 font-bold shadow-md' : 'bg-white border-slate-200 hover:bg-slate-50'
                        }">
                            ${buildKioskItemVisual(item.icon)}
                            <div class="text-sm text-slate-800 break-words">${escapeHtml(item.name)}</div>
                            <div class="text-[11px] text-slate-400 font-bold mt-0.5">${item.price} ج.م</div>
                        </div>`;
                    }).join('')}
                </div>
            </div>`;
        });
    }

    grid.innerHTML = html || '<div class="text-center py-8 text-slate-400 font-bold">لا توجد أصناف متاحة حالياً</div>';

    // Update sugar/milk options safely
    const selectedItem = selectedKioskIsPersonal
        ? personalMenuItems.find((m) => m.id === selectedKioskItemId)
        : menuItems.find((m) => m.id === selectedKioskItemId);

    const sugarWrap = document.getElementById('kioskSugarWrapper');
    const milkWrap = document.getElementById('kioskMilkWrapper');
    const optionsRow = document.getElementById('kioskOptionsRow');
    const sugarSelect = document.getElementById('kioskSugar');

    if (selectedItem) {
        const allowSugar = selectedItem.hasSugar !== false;
        const allowMilk = selectedItem.hasMilk !== false;

        if (allowSugar && sugarSelect) {
            const opts = (selectedItem.sugarOptions && selectedItem.sugarOptions.length > 0)
                ? selectedItem.sugarOptions
                : defaultSugarOptions;
            const currentKey = opts.join('|');
            if (sugarSelect.dataset.optsKey !== currentKey) {
                const prevVal = sugarSelect.value;
                sugarSelect.innerHTML = opts.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
                sugarSelect.dataset.optsKey = currentKey;
                sugarSelect.value = opts.includes(prevVal) ? prevVal : (opts.includes('معلقتين') ? 'معلقتين' : opts[0]);
            }
        }

        setVisible(sugarWrap, allowSugar, 'block');
        setVisible(milkWrap, allowMilk, 'block');
        setVisible(optionsRow, allowSugar || allowMilk, 'grid');
    } else {
        if (sugarSelect && sugarSelect.options.length === 0) {
            sugarSelect.innerHTML = defaultSugarOptions.map((s) => `<option value="${escapeHtml(s)}" ${s === 'معلقتين' ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('');
            sugarSelect.dataset.optsKey = defaultSugarOptions.join('|');
        }
        setVisible(sugarWrap, true, 'block');
        setVisible(milkWrap, true, 'block');
        setVisible(optionsRow, true, 'grid');
    }
}

async function handleEmployeeOrder(e) {
    e.preventDefault();
    if (!selectedKioskItemId) return showToast('برجاء اختيار الصنف أولاً!', 'warning');

    const submitBtn = document.getElementById('submitOrderBtn');
    submitBtn.disabled = true;

    try {
        const targetBuffetEl = document.getElementById('kioskTargetBuffet');
        const payload = {
            itemId: selectedKioskItemId,
            isPersonal: selectedKioskIsPersonal,
            sugarVal: document.getElementById('kioskSugar').value,
            milkVal: document.getElementById('kioskMilk').value,
            notes: document.getElementById('kioskNotes').value.trim(),
            buffet: (currentUser.role === 'general_employee' || currentUser.buffet === 'الكل') && targetBuffetEl
                ? targetBuffetEl.value
                : currentUser.buffet
        };

        await API.createOrder(payload);
        selectedKioskItemId = null;
        selectedKioskIsPersonal = false;
        document.getElementById('kioskNotes').value = '';
        switchKioskTab('active');
        renderKiosk();
        await refreshOrders();
        showToast('تم إرسال طلبك بنجاح ✅');
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        submitBtn.disabled = false;
    }
}

async function sendGuestAlert() {
    if (!isAdminLikeRole(currentUser.role)) return;
    const btn = document.getElementById('sendGuestAlertBtn');
    if (btn?.disabled) return;
    const selectedBuffet = document.getElementById('guestBuffet').value;
    if (btn) btn.disabled = true;
    try {
        await API.createGuestAlert(selectedBuffet);
        await refreshOrders();
        showToast(`تم إرسال طلب الضيافة إلى ${selectedBuffet} مباشرة!`);
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

function renderMyOrders() {
    const container = document.getElementById('employeeOrderTracker');
    if (!container) return;

    if (myActiveOrders.length === 0) {
        container.innerHTML = '<div class="text-slate-400 text-sm text-center py-6 font-bold border-2 border-dashed border-slate-200 rounded-2xl">لا توجد طلبات جارية حالياً</div>';
        return;
    }

    container.innerHTML = myActiveOrders.map((o) => {
        const isReady = o.status === 'جاهز للاستلام';
        const statusColor = o.status === 'قيد الانتظار'
            ? 'bg-slate-100 text-slate-600'
            : (isReady ? 'bg-emerald-100 text-emerald-700 font-bold' : 'bg-orange-100 text-orange-700 font-bold');
        const icon = o.status === 'قيد الانتظار' ? 'fa-clock' : (isReady ? 'fa-check-circle' : 'fa-fire-burner animate-pulse');

        return `
        <div class="bg-white border ${o.isGuest ? 'border-red-300' : 'border-slate-200'} rounded-2xl p-4 shadow-sm space-y-3">
            <div class="flex justify-between items-start gap-2">
                <div class="min-w-0">
                    <span class="font-black break-words ${o.isGuest ? 'text-red-600' : 'text-slate-800'}">${escapeHtml(o.isGuest ? 'طلب ضيافة' : o.item)}</span>
                    <span class="block text-[11px] font-bold text-indigo-600">بوفيه: ${escapeHtml(o.buffet)}</span>
                </div>
                <span class="text-xs text-slate-400 whitespace-nowrap">${escapeHtml(o.time)}</span>
            </div>
            <div class="flex items-center justify-center gap-2 p-2 rounded-xl text-xs ${statusColor}"><i class="fas ${icon}"></i> ${escapeHtml(o.status)}</div>
            ${isReady && !o.isGuest ? `<button type="button" data-confirm-order-id="${o.id}" class="w-full bg-emerald-500 hover:bg-emerald-600 text-white font-bold py-2.5 min-h-[42px] rounded-xl text-sm">تم الاستلام ✅</button>` : ''}
        </div>`;
    }).join('');
}

async function confirmReceipt(id) {
    try {
        await API.updateOrderStatus(id, 'تم الاستلام');
        await refreshOrders();
        showToast('تم تأكيد استلام الطلب ✅');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function renderOrderHistory() {
    const container = document.getElementById('employeeOrderHistory');
    if (!container) return;

    const historyOrders = orders.filter((o) =>
        o.employeeFp === currentUser.fingerprint && (o.status === 'تم الاستلام' || o.status === 'مرفوض')
    );

    if (historyOrders.length === 0) {
        container.innerHTML = '<div class="text-slate-400 text-sm text-center py-6">سجل طلباتك فارغ</div>';
        return;
    }

    container.innerHTML = historyOrders.map((o) => `
        <div class="bg-white border border-slate-200 rounded-xl p-3 flex justify-between items-center gap-2">
            <div class="flex items-center gap-2.5 min-w-0">
                <div class="bg-emerald-50 text-emerald-600 w-8 h-8 rounded-full flex items-center justify-center shrink-0"><i class="fas fa-check"></i></div>
                <div class="flex flex-col min-w-0">
                    <span class="font-bold text-slate-800 text-sm truncate">${escapeHtml(o.item)}</span>
                    <span class="text-[10px] text-slate-400">بوفيه: ${escapeHtml(o.buffet)}</span>
                </div>
            </div>
            <div class="flex flex-col items-end shrink-0">
                <span class="text-xs font-bold text-emerald-600">${o.price} ج.م</span>
                <span class="text-[10px] text-slate-400">${escapeHtml(o.time)}</span>
            </div>
        </div>
    `).join('');
}

/* ================= Buffet Queue View ================= */

function renderBuffetQueue() {
    const container = document.getElementById('buffetOrdersContainer');
    const countBadge = document.getElementById('buffetQueueCount');
    if (!container) return;

    const queue = orders.filter((o) => o.buffet === currentUser.buffet && !['جاهز للاستلام', 'تم الاستلام', 'مرفوض'].includes(o.status));
    if (countBadge) countBadge.textContent = `${queue.length} طلب`;
    document.title = queue.length > 0 ? `(${queue.length}) شاشة البوفيه - البوفيه الذكي` : 'الرئيسية - البوفيه الذكي';

    if (queue.length === 0) {
        container.innerHTML = '<div class="col-span-full text-center py-12 text-slate-400 font-bold text-lg border-2 border-dashed border-slate-200 rounded-3xl">لا توجد طلبات جديدة ☕</div>';
        return;
    }

    container.innerHTML = queue.map((o) => {
        const isPending = o.status === 'قيد الانتظار';
        if (o.isGuest && o.item.includes('لم يتم التسجيل')) {
            return `
            <div class="bg-red-50 border-2 border-red-500 rounded-3xl p-5 shadow-lg space-y-3 animate-pulse">
                <div class="text-red-700 font-black text-lg"><i class="fas fa-exclamation-triangle"></i> ضيافة وزيارة!</div>
                <div class="text-sm font-bold text-slate-800">لـ: ${escapeHtml(o.employee)} (${escapeHtml(o.dept)})</div>
                <div class="text-xs text-red-600">${escapeHtml(o.details)}</div>
                <button type="button" data-open-guest-id="${o.id}" class="w-full bg-red-600 hover:bg-red-700 text-white font-bold py-3 min-h-[46px] rounded-xl text-sm shadow-md">تسجيل المشروبات وإنهاء ✅</button>
            </div>`;
        }
        return `
        <div class="bg-white border border-slate-200 rounded-3xl p-5 shadow-sm space-y-4">
            <div>
                <h4 class="font-black text-lg text-slate-800 break-words">${escapeHtml(o.employee)} <span class="text-xs text-slate-500">(${escapeHtml(o.dept)})</span></h4>
                <div class="text-xs text-slate-500">${escapeHtml(o.time)}</div>
            </div>
            <div class="bg-slate-50 p-3 rounded-2xl border border-slate-100">
                <div class="font-black text-slate-800 mb-1">☕ ${escapeHtml(o.item)}</div>
                <div class="text-xs text-slate-600 font-bold">${escapeHtml(o.details)}</div>
                ${o.notes ? `<div class="text-xs text-orange-600 mt-2 pt-2 border-t border-slate-200 break-words">📝 ملاحظات: ${escapeHtml(o.notes)}</div>` : ''}
            </div>
            ${isPending
                ? `<button type="button" data-order-id="${o.id}" data-new-status="جاري التحضير" class="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-3 min-h-[46px] rounded-xl text-sm">بدء التنفيذ ▶️</button>`
                : `<button type="button" data-order-id="${o.id}" data-new-status="جاهز للاستلام" class="w-full bg-emerald-500 hover:bg-emerald-600 text-white font-bold py-3 min-h-[46px] rounded-xl text-sm">تم الانتهاء ✅</button>`}
        </div>`;
    }).join('');
}

async function updateOrderStatus(id, newStatus) {
    try {
        await API.updateOrderStatus(id, newStatus);
        await refreshOrders();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

/* ================= Guest Order Modal ================= */

function openGuestModal(id) {
    currentGuestOrderId = id;
    const container = document.getElementById('guestDrinksContainer');
    container.innerHTML = '';
    setVisible(container, false, 'block');
    setVisible(document.getElementById('saveGuestOrderBtn'), false, 'block');
    document.getElementById('guestDrinkCount').value = 1;
    openModal('guestOrderModal');
}

function buildCategorizedMenuOptions() {
    let html = '';
    categories.forEach((cat) => {
        const catItems = menuItems.filter((m) => m.categoryId === cat.id || m.category === cat.name);
        if (catItems.length > 0) {
            const catLabel = `${isImageIcon(cat.icon) ? '🖼️' : cat.icon} ${cat.name}`;
            html += `<optgroup label="${escapeHtml(catLabel)}">`;
            html += catItems.map((m) => {
                const iconTxt = isImageIcon(m.icon) ? '🖼️' : m.icon;
                return `<option value="${m.id}">${escapeHtml(iconTxt)} ${escapeHtml(m.name)} (${m.price} ج)</option>`;
            }).join('');
            html += '</optgroup>';
        }
    });
    return html;
}

function generateGuestForms() {
    const count = parseInt(document.getElementById('guestDrinkCount').value, 10);
    if (Number.isNaN(count) || count < 1 || count > 50) {
        return showToast('برجاء إدخال عدد صحيح بين 1 و 50', 'warning');
    }
    if (menuItems.length === 0) {
        return showToast('لا توجد أصناف في المنيو حالياً', 'warning');
    }

    const container = document.getElementById('guestDrinksContainer');
    const drinkOptions = buildCategorizedMenuOptions();
    let html = '';

    for (let i = 1; i <= count; i++) {
        html += `
        <div class="p-4 border border-slate-200 rounded-xl bg-white space-y-3 shadow-sm">
            <h4 class="font-black text-sm border-b pb-2 text-orange-600">صنف رقم ${i}</h4>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-500 mb-1">الصنف:</label>
                    <select id="guestItem_${i}" data-guest-idx="${i}" class="w-full text-base md:text-sm bg-slate-50 border border-slate-200 p-2.5 rounded-lg font-bold outline-none">${drinkOptions}</select>
                </div>
                <div id="guestSugarWrap_${i}">
                    <label class="block text-xs font-bold text-slate-500 mb-1">السكر:</label>
                    <select id="guestSugar_${i}" class="w-full text-base md:text-sm bg-slate-50 border border-slate-200 p-2.5 rounded-lg outline-none"></select>
                </div>
                <div id="guestMilkWrap_${i}">
                    <label class="block text-xs font-bold text-slate-500 mb-1">الحليب:</label>
                    <select id="guestMilk_${i}" class="w-full text-base md:text-sm bg-slate-50 border border-slate-200 p-2.5 rounded-lg outline-none">
                        <option value="بدون حليب">بدون حليب</option>
                        <option value="مع حليب">مع حليب</option>
                    </select>
                </div>
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-500 mb-1">ملاحظات:</label>
                <input type="text" id="guestNotes_${i}" maxlength="500" placeholder="مثال: في كوباية كرتون، أو شاي فتلة..." class="w-full text-base md:text-sm bg-slate-50 border border-slate-200 p-2.5 rounded-lg outline-none">
            </div>
        </div>`;
    }

    container.innerHTML = html;
    setVisible(container, true, 'block');
    setVisible(document.getElementById('saveGuestOrderBtn'), true, 'block');

    container.querySelectorAll('[data-guest-idx]').forEach((sel) => {
        const idx = Number(sel.getAttribute('data-guest-idx'));
        sel.addEventListener('change', () => updateGuestItemOptions(idx));
        updateGuestItemOptions(idx);
    });
}

function updateGuestItemOptions(index) {
    const itemId = parseInt(document.getElementById(`guestItem_${index}`).value, 10);
    const item = menuItems.find((m) => m.id === itemId);
    if (!item) return;

    const sugarWrap = document.getElementById(`guestSugarWrap_${index}`);
    const sugarSelect = document.getElementById(`guestSugar_${index}`);
    const milkWrap = document.getElementById(`guestMilkWrap_${index}`);

    const allowSugar = item.hasSugar !== false;
    if (allowSugar && sugarSelect) {
        const opts = (item.sugarOptions && item.sugarOptions.length > 0) ? item.sugarOptions : defaultSugarOptions;
        sugarSelect.innerHTML = opts.map((s) => `<option value="${escapeHtml(s)}" ${s === 'معلقتين' ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('');
    }
    setVisible(sugarWrap, allowSugar, 'block');
    setVisible(milkWrap, item.hasMilk !== false, 'block');
}

async function submitGuestOrder() {
    if (!currentGuestOrderId) return;
    const btn = document.getElementById('saveGuestOrderBtn');
    if (btn?.disabled) return;
    const count = parseInt(document.getElementById('guestDrinkCount').value, 10);
    const drinks = [];

    for (let i = 1; i <= count; i++) {
        const itemSel = document.getElementById(`guestItem_${i}`);
        if (!itemSel) continue;
        drinks.push({
            menuItemId: parseInt(itemSel.value, 10),
            sugarVal: document.getElementById(`guestSugar_${i}`)?.value || '',
            milkVal: document.getElementById(`guestMilk_${i}`)?.value || 'بدون حليب',
            notes: document.getElementById(`guestNotes_${i}`)?.value.trim() || ''
        });
    }

    if (btn) btn.disabled = true;
    try {
        await API.completeGuestOrder(currentGuestOrderId, drinks);
        closeModal('guestOrderModal');
        await refreshOrders();
        showToast('تم تسجيل مشروبات الضيافة وإنهاء الطلب ✅');
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

/* ================= Manager UI & Tabs ================= */

function setupManagerUI() {
    const dateInput = document.getElementById('mgrDateFilter');
    if (dateInput) dateInput.value = selectedDateFilter;
    updateReportHeading();

    const buffetOptions = buffets.map((b) => `<option value="${escapeHtml(b)}">بوفيه ${escapeHtml(b)}</option>`).join('');
    const addBuffetSelect = document.getElementById('addUBuffet');
    const editBuffetSelect = document.getElementById('editUBuffet');
    const allOpt = currentUser.role === 'super_admin' ? '<option value="الكل">الكل</option>' : '';

    if (addBuffetSelect) addBuffetSelect.innerHTML = allOpt + buffetOptions;
    if (editBuffetSelect) editBuffetSelect.innerHTML = '<option value="الكل">الكل</option>' + buffetOptions;

    const role = currentUser.role;

    if (role === 'manager_employee') {
        ['mgrTabUsers', 'managerUsersContent', 'mgrTabMenu', 'managerMenuContent'].forEach((id) => {
            document.getElementById(id)?.remove();
        });
    } else if (role === 'manager' || role === 'admin') {
        ['mgrTabMenu', 'managerMenuContent'].forEach((id) => document.getElementById(id)?.remove());
        document.querySelectorAll('.super-only').forEach((el) => el.remove());
        if (addBuffetSelect) addBuffetSelect.value = currentUser.buffet;
    } else if (role === 'super_admin') {
        renderCategoryDropdowns();
        renderManagerCategories();
        renderEmojiPicker('catEmojiPicker', 'newCatIcon', '🍽️');
        renderEmojiPicker('addEmojiPicker', 'addMIcon', '☕');
        resetAddSugarBuilder();
        renderManagerMenu();
    }
}

function updateReportHeading() {
    const heading = document.getElementById('mgrReportHeading');
    if (!heading) return;
    if (selectedDateFilter === 'all') {
        heading.textContent = 'سجل جميع الطلبات';
    } else if (selectedDateFilter === todayStr) {
        heading.textContent = `سجل طلبات اليوم (${todayStr})`;
    } else {
        heading.textContent = `سجل طلبات يوم ${selectedDateFilter}`;
    }
}

function switchManagerTab(tabName) {
    const tabs = [
        { key: 'dashboard', id: 'Dashboard', display: 'block' },
        { key: 'menu', id: 'Menu', display: 'block' },
        { key: 'users', id: 'Users', display: 'grid' }
    ];

    tabs.forEach((t) => {
        const btn = document.getElementById(`mgrTab${t.id}`);
        const content = document.getElementById(`manager${t.id}Content`);
        if (btn) {
            btn.className = t.key === tabName
                ? 'pb-3 text-sm sm:text-lg font-black border-b-4 border-emerald-500 text-emerald-600 whitespace-nowrap shrink-0'
                : 'pb-3 text-sm sm:text-lg font-black border-b-4 border-transparent text-slate-500 hover:text-slate-800 whitespace-nowrap shrink-0';
        }
        if (content) setVisible(content, t.key === tabName, t.display);
    });
}

/* ================= Icon Mode & Server File Upload ================= */

function switchIconInputMode(prefix, mode) {
    const emojiBtn = document.getElementById(`${prefix}ModeEmojiBtn`);
    const imageBtn = document.getElementById(`${prefix}ModeImageBtn`);
    const emojiSec = document.getElementById(`${prefix}EmojiSection`);
    const imageSec = document.getElementById(`${prefix}ImageSection`);
    if (!emojiBtn || !imageBtn || !emojiSec || !imageSec) return;

    const activeCls = prefix === 'cat'
        ? 'flex-1 sm:flex-initial px-3 py-2 min-h-[38px] rounded-lg text-xs font-black bg-orange-500 text-white transition-all whitespace-nowrap'
        : 'py-2 min-h-[38px] rounded-lg text-xs font-black bg-orange-500 text-white transition-all';
    const inactiveCls = prefix === 'cat'
        ? 'flex-1 sm:flex-initial px-3 py-2 min-h-[38px] rounded-lg text-xs font-black text-slate-600 hover:bg-slate-100 transition-all whitespace-nowrap'
        : 'py-2 min-h-[38px] rounded-lg text-xs font-black text-slate-600 hover:bg-white transition-all';

    if (mode === 'emoji') {
        emojiBtn.className = activeCls;
        imageBtn.className = inactiveCls;
        setVisible(emojiSec, true, 'block');
        setVisible(imageSec, false, 'flex');
    } else {
        imageBtn.className = activeCls;
        emojiBtn.className = inactiveCls;
        setVisible(imageSec, true, 'flex');
        setVisible(emojiSec, false, 'block');
    }
}

function handleIconFileUpload(event, targetInputId, previewContainerId) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
        showToast('برجاء اختيار ملف صورة صالح!', 'warning');
        return;
    }

    const preview = document.getElementById(previewContainerId);
    const hiddenInput = document.getElementById(targetInputId);
    activeUploadCount++;
    updateUploadSubmitLocks();
    if (preview) preview.innerHTML = '<i class="fas fa-spinner fa-spin text-orange-500 text-lg"></i>';

    const reader = new FileReader();
    reader.onerror = () => {
        activeUploadCount = Math.max(0, activeUploadCount - 1);
        updateUploadSubmitLocks();
        if (preview) preview.innerHTML = '🖼️';
        showToast('تعذر قراءة الصورة المختارة', 'error');
    };
    reader.onload = (e) => {
        const img = new Image();
        img.onerror = () => {
            activeUploadCount = Math.max(0, activeUploadCount - 1);
            updateUploadSubmitLocks();
            if (preview) preview.innerHTML = '🖼️';
            showToast('الملف ليس صورة صالحة', 'error');
        };
        img.onload = async () => {
            try {
                const MAX_SIZE = 180;
                let { width, height } = img;
                if (width > height && width > MAX_SIZE) {
                    height = Math.round((height * MAX_SIZE) / width);
                    width = MAX_SIZE;
                } else if (height > MAX_SIZE) {
                    width = Math.round((width * MAX_SIZE) / height);
                    height = MAX_SIZE;
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                canvas.getContext('2d').drawImage(img, 0, 0, width, height);

                let dataUrl = canvas.toDataURL('image/webp', 0.85);
                if (!dataUrl.startsWith('data:image/webp')) {
                    dataUrl = canvas.toDataURL('image/png');
                }

                const res = await API.uploadImage(dataUrl);
                if (hiddenInput) hiddenInput.value = res.url;
                if (preview) preview.innerHTML = `<img src="${escapeHtml(res.url)}" alt="preview" class="w-full h-full object-cover">`;
            } catch (err) {
                if (preview) preview.innerHTML = '🖼️';
                showToast(err.message || 'فشل رفع الصورة', 'error');
            } finally {
                activeUploadCount = Math.max(0, activeUploadCount - 1);
                updateUploadSubmitLocks();
            }
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

/* ================= Categories Management ================= */

function renderCategoryDropdowns() {
    const opts = categories.map((c) => {
        const iconTxt = isImageIcon(c.icon) ? '🖼️' : c.icon;
        return `<option value="${c.id}">${escapeHtml(iconTxt)} ${escapeHtml(c.name)}</option>`;
    }).join('');
    ['addMCategory', 'editMCategory'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = opts;
    });
}

function renderManagerCategories() {
    const container = document.getElementById('managerCategoriesList');
    if (!container || currentUser.role !== 'super_admin') return;

    container.innerHTML = categories.map((c) => `
        <div class="flex items-center gap-2 bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl text-xs font-black text-slate-700">
            ${renderIconHtml(c.icon, 'w-5 h-5')}
            <span>${escapeHtml(c.name)}</span>
            ${categories.length > 1 ? `<button type="button" data-delete-cat-id="${c.id}" class="text-red-500 hover:text-red-700 font-black w-6 h-6 rounded-full hover:bg-red-50 flex items-center justify-center" title="حذف التصنيف">&times;</button>` : ''}
        </div>
    `).join('');
}

async function handleAddCategory(e) {
    e.preventDefault();
    if (activeUploadCount > 0) return showToast('جاري رفع الصورة، يرجى الانتظار', 'warning');

    const name = document.getElementById('newCatName').value.trim();
    const icon = document.getElementById('newCatIcon').value || '🍽️';
    if (!name) return;

    try {
        await API.createCategory({ name, icon });
        document.getElementById('newCatName').value = '';
        document.getElementById('catImageFile').value = '';
        document.getElementById('catImagePreview').innerHTML = '🖼️';
        switchIconInputMode('cat', 'emoji');
        renderEmojiPicker('catEmojiPicker', 'newCatIcon', '🍽️');
        await refreshCategoriesAndMenu();
        showToast('تم إضافة التصنيف بنجاح ✅');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function deleteCategory(id) {
    const cat = categories.find((c) => c.id === id);
    if (!cat) return;
    const ok = await showConfirm(`حذف تصنيف "${cat.name}"؟ سيتم نقل أي أصناف بداخله إلى التصنيف الأول.`);
    if (!ok) return;

    try {
        await API.deleteCategory(id);
        await refreshCategoriesAndMenu();
        showToast('تم حذف التصنيف');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

/* ================= Sugar Builder & Emoji Picker ================= */

function resetAddSugarBuilder() {
    addSugarBuilderState = { all: [...defaultSugarOptions], selected: [...defaultSugarOptions] };
    renderSugarBuilder('add');
}

function toggleSugarBuilder(prefix) {
    const isChecked = document.getElementById(`${prefix}MHasSugar`).checked;
    setVisible(document.getElementById(`${prefix}MSugarOptionsWrap`), isChecked, 'block');
}

function renderSugarBuilder(prefix) {
    const state = prefix === 'add' ? addSugarBuilderState : editSugarBuilderState;
    const listEl = document.getElementById(`${prefix}MSugarOptionsList`);
    if (!listEl) return;

    listEl.innerHTML = state.all.map((opt, idx) => {
        const isSelected = state.selected.includes(opt);
        return `
        <button type="button" data-sugar-idx="${idx}"
            class="px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-bold border transition-all ${isSelected ? 'bg-orange-500 text-white border-orange-600' : 'bg-white text-slate-500 border-slate-300 line-through'}">
            ${escapeHtml(opt)}
        </button>`;
    }).join('');

    listEl.querySelectorAll('[data-sugar-idx]').forEach((btn) => {
        btn.addEventListener('click', () => toggleSugarOptionChip(prefix, Number(btn.getAttribute('data-sugar-idx'))));
    });
}

function toggleSugarOptionChip(prefix, index) {
    const state = prefix === 'add' ? addSugarBuilderState : editSugarBuilderState;
    const opt = state.all[index];
    if (!opt) return;

    if (state.selected.includes(opt)) {
        if (state.selected.length === 1) return showToast('يجب اختيار درجة سكر واحدة على الأقل أو إلغاء تفعيل السكر', 'warning');
        state.selected = state.selected.filter((s) => s !== opt);
    } else {
        state.selected.push(opt);
    }
    renderSugarBuilder(prefix);
}

function addCustomSugarOption(prefix) {
    const input = document.getElementById(`${prefix}CustomSugarInput`);
    const val = input.value.trim();
    if (!val) return;
    const state = prefix === 'add' ? addSugarBuilderState : editSugarBuilderState;
    if (!state.all.includes(val)) state.all.push(val);
    if (!state.selected.includes(val)) state.selected.push(val);
    input.value = '';
    renderSugarBuilder(prefix);
}

function renderEmojiPicker(containerId, inputId, selectedEmoji) {
    const container = document.getElementById(containerId);
    const hiddenInput = document.getElementById(inputId);
    if (!container || !hiddenInput) return;

    if (!isImageIcon(selectedEmoji)) hiddenInput.value = selectedEmoji;

    container.innerHTML = AVAILABLE_EMOJIS.map((emoji) => {
        const isSelected = emoji === selectedEmoji;
        return `
        <button type="button" data-emoji="${escapeHtml(emoji)}"
            class="text-xl p-1.5 min-h-[38px] rounded-xl transition-all flex items-center justify-center ${isSelected ? 'bg-orange-500 ring-2 ring-orange-300 scale-105 shadow' : 'bg-white hover:bg-orange-100 border border-slate-200'}">
            ${escapeHtml(emoji)}
        </button>`;
    }).join('');

    container.querySelectorAll('[data-emoji]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const val = btn.getAttribute('data-emoji');
            hiddenInput.value = val;
            renderEmojiPicker(containerId, inputId, val);
        });
    });
}

/* ================= Menu Management ================= */

async function handleAddMenuItem(e) {
    e.preventDefault();
    if (activeUploadCount > 0) return showToast('جاري رفع الصورة، يرجى الانتظار', 'warning');

    const hasSugar = document.getElementById('addMHasSugar').checked;
    const payload = {
        categoryId: Number(document.getElementById('addMCategory').value),
        name: document.getElementById('addMName').value.trim(),
        price: Number(document.getElementById('addMPrice').value),
        icon: document.getElementById('addMIcon').value || '☕',
        hasSugar,
        sugarOptions: hasSugar ? [...addSugarBuilderState.selected] : [],
        hasMilk: document.getElementById('addMHasMilk').checked
    };

    try {
        await API.createMenuItem(payload);
        e.target.reset();
        document.getElementById('addMHasSugar').checked = true;
        document.getElementById('addMHasMilk').checked = true;
        toggleSugarBuilder('add');
        resetAddSugarBuilder();
        document.getElementById('addMImageFile').value = '';
        document.getElementById('addImagePreview').innerHTML = '🖼️';
        switchIconInputMode('add', 'emoji');
        renderEmojiPicker('addEmojiPicker', 'addMIcon', '☕');
        await refreshMenuOnly();
        showToast('✅ تم إضافة الصنف الجديد للمنيو بنجاح!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function renderManagerMenu() {
    const grid = document.getElementById('managerMenuGrid');
    if (!grid || currentUser.role !== 'super_admin') return;

    if (menuItems.length === 0) {
        grid.innerHTML = '<div class="text-center py-6 text-slate-400 font-bold">لا توجد أصناف في المنيو حالياً.</div>';
        return;
    }

    let html = '';
    categories.forEach((cat) => {
        const catItems = menuItems.filter((m) => m.categoryId === cat.id || m.category === cat.name);
        if (catItems.length === 0) return;

        html += `
        <div class="space-y-3">
            <h4 class="font-black text-base text-slate-800 bg-slate-100 px-4 py-2 rounded-2xl flex items-center justify-between gap-2">
                <span class="flex items-center gap-2 min-w-0">${renderIconHtml(cat.icon, 'w-6 h-6')} <span class="truncate">${escapeHtml(cat.name)}</span></span>
                <span class="text-xs text-slate-500 whitespace-nowrap">${catItems.length} أصناف</span>
            </h4>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                ${catItems.map((item) => renderManagerMenuItemCard(item)).join('')}
            </div>
        </div>`;
    });

    grid.innerHTML = html;
}

function renderManagerMenuItemCard(item) {
    const allowSugar = item.hasSugar !== false;
    const allowMilk = item.hasMilk !== false;
    const sugarCount = (item.sugarOptions && item.sugarOptions.length > 0) ? item.sugarOptions.length : defaultSugarOptions.length;

    const visualHtml = isImageIcon(item.icon)
        ? `<img src="${escapeHtml(item.icon)}" alt="${escapeHtml(item.name)}" loading="lazy" decoding="async" class="w-12 h-12 object-cover rounded-xl border border-slate-200 shadow-sm shrink-0">`
        : `<span class="text-3xl bg-white p-2 rounded-xl border border-slate-200 shadow-sm shrink-0">${escapeHtml(item.icon)}</span>`;

    return `
    <div class="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col justify-between gap-3">
        <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-3 min-w-0">
                ${visualHtml}
                <div class="min-w-0">
                    <h4 class="font-black text-slate-800 text-base truncate">${escapeHtml(item.name)}</h4>
                    <span class="text-xs font-bold text-emerald-600">${item.price} ج.م</span>
                </div>
            </div>
            <div class="flex gap-1.5 shrink-0">
                <button type="button" data-edit-menu-id="${item.id}" class="bg-amber-100 hover:bg-amber-200 text-amber-800 w-9 h-9 rounded-lg text-xs font-bold flex items-center justify-center" title="تعديل"><i class="fas fa-edit"></i></button>
                <button type="button" data-delete-menu-id="${item.id}" class="bg-red-100 hover:bg-red-200 text-red-700 w-9 h-9 rounded-lg text-xs font-bold flex items-center justify-center" title="حذف"><i class="fas fa-trash"></i></button>
            </div>
        </div>

        <div class="flex gap-2 pt-2 border-t border-slate-200 text-xs font-bold">
            <button type="button" data-toggle-menu-id="${item.id}" data-toggle-field="hasSugar" class="flex-1 py-2 px-2 min-h-[38px] rounded-lg border transition-all ${allowSugar ? 'bg-emerald-100 border-emerald-300 text-emerald-800' : 'bg-slate-200 border-slate-300 text-slate-500 line-through'}">
                🍬 سكر: ${allowSugar ? `متاح (${sugarCount})` : 'غير متاح'}
            </button>
            <button type="button" data-toggle-menu-id="${item.id}" data-toggle-field="hasMilk" class="flex-1 py-2 px-2 min-h-[38px] rounded-lg border transition-all ${allowMilk ? 'bg-emerald-100 border-emerald-300 text-emerald-800' : 'bg-slate-200 border-slate-300 text-slate-500 line-through'}">
                🥛 حليب: ${allowMilk ? 'متاح' : 'غير متاح'}
            </button>
        </div>
    </div>`;
}

async function toggleMenuItemOption(id, field) {
    try {
        await API.toggleMenuItem(id, field);
        await refreshMenuOnly();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openEditMenuModal(id) {
    const item = menuItems.find((m) => m.id === id);
    if (!item) return;

    renderCategoryDropdowns();
    document.getElementById('editMId').value = item.id;
    document.getElementById('editMCategory').value = item.categoryId;
    document.getElementById('editMName').value = item.name;
    document.getElementById('editMPrice').value = item.price;

    const allowSugar = item.hasSugar !== false;
    document.getElementById('editMHasSugar').checked = allowSugar;
    document.getElementById('editMHasMilk').checked = item.hasMilk !== false;

    const itemSugars = (item.sugarOptions && item.sugarOptions.length > 0) ? [...item.sugarOptions] : [...defaultSugarOptions];
    editSugarBuilderState = { all: Array.from(new Set([...defaultSugarOptions, ...itemSugars])), selected: itemSugars };
    toggleSugarBuilder('edit');
    renderSugarBuilder('edit');

    document.getElementById('editMImageFile').value = '';
    const editPreview = document.getElementById('editImagePreview');

    if (isImageIcon(item.icon)) {
        document.getElementById('editMIcon').value = item.icon;
        editPreview.innerHTML = `<img src="${escapeHtml(item.icon)}" alt="preview" class="w-full h-full object-cover">`;
        renderEmojiPicker('editEmojiPicker', 'editMIcon', '☕');
        switchIconInputMode('edit', 'image');
    } else {
        editPreview.innerHTML = '🖼️';
        renderEmojiPicker('editEmojiPicker', 'editMIcon', item.icon || '☕');
        switchIconInputMode('edit', 'emoji');
    }

    openModal('editMenuModal');
}

async function saveEditedMenuItem(e) {
    e.preventDefault();
    if (activeUploadCount > 0) return showToast('جاري رفع الصورة، يرجى الانتظار', 'warning');

    const id = Number(document.getElementById('editMId').value);
    const hasSugar = document.getElementById('editMHasSugar').checked;
    const payload = {
        categoryId: Number(document.getElementById('editMCategory').value),
        name: document.getElementById('editMName').value.trim(),
        price: Number(document.getElementById('editMPrice').value),
        icon: document.getElementById('editMIcon').value || '☕',
        hasSugar,
        sugarOptions: hasSugar ? [...editSugarBuilderState.selected] : [],
        hasMilk: document.getElementById('editMHasMilk').checked
    };

    try {
        await API.updateMenuItem(id, payload);
        closeModal('editMenuModal');
        await refreshMenuOnly();
        showToast('تم تحديث الصنف بنجاح ✅');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function deleteMenuItem(id) {
    const ok = await showConfirm('هل أنت متأكد من حذف هذا الصنف من المنيو؟');
    if (!ok) return;
    try {
        await API.deleteMenuItem(id);
        if (!selectedKioskIsPersonal && selectedKioskItemId === id) selectedKioskItemId = null;
        await refreshMenuOnly();
        showToast('تم حذف الصنف من المنيو');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

/* ================= Manager Dashboard & Users ================= */

function renderManagerDashboard() {
    const filteredOrders = currentUser.role === 'super_admin'
        ? orders
        : orders.filter((o) => o.buffet === currentUser.buffet || o.managerBuffet === currentUser.buffet);

    document.getElementById('mgrStatOrders').textContent = filteredOrders.length;
    document.getElementById('mgrStatCosts').textContent = filteredOrders
        .reduce((sum, o) => sum + Number(o.price), 0)
        .toFixed(2)
        .replace(/\.00$/, '');

    const tbody = document.getElementById('managerOrdersTableBody');
    if (!tbody) return;
    if (filteredOrders.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-center p-6 text-slate-400 font-bold">لا توجد طلبات مسجلة</td></tr>';
        return;
    }

    tbody.innerHTML = filteredOrders.map((o) => `
        <tr class="border-b hover:bg-slate-50">
            <td class="p-3 font-bold">${escapeHtml(o.employee)} <span class="block text-[10px] text-slate-400">${escapeHtml(o.dept)}</span></td>
            <td class="p-3 whitespace-nowrap">${escapeHtml(o.buffet)}</td>
            <td class="p-3 font-bold ${o.isGuest ? 'text-red-600' : ''}">${escapeHtml(o.item)} <span class="block text-[10px] text-slate-400">${escapeHtml(o.details)}</span></td>
            <td class="p-3 text-xs text-orange-600 font-bold">${escapeHtml(o.notes || '-')}</td>
            <td class="p-3 font-bold text-emerald-600 whitespace-nowrap">${o.price} ج.م</td>
            <td class="p-3 text-xs whitespace-nowrap">
                <div class="font-bold text-slate-700">${escapeHtml(o.date)}</div>
                <div class="text-slate-500">طلب: ${escapeHtml(o.time)}</div>
                <div class="text-emerald-600 font-bold">تنفيذ: ${escapeHtml(o.executedTime || '-')}</div>
            </td>
            <td class="p-3 whitespace-nowrap"><span class="px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-bold">${escapeHtml(o.status)}</span></td>
        </tr>
    `).join('');
}

async function handleCreateUser(e) {
    e.preventDefault();
    const payload = {
        name: document.getElementById('addUName').value.trim(),
        dept: document.getElementById('addUDept').value.trim(),
        fingerprint: document.getElementById('addUFingerprint').value.trim(),
        password: document.getElementById('addUPassword').value,
        role: document.getElementById('addURole').value,
        buffet: document.getElementById('addUBuffet').value
    };

    try {
        await API.createUser(payload);
        e.target.reset();
        if (currentUser.role !== 'super_admin') {
            document.getElementById('addUBuffet').value = currentUser.buffet;
        }
        await refreshUsers();
        showToast('تم إضافة الحساب بنجاح ✅');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function renderUsersList() {
    const list = document.getElementById('managerUsersTableList');
    if (!list || !canManageUsersRole(currentUser.role)) return;

    list.innerHTML = users.map((u) => {
        const isProtected = currentUser.role !== 'super_admin' && ['super_admin', 'manager', 'admin'].includes(u.role);
        return `
        <tr class="border-b hover:bg-slate-50">
            <td class="p-3 font-bold">${escapeHtml(u.name)} <span class="block text-[10px] text-slate-400">${escapeHtml(u.dept)}</span></td>
            <td class="p-3 text-xs font-bold whitespace-nowrap">${escapeHtml(u.fingerprint)}</td>
            <td class="p-3 font-bold text-indigo-600 text-xs">${escapeHtml(getRoleLabel(u.role))}</td>
            <td class="p-3 text-xs whitespace-nowrap">${escapeHtml(u.buffet)}</td>
            <td class="p-3">
                <div class="flex items-center gap-2 whitespace-nowrap">
                    ${isProtected
                        ? '<span class="text-[11px] text-slate-400 font-bold">مقيد</span>'
                        : `<button type="button" data-edit-user-id="${u.id}" class="bg-amber-100 hover:bg-amber-200 text-amber-800 px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-bold">تعديل</button>
                           ${u.id !== currentUser.id ? `<button type="button" data-delete-user-id="${u.id}" class="bg-red-100 hover:bg-red-200 text-red-600 px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-bold">حذف</button>` : ''}`}
                </div>
            </td>
        </tr>`;
    }).join('');
}

function openEditUserModal(id) {
    const emp = users.find((u) => u.id === id);
    if (!emp) return;

    document.getElementById('editUId').value = emp.id;
    document.getElementById('editUName').value = emp.name;
    document.getElementById('editUDept').value = emp.dept;
    document.getElementById('editUFingerprint').value = emp.fingerprint;
    document.getElementById('editUPassword').value = '';
    document.getElementById('editURole').value = emp.role;
    document.getElementById('editUBuffet').value = emp.buffet;
    openModal('editUserModal');
}

async function saveEditedUser(e) {
    e.preventDefault();
    const id = Number(document.getElementById('editUId').value);
    const payload = {
        name: document.getElementById('editUName').value.trim(),
        dept: document.getElementById('editUDept').value.trim(),
        fingerprint: document.getElementById('editUFingerprint').value.trim(),
        password: document.getElementById('editUPassword').value,
        role: document.getElementById('editURole').value,
        buffet: document.getElementById('editUBuffet').value
    };

    try {
        const res = await API.updateUser(id, payload);
        if (id === currentUser.id && res.user) {
            currentUser = res.user;
            document.getElementById('loggedUserName').textContent = currentUser.name;
        }
        closeModal('editUserModal');
        await refreshUsers();
        await refreshOrders();
        showToast('✅ تم تحديث بيانات المستخدم بنجاح!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function deleteUser(id) {
    const ok = await showConfirm('هل أنت متأكد من حذف هذا المستخدم؟');
    if (!ok) return;
    try {
        await API.deleteUser(id);
        await refreshUsers();
        showToast('تم حذف المستخدم');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function exportToExcel() {
    if (API.isDemo && typeof API.downloadExport === 'function') {
        API.downloadExport(selectedDateFilter || 'all');
        return;
    }
    window.location.href = API.exportOrdersUrl(selectedDateFilter || 'all');
}
