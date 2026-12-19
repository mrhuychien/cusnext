// Cus Portal — SPA shell: hash router, view lazy-load, header / bottom-nav theo vai trò.

import * as router from './lib/router.js';
import * as store from './lib/store.js';
import { showToast } from './components/toast.js';
import { initSeason, openSeasonPicker } from './components/season-picker.js';
import { highlightActiveRoute } from './components/bottom-nav.js';
import { closeModal } from './components/modal.js';
import { closeNumpad } from './components/numpad.js';

// PHẢI khớp SHELL_BUILD trong www/cus.py — đổi cả hai khi sửa shell / thêm route.
const BUILD = '2026.12.19-1';

const ctx = window.CUS_CONTEXT || {};
if (!window.CUS_CONTEXT) console.error('[CUS] window.CUS_CONTEXT missing — kiểm tra www/cus.html');

// Quản trị không gắn khách riêng → portal mở ở chế độ quản trị (nav + trang chủ khác).
const managerOnly = !!ctx.isManager && !ctx.customer;

// ─── 1. Giao diện theo mùa + nút header ────────────────────────────────
initSeason();
document.getElementById('cus-btn-season')?.addEventListener('click', openSeasonPicker);
document.getElementById('cus-btn-refresh')?.addEventListener('click', () => {
    store.invalidate();                                    // bỏ cache → view tải lại số mới
    window.dispatchEvent(new CustomEvent('cus:refresh'));
    router.reload();
    showToast('Đã làm mới dữ liệu', 'info');
});
document.getElementById('cus-btn-back')?.addEventListener('click', () => {
    history.length > 1 ? history.back() : router.navigate('/');
});

// ─── 2. Bottom nav theo vai trò ────────────────────────────────────────
const NAV_CUSTOMER = [
    ['/', 'fa-house', 'Trang chủ'],
    ['/dat-hang', 'fa-cart-plus', 'Đặt hàng'],
    ['/don-hang', 'fa-box', 'Đơn hàng'],
    ['/cong-no', 'fa-coins', 'Công nợ'],
    ['/thong-ke', 'fa-chart-column', 'Thống kê'],
];
const NAV_MANAGER = [
    ['/quan-ly', 'fa-chart-pie', 'Tổng quan'],
    ['/lam-don', 'fa-file-circle-plus', 'Làm đơn'],
    ['/ql-kh', 'fa-users', 'Khách hàng'],
    ['/ql-tk', 'fa-key', 'Tài khoản'],
    ['/ql-don', 'fa-clipboard-list', 'Đơn chờ'],
];
document.getElementById('cus-bottom-nav').innerHTML = (managerOnly ? NAV_MANAGER : NAV_CUSTOMER)
    .map(([route, icon, label]) =>
        `<a href="#${route}" class="cus-nav-item" data-route="${route}"><i class="fas ${icon}"></i><span>${label}</span></a>`)
    .join('');

// ─── 3. View lazy-load (code-split theo route) ─────────────────────────
// /assets bị cache 'immutable' 1 năm → dynamic import PHẢI mang ?v=assetVersion.
const ASSET_V = encodeURIComponent(ctx.assetVersion || '');
const withV = (path) => (ASSET_V ? `${path}?v=${ASSET_V}` : path);

// route → [file view, tiêu đề header, mục nav cần sáng]
const ROUTES = {
    '/':               ['dashboard',   'Trang chủ',        '/'],
    '/dat-hang':       ['dat-hang',    'Đặt hàng',         '/dat-hang'],
    '/don-hang':       ['don-hang',    'Đơn hàng',         '/don-hang'],
    '/don-hang/:name': ['don-hang',    'Chi tiết đơn',     '/don-hang'],
    '/cong-no':        ['cong-no',     'Công nợ',          '/cong-no'],
    '/thong-ke':       ['thong-ke',    'Thống kê',         '/thong-ke'],
    '/quan-ly':        ['quan-ly',     'Quản trị',         '/quan-ly'],
    '/ql-kh':          ['ql-khach',    'Khách hàng',       '/ql-kh'],
    '/ql-kh/:customer':['ql-khach',    'Chi tiết khách',   '/ql-kh'],
    '/ql-tk':          ['ql-taikhoan', 'Tài khoản khách',  '/ql-tk'],
    '/ql-don':         ['ql-don',      'Đơn chờ xử lý',    '/ql-don'],
    '/ql-sp':          ['ql-hienthi',  'Hiển thị sản phẩm','/quan-ly'],
    '/lam-don':        ['lam-don',     'Làm đơn',          '/lam-don'],
};
const MANAGER_ROUTES = new Set(['/quan-ly', '/ql-kh', '/ql-kh/:customer', '/ql-tk', '/ql-don', '/ql-sp', '/lam-don']);

const esc = (s) => { const d = document.createElement('div'); d.textContent = String(s == null ? '' : s); return d.innerHTML; };

async function renderRoute(pattern, routeCtx) {
    const [file, title, nav] = ROUTES[pattern];
    document.getElementById('cus-header-title').textContent = title;
    highlightActiveRoute(nav);
    const viewEl = document.getElementById('cus-view');
    viewEl.innerHTML = '<div class="cus-skeleton" style="height:200px;"></div>';
    window.scrollTo(0, 0);
    try {
        const mod = await import(withV(`./views/${file}.js`));
        if (typeof mod.render !== 'function') throw new Error(`View ${file} thiếu render()`);
        await mod.render({ container: viewEl, ...routeCtx });
    } catch (err) {
        console.error(err);
        viewEl.innerHTML = `<div class="cus-empty"><div class="cus-empty-icon">⚠️</div>
            <div class="cus-empty-title">Lỗi tải trang</div>
            <div class="cus-text-sm">${esc(err.message)}</div></div>`;
    }
}

for (const pattern of Object.keys(ROUTES)) {
    router.add(pattern, ({ params, query }) => {
        // Chặn UI (quyền thật do server kiểm ở từng method).
        if (MANAGER_ROUTES.has(pattern) && !ctx.isManager) return router.navigate('/', true);
        if (pattern === '/' && managerOnly) return router.navigate('/quan-ly', true);
        return renderRoute(pattern, { params: params || {}, query: query || {} });
    });
}

router.setBeforeNavigate(({ path }) => {
    // Chuyển trang (kể cả nút Back của máy) thì đóng hộp thoại / bàn phím số đang mở — không thì
    // lớp phủ nằm lại trên trang mới và nuốt mọi cú chạm.
    closeModal();
    closeNumpad(false);
    const backBtn = document.getElementById('cus-btn-back');
    if (backBtn) backBtn.hidden = !(path !== '/' && path.split('/').length > 2);
});

// ─── 4. Nút vào khu quản trị (quản trị CÓ gắn khách: nav vẫn là nav khách) ─
if (ctx.isManager && !managerOnly) {
    const actions = document.querySelector('.cus-header-actions');
    const btn = document.createElement('button');
    btn.id = 'cus-btn-manager';
    btn.className = 'cus-icon-btn';
    btn.type = 'button';
    btn.title = 'Quản trị';
    btn.setAttribute('aria-label', 'Quản trị');
    btn.innerHTML = '<i class="fas fa-users-gear"></i>';
    btn.addEventListener('click', () => { location.hash = '#/quan-ly'; });
    actions.insertBefore(btn, actions.firstChild);
}

// ─── 5. Tài khoản / Đăng xuất ──────────────────────────────────────────
(function setupAccount() {
    const actions = document.querySelector('.cus-header-actions');
    if (!actions) return;
    const btn = document.createElement('button');
    btn.id = 'cus-btn-account';
    btn.className = 'cus-icon-btn';
    btn.type = 'button';
    btn.title = 'Tài khoản';
    btn.setAttribute('aria-label', 'Tài khoản');
    btn.innerHTML = '<i class="fas fa-circle-user"></i>';
    actions.appendChild(btn);

    const menu = document.createElement('div');
    menu.id = 'cus-account-menu';
    menu.className = 'cus-acct-menu';
    menu.hidden = true;
    menu.innerHTML = `
        <div class="cus-acct-name"><i class="fas fa-user"></i> ${esc(ctx.userFullName || ctx.user)}</div>
        ${ctx.customerName ? `<div class="cus-acct-sub">${esc(ctx.customerName)}${ctx.channel ? ' · ' + esc(ctx.channel) : ''}</div>` : ''}
        <button type="button" id="cus-acct-logout" class="cus-acct-logout"><i class="fas fa-right-from-bracket"></i> Đăng xuất</button>`;
    document.body.appendChild(menu);

    btn.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
    document.addEventListener('click', (e) => { if (!menu.hidden && e.target !== btn && !menu.contains(e.target)) menu.hidden = true; });
    menu.querySelector('#cus-acct-logout').addEventListener('click', () => {
        let hasKey = false;
        try { hasKey = !!localStorage.getItem('cus_login_key'); } catch { /* storage bị chặn */ }
        if (hasKey && !confirm('Đăng xuất khỏi máy này? Lần sau cần mở lại link hoặc quét lại mã QR để vào.')) return;
        // Xoá khoá "giữ phiên" — không xoá thì /cus-login sẽ tự đăng nhập lại ngay.
        try { localStorage.removeItem('cus_login_key'); } catch { /* storage bị chặn */ }
        const done = () => { location.href = '/cus-login'; };
        try {
            if (window.frappe?.call) { window.frappe.call({ method: 'logout', callback: done, error: done }); return; }
        } catch { /* rơi xuống đăng xuất bằng GET */ }
        location.href = '/api/method/logout';
    });
})();

// ─── 6. Start ──────────────────────────────────────────────────────────
window.CUS = { build: BUILD, store, router, showToast };
router.start();
