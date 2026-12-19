// QUẢN TRỊ — đơn NHÁP đang chờ xử lý của mọi khách.

import { html } from '../lib/dom.js';
import { formatNumber, formatVNDShort, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { banner } from '../components/banner.js';
import { emptyState } from '../components/empty-state.js';
import { orderCard } from '../components/order-ui.js';
import { qlNav, withC } from '../components/ql-nav.js';

export async function render({ container, query }) {
    const channel = query.k || '';
    let channels = [];
    try { channels = await api.cached.channels(); } catch { /* không có ô lọc kênh */ }
    container.innerHTML = html`
        ${banner({ title: 'Đơn chờ xử lý', subtitle: 'Đơn khách đã đặt trên portal, chưa được chốt' })}
        ${qlNav('don')}
        <div class="cus-ql-filters">
            <select id="cus-don-channel" aria-label="Kênh">
                <option value="">Tất cả kênh</option>
                ${channels.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('')}
            </select>
            <span id="cus-don-sum" class="cus-text-sm cus-text-muted"></span>
            <a class="cus-cn-btn" href="#/lam-don" style="margin-left:auto;text-decoration:none;"><i class="fas fa-file-circle-plus"></i> Làm đơn mới</a>
        </div>
        <div id="cus-don-list" class="cus-mt-3"><div class="cus-skeleton" style="height:260px;"></div></div>
    `;
    const sel = document.getElementById('cus-don-channel');
    sel.value = channel;
    sel.addEventListener('change', () => {
        location.hash = '#/ql-don' + (sel.value ? '?k=' + encodeURIComponent(sel.value) : '');
    });

    const root = document.getElementById('cus-don-list');
    try {
        const rows = await api.m('manager.pending_orders', api.clean({ channel, limit: 200 }));
        if (!rows.length) {
            root.innerHTML = emptyState({ icon: '✅', title: 'Không có đơn nào đang chờ' });
            return;
        }
        document.getElementById('cus-don-sum').textContent =
            `${formatNumber(rows.length)} đơn · ${formatVNDShort(rows.reduce((s, r) => s + r.grand_total, 0))}`;
        root.innerHTML = rows.map((o) => orderCard({ ...o, docstatus: 0 },
            withC(`#/don-hang/${encodeURIComponent(o.name)}`, o.customer))).join('');
    } catch (err) {
        root.innerHTML = emptyState({ icon: '⚠️', title: 'Không tải được danh sách', message: err.message });
    }
}
