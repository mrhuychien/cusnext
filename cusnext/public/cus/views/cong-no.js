// CÔNG NỢ — số dư (GL), trong hạn / quá hạn, tuổi nợ, hoá đơn còn nợ, sổ công nợ.

import { html } from '../lib/dom.js';
import { formatCurrency, formatDate, formatNumber, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { showModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { emptyState } from '../components/empty-state.js';
import { actAs, actAsBar } from '../components/ql-nav.js';

const PAGE = 30;
const BUCKETS = [
    ['current', 'Trong hạn', 'var(--cus-success)'],
    ['d1_30', 'Quá hạn 1–30 ngày', 'var(--cus-warning)'],
    ['d31_60', 'Quá hạn 31–60 ngày', '#f97316'],
    ['d61_90', 'Quá hạn 61–90 ngày', 'var(--cus-danger)'],
    ['over_90', 'Quá hạn trên 90 ngày', '#7f1d1d'],
];
const VOUCHER_LABEL = { 'Sales Invoice': 'Hoá đơn', 'Payment Entry': 'Thanh toán', 'Journal Entry': 'Bút toán' };
let customer = '';

export async function render({ container, query }) {
    const ctx = window.CUS_CONTEXT || {};
    customer = actAs(query);
    if (!customer && !ctx.customer) {
        container.innerHTML = emptyState({ icon: '🔒', title: 'Tài khoản chưa gán khách hàng' });
        return;
    }
    container.innerHTML = html`
        ${actAsBar(customer)}
        <div id="cus-cn-top"><div class="cus-skeleton" style="height:260px;"></div></div>
        <div class="cus-card cus-mt-3">
            <h3 class="cus-font-bold">Sổ công nợ</h3>
            <div id="cus-cn-ledger" class="cus-mt-2"><div class="cus-skeleton" style="height:200px;"></div></div>
            <div id="cus-cn-pager" class="cus-pager"></div>
        </div>
    `;
    loadSummary();
    loadLedger(0);
}

async function loadSummary() {
    const root = document.getElementById('cus-cn-top');
    try {
        const d = await api.m('outstanding.summary', api.clean({ customer }));
        const max = Math.max(1, ...BUCKETS.map(([k]) => d.buckets[k] || 0));
        root.innerHTML = html`
            <div class="cus-card cus-debt-hero">
                <div class="cus-text-sm cus-text-muted">Công nợ hiện tại</div>
                <div class="cus-debt-total">${formatCurrency(d.balance)}</div>
                ${d.balance < 0 ? '<div class="cus-text-sm cus-text-muted">Số âm = quý khách đang trả trước</div>' : ''}
            </div>
            <div class="cus-kpi-grid">
                <div class="cus-kpi-card"><div class="cus-kpi-label">Trong hạn</div>
                    <div class="cus-kpi-value">${formatCurrency(d.in_term)}</div></div>
                <div class="cus-kpi-card"><div class="cus-kpi-label">Quá hạn</div>
                    <div class="cus-kpi-value ${d.overdue > 0 ? 'danger' : ''}">${formatCurrency(d.overdue)}</div></div>
            </div>
            ${d.balance > 0 ? html`<div class="cus-card cus-mt-3">
                <h3 class="cus-font-bold">Tuổi nợ</h3>
                <div class="cus-aging-list cus-mt-3">
                    ${BUCKETS.map(([k, label, color]) => html`<div>
                        <div class="cus-flex cus-justify-between cus-text-sm">
                            <span>${label}</span><strong>${formatCurrency(d.buckets[k] || 0)}</strong></div>
                        <div class="cus-aging-bar"><div style="width:${((d.buckets[k] || 0) / max * 100).toFixed(1)}%;background:${color};"></div></div>
                    </div>`).join('')}
                </div>
            </div>` : ''}
            ${d.invoices.length ? html`<div class="cus-card cus-mt-3">
                <h3 class="cus-font-bold">Hoá đơn còn nợ (${formatNumber(d.invoices.length)})</h3>
                <table class="cus-table cus-mt-2">
                    <thead><tr><th>Hoá đơn</th><th>Ngày</th><th>Hạn TT</th><th class="cus-text-end">Còn nợ</th></tr></thead>
                    <tbody>
                        ${d.invoices.map((i) => html`<tr class="cus-table-row-clickable" data-vt="Sales Invoice" data-vn="${escapeHtml(i.name)}">
                            <td data-label="Hoá đơn"><span class="cus-link">${escapeHtml(i.name)}</span></td>
                            <td data-label="Ngày">${formatDate(i.posting_date)}</td>
                            <td data-label="Hạn TT">${formatDate(i.due_date)}
                                ${i.days_overdue > 0 ? `<span class="cus-badge cus-badge-danger">trễ ${formatNumber(i.days_overdue)} ngày</span>` : ''}</td>
                            <td data-label="Còn nợ" class="cus-text-end"><strong>${formatCurrency(i.amount)}</strong></td>
                        </tr>`).join('')}
                    </tbody>
                </table>
            </div>` : ''}
        `;
        bindVoucherRows(root);
    } catch (err) {
        root.innerHTML = emptyState({ icon: '⚠️', title: 'Không tải được công nợ', message: err.message });
    }
}

async function loadLedger(start) {
    const root = document.getElementById('cus-cn-ledger');
    const pager = document.getElementById('cus-cn-pager');
    if (!root) return;
    try {
        const d = await api.m('outstanding.ledger', api.clean({ customer, start, limit: PAGE }));
        if (!d.total) {
            root.innerHTML = '<div class="cus-text-sm cus-text-muted">Chưa có phát sinh.</div>';
            pager.innerHTML = '';
            return;
        }
        root.innerHTML = html`<table class="cus-table">
            <thead><tr><th>Ngày</th><th>Chứng từ</th><th class="cus-text-end">Phát sinh nợ</th>
                <th class="cus-text-end">Đã trả</th><th class="cus-text-end">Số dư</th></tr></thead>
            <tbody>
                ${d.rows.map((r) => html`<tr class="cus-table-row-clickable" data-vt="${escapeHtml(r.voucher_type)}" data-vn="${escapeHtml(r.voucher_no)}">
                    <td data-label="Ngày">${formatDate(r.posting_date)}</td>
                    <td data-label="Chứng từ"><span class="cus-link">${escapeHtml(r.voucher_no)}</span>
                        <span class="cus-text-sm cus-text-muted">${escapeHtml(VOUCHER_LABEL[r.voucher_type] || r.voucher_type)}</span></td>
                    <td data-label="Phát sinh nợ" class="cus-text-end">${r.debit ? formatCurrency(r.debit) : ''}</td>
                    <td data-label="Đã trả" class="cus-text-end">${r.credit ? formatCurrency(r.credit) : ''}</td>
                    <td data-label="Số dư" class="cus-text-end"><strong>${formatCurrency(r.balance)}</strong></td>
                </tr>`).join('')}
            </tbody></table>`;
        bindVoucherRows(root);
        const page = Math.floor(start / PAGE) + 1, pages = Math.ceil(d.total / PAGE);
        pager.innerHTML = pages > 1 ? html`
            <button class="cus-pager-btn" data-go="${start - PAGE}" ${start <= 0 ? 'disabled' : ''} type="button">‹ Mới hơn</button>
            <span class="cus-pager-info">${page} / ${pages}</span>
            <button class="cus-pager-btn" data-go="${start + PAGE}" ${page >= pages ? 'disabled' : ''} type="button">Cũ hơn ›</button>` : '';
        pager.querySelectorAll('button[data-go]').forEach((b) =>
            b.addEventListener('click', () => loadLedger(parseInt(b.dataset.go, 10) || 0)));
    } catch (err) {
        root.innerHTML = `<div class="cus-text-sm cus-text-muted">Không tải được sổ công nợ: ${escapeHtml(err.message)}</div>`;
    }
}

function bindVoucherRows(root) {
    root.querySelectorAll('tr[data-vn]').forEach((tr) =>
        tr.addEventListener('click', () => openVoucher(tr.dataset.vt, tr.dataset.vn)));
}

async function openVoucher(voucher_type, voucher_no) {
    let d;
    try {
        d = await api.m('outstanding.voucher_detail', api.clean({ voucher_type, voucher_no, customer }));
    } catch (err) {
        return showToast(err.message, 'error');
    }
    let body = '<div class="cus-text-sm cus-text-muted">Không có chi tiết cho loại chứng từ này.</div>';
    if (d.invoice) {
        const i = d.invoice;
        body = html`
            <dl class="cus-detail-list">
                <dt>Ngày</dt><dd>${formatDate(i.posting_date)}</dd>
                <dt>Hạn thanh toán</dt><dd>${formatDate(i.due_date)}</dd>
                <dt>Tổng tiền</dt><dd><strong>${formatCurrency(i.grand_total)}</strong></dd>
                <dt>Còn nợ</dt><dd>${formatCurrency(i.outstanding_amount)}</dd>
            </dl>
            <table class="cus-table cus-mt-3">
                <thead><tr><th>Sản phẩm</th><th class="cus-text-end">SL</th><th class="cus-text-end">Tiền</th></tr></thead>
                <tbody>${(d.items || []).map((it) => html`<tr>
                    <td data-label="Sản phẩm">${escapeHtml(it.item_name || it.item_code)}</td>
                    <td data-label="SL" class="cus-text-end">${formatNumber(it.qty)} ${escapeHtml(it.uom || '')}</td>
                    <td data-label="Tiền" class="cus-text-end">${formatCurrency(it.amount)}</td>
                </tr>`).join('')}</tbody>
            </table>`;
    } else if (d.payment) {
        const p = d.payment;
        body = html`
            <dl class="cus-detail-list">
                <dt>Ngày</dt><dd>${formatDate(p.posting_date)}</dd>
                <dt>Số tiền</dt><dd><strong>${formatCurrency(p.paid_amount)}</strong></dd>
                ${p.mode_of_payment ? `<dt>Hình thức</dt><dd>${escapeHtml(p.mode_of_payment)}</dd>` : ''}
                ${p.reference_no ? `<dt>Số tham chiếu</dt><dd>${escapeHtml(p.reference_no)}</dd>` : ''}
            </dl>
            ${(d.references || []).length ? html`<table class="cus-table cus-mt-3">
                <thead><tr><th>Trừ vào chứng từ</th><th class="cus-text-end">Số tiền</th></tr></thead>
                <tbody>${d.references.map((r) => html`<tr>
                    <td data-label="Chứng từ">${escapeHtml(r.reference_name)}</td>
                    <td data-label="Số tiền" class="cus-text-end">${formatCurrency(r.allocated_amount)}</td>
                </tr>`).join('')}</tbody></table>` : ''}`;
    }
    showModal({ title: escapeHtml(voucher_no), body });
}
