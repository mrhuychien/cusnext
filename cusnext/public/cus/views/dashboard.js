import { html } from '../lib/dom.js';
import { formatCurrency, formatNumber, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { banner } from '../components/banner.js';
import { emptyState } from '../components/empty-state.js';
import { orderCard } from '../components/order-ui.js';

const cardSkeleton = () => html`<div class="cus-card cus-skeleton" style="height:90px;"></div>`;

export async function render({ container }) {
    const ctx = window.CUS_CONTEXT || {};
    if (!ctx.customer) {
        container.innerHTML = emptyState({
            icon: '🔒', title: 'Tài khoản chưa gán khách hàng',
            message: 'Vui lòng liên hệ quản trị để được gán khách hàng cho tài khoản này.',
        });
        return;
    }

    container.innerHTML = html`
        ${banner({
            title: `Xin chào, ${ctx.customerName || ctx.userFullName || 'Quý khách'}`,
            subtitle: `Mã KH: ${ctx.customer}`,
            accentText: ctx.channel || '',
        })}
        <div class="cus-dashboard-grid" id="cus-dash-cards">
            ${cardSkeleton()}${cardSkeleton()}${cardSkeleton()}${cardSkeleton()}
        </div>
        <a href="#/dat-hang" class="cus-cta-block">
            <i class="fas fa-plus-circle"></i>
            <span>Đặt đơn hàng mới</span>
            <i class="fas fa-chevron-right"></i>
        </a>
        <div id="cus-dash-recent"></div>
    `;

    try {
        // Timeout phòng skeleton kẹt vĩnh viễn nếu API treo.
        const data = await Promise.race([
            api.cached.dashboard(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Máy chủ phản hồi quá lâu. Bấm làm mới để thử lại.')), 20000)),
        ]);
        renderCards(data);
        renderRecent(data.recent || []);
    } catch (err) {
        const grid = document.getElementById('cus-dash-cards');
        if (grid) grid.innerHTML = `<div class="cus-empty" style="grid-column:1/-1;">
            <div class="cus-empty-icon">⚠️</div>
            <div class="cus-empty-title">Không tải được dữ liệu</div>
            <div class="cus-text-sm">${escapeHtml(err.message)}</div></div>`;
    }
}

function renderCards(d) {
    const grid = document.getElementById('cus-dash-cards');
    if (!grid) return;
    grid.innerHTML = html`
        <a href="#/cong-no" class="cus-card cus-dash-card cus-dash-debt">
            <div class="cus-dash-icon">💰</div>
            <div class="cus-dash-info">
                <div class="cus-dash-label">Công nợ hiện tại</div>
                <div class="cus-dash-value">${formatCurrency(d.balance || 0)}</div>
                <div class="cus-dash-sub">${d.overdue > 0
                    ? `Quá hạn: ${formatCurrency(d.overdue)} (${formatNumber(d.overdue_count)} HĐ)`
                    : 'Không có nợ quá hạn'}</div>
            </div>
            <i class="fas fa-chevron-right cus-dash-chev"></i>
        </a>
        <a href="#/don-hang" class="cus-card cus-dash-card">
            <div class="cus-dash-icon">📦</div>
            <div class="cus-dash-info">
                <div class="cus-dash-label">Đơn hàng</div>
                <div class="cus-dash-value">${formatNumber(d.draft_count || 0)} chờ xử lý · ${formatNumber(d.shipping_count || 0)} đang giao</div>
                <div class="cus-dash-sub">Tháng này: ${formatNumber(d.month_count || 0)} đơn</div>
            </div>
            <i class="fas fa-chevron-right cus-dash-chev"></i>
        </a>
        <a href="#/thong-ke" class="cus-card cus-dash-card">
            <div class="cus-dash-icon">📊</div>
            <div class="cus-dash-info">
                <div class="cus-dash-label">Mua hàng tháng này</div>
                <div class="cus-dash-value">${formatCurrency(d.month_revenue || 0)}</div>
                <div class="cus-dash-sub">Xem phân tích chi tiết</div>
            </div>
            <i class="fas fa-chevron-right cus-dash-chev"></i>
        </a>
        <a href="#/dat-hang" class="cus-card cus-dash-card">
            <div class="cus-dash-icon">🛒</div>
            <div class="cus-dash-info">
                <div class="cus-dash-label">Đặt hàng nhanh</div>
                <div class="cus-dash-value">Danh mục &amp; giá</div>
                <div class="cus-dash-sub">Theo bảng giá của quý khách</div>
            </div>
            <i class="fas fa-chevron-right cus-dash-chev"></i>
        </a>
    `;
}

function renderRecent(rows) {
    const root = document.getElementById('cus-dash-recent');
    if (!root || !rows.length) return;
    root.innerHTML = html`
        <h3 class="cus-font-bold cus-mt-4">Đơn gần đây</h3>
        <div class="cus-mt-2">
            ${rows.map((o) => orderCard(o, `#/don-hang/${encodeURIComponent(o.name)}`)).join('')}
        </div>`;
}
