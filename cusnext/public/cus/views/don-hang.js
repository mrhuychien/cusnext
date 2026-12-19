// ĐƠN HÀNG — danh sách (lọc trạng thái / ngày, tải thêm) + chi tiết đơn.

import { html } from '../lib/dom.js';
import { formatCurrency, formatDate, formatNumber, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { showToast } from '../components/toast.js';
import { showLoading, hideLoading } from '../components/loading.js';
import { emptyState } from '../components/empty-state.js';
import { orderBadge, orderCard } from '../components/order-ui.js';
import { actAs, actAsBar, withC } from '../components/ql-nav.js';

const PAGE = 20;
let customer = '';

export async function render({ container, params, query }) {
    customer = actAs(query);
    if (params.name) return renderDetail(container, params.name);
    return renderList(container, query);
}

// ─── Danh sách ─────────────────────────────────────────────────────────
async function renderList(container, query) {
    container.innerHTML = html`
        ${actAsBar(customer)}
        <div class="cus-dh-list-filters">
            <select id="cus-status" aria-label="Trạng thái">
                <option value="">Tất cả trạng thái</option>
                <option value="Draft">Chờ xử lý</option>
                <option value="Unpaid">Chưa thanh toán</option>
                <option value="Overdue">Quá hạn</option>
                <option value="Paid">Đã thanh toán</option>
            </select>
            <input type="date" id="cus-from" aria-label="Từ ngày">
            <input type="date" id="cus-to" aria-label="Đến ngày">
        </div>
        <div id="cus-orders"><div class="cus-skeleton" style="height:300px;"></div></div>
        <div id="cus-orders-more" class="cus-pager"></div>
    `;
    const $ = (id) => document.getElementById(id);
    $('cus-status').value = query.status || '';
    $('cus-from').value = query.from || '';
    $('cus-to').value = query.to || '';
    ['cus-status', 'cus-from', 'cus-to'].forEach((id) => $(id).addEventListener('change', () => {
        const q = new URLSearchParams();
        if (customer) q.set('c', customer);
        if ($('cus-status').value) q.set('status', $('cus-status').value);
        if ($('cus-from').value) q.set('from', $('cus-from').value);
        if ($('cus-to').value) q.set('to', $('cus-to').value);
        const qs = q.toString();
        location.hash = '#/don-hang' + (qs ? '?' + qs : '');
    }));

    let start = 0;
    const root = $('cus-orders');
    const more = $('cus-orders-more');
    async function loadPage() {
        more.innerHTML = '';
        try {
            const d = await api.m('orders.list_orders', api.clean({
                customer, status: query.status, from_date: query.from, to_date: query.to, start, limit: PAGE }));
            if (start === 0) root.innerHTML = '';
            if (start === 0 && !d.rows.length) {
                root.innerHTML = emptyState({ icon: '📭', title: 'Chưa có đơn nào' });
                return;
            }
            root.insertAdjacentHTML('beforeend', d.rows.map((o) =>
                orderCard(o, withC(`#/don-hang/${encodeURIComponent(o.name)}`, customer))).join(''));
            start += d.rows.length;
            if (d.has_more) {
                more.innerHTML = '<button class="cus-pager-btn" type="button">Tải thêm</button>';
                more.firstElementChild.addEventListener('click', loadPage);
            }
        } catch (err) {
            if (start === 0) root.innerHTML = emptyState({ icon: '⚠️', title: 'Không tải được đơn hàng', message: err.message });
            else showToast('Lỗi tải thêm: ' + err.message, 'error');
        }
    }
    await loadPage();
}

// ─── Chi tiết ──────────────────────────────────────────────────────────
async function renderDetail(container, name) {
    container.innerHTML = '<div class="cus-skeleton" style="height:400px;"></div>';
    let inv;
    try {
        inv = await api.m('orders.get_order', api.clean({ name, customer }));
    } catch (err) {
        container.innerHTML = emptyState({ icon: '⚠️', title: 'Không mở được đơn', message: err.message });
        return;
    }
    const draft = inv.docstatus === 0;
    const extra = [
        inv.total_taxes_and_charges ? ['Thuế & phí', formatCurrency(inv.total_taxes_and_charges)] : null,
        inv.discount_amount ? ['Chiết khấu', '−' + formatCurrency(inv.discount_amount)] : null,
    ].filter(Boolean);

    container.innerHTML = html`
        ${actAsBar(customer)}
        <div class="cus-card">
            <div class="cus-flex cus-justify-between cus-items-center">
                <h2 class="cus-text-lg cus-font-bold">${escapeHtml(inv.name)}</h2>
                ${orderBadge({ ...inv, delivery_status: (inv.shipping || {}).delivery_status })}
            </div>
            <div class="cus-text-sm cus-text-muted cus-mt-2">
                ${formatDate(inv.posting_date)}${inv.due_date && !draft ? ` · Hạn thanh toán: ${formatDate(inv.due_date)}` : ''}
            </div>

            <table class="cus-table cus-mt-4">
                <thead><tr><th>Sản phẩm</th><th class="cus-text-end">SL</th><th class="cus-text-end">Đơn giá</th><th class="cus-text-end">Tiền</th></tr></thead>
                <tbody>
                    ${inv.items.map((it) => html`<tr>
                        <td data-label="Sản phẩm">${escapeHtml(it.item_name || it.item_code)}</td>
                        <td data-label="SL" class="cus-text-end">${formatNumber(it.qty)} ${escapeHtml(it.uom || '')}</td>
                        <td data-label="Đơn giá" class="cus-text-end">${formatCurrency(it.rate)}</td>
                        <td data-label="Tiền" class="cus-text-end">${formatCurrency(it.amount)}</td>
                    </tr>`).join('')}
                </tbody>
            </table>

            <div class="cus-card cus-mt-3">
                ${extra.map(([k, v]) => `<div class="cus-flex cus-justify-between cus-text-sm"><span>${k}</span><span>${v}</span></div>`).join('')}
                <div class="cus-flex cus-justify-between">
                    <strong>Tổng tiền</strong>
                    <strong style="color:var(--cus-season-1);">${formatCurrency(inv.grand_total)}</strong>
                </div>
                ${!draft && inv.outstanding_amount > 0 ? `<div class="cus-flex cus-justify-between cus-text-sm cus-mt-2">
                    <span>Còn phải thanh toán</span><strong>${formatCurrency(inv.outstanding_amount)}</strong></div>` : ''}
            </div>

            ${shippingSection(inv.shipping || {})}
            ${inv.note ? html`<div class="cus-card cus-mt-3">
                <h4 class="cus-font-bold"><i class="fas fa-sticky-note"></i> Ghi chú</h4>
                <div class="cus-note-block cus-mt-2">${escapeHtml(inv.note)}</div></div>` : ''}

            <div class="cus-flex cus-gap-2 cus-mt-4">
                <button class="cus-btn-primary" id="cus-back-list" type="button"><i class="fas fa-arrow-left"></i> Danh sách</button>
                ${draft ? html`
                    <button class="cus-btn-primary" id="cus-edit" type="button"><i class="fas fa-pen"></i> Sửa</button>
                    <button class="cus-btn-danger" id="cus-delete" type="button"><i class="fas fa-trash"></i> Xoá</button>` : ''}
            </div>
        </div>
    `;

    document.getElementById('cus-back-list').addEventListener('click', () => { location.hash = withC('#/don-hang', customer); });
    if (draft) {
        document.getElementById('cus-edit').addEventListener('click', () => {
            // Quản trị đang xem thay khách → sửa ở màn Làm đơn (không đơn giá, đổi được khách).
            location.hash = customer
                ? '#/lam-don?edit=' + encodeURIComponent(inv.name)
                : '#/dat-hang?edit=' + encodeURIComponent(inv.name);
        });
        document.getElementById('cus-delete').addEventListener('click', () => deleteOrder(inv.name));
    }
}

function shippingSection(s) {
    const rows = [
        ['Hình thức', s.shipping_type], ['Chuyến xe', s.trip], ['Xe (biển số)', s.vehicle], ['Lái xe', s.driver],
    ].filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`);
    if (s.driver_phone) {
        rows.push(`<dt>Điện thoại</dt><dd><a href="tel:${escapeHtml(s.driver_phone)}" class="cus-link">${escapeHtml(s.driver_phone)}</a></dd>`);
    }
    if (!rows.length) return '';
    return html`<div class="cus-card cus-mt-3">
        <h4 class="cus-font-bold"><i class="fas fa-truck"></i> Vận chuyển</h4>
        <dl class="cus-detail-list cus-mt-3">${rows.join('')}</dl>
    </div>`;
}

async function deleteOrder(name) {
    if (!confirm(`Xoá đơn ${name}?`)) return;
    showLoading('Đang xoá...');
    try {
        await api.m('orders.delete_order', api.clean({ invoice: name, customer }));
        api.store.invalidate(`dashboard:${customer}`);
        showToast('Đã xoá đơn', 'success');
        location.hash = withC('#/don-hang', customer);
    } catch (err) {
        showToast('Lỗi: ' + err.message, 'error');
    } finally {
        hideLoading();
    }
}
