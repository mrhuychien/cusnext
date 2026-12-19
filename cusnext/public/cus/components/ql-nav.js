// Thanh điều hướng khu QUẢN TRỊ (pills) — dùng chung cho mọi view /quan-ly, /ql-*.

const ITEMS = [
    ['#/quan-ly', 'ov', '📊 Tổng quan'],
    ['#/lam-don', 'ld', '🧾 Làm đơn'],
    ['#/ql-kh', 'kh', '👥 Khách hàng'],
    ['#/ql-tk', 'tk', '🔑 Tài khoản'],
    ['#/ql-sp', 'sp', '🛍️ Hiển thị sản phẩm'],
    ['#/ql-don', 'don', '📝 Đơn chờ xử lý'],
];

export function qlNav(active) {
    return `<div class="cus-ql-nav">${ITEMS.map(([href, key, label]) =>
        `<a href="${href}" class="${key === active ? 'cus-active' : ''}">${label}</a>`).join('')}</div>`;
}

// ─── "Xem thay / đặt hộ" 1 khách (chỉ quản trị) ───────────────────────────
// Quản trị mở view của khách kèm ?c=<mã khách> → view truyền `customer` cho API.
// Server kiểm lại quyền (require_customer chỉ nhận `customer` từ role quản trị).

/** Mã khách đang xem thay (từ ?c=), '' nếu không phải quản trị / không có. */
export function actAs(query) {
    const ctx = window.CUS_CONTEXT || {};
    return ctx.isManager && query && query.c ? String(query.c) : '';
}

/** Hậu tố query giữ ngữ cảnh xem thay khi chuyển trang: withC('#/don-hang', c). */
export function withC(href, customer, extra = '') {
    const parts = [];
    if (customer) parts.push('c=' + encodeURIComponent(customer));
    if (extra) parts.push(extra);
    return parts.length ? `${href}?${parts.join('&')}` : href;
}

/** Thanh báo đang xem thay (rỗng nếu không xem thay). */
export function actAsBar(customer) {
    if (!customer) return '';
    const d = document.createElement('div');
    d.textContent = customer;
    return `<div class="cus-actas-bar">
        <span>👁️ Đang xem thay khách <strong>${d.innerHTML}</strong></span>
        <a href="#/ql-kh/${encodeURIComponent(customer)}">← Về trang khách</a>
    </div>`;
}
