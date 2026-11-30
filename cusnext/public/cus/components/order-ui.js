// Mảnh giao diện ĐƠN HÀNG dùng chung (trang chủ, danh sách đơn, trang khách của quản trị).

import { formatCurrency, formatDate, escapeHtml } from '../lib/format.js';

const STATUS = {
    'Paid': ['Đã thanh toán', 'success'],
    'Unpaid': ['Chưa thanh toán', 'primary'],
    'Partly Paid': ['TT một phần', 'primary'],
    'Overdue': ['Quá hạn', 'danger'],
    'Return': ['Trả hàng', 'muted'],
    'Credit Note Issued': ['Đã trả hàng', 'muted'],
    'Cancelled': ['Đã huỷ', 'muted'],
};
const DELIVERY = {
    'Chờ xử lý': ['warning', '⏳'],
    'Đang giao': ['primary', '🚚'],
    'Đã giao': ['success', '✅'],
    'Đã hủy': ['muted', '❌'],
};

/** Badge trạng thái: đơn nháp → "Chờ xử lý"; có trạng thái vận chuyển thì ưu tiên; else trạng thái HĐ. */
export function orderBadge(o) {
    if (o.docstatus === 0) return '<span class="cus-badge cus-badge-warning">📝 Chờ xử lý</span>';
    if (o.delivery_status) {
        const [color, icon] = DELIVERY[o.delivery_status] || ['muted', ''];
        return `<span class="cus-badge cus-badge-${color}">${icon} ${escapeHtml(o.delivery_status)}</span>`;
    }
    const [label, color] = STATUS[o.status] || [o.status || '—', 'muted'];
    return `<span class="cus-badge cus-badge-${color}">${escapeHtml(label)}</span>`;
}

/** Thẻ 1 đơn trong danh sách. `href` = link chi tiết. */
export function orderCard(o, href) {
    const trip = o.trip
        ? `<span class="cus-text-sm cus-text-muted">&nbsp;<i class="fas fa-truck"></i> ${escapeHtml(o.trip)}</span>` : '';
    const who = o.customer_name
        ? `<div class="cus-text-sm cus-mt-2">${escapeHtml(o.customer_name)}${o.channel ? ` <span class="cus-badge cus-badge-muted">${escapeHtml(o.channel)}</span>` : ''}</div>` : '';
    return `<a href="${href}" class="cus-card cus-order-card">
        <div class="cus-flex cus-justify-between cus-items-center">
            <strong>${escapeHtml(o.name)}${o.is_return ? ' <span class="cus-badge cus-badge-muted">Trả hàng</span>' : ''}</strong>
            ${orderBadge(o)}
        </div>
        ${who}
        <div class="cus-flex cus-justify-between cus-mt-2 cus-text-sm">
            <span class="cus-text-muted">${formatDate(o.posting_date)}${trip}</span>
            <strong>${formatCurrency(o.grand_total)}</strong>
        </div>
    </a>`;
}
