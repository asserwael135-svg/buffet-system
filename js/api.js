/* API client helper for the Buffet Internal Server (SQL Server backend) */
window.BuffetAPI = (function () {
  async function request(url, options = {}) {
    const opts = {
      credentials: 'same-origin',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      },
      ...options
    };

    const res = await fetch(url, opts);
    if (res.status === 401 && !url.includes('/api/auth/login')) {
      window.location.href = 'index.html';
      throw new Error('انتهت الجلسة، يرجى تسجيل الدخول مجدداً');
    }

    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();

    if (!res.ok) {
      const msg = (data && typeof data === 'object' && data.error) ? data.error : `خطأ في الاتصال (${res.status})`;
      throw new Error(msg);
    }
    return data;
  }

  return {
    login: (fingerprint, password) =>
      request('/api/auth/login', { method: 'POST', body: JSON.stringify({ fingerprint, password }) }),
    logout: () =>
      request('/api/auth/logout', { method: 'POST' }),
    me: () =>
      request('/api/auth/me'),
    changePassword: (newPassword) =>
      request('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ newPassword }) }),
    bootstrap: (date) =>
      request(`/api/bootstrap${date ? `?date=${encodeURIComponent(date)}` : ''}`),
    uploadImage: (dataUrl) =>
      request('/api/uploads/image', { method: 'POST', body: JSON.stringify({ dataUrl }) }),
    getCategories: () =>
      request('/api/categories'),
    createCategory: (payload) =>
      request('/api/categories', { method: 'POST', body: JSON.stringify(payload) }),
    deleteCategory: (id) =>
      request(`/api/categories/${id}`, { method: 'DELETE' }),
    getMenu: () =>
      request('/api/menu'),
    createMenuItem: (payload) =>
      request('/api/menu', { method: 'POST', body: JSON.stringify(payload) }),
    updateMenuItem: (id, payload) =>
      request(`/api/menu/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
    toggleMenuItem: (id, field) =>
      request(`/api/menu/${id}/toggle`, { method: 'PATCH', body: JSON.stringify({ field }) }),
    deleteMenuItem: (id) =>
      request(`/api/menu/${id}`, { method: 'DELETE' }),
    getPersonalMenu: () =>
      request('/api/personal-menu'),
    createPersonalItem: (payload) =>
      request('/api/personal-menu', { method: 'POST', body: JSON.stringify(payload) }),
    deletePersonalItem: (id) =>
      request(`/api/personal-menu/${id}`, { method: 'DELETE' }),
    getOrders: (date) =>
      request(`/api/orders${date ? `?date=${encodeURIComponent(date)}` : ''}`),
    createOrder: (payload) =>
      request('/api/orders', { method: 'POST', body: JSON.stringify(payload) }),
    createGuestAlert: (buffet) =>
      request('/api/orders/guest', { method: 'POST', body: JSON.stringify({ buffet }) }),
    updateOrderStatus: (id, status) =>
      request(`/api/orders/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    completeGuestOrder: (id, drinks) =>
      request(`/api/orders/${id}/guest-complete`, { method: 'POST', body: JSON.stringify({ drinks }) }),
    exportOrdersUrl: (date) =>
      `/api/orders/export?date=${encodeURIComponent(date || 'all')}`,
    getUsers: () =>
      request('/api/users'),
    createUser: (payload) =>
      request('/api/users', { method: 'POST', body: JSON.stringify(payload) }),
    updateUser: (id, payload) =>
      request(`/api/users/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
    deleteUser: (id) =>
      request(`/api/users/${id}`, { method: 'DELETE' })
  };
})();
