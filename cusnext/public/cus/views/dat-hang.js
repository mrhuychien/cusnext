// ĐẶT HÀNG — danh mục theo bảng giá của khách (mọi kênh), chọn ĐVT, giỏ → xác nhận → gửi.
// Giá hiển thị là giá niêm yết; giá cuối do server áp (bảng giá + khuyến mãi còn hiệu lực).

import { html } from '../lib/dom.js';
import { formatNumber, escapeHtml, debounce } from '../lib/format.js';
import * as api from '../lib/api.js';
import { showToast } from '../components/toast.js';
import { showLoading, hideLoading } from '../components/loading.js';
import { showModal, closeModal } from '../components/modal.js';
import { openNumpad } from '../components/numpad.js';
import { emptyState } from '../components/empty-state.js';
import { actAs, actAsBar, withC } from '../components/ql-nav.js';

const MAX_QTY = 9999;
const FALLBACK_IMG = '/assets/frappe/images/fallback-thumbnail.gif';

// Trạng thái giỏ — sống qua các lần đổi route (rời trang rồi quay lại vẫn còn giỏ).
const QTY = {};          // item_code → số lượng
const UOM = {};          // item_code → ĐVT đang chọn
let ITEMS = {};          // item_code → item (từ catalog)
let catalog = null;
let cartOwner = null;    // khách của giỏ hiện tại ('' = chính mình) — đổi khách thì xoá giỏ
let activeGroup = '';    // '' = tất cả
let searchTerm = '';
let editingOrder = null; // tên đơn nháp đang sửa
let editNote = '';
let customer = '';       // khách đang đặt hộ (quản trị), '' = chính mình

// URL an toàn để đặt trong url('…') của thuộc tính style.
const cssUrl = (u) => encodeURI(String(u)).replace(/['"()\\]/g, (ch) => '%' + ch.charCodeAt(0).toString(16));
const clearCart = () => { Object.keys(QTY).forEach((k) => delete QTY[k]); };
const uomOf = (code) => {
    const it = ITEMS[code];
    if (!it) return null;
    return it.uoms.find((u) => u.uom === UOM[code]) || it.uoms.find((u) => u.uom === it.default_uom) || it.uoms[0];
};
const args = (extra = {}) => api.clean({ customer, ...extra });

export async function render({ container, query }) {
    const ctx = window.CUS_CONTEXT || {};
    customer = actAs(query);
    if (!customer && !ctx.customer) {
        container.innerHTML = emptyState({ icon: '🔒', title: 'Tài khoản chưa gán khách hàng',
            message: 'Vui lòng liên hệ quản trị.' });
        return;
    }
    if (cartOwner !== customer) {   // đổi khách (đặt hộ) → giỏ & danh mục của khách khác
        clearCart(); Object.keys(UOM).forEach((k) => delete UOM[k]);
        catalog = null; editingOrder = null; editNote = ''; activeGroup = ''; searchTerm = '';
        cartOwner = customer;
    }

    container.innerHTML = '<div class="cus-skeleton" style="height:320px;"></div>';
    try {
        catalog = await api.cached.catalog(customer);
    } catch (err) {
        container.innerHTML = emptyState({ icon: '⚠️', title: 'Không tải được danh mục', message: err.message });
        return;
    }
    ITEMS = Object.fromEntries(catalog.items.map((it) => [it.item_code, it]));

    // Chế độ sửa: /dat-hang?edit=<đơn nháp> → nạp số lượng của đơn vào giỏ.
    const editName = query.edit || null;
    if (editName) {
        if (editingOrder !== editName) {
            editingOrder = editName;
            await prefillFromOrder(editName);
        }
    } else if (editingOrder) {      // rời chế độ sửa → không tạo nhầm đơn mới từ đơn cũ
        editingOrder = null; editNote = ''; clearCart();
    }

    if (!catalog.items.length) {
        container.innerHTML = actAsBar(customer) + emptyState({
            icon: '📭', title: 'Chưa có sản phẩm',
            message: `Bảng giá "${catalog.price_list}" chưa có sản phẩm nào đang bán.` });
        return;
    }

    container.innerHTML = html`
        ${actAsBar(customer)}
        ${editingOrder ? html`<div class="cus-card" style="margin-bottom:12px;border-left:3px solid var(--cus-season-1);">
            <i class="fas fa-pen"></i> Đang sửa đơn <strong>${escapeHtml(editingOrder)}</strong> —
            chỉnh số lượng rồi bấm <strong>Cập nhật đơn</strong>.
        </div>` : ''}
        <div class="cus-dh-tabs cus-dh-tabs-scroll" id="cus-dh-tabs">
            <button class="cus-dh-tab" data-group="" type="button">Tất cả</button>
            ${catalog.groups.map((g) => html`<button class="cus-dh-tab" data-group="${escapeHtml(g)}" type="button">${escapeHtml(g)}</button>`).join('')}
        </div>
        <div class="cus-dh-search-wrap">
            <i class="fas fa-search"></i>
            <input id="cus-dh-search" class="cus-dh-search" placeholder="Tìm sản phẩm..." value="${escapeHtml(searchTerm)}" />
        </div>
        <div class="cus-dh-grid" id="cus-dh-grid"></div>
        <div class="cus-dh-summary" id="cus-dh-summary" hidden></div>
        <button class="cus-dh-cta" id="cus-dh-cta" type="button">
            ${editingOrder ? '<i class="fas fa-save"></i> Cập nhật đơn' : '<i class="fas fa-paper-plane"></i> Lên đơn hàng'}
        </button>
    `;

    const grid = document.getElementById('cus-dh-grid');
    document.getElementById('cus-dh-tabs').addEventListener('click', (e) => {
        const btn = e.target.closest('.cus-dh-tab');
        if (!btn) return;
        activeGroup = btn.dataset.group;
        renderGrid();
    });
    document.getElementById('cus-dh-search').addEventListener('input', debounce((e) => {
        searchTerm = e.target.value;
        renderGrid();
    }, 200));
    document.getElementById('cus-dh-cta').addEventListener('click', openOrderReview);

    // +/- và chạm ô số lượng (mở bàn phím số riêng) — delegated trên grid.
    grid.addEventListener('click', (e) => {
        const card = e.target.closest('.cus-product-card');
        if (!card) return;
        const code = card.dataset.code;
        const input = card.querySelector('.cus-qty-input');
        const btn = e.target.closest('.cus-qty-btn');
        if (btn) {
            const v = QTY[code] || 0;
            setQty(code, btn.dataset.action === 'inc' ? v + 1 : v - 1, input);
            return;
        }
        if (e.target.closest('.cus-qty-input')) {
            const it = ITEMS[code]; const u = uomOf(code);
            input.blur();
            openNumpad({
                title: it.item_name, unit: u.uom, max: MAX_QTY, value: QTY[code] || 0,
                subtitle: u.rate ? `${formatNumber(u.rate)}đ / ${u.uom}` : '',
                onChange: (n) => setQty(code, n, input),
                onDone: (n) => setQty(code, n, input),
            });
        }
    });
    grid.addEventListener('change', (e) => {
        const sel = e.target.closest('.cus-uom-select');
        if (!sel) return;
        const card = sel.closest('.cus-product-card');
        UOM[card.dataset.code] = sel.value;
        card.querySelector('.cus-product-price').textContent = priceLabel(card.dataset.code);
        updateSummary();
    });

    renderGrid();
}

function setQty(code, v, input) {
    v = Math.min(MAX_QTY, Math.max(0, parseInt(v, 10) || 0));
    QTY[code] = v;
    if (input) input.value = v;
    updateSummary();
}

function priceLabel(code) {
    const u = uomOf(code);
    const pack = u.cf !== 1 ? ` (${formatNumber(u.cf)} ${ITEMS[code].stock_uom})` : '';
    return (u.rate ? `${formatNumber(u.rate)}đ / ${u.uom}` : `Giá liên hệ / ${u.uom}`) + pack;
}

async function prefillFromOrder(name) {
    try {
        const doc = await api.m('orders.get_order', args({ name }));
        if (doc.docstatus !== 0) throw new Error('Đơn đã chốt — không sửa được.');
        clearCart();
        doc.items.forEach((l) => {
            if (!ITEMS[l.item_code]) return;   // mã không còn trong bảng giá → bỏ, báo bên dưới
            QTY[l.item_code] = (QTY[l.item_code] || 0) + (parseInt(l.qty, 10) || 0);
            UOM[l.item_code] = l.uom;
        });
        const missing = doc.items.filter((l) => !ITEMS[l.item_code]).map((l) => l.item_code);
        if (missing.length) showToast(`Sản phẩm không còn trong bảng giá, đã bỏ khỏi đơn: ${missing.join(', ')}`, 'warning', 6000);
        editNote = doc.note || '';
    } catch (err) {
        showToast('Không tải được đơn để sửa: ' + (err.message || ''), 'error');
        editingOrder = null;
        location.hash = withC('#/dat-hang', customer);
    }
}

function visibleItems() {
    const term = searchTerm.toLowerCase().trim();
    return catalog.items.filter((it) =>
        (!activeGroup || it.item_group === activeGroup)
        && (!term || it.item_name.toLowerCase().includes(term) || it.item_code.toLowerCase().includes(term)));
}

function renderGrid() {
    document.querySelectorAll('#cus-dh-tabs .cus-dh-tab').forEach((b) =>
        b.classList.toggle('cus-active', b.dataset.group === activeGroup));
    const grid = document.getElementById('cus-dh-grid');
    const list = visibleItems();
    if (!list.length) {
        grid.innerHTML = `<div style="grid-column:1/-1;">${emptyState({ icon: '🔎', title: 'Không tìm thấy sản phẩm' })}</div>`;
        updateSummary();
        return;
    }
    grid.innerHTML = list.map((it) => {
        const code = it.item_code;
        const cur = uomOf(code);
        const uomCtl = it.uoms.length > 1
            ? html`<select class="cus-uom-select" aria-label="Đơn vị">
                ${it.uoms.map((u) => `<option value="${escapeHtml(u.uom)}" ${u.uom === cur.uom ? 'selected' : ''}>${escapeHtml(u.uom)}</option>`).join('')}
              </select>` : '';
        return html`
            <div class="cus-product-card" data-code="${escapeHtml(code)}">
                <div class="cus-product-img" style="background-image:url('${cssUrl(it.image || FALLBACK_IMG)}');"></div>
                <h6>${escapeHtml(it.item_name)}</h6>
                <div class="cus-product-price">${escapeHtml(priceLabel(code))}</div>
                ${uomCtl}
                <div class="cus-qty-control">
                    <button class="cus-qty-btn" data-action="dec" type="button" aria-label="Giảm">−</button>
                    <input class="cus-qty-input" type="text" inputmode="none" readonly size="1" value="${QTY[code] || 0}" aria-label="Số lượng">
                    <button class="cus-qty-btn" data-action="inc" type="button" aria-label="Tăng">+</button>
                </div>
            </div>`;
    }).join('');
    updateSummary();
}

function buildRows() {
    const rows = [];
    for (const [code, q] of Object.entries(QTY)) {
        if (!q || !ITEMS[code]) continue;
        const u = uomOf(code);
        rows.push({ code, name: ITEMS[code].item_name, group: ITEMS[code].item_group,
                    qty: q, uom: u.uom, rate: u.rate, amount: q * u.rate });
    }
    return rows;
}

function totals(rows = buildRows()) {
    return { lines: rows.length, qty: rows.reduce((s, r) => s + r.qty, 0), amount: rows.reduce((s, r) => s + r.amount, 0) };
}

function updateSummary() {
    const sum = document.getElementById('cus-dh-summary');
    if (!sum) return;
    const t = totals();
    if (!t.lines) { sum.hidden = true; return; }
    sum.hidden = false;
    sum.innerHTML = html`<strong>${t.lines}</strong> sản phẩm · <strong>${formatNumber(t.amount)}đ</strong>`;
}

// ─── Bước 2: xem lại đơn — sửa số lượng ngay, tổng tiền cập nhật theo ─────
function openOrderReview() {
    const rows = buildRows();
    if (!rows.length) return showToast('Chọn ít nhất 1 sản phẩm', 'warning');
    const t = totals(rows);

    const body = html`
        <table class="cus-table" id="cus-review-table">
            <thead><tr>
                <th>Sản phẩm</th><th class="cus-text-center">Số lượng</th>
                <th class="cus-text-end">Đơn giá</th><th class="cus-text-end">Tiền</th>
            </tr></thead>
            <tbody>
                ${rows.map((r) => html`<tr data-code="${escapeHtml(r.code)}">
                    <td data-label="Sản phẩm">${escapeHtml(r.name)}</td>
                    <td data-label="Số lượng" class="cus-text-center">
                        <div class="cus-qty-control">
                            <button class="cus-qty-btn" data-act="dec" type="button">−</button>
                            <input class="cus-qty-input cus-review-qty" type="text" inputmode="none" readonly size="1" value="${r.qty}">
                            <button class="cus-qty-btn" data-act="inc" type="button">+</button>
                        </div>
                    </td>
                    <td data-label="Đơn giá" class="cus-text-end">${formatNumber(r.rate)}đ/${escapeHtml(r.uom)}</td>
                    <td data-label="Tiền" class="cus-text-end cus-review-amt">${formatNumber(r.amount)}đ</td>
                </tr>`).join('')}
            </tbody>
        </table>
        <div class="cus-card cus-mt-3 cus-flex cus-justify-between">
            <span>Tổng (giá niêm yết):</span>
            <strong id="cus-review-total">${formatNumber(t.amount)}đ</strong>
        </div>
        <div class="cus-mt-3">
            <label for="cus-dh-note" class="cus-text-sm cus-font-bold">Ghi chú (tuỳ chọn)</label>
            <textarea id="cus-dh-note" class="cus-textarea cus-mt-2" rows="2"
                      placeholder="VD: Giao trước 9h sáng, gọi trước khi giao..."></textarea>
        </div>
        <p class="cus-text-sm cus-text-muted cus-mt-2 cus-text-center">
            * Giá cuối cùng do hệ thống áp theo bảng giá và khuyến mãi còn hiệu lực
        </p>
    `;
    const footer = html`<button class="cus-btn-primary" id="cus-dh-confirm" type="button">
        <i class="fas fa-check"></i> ${editingOrder ? 'Cập nhật đơn' : 'Gửi đơn hàng'}
    </button>`;
    showModal({ title: editingOrder ? `Cập nhật đơn ${escapeHtml(editingOrder)}` : 'Xác nhận đơn hàng', body, footer });

    const noteEl = document.getElementById('cus-dh-note');
    if (noteEl && editNote) noteEl.value = editNote;

    const table = document.getElementById('cus-review-table');
    const sync = (tr, v) => {
        const code = tr.dataset.code;
        setQty(code, v);
        tr.querySelector('.cus-review-qty').value = QTY[code];
        tr.querySelector('.cus-review-amt').textContent = formatNumber(QTY[code] * uomOf(code).rate) + 'đ';
        document.getElementById('cus-review-total').textContent = formatNumber(totals().amount) + 'đ';
        // Đồng bộ ô số lượng trên lưới phía sau modal.
        const gridInput = document.querySelector(`#cus-dh-grid .cus-product-card[data-code="${CSS.escape(code)}"] .cus-qty-input`);
        if (gridInput) gridInput.value = QTY[code];
    };
    table.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-code]');
        if (!tr) return;
        const code = tr.dataset.code;
        const btn = e.target.closest('.cus-qty-btn');
        if (btn) return sync(tr, (QTY[code] || 0) + (btn.dataset.act === 'inc' ? 1 : -1));
        const input = e.target.closest('.cus-review-qty');
        if (!input) return;
        const u = uomOf(code);
        input.blur();
        openNumpad({
            title: ITEMS[code].item_name, unit: u.uom, max: MAX_QTY, value: QTY[code] || 0,
            subtitle: u.rate ? `${formatNumber(u.rate)}đ / ${u.uom}` : '',
            onChange: (n) => sync(tr, n), onDone: (n) => sync(tr, n),
        });
    });

    document.getElementById('cus-dh-confirm').addEventListener('click', (e) => {
        const finalRows = buildRows();
        if (!finalRows.length) return showToast('Chọn ít nhất 1 sản phẩm', 'warning');
        submitOrder(finalRows, e.currentTarget);
    });
}

// ─── Bước 3: gửi đơn → màn thành công ─────────────────────────────────────
async function submitOrder(rows, btn) {
    if (btn.disabled) return;       // chống bấm 2 lần → 2 đơn
    btn.disabled = true;
    const isEdit = !!editingOrder;
    showLoading(isEdit ? 'Đang cập nhật đơn...' : 'Đang tạo đơn...');
    try {
        const note = (document.getElementById('cus-dh-note')?.value || '').trim();
        const items = JSON.stringify(rows.map((r) => ({ item_code: r.code, qty: r.qty, uom: r.uom })));
        const inv = isEdit
            ? await api.m('orders.update_order', args({ invoice: editingOrder, items, note }))
            : await api.m('orders.create_order', args({ items, note }));

        editingOrder = null; editNote = '';
        clearCart();
        api.store.invalidate(`dashboard:${customer}`);
        document.querySelectorAll('#cus-dh-grid .cus-qty-input').forEach((i) => { i.value = 0; });
        updateSummary();
        showToast(isEdit ? `Đã cập nhật đơn ${inv.name}` : `Đã tạo đơn ${inv.name}`, 'success');
        showSuccessModal(inv, rows);
    } catch (err) {
        btn.disabled = false;
        showToast('Lỗi: ' + (err.message || 'Không gửi được đơn'), 'error', 6000);
    } finally {
        hideLoading();   // LUÔN tắt spinner
    }
}

function buildMessage(inv, rows) {
    const ctx = window.CUS_CONTEXT || {};
    const who = customer || ctx.customerName || ctx.customer || '';
    const groups = {};
    let n = 1;
    rows.forEach((r) => { (groups[r.group] = groups[r.group] || []).push(`${n++}. ${r.name}: ${r.qty} ${r.uom}`); });
    const line = '-----------------------------------';
    let msg = `📦 ĐƠN ĐẶT HÀNG\nNgày: ${new Date().toLocaleDateString('vi-VN')}\nKhách hàng: ${who}\n${line}`;
    for (const [g, lines] of Object.entries(groups)) msg += `\n${String(g).toUpperCase()}:\n${lines.join('\n')}\n${line}`;
    msg += `\nTỔNG TIỀN: ${formatNumber(inv.grand_total)} VNĐ\n\nĐơn hàng: ${inv.name}`;
    return msg;
}

function showSuccessModal(inv, rows) {
    const zalo = (window.CUS_CONTEXT || {}).zaloPhone;
    const msg = buildMessage(inv, rows);
    const body = html`
        <pre class="cus-order-msg">${escapeHtml(msg)}</pre>
        <div class="cus-btn-grid cus-mt-3">
            <button class="cus-btn-primary" id="cus-su-copy" type="button"><i class="fas fa-copy"></i> ${zalo ? 'Sao chép &amp; gửi Zalo' : 'Sao chép đơn'}</button>
            <button class="cus-btn-primary" id="cus-su-manage" type="button"><i class="fas fa-list"></i> Xem đơn</button>
            <button class="cus-btn-primary" id="cus-su-edit" type="button"><i class="fas fa-pen"></i> Sửa đơn</button>
            <button class="cus-btn-danger" id="cus-su-delete" type="button"><i class="fas fa-trash"></i> Xoá đơn</button>
        </div>
    `;
    showModal({ title: '✅ Đặt hàng thành công', body });
    document.getElementById('cus-su-copy').addEventListener('click', () => copyText(msg, zalo));
    document.getElementById('cus-su-manage').addEventListener('click', () => {
        closeModal(); location.hash = withC(`#/don-hang/${encodeURIComponent(inv.name)}`, customer);
    });
    document.getElementById('cus-su-edit').addEventListener('click', () => {
        closeModal(); location.hash = withC('#/dat-hang', customer, 'edit=' + encodeURIComponent(inv.name));
    });
    document.getElementById('cus-su-delete').addEventListener('click', async () => {
        if (!confirm(`Xoá đơn ${inv.name}?`)) return;
        showLoading('Đang xoá đơn...');
        try {
            await api.m('orders.delete_order', args({ invoice: inv.name }));
            api.store.invalidate(`dashboard:${customer}`);
            closeModal();
            showToast('Đã xoá đơn', 'success');
        } catch (err) {
            showToast('Lỗi xoá: ' + (err.message || ''), 'error');
        } finally {
            hideLoading();
        }
    });
}

async function copyText(text, zaloPhone) {
    let ok = false;
    try {
        if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); ok = true; }
    } catch { /* rơi xuống cách cũ */ }
    if (!ok) {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { ok = document.execCommand('copy'); } catch { ok = false; }
        ta.remove();
    }
    if (!ok) return showToast('Không sao chép được — hãy chọn và sao chép thủ công', 'error');
    showToast(zaloPhone ? 'Đã sao chép — mở Zalo...' : 'Đã sao chép nội dung đơn', 'success');
    if (zaloPhone) window.open(`https://zalo.me/${encodeURIComponent(zaloPhone)}`, '_blank');
}
