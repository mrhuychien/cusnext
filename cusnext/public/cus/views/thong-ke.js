// THỐNG KÊ mua hàng của khách — KPI, doanh số theo tháng, cơ cấu nhóm hàng, top sản phẩm.

import { html } from '../lib/dom.js';
import { formatCurrency, formatNumber, formatVNDShort, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { banner } from '../components/banner.js';
import { emptyState } from '../components/empty-state.js';
import { loadChartLib, seasonColor, PALETTE } from '../components/chart.js';
import { actAs, actAsBar } from '../components/ql-nav.js';

let charts = [];         // destroy trước khi vẽ lại (tránh leak)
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
        ${banner({ title: 'Phân tích mua hàng', subtitle: 'Tình hình nhập hàng theo thời gian' })}
        <div class="cus-flex cus-justify-between cus-items-center">
            <h3 class="cus-font-bold">Tổng quan</h3>
            <select id="cus-tk-period" class="cus-select">
                <option value="3">3 tháng</option>
                <option value="6">6 tháng</option>
                <option value="12" selected>12 tháng</option>
            </select>
        </div>
        <div class="cus-kpi-grid" id="cus-tk-kpis">${'<div class="cus-skeleton" style="height:90px;"></div>'.repeat(4)}</div>
        <div class="cus-card cus-mt-3"><h3 class="cus-font-bold">Doanh số theo tháng</h3>
            <div class="cus-chart-wrap"><canvas id="cus-chart-month"></canvas></div></div>
        <div class="cus-card cus-mt-3"><h3 class="cus-font-bold">Tỉ trọng nhóm sản phẩm</h3>
            <div class="cus-chart-wrap"><canvas id="cus-chart-group"></canvas></div></div>
        <div class="cus-card cus-mt-3"><h3 class="cus-font-bold">Top 10 sản phẩm</h3>
            <div id="cus-tk-top" class="cus-mt-2"></div></div>
    `;
    document.getElementById('cus-tk-period').addEventListener('change', (e) => load(parseInt(e.target.value, 10) || 12));
    await load(12);
}

function growth(v) {
    if (v === null || v === undefined) return '<span class="cus-text-muted">—</span>';
    const up = v >= 0;
    return `<span style="color:${up ? 'var(--cus-success)' : 'var(--cus-danger)'};font-weight:800;">${up ? '▲' : '▼'} ${Math.abs(v).toFixed(1)}%</span>`;
}

async function load(months) {
    let d;
    try {
        d = await api.m('analytics.summary', api.clean({ months, customer }));
    } catch (err) {
        document.getElementById('cus-tk-kpis').innerHTML =
            `<div style="grid-column:1/-1;">${emptyState({ icon: '⚠️', title: 'Không tải được số liệu', message: err.message })}</div>`;
        return;
    }
    const k = d.kpi;
    document.getElementById('cus-tk-kpis').innerHTML = html`
        <div class="cus-kpi-card"><div class="cus-kpi-label">Doanh số ${d.months} tháng</div>
            <div class="cus-kpi-value">${formatVNDShort(k.revenue)}</div>
            <div class="cus-kpi-sub">${growth(k.growth_pct)} so với kỳ trước</div></div>
        <div class="cus-kpi-card"><div class="cus-kpi-label">Số đơn</div>
            <div class="cus-kpi-value">${formatNumber(k.order_count)}</div></div>
        <div class="cus-kpi-card"><div class="cus-kpi-label">Giá trị TB / đơn</div>
            <div class="cus-kpi-value">${formatVNDShort(k.avg_order_value)}</div></div>
        <div class="cus-kpi-card"><div class="cus-kpi-label">Kỳ trước (cùng số ngày)</div>
            <div class="cus-kpi-value">${formatVNDShort(k.prev_revenue)}</div></div>
    `;

    document.getElementById('cus-tk-top').innerHTML = d.top_items.length ? html`
        <table class="cus-table">
            <thead><tr><th>Sản phẩm</th><th class="cus-text-end">Sản lượng</th><th class="cus-text-end">Doanh số</th></tr></thead>
            <tbody>${d.top_items.map((t) => html`<tr>
                <td data-label="Sản phẩm">${escapeHtml(t.item_name || t.item_code)}</td>
                <td data-label="Sản lượng" class="cus-text-end">${formatNumber(t.qty)} ${escapeHtml(t.stock_uom || '')}</td>
                <td data-label="Doanh số" class="cus-text-end">${formatCurrency(t.amount)}</td>
            </tr>`).join('')}</tbody>
        </table>` : '<div class="cus-text-sm cus-text-muted">Chưa có dữ liệu trong kỳ.</div>';

    charts.forEach((c) => c.destroy());
    charts = [];
    let Chart;
    try { Chart = await loadChartLib(); } catch { return; }   // không có biểu đồ vẫn xem được số
    const monthEl = document.getElementById('cus-chart-month');
    const groupEl = document.getElementById('cus-chart-group');
    if (!monthEl || !groupEl) return;                          // đã rời trang trong lúc tải
    charts.push(new Chart(monthEl, {
        type: 'bar',
        data: { labels: d.monthly.map((m) => m.month),
                datasets: [{ label: 'Doanh số', data: d.monthly.map((m) => m.revenue), backgroundColor: seasonColor(), borderRadius: 6 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
                   scales: { y: { ticks: { callback: (v) => formatVNDShort(v) } } } },
    }));
    if (d.groups.length) {
        charts.push(new Chart(groupEl, {
            type: 'doughnut',
            data: { labels: d.groups.map((g) => g.item_group),
                    datasets: [{ data: d.groups.map((g) => g.amount), backgroundColor: PALETTE }] },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
        }));
    }
}
