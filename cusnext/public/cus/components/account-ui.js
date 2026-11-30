// Giao diện QUẢN TRỊ TÀI KHOẢN KHÁCH dùng chung (trang Tài khoản + trang chi tiết khách):
// modal link/QR đăng nhập, tạo tài khoản cho khách có sẵn, tạo khách hàng mới, chọn khách.
// Quyền thật do server kiểm (accounts.* → guard_manager).

import { html } from '../lib/dom.js';
import { escapeHtml, debounce } from '../lib/format.js';
import * as api from '../lib/api.js';
import { showModal, closeModal } from './modal.js';
import { showToast } from './toast.js';
import { renderQR } from './qr.js';

const ACC = 'cusnext.api.accounts.';
const acc = (name, args) => api.call(ACC + name, args);
const val = (id) => (document.getElementById(id)?.value || '').trim();

async function copy(text) {
    try {
        if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch { /* rơi xuống cách cũ */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
}

/** Khoá nút trong lúc chạy `fn` (chống bấm 2 lần), báo lỗi bằng toast. */
async function busy(btn, label, fn) {
    if (!btn || btn.disabled) return;
    const old = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `⏳ ${label}`;
    try {
        return await fn();
    } catch (err) {
        showToast(err.message || 'Có lỗi xảy ra', 'error', 6000);
    } finally {
        if (btn.isConnected) { btn.disabled = false; btn.innerHTML = old; }
    }
}

// ─── Modal link + QR đăng nhập ────────────────────────────────────────────
/**
 * @param {{user, login_url, full_name?, customer_name?}} a  kết quả create_account / login_link
 * @param {function} [onChange]  gọi sau khi cấp lại link
 */
export function showLoginLink(a, onChange) {
    const who = [a.full_name, a.customer_name].filter(Boolean).join(' — ') || a.user;
    const body = html`
        <div class="cus-text-center">
            <div class="cus-font-bold">${escapeHtml(who)}</div>
            <div class="cus-text-sm cus-text-muted">${escapeHtml(a.user)}</div>
            <div id="cus-acc-qr" class="cus-qr-box"></div>
            <p class="cus-text-sm cus-text-muted">
                Khách <strong>quét mã QR</strong> hoặc <strong>mở link</strong> là vào thẳng, không cần mật khẩu.
                Máy đã mở link sẽ <strong>tự giữ đăng nhập</strong> cho các lần sau.
            </p>
        </div>
        <input id="cus-acc-url" class="cus-cn-input cus-w-full" readonly value="${escapeHtml(a.login_url)}" aria-label="Link đăng nhập">
        <div class="cus-btn-grid cus-mt-3">
            <button class="cus-btn-primary" id="cus-acc-copy" type="button"><i class="fas fa-copy"></i> Sao chép link</button>
            <button class="cus-btn-primary" id="cus-acc-share" type="button"><i class="fas fa-share-nodes"></i> Chia sẻ</button>
        </div>
        <div class="cus-callout cus-mt-3">
            ⚠️ Link này <strong>tương đương mật khẩu</strong> — chỉ gửi đúng người. Lộ link hoặc khách đổi máy:
            bấm <strong>Cấp lại link</strong> để vô hiệu link cũ và đăng xuất mọi thiết bị.
        </div>
        <button class="cus-cn-btn cus-w-full cus-mt-3" id="cus-acc-reset" type="button"><i class="fas fa-rotate"></i> Cấp lại link (vô hiệu link cũ)</button>
    `;
    showModal({ title: '🔑 Link &amp; QR đăng nhập', body });
    renderQR(document.getElementById('cus-acc-qr'), a.login_url, 210);

    document.getElementById('cus-acc-url').addEventListener('focus', (e) => e.target.select());
    document.getElementById('cus-acc-copy').addEventListener('click', async () => {
        const ok = await copy(a.login_url);
        showToast(ok ? 'Đã sao chép link đăng nhập' : 'Không sao chép được — hãy chọn và sao chép thủ công', ok ? 'success' : 'error');
    });
    const shareBtn = document.getElementById('cus-acc-share');
    if (!navigator.share) shareBtn.hidden = true;
    shareBtn.addEventListener('click', () => {
        navigator.share({ title: 'Link đăng nhập đặt hàng', text: `Link đăng nhập của ${who}`, url: a.login_url }).catch(() => {});
    });
    document.getElementById('cus-acc-reset').addEventListener('click', (e) => {
        if (!confirm('Cấp lại link? Link/QR cũ sẽ hết hiệu lực và tài khoản bị đăng xuất khỏi mọi thiết bị.')) return;
        busy(e.currentTarget, 'Đang cấp lại…', async () => {
            const fresh = await acc('reset_login_link', { user: a.user });
            showToast('Đã cấp link mới', 'success');
            showLoginLink({ ...a, ...fresh }, onChange);
            if (onChange) onChange();
        });
    });
}

/** Lấy link hiện tại của 1 tài khoản rồi mở modal. */
export async function openLoginLink(account, onChange) {
    try {
        const link = await acc('login_link', { user: account.user });
        showLoginLink({ ...account, ...link }, onChange);
    } catch (err) {
        showToast(err.message, 'error', 6000);
    }
}

// ─── Tạo tài khoản cho khách CÓ SẴN ───────────────────────────────────────
/**
 * @param {{customer, customer_name}} c
 * @param {function} [onDone]  gọi sau khi tạo xong (để tải lại danh sách)
 */
export function openCreateAccount(c, onDone) {
    const body = html`
        <div class="cus-callout">Khách hàng: <strong>${escapeHtml(c.customer_name || c.customer)}</strong>
            <span class="cus-text-sm cus-text-muted">(${escapeHtml(c.customer)})</span></div>
        <label class="cus-cn-flabel cus-mt-3" for="cus-na-name">Tên người dùng</label>
        <input id="cus-na-name" class="cus-cn-input cus-w-full" value="${escapeHtml(c.customer_name || '')}" placeholder="VD: Chị Lan (kế toán)">
        <label class="cus-cn-flabel cus-mt-3" for="cus-na-phone">Số điện thoại (tuỳ chọn)</label>
        <input id="cus-na-phone" class="cus-cn-input cus-w-full" inputmode="tel" placeholder="09xxxxxxxx">
        <p class="cus-text-sm cus-text-muted cus-mt-2">Tài khoản đăng nhập bằng link / mã QR — không cần mật khẩu.
            Một khách có thể có nhiều tài khoản (mỗi người một link).</p>
    `;
    const footer = '<button class="cus-btn-primary" id="cus-na-save" type="button"><i class="fas fa-user-plus"></i> Tạo tài khoản</button>';
    showModal({ title: 'Tạo tài khoản đăng nhập', body, footer });
    document.getElementById('cus-na-save').addEventListener('click', (e) => {
        busy(e.currentTarget, 'Đang tạo…', async () => {
            const a = await acc('create_account', api.clean({
                customer: c.customer, full_name: val('cus-na-name'), phone: val('cus-na-phone') }));
            showToast('Đã tạo tài khoản', 'success');
            if (onDone) onDone(a);
            showLoginLink(a, onDone);
        });
    });
}

// ─── Tạo KHÁCH HÀNG mới (+ tài khoản) ─────────────────────────────────────
/**
 * @param {{channel?: string}} opts  kênh chọn sẵn
 * @param {function} [onDone]
 */
export async function openCreateCustomer(opts = {}, onDone) {
    let channels = [], territories = [];
    try {
        [channels, territories] = await Promise.all([api.cached.channels(), acc('territories')]);
    } catch (err) {
        return showToast(err.message, 'error', 6000);
    }
    const one = channels.length === 1;
    const body = html`
        <label class="cus-cn-flabel" for="cus-nc-name">Tên khách hàng *</label>
        <input id="cus-nc-name" class="cus-cn-input cus-w-full" placeholder="VD: Siêu thị ABC — CN Hải Phòng">
        <div class="cus-form-2 cus-mt-3">
            <div><label class="cus-cn-flabel" for="cus-nc-channel">Kênh *</label>
                <select id="cus-nc-channel" class="cus-cn-input cus-w-full" ${one ? 'disabled' : ''}>
                    ${one ? '' : '<option value="">— Chọn kênh —</option>'}
                    ${channels.map((c) => `<option value="${escapeHtml(c.name)}" ${c.name === opts.channel ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
                </select></div>
            <div><label class="cus-cn-flabel" for="cus-nc-terr">Khu vực</label>
                <select id="cus-nc-terr" class="cus-cn-input cus-w-full">
                    <option value="">— Không chọn —</option>
                    ${territories.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('')}
                </select></div>
        </div>
        <div class="cus-form-2 cus-mt-3">
            <div><label class="cus-cn-flabel" for="cus-nc-phone">Số điện thoại</label>
                <input id="cus-nc-phone" class="cus-cn-input cus-w-full" inputmode="tel" placeholder="09xxxxxxxx"></div>
            <div><label class="cus-cn-flabel" for="cus-nc-tax">Mã số thuế</label>
                <input id="cus-nc-tax" class="cus-cn-input cus-w-full" inputmode="numeric"></div>
        </div>
        <label class="cus-cn-flabel cus-mt-3" for="cus-nc-addr">Địa chỉ</label>
        <input id="cus-nc-addr" class="cus-cn-input cus-w-full" placeholder="Số nhà, đường, phường/xã, tỉnh/thành">
        <label class="cus-check cus-mt-3"><input type="checkbox" id="cus-nc-acc" checked> Tạo luôn tài khoản đăng nhập (link / QR)</label>
        <p class="cus-text-sm cus-text-muted cus-mt-2">Khách hàng được tạo thẳng trên ERPNext (Customer). Bảng giá lấy theo kênh.</p>
    `;
    const footer = '<button class="cus-btn-primary" id="cus-nc-save" type="button"><i class="fas fa-plus"></i> Tạo khách hàng</button>';
    showModal({ title: 'Tạo khách hàng mới', body, footer });
    document.getElementById('cus-nc-save').addEventListener('click', (e) => {
        const customer_name = val('cus-nc-name');
        const customer_group = val('cus-nc-channel');
        if (!customer_name) return showToast('Nhập tên khách hàng', 'warning');
        if (!customer_group) return showToast('Chọn kênh', 'warning');
        busy(e.currentTarget, 'Đang tạo…', async () => {
            const r = await acc('create_customer', api.clean({
                customer_name, customer_group, territory: val('cus-nc-terr'), phone: val('cus-nc-phone'),
                tax_id: val('cus-nc-tax'), address: val('cus-nc-addr'),
                with_account: document.getElementById('cus-nc-acc').checked ? 1 : 0 }));
            api.store.invalidate('channels');
            showToast(`Đã tạo khách hàng ${r.customer_name}`, 'success');
            if (onDone) onDone(r);
            if (r.account) showLoginLink({ ...r.account, full_name: r.customer_name, customer_name: r.customer_name }, onDone);
            else closeModal();
        });
    });
}

// ─── Chọn khách hàng có sẵn ───────────────────────────────────────────────
/**
 * @param {{title?: string, channel?: string}} opts
 * @param {function} onPick  ({customer, customer_name, customer_group, accounts}) => void
 */
export function pickCustomer(opts, onPick) {
    const body = html`
        <input id="cus-pk-q" class="cus-cn-input cus-w-full" placeholder="Tìm theo tên, mã khách, mã số thuế…" autocomplete="off">
        <div id="cus-pk-list" class="cus-pick-list cus-mt-3"><div class="cus-skeleton" style="height:120px;"></div></div>
    `;
    showModal({ title: opts.title || 'Chọn khách hàng', body });
    const list = document.getElementById('cus-pk-list');
    let rows = [], seq = 0;
    async function search(q) {
        const mine = ++seq;
        try {
            const r = await acc('search_customers', api.clean({ q, channel: opts.channel, limit: 30 }));
            if (mine !== seq) return;     // kết quả cũ về muộn → bỏ
            rows = r;
            list.innerHTML = rows.length ? rows.map((c, i) => html`
                <button type="button" class="cus-pick-row" data-i="${i}">
                    <span><strong>${escapeHtml(c.customer_name)}</strong>
                        <span class="cus-text-sm cus-text-muted">${escapeHtml(c.customer)}${c.territory ? ' · ' + escapeHtml(c.territory) : ''}</span></span>
                    <span class="cus-pick-meta">
                        ${c.customer_group ? `<span class="cus-badge cus-badge-muted">${escapeHtml(c.customer_group)}</span>` : ''}
                        ${c.accounts ? `<span class="cus-badge cus-badge-success">${c.accounts} TK</span>` : ''}
                    </span>
                </button>`).join('')
                : '<div class="cus-text-sm cus-text-muted">Không tìm thấy khách hàng. Có thể tạo khách hàng mới.</div>';
        } catch (err) {
            if (mine === seq) list.innerHTML = `<div class="cus-text-sm cus-text-muted">${escapeHtml(err.message)}</div>`;
        }
    }
    list.addEventListener('click', (e) => {
        const b = e.target.closest('.cus-pick-row');
        if (b) onPick(rows[parseInt(b.dataset.i, 10)]);
    });
    document.getElementById('cus-pk-q').addEventListener('input', debounce((e) => search(e.target.value.trim()), 250));
    search('');
}

// ─── Thao tác trên 1 tài khoản ────────────────────────────────────────────
export async function setAccountActive(account, active) {
    if (!active && !confirm(`Khoá tài khoản ${account.full_name || account.user}? Tài khoản sẽ bị đăng xuất ngay.`)) return false;
    try {
        await acc('set_active', { user: account.user, active: active ? 1 : 0 });
        showToast(active ? 'Đã mở khoá tài khoản' : 'Đã khoá tài khoản', 'success');
        return true;
    } catch (err) {
        showToast(err.message, 'error', 6000);
        return false;
    }
}

/** Gán tài khoản sang khách khác (chọn khách có sẵn). */
export function reassignAccount(account, onDone) {
    pickCustomer({ title: `Gán "${account.full_name || account.user}" cho khách…` }, async (c) => {
        if (c.customer === account.customer) return closeModal();
        if (!confirm(`Chuyển tài khoản sang khách "${c.customer_name}"? Tài khoản sẽ thấy dữ liệu của khách mới.`)) return;
        try {
            await acc('assign_customer', { user: account.user, customer: c.customer });
            closeModal();
            showToast('Đã gán khách hàng cho tài khoản', 'success');
            if (onDone) onDone();
        } catch (err) {
            showToast(err.message, 'error', 6000);
        }
    });
}

/** HTML danh sách tài khoản (thẻ) + nút thao tác. Gắn sự kiện bằng bindAccountList(). */
export function accountListHtml(rows, { showCustomer = true } = {}) {
    return rows.map((a, i) => html`
        <div class="cus-card cus-acc-row ${a.enabled ? '' : 'cus-acc-off'}" data-i="${i}">
            <div class="cus-acc-main">
                <div class="cus-font-bold">${escapeHtml(a.full_name || a.user)}
                    ${a.enabled ? '' : '<span class="cus-badge cus-badge-danger">Đã khoá</span>'}
                    ${a.has_link ? '' : '<span class="cus-badge cus-badge-muted">Chưa cấp link</span>'}</div>
                ${showCustomer ? html`<div class="cus-text-sm"><a class="cus-link" href="#/ql-kh/${encodeURIComponent(a.customer)}">${escapeHtml(a.customer_name)}</a>
                    ${a.customer_group ? `<span class="cus-badge cus-badge-muted">${escapeHtml(a.customer_group)}</span>` : ''}</div>` : ''}
                <div class="cus-text-sm cus-text-muted">${escapeHtml(a.mobile_no || a.user)}
                    · ${a.last_active ? 'Hoạt động: ' + escapeHtml(String(a.last_active).slice(0, 16)) : 'Chưa đăng nhập'}</div>
            </div>
            <div class="cus-acc-acts">
                <button type="button" class="cus-cn-btn" data-act="link" ${a.enabled ? '' : 'disabled'}><i class="fas fa-qrcode"></i> Link / QR</button>
                <button type="button" class="cus-cn-btn" data-act="assign"><i class="fas fa-right-left"></i> Gán khách</button>
                <button type="button" class="cus-cn-btn" data-act="toggle">${a.enabled
                    ? '<i class="fas fa-lock"></i> Khoá' : '<i class="fas fa-lock-open"></i> Mở khoá'}</button>
            </div>
        </div>`).join('');
}

/** Gắn sự kiện cho danh sách do accountListHtml() dựng. `reload` = tải lại danh sách. */
export function bindAccountList(root, rows, reload) {
    root.onclick = async (e) => {
        const btn = e.target.closest('button[data-act]');
        if (!btn) return;
        const a = rows[parseInt(btn.closest('.cus-acc-row').dataset.i, 10)];
        if (btn.dataset.act === 'link') openLoginLink(a, reload);
        else if (btn.dataset.act === 'assign') reassignAccount(a, reload);
        else if (btn.dataset.act === 'toggle' && await setAccountActive(a, !a.enabled)) reload();
    };
}
