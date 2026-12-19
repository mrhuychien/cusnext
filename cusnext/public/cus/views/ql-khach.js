// QUẢN TRỊ — danh sách khách hàng mọi kênh + trang chi tiết 1 khách (xem thay, đặt hộ,
// tài khoản đăng nhập của khách).

import { html } from '../lib/dom.js';
import { formatDate, formatNumber, formatVNDShort, escapeHtml, debounce } from '../lib/format.js';
import * as api from '../lib/api.js';
import { banner } from '../components/banner.js';
import { emptyState } from '../components/empty-state.js';
import { orderCard } from '../components/order-ui.js';
import { qlNav, withC } from '../components/ql-nav.js';
import { accountListHtml, bindAccountList, openCreateAccount, openCreateCustomer } from '../components/account-ui.js';

const PAGE = 30;
let state = { q: '', channel: '', sort: 'revenue', months: 3, start: 0 };

export async function render({ container, params, query }) {
    if (params.customer) return renderDetail(container, params.customer);
    return renderList(container, query);
}

// ─── Danh sách ─────────────────────────────────────────────────────────
async function renderList(container, query) {
    state = { q: '', channel: query.k || '', sort: query.s || 'revenue', months: 3, start: 0 };
    let channels = [];
    try { channels = await api.cached.channels(); } catch { /* không có ô lọc kênh */ }

    container.innerHTML = html`
        ${banner({ title: 'Khách hàng', subtitle: 'Tất cả khách hàng trên mọi kênh' })}
        ${qlNav('kh')}
        <div class="cus-ql-filters">
            <input id="cus-kh-q" class="cus-dh-search" placeholder="Tìm tên, mã khách, MST…" autocomplete="off">
            <select id="cus-kh-channel" aria-label="Kênh">
                <option value="">Tất cả kênh</option>
                ${channels.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)} (${formatNumber(c.customers)})</option>`).join('')}
            </select>
            <select id="cus-kh-sort" aria-label="Sắp xếp">
                <option value="revenue">Doanh số cao nhất</option>
                <option value="debt">Công nợ cao nhất</option>
                <option value="recent">Mua gần đây nhất</option>
                <option value="name">Tên A → Z</option>
            </select>
            <select id="cus-kh-period" aria-label="Kỳ doanh số">
                <option value="1">Tháng này</option><option value="3">3 tháng</option>
                <option value="6">6 tháng</option><option value="12">12 tháng</option>
            </select>
        </div>
        <div class="cus-flex cus-justify-between cus-items-center cus-mt-3">
            <span id="cus-kh-count" class="cus-text-sm cus-text-muted"></span>
            <button class="cus-cn-btn" id="cus-kh-new" type="button"><i class="fas fa-plus"></i> Tạo khách hàng mới</button>
        </div>
        <div id="cus-kh-list" class="cus-card cus-mt-2"><div class="cus-skeleton" style="height:260px;"></div></div>
        <div id="cus-kh-pager" class="cus-pager"></div>
    `;
    const $ = (id) => document.getElementById(id);
    $('cus-kh-channel').value = state.channel;
    $('cus-kh-sort').value = state.sort;
    $('cus-kh-period').value = '3';
    const reset = () => { state.start = 0; loadList(); };
    $('cus-kh-channel').addEventListener('change', (e) => { state.channel = e.target.value; reset(); });
    $('cus-kh-sort').addEventListener('change', (e) => { state.sort = e.target.value; reset(); });
    $('cus-kh-period').addEventListener('change', (e) => { state.months = parseInt(e.target.value, 10) || 3; reset(); });
    $('cus-kh-q').addEventListener('input', debounce((e) => { state.q = e.target.value.trim(); reset(); }, 300));
    $('cus-kh-new').addEventListener('click', () => openCreateCustomer({ channel: state.channel }, (r) => {
        if (r && r.customer && !r.account) location.hash = '#/ql-kh/' + encodeURIComponent(r.customer);
        else loadList();
    }));
    await loadList();
}

async function loadList() {
    const root = document.getElementById('cus-kh-list');
    const pager = document.getElementById('cus-kh-pager');
    if (!root) return;
    try {
        const d = await api.m('manager.customers', api.clean({
            channel: state.channel, q: state.q, months: state.months, sort: state.sort,
            start: state.start, limit: PAGE }));
        document.getElementById('cus-kh-count').textContent = `${formatNumber(d.total)} khách hàng`;
        if (!d.rows.length) {
            root.innerHTML = emptyState({ icon: '👥', title: 'Không có khách hàng phù hợp' });
            pager.innerHTML = '';
            return;
        }
        const label = d.months === 1 ? 'tháng này' : `${d.months} tháng`;
        root.innerHTML = html`<table class="cus-table">
            <thead><tr><th>Khách hàng</th><th>Kênh</th><th class="cus-text-end">Doanh số (${label})</th>
                <th class="cus-text-end">Công nợ</th><th>Mua gần nhất</th><th class="cus-text-center">Tài khoản</th></tr></thead>
            <tbody>${d.rows.map((c) => html`<tr class="cus-table-row-clickable" data-c="${escapeHtml(c.customer)}">
                <td data-label="Khách hàng"><span class="cus-link">${escapeHtml(c.customer_name)}</span>
                    <div class="cus-text-sm cus-text-muted">${escapeHtml(c.customer)}${c.territory ? ' · ' + escapeHtml(c.territory) : ''}</div></td>
                <td data-label="Kênh">${escapeHtml(c.channel || '—')}</td>
                <td data-label="Doanh số" class="cus-text-end"><strong>${formatVNDShort(c.revenue)}</strong>
                    <span class="cus-text-sm cus-text-muted">${c.orders ? `(${formatNumber(c.orders)} đơn)` : ''}</span></td>
                <td data-label="Công nợ" class="cus-text-end">${formatVNDShort(c.debt)}</td>
                <td data-label="Mua gần nhất">${c.last_order ? formatDate(c.last_order) : '<span class="cus-text-muted">Chưa mua</span>'}</td>
                <td data-label="Tài khoản" class="cus-text-center">${c.accounts
                    ? `<span class="cus-badge cus-badge-success">${formatNumber(c.accounts)}</span>`
                    : '<span class="cus-badge cus-badge-muted">Chưa có</span>'}</td>
            </tr>`).join('')}</tbody></table>`;
        root.querySelectorAll('tr[data-c]').forEach((tr) => tr.addEventListener('click', () => {
            location.hash = '#/ql-kh/' + encodeURIComponent(tr.dataset.c);
        }));
        const page = Math.floor(state.start / PAGE) + 1, pages = Math.ceil(d.total / PAGE);
        pager.innerHTML = pages > 1 ? html`
            <button class="cus-pager-btn" data-go="${state.start - PAGE}" ${state.start <= 0 ? 'disabled' : ''} type="button">‹ Trước</button>
            <span class="cus-pager-info">${page} / ${pages}</span>
            <button class="cus-pager-btn" data-go="${state.start + PAGE}" ${page >= pages ? 'disabled' : ''} type="button">Sau ›</button>` : '';
        pager.querySelectorAll('button[data-go]').forEach((b) => b.addEventListener('click', () => {
            state.start = Math.max(0, parseInt(b.dataset.go, 10) || 0);
            loadList();
            window.scrollTo(0, 0);
        }));
    } catch (err) {
        root.innerHTML = emptyState({ icon: '⚠️', title: 'Không tải được danh sách', message: err.message });
    }
}

// ─── Chi tiết 1 khách ──────────────────────────────────────────────────
async function renderDetail(container, customer) {
    container.innerHTML = '<div class="cus-skeleton" style="height:360px;"></div>';
    let info;
    try {
        info = await api.m('manager.customer_info', { customer });
    } catch (err) {
        container.innerHTML = qlNav('kh') + emptyState({ icon: '⚠️', title: 'Không mở được khách hàng', message: err.message });
        return;
    }
    const rows = [
        ['Mã khách', info.customer], ['Kênh', info.channel], ['Khu vực', info.territory],
        ['Mã số thuế', info.tax_id], ['Điện thoại', info.mobile_no], ['Địa chỉ', info.address],
        ['Bảng giá', info.price_list || 'Chưa có — khách chưa đặt hàng được'],
    ].filter(([, v]) => v);
    const act = (href, icon, label) =>
        `<a class="cus-cn-btn" href="${withC(href, customer)}"><i class="fas ${icon}"></i> ${label}</a>`;

    container.innerHTML = html`
        ${qlNav('kh')}
        ${banner({ title: info.customer_name, subtitle: info.customer, accentText: info.channel || '' })}
        ${info.disabled ? '<div class="cus-callout">⚠️ Khách hàng này đang bị vô hiệu trên ERPNext.</div>' : ''}
        <div class="cus-btn-grid cus-mt-3">
            ${act('#/lam-don', 'fa-file-circle-plus', 'Làm đơn cho khách')}
            ${act('#/don-hang', 'fa-box', 'Đơn hàng')}
            ${act('#/cong-no', 'fa-coins', 'Công nợ')}
            ${act('#/thong-ke', 'fa-chart-column', 'Thống kê')}
            ${act('#/ql-sp', 'fa-eye-slash', 'Ẩn / hiện sản phẩm')}
        </div>
        <div class="cus-kpi-grid" id="cus-kd-kpis">${'<div class="cus-skeleton" style="height:90px;"></div>'.repeat(4)}</div>
        <div class="cus-card cus-mt-3">
            <h3 class="cus-font-bold">Thông tin</h3>
            <dl class="cus-detail-list cus-mt-2">
                ${rows.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join('')}
            </dl>
        </div>
        <div class="cus-flex cus-justify-between cus-items-center cus-mt-4">
            <h3 class="cus-font-bold">Tài khoản đăng nhập</h3>
            <button class="cus-cn-btn" id="cus-kd-newacc" type="button"><i class="fas fa-user-plus"></i> Tạo tài khoản</button>
        </div>
        <div id="cus-kd-accounts" class="cus-mt-2"><div class="cus-skeleton" style="height:90px;"></div></div>
        <h3 class="cus-font-bold cus-mt-4">Đơn gần đây</h3>
        <div id="cus-kd-recent" class="cus-mt-2"></div>
    `;

    const loadAccounts = async () => {
        const root = document.getElementById('cus-kd-accounts');
        if (!root) return;
        try {
            const d = await api.m('accounts.list_accounts', { customer, limit: 100 });
            if (!d.rows.length) {
                root.innerHTML = '<div class="cus-card cus-text-sm cus-text-muted">Khách chưa có tài khoản đăng nhập. Bấm "Tạo tài khoản" để cấp link / mã QR.</div>';
                return;
            }
            root.innerHTML = accountListHtml(d.rows, { showCustomer: false });
            bindAccountList(root, d.rows, loadAccounts);
        } catch (err) {
            root.innerHTML = `<div class="cus-card cus-text-sm cus-text-muted">${escapeHtml(err.message)}</div>`;
        }
    };
    document.getElementById('cus-kd-newacc').addEventListener('click', () =>
        openCreateAccount({ customer, customer_name: info.customer_name }, loadAccounts));
    loadAccounts();

    try {
        const d = await api.cached.dashboard(customer);
        const kpis = document.getElementById('cus-kd-kpis');
        if (!kpis) return;
        kpis.innerHTML = html`
            <div class="cus-kpi-card"><div class="cus-kpi-label">Công nợ</div>
                <div class="cus-kpi-value">${formatVNDShort(d.balance)}</div></div>
            <div class="cus-kpi-card"><div class="cus-kpi-label">Quá hạn</div>
                <div class="cus-kpi-value ${d.overdue > 0 ? 'danger' : ''}">${formatVNDShort(d.overdue)}</div></div>
            <div class="cus-kpi-card"><div class="cus-kpi-label">Doanh số tháng này</div>
                <div class="cus-kpi-value">${formatVNDShort(d.month_revenue)}</div>
                <div class="cus-kpi-sub">${formatNumber(d.month_count)} đơn</div></div>
            <div class="cus-kpi-card"><div class="cus-kpi-label">Đơn chờ xử lý</div>
                <div class="cus-kpi-value ${d.draft_count ? 'warning' : ''}">${formatNumber(d.draft_count)}</div></div>
        `;
        document.getElementById('cus-kd-recent').innerHTML = d.recent.length
            ? d.recent.map((o) => orderCard(o, withC(`#/don-hang/${encodeURIComponent(o.name)}`, customer))).join('')
            : '<div class="cus-card cus-text-sm cus-text-muted">Chưa có đơn hàng.</div>';
    } catch (err) {
        const kpis = document.getElementById('cus-kd-kpis');
        if (kpis) kpis.innerHTML = `<div class="cus-text-sm cus-text-muted" style="grid-column:1/-1;">Không tải được số liệu: ${escapeHtml(err.message)}</div>`;
    }
}
