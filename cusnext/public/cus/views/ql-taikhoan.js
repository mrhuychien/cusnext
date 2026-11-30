// QUẢN TRỊ — tài khoản đăng nhập của khách: tạo (cho khách có sẵn / khách mới),
// xem lại link + QR, cấp lại link, khoá/mở, gán sang khách khác.

import { html } from '../lib/dom.js';
import { formatNumber, escapeHtml, debounce } from '../lib/format.js';
import * as api from '../lib/api.js';
import { banner } from '../components/banner.js';
import { emptyState } from '../components/empty-state.js';
import { qlNav } from '../components/ql-nav.js';
import {
    accountListHtml, bindAccountList, openCreateAccount, openCreateCustomer, pickCustomer,
} from '../components/account-ui.js';

const PAGE = 30;
let state = { q: '', channel: '', start: 0 };

export async function render({ container, query }) {
    state = { q: '', channel: query.k || '', start: 0 };
    let channels = [];
    try { channels = await api.cached.channels(); } catch { /* không có ô lọc kênh */ }

    container.innerHTML = html`
        ${banner({ title: 'Tài khoản khách hàng', subtitle: 'Đăng nhập bằng link / mã QR — không cần mật khẩu' })}
        ${qlNav('tk')}
        <div class="cus-btn-grid">
            <button class="cus-btn-primary" id="cus-tk-new" type="button"><i class="fas fa-user-plus"></i> Tạo tài khoản cho khách có sẵn</button>
            <button class="cus-btn-primary" id="cus-tk-newcus" type="button"><i class="fas fa-building-circle-check"></i> Tạo khách hàng mới</button>
        </div>
        <div class="cus-ql-filters cus-mt-3">
            <input id="cus-tk-q" class="cus-dh-search" placeholder="Tìm tên, SĐT, khách hàng…" autocomplete="off">
            <select id="cus-tk-channel" aria-label="Kênh">
                <option value="">Tất cả kênh</option>
                ${channels.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('')}
            </select>
        </div>
        <div id="cus-tk-count" class="cus-text-sm cus-text-muted cus-mt-2"></div>
        <div id="cus-tk-list" class="cus-mt-2"><div class="cus-skeleton" style="height:240px;"></div></div>
        <div id="cus-tk-pager" class="cus-pager"></div>
    `;
    const chSel = document.getElementById('cus-tk-channel');
    chSel.value = state.channel;
    chSel.addEventListener('change', () => { state.channel = chSel.value; state.start = 0; load(); });
    document.getElementById('cus-tk-q').addEventListener('input', debounce((e) => {
        state.q = e.target.value.trim(); state.start = 0; load();
    }, 300));
    document.getElementById('cus-tk-new').addEventListener('click', () => {
        pickCustomer({ title: 'Tạo tài khoản cho khách…', channel: state.channel },
            (c) => openCreateAccount(c, load));
    });
    document.getElementById('cus-tk-newcus').addEventListener('click', () => openCreateCustomer({ channel: state.channel }, load));
    await load();
}

async function load() {
    const root = document.getElementById('cus-tk-list');
    const pager = document.getElementById('cus-tk-pager');
    if (!root) return;      // đã rời trang
    try {
        const d = await api.m('accounts.list_accounts', api.clean({
            q: state.q, channel: state.channel, start: state.start, limit: PAGE }));
        document.getElementById('cus-tk-count').textContent = `${formatNumber(d.total)} tài khoản`;
        if (!d.rows.length) {
            root.innerHTML = emptyState({ icon: '🔑', title: 'Chưa có tài khoản nào',
                message: 'Bấm "Tạo tài khoản cho khách có sẵn" hoặc "Tạo khách hàng mới".' });
            pager.innerHTML = '';
            return;
        }
        root.innerHTML = accountListHtml(d.rows);
        bindAccountList(root, d.rows, load);
        const page = Math.floor(state.start / PAGE) + 1, pages = Math.ceil(d.total / PAGE);
        pager.innerHTML = pages > 1 ? html`
            <button class="cus-pager-btn" data-go="${state.start - PAGE}" ${state.start <= 0 ? 'disabled' : ''} type="button">‹ Trước</button>
            <span class="cus-pager-info">${page} / ${pages}</span>
            <button class="cus-pager-btn" data-go="${state.start + PAGE}" ${page >= pages ? 'disabled' : ''} type="button">Sau ›</button>` : '';
        pager.querySelectorAll('button[data-go]').forEach((b) => b.addEventListener('click', () => {
            state.start = Math.max(0, parseInt(b.dataset.go, 10) || 0);
            load();
            window.scrollTo(0, 0);
        }));
    } catch (err) {
        root.innerHTML = emptyState({ icon: '⚠️', title: 'Không tải được tài khoản', message: err.message });
    }
}
