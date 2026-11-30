// QUẢN TRỊ — tổng quan bán hàng mọi kênh (kênh = Customer Group). Quyền do server kiểm.

import { html } from '../lib/dom.js';
import { formatNumber, formatVNDShort, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { banner } from '../components/banner.js';
import { emptyState } from '../components/empty-state.js';
import { loadChartLib, seasonColor } from '../components/chart.js';
import { qlNav } from '../components/ql-nav.js';

let charts = [];
let state = { months: 3, channel: '' };

export async function render({ container, query }) {
    state = { months: parseInt(query.m, 10) || 3, channel: query.k || '' };
    let channels = [];
    try { channels = await api.cached.channels(); } catch { /* vẫn hiện tổng quan toàn bộ */ }

    container.innerHTML = html`
        ${banner({ title: 'Quản trị bán hàng', subtitle: 'Doanh số, công nợ & khách hàng trên mọi kênh' })}
        ${qlNav('ov')}
        <div class="cus-ql-filters">
            <select id="cus-ql-channel" aria-label="Kênh">
                <option value="">Tất cả kênh</option>
                ${channels.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)} (${formatNumber(c.customers)})</option>`).join('')}
            </select>
            <select id="cus-ql-period" aria-label="Kỳ">
                <option value="1">Tháng này</option><option value="3">3 tháng</option>
                <option value="6">6 tháng</option><option value="12">12 tháng</option>
            </select>
        </div>
        <div class="cus-kpi-grid" id="cus-ql-kpis">${'<div class="cus-skeleton" style="height:92px;"></div>'.repeat(6)}</div>
        <div class="cus-card cus-mt-3"><h3 class="cus-font-bold">Xu hướng doanh số</h3>
            <div class="cus-chart-wrap"><canvas id="cus-ql-trend"></canvas></div></div>
        <div class="cus-card cus-mt-3"><h3 class="cus-font-bold">Theo kênh</h3>
            <div id="cus-ql-channels" class="cus-mt-2"></div></div>
        <div class="cus-card cus-mt-3"><h3 class="cus-font-bold">Top 10 khách hàng</h3>
            <div id="cus-ql-top" class="cus-mt-2"></div></div>
    `;
    const chSel = document.getElementById('cus-ql-channel');
    const pSel = document.getElementById('cus-ql-period');
    chSel.value = state.channel;
    pSel.value = String(state.months);
    const go = () => {
        const q = new URLSearchParams();
        if (chSel.value) q.set('k', chSel.value);
        if (pSel.value !== '3') q.set('m', pSel.value);
        const qs = q.toString();
        location.hash = '#/quan-ly' + (qs ? '?' + qs : '');
    };
    chSel.addEventListener('change', go);
    pSel.addEventListener('change', go);
    await load();
}

function pct(v) {
    if (v === null || v === undefined) return '<span class="cus-text-muted">—</span>';
    const up = v >= 0;
    return `<span style="color:${up ? 'var(--cus-success)' : 'var(--cus-danger)'};font-weight:800;">${up ? '▲' : '▼'} ${Math.abs(v).toFixed(1)}%</span>`;
}

async function load() {
    let d;
    try {
        d = await api.m('manager.overview', api.clean({ months: state.months, channel: state.channel }));
    } catch (err) {
        document.getElementById('cus-ql-kpis').innerHTML =
            `<div style="grid-column:1/-1;">${emptyState({ icon: '⚠️', title: 'Không tải được số liệu', message: err.message })}</div>`;
        return;
    }
    const t = d.totals;
    const label = d.months === 1 ? 'tháng này' : `${d.months} tháng`;
    document.getElementById('cus-ql-kpis').innerHTML = html`
        <div class="cus-kpi-card"><div class="cus-kpi-label">Doanh số (${label}, đến nay)</div>
            <div class="cus-kpi-value">${formatVNDShort(t.revenue)}</div>
            <div class="cus-kpi-sub">${pct(t.growth_pct)} so với cùng kỳ trước</div></div>
        <div class="cus-kpi-card"><div class="cus-kpi-label">Số đơn</div>
            <div class="cus-kpi-value">${formatNumber(t.orders)}</div>
            <div class="cus-kpi-sub">${formatNumber(t.buyers)} khách mua hàng</div></div>
        <a class="cus-kpi-card cus-kpi-link" href="#/ql-kh${state.channel ? '?k=' + encodeURIComponent(state.channel) + '&s=debt' : '?s=debt'}">
            <div class="cus-kpi-label">Công nợ phải thu</div>
            <div class="cus-kpi-value">${formatVNDShort(t.debt)}</div>
            <div class="cus-kpi-sub">Xem theo khách ›</div></a>
        <a class="cus-kpi-card cus-kpi-link" href="#/ql-don${state.channel ? '?k=' + encodeURIComponent(state.channel) : ''}">
            <div class="cus-kpi-label">Đơn chờ xử lý</div>
            <div class="cus-kpi-value ${t.pending_orders ? 'warning' : ''}">${formatNumber(t.pending_orders)}</div>
            <div class="cus-kpi-sub">${formatVNDShort(t.pending_amount)} ›</div></a>
        <a class="cus-kpi-card cus-kpi-link" href="#/ql-kh${state.channel ? '?k=' + encodeURIComponent(state.channel) : ''}">
            <div class="cus-kpi-label">Khách hàng</div>
            <div class="cus-kpi-value">${formatNumber(t.customers)}</div>
            <div class="cus-kpi-sub">Danh sách khách ›</div></a>
        <a class="cus-kpi-card cus-kpi-link" href="#/ql-tk${state.channel ? '?k=' + encodeURIComponent(state.channel) : ''}">
            <div class="cus-kpi-label">Tài khoản đăng nhập</div>
            <div class="cus-kpi-value">${formatNumber(t.accounts)}</div>
            <div class="cus-kpi-sub">Tạo / quản lý tài khoản ›</div></a>
    `;

    document.getElementById('cus-ql-channels').innerHTML = d.channels.length ? html`
        <table class="cus-table">
            <thead><tr><th>Kênh</th><th class="cus-text-end">Khách</th><th class="cus-text-end">Doanh số</th>
                <th class="cus-text-end">So kỳ trước</th><th class="cus-text-end">Đơn</th><th class="cus-text-end">Công nợ</th></tr></thead>
            <tbody>${d.channels.map((c) => html`<tr class="cus-table-row-clickable" data-k="${escapeHtml(c.channel_key)}">
                <td data-label="Kênh"><strong>${escapeHtml(c.channel)}</strong></td>
                <td data-label="Khách" class="cus-text-end">${formatNumber(c.customers)} <span class="cus-text-sm cus-text-muted">(${formatNumber(c.buyers)} mua)</span></td>
                <td data-label="Doanh số" class="cus-text-end"><strong>${formatVNDShort(c.revenue)}</strong></td>
                <td data-label="So kỳ trước" class="cus-text-end">${pct(c.growth_pct)}</td>
                <td data-label="Đơn" class="cus-text-end">${formatNumber(c.orders)}</td>
                <td data-label="Công nợ" class="cus-text-end">${formatVNDShort(c.debt)}</td>
            </tr>`).join('')}</tbody>
        </table>` : '<div class="cus-text-sm cus-text-muted">Chưa có khách hàng.</div>';
    document.querySelectorAll('#cus-ql-channels tr[data-k]').forEach((tr) => tr.addEventListener('click', () => {
        if (tr.dataset.k) location.hash = '#/ql-kh?k=' + encodeURIComponent(tr.dataset.k);
    }));

    document.getElementById('cus-ql-top').innerHTML = d.top_customers.length ? html`
        <table class="cus-table">
            <thead><tr><th>Khách hàng</th><th>Kênh</th><th class="cus-text-end">Đơn</th><th class="cus-text-end">Doanh số</th></tr></thead>
            <tbody>${d.top_customers.map((c) => html`<tr class="cus-table-row-clickable" data-c="${escapeHtml(c.customer)}">
                <td data-label="Khách hàng"><span class="cus-link">${escapeHtml(c.customer_name)}</span></td>
                <td data-label="Kênh">${escapeHtml(c.channel || '—')}</td>
                <td data-label="Đơn" class="cus-text-end">${formatNumber(c.orders)}</td>
                <td data-label="Doanh số" class="cus-text-end"><strong>${formatVNDShort(c.revenue)}</strong></td>
            </tr>`).join('')}</tbody>
        </table>` : '<div class="cus-text-sm cus-text-muted">Chưa có doanh số trong kỳ.</div>';
    document.querySelectorAll('#cus-ql-top tr[data-c]').forEach((tr) => tr.addEventListener('click', () => {
        location.hash = '#/ql-kh/' + encodeURIComponent(tr.dataset.c);
    }));

    charts.forEach((c) => c.destroy());
    charts = [];
    let Chart;
    try { Chart = await loadChartLib(); } catch { return; }
    const el = document.getElementById('cus-ql-trend');
    if (!el) return;
    charts.push(new Chart(el, {
        type: 'bar',
        data: { labels: d.monthly.map((m) => m.month),
                datasets: [{ label: 'Doanh số', data: d.monthly.map((m) => m.revenue), backgroundColor: seasonColor(), borderRadius: 6 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
                   scales: { y: { ticks: { callback: (v) => formatVNDShort(v) } } } },
    }));
}
