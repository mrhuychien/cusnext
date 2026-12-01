// QUẢN TRỊ — ẨN / HIỆN sản phẩm, nhóm sản phẩm trên form đặt hàng, theo KÊNH (nhóm khách
// hàng) hoặc theo TỪNG KHÁCH. Danh sách sản phẩm = đúng danh sách của form đặt hàng
// (views/_config.js). Quyền + thứ tự ưu tiên do server quyết (cusnext.api.visibility).

import { html } from '../lib/dom.js';
import { formatNumber, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { banner } from '../components/banner.js';
import { emptyState } from '../components/empty-state.js';
import { showToast } from '../components/toast.js';
import { closeModal } from '../components/modal.js';
import { qlNav } from '../components/ql-nav.js';
import { pickCustomer } from '../components/account-ui.js';
import { ITEM_GROUPS, ALL_CODES, cleanItemName } from './_config.js';

const GROUP = 'Customer Group', CUSTOMER = 'Customer';
const SOURCE_NOTE = {
    channel: 'theo kênh',
    group: 'theo nhóm sản phẩm',
    own: 'cài riêng',
    default: '',
};
let target = null;       // { party_type, party }
let data = null;         // get_settings()

export async function render({ container, query }) {
    // ?c=<khách> hoặc ?k=<kênh> → mở thẳng đối tượng đó.
    target = query.c ? { party_type: CUSTOMER, party: query.c }
        : query.k ? { party_type: GROUP, party: query.k } : null;
    data = null;

    let channels = [];
    try { channels = await api.cached.channels(); } catch { /* vẫn chọn được khách */ }

    container.innerHTML = html`
        ${banner({ title: 'Hiển thị sản phẩm', subtitle: 'Ẩn / hiện sản phẩm trên form đặt hàng theo kênh hoặc theo khách' })}
        ${qlNav('sp')}
        <div class="cus-card">
            <div class="cus-cn-flabel">Cài đặt cho</div>
            <div class="cus-ql-filters cus-mt-2">
                <select id="cus-ht-channel" aria-label="Kênh">
                    <option value="">— Chọn kênh (nhóm khách hàng) —</option>
                    ${channels.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)} (${formatNumber(c.customers)} khách)</option>`).join('')}
                </select>
                <button class="cus-cn-btn" id="cus-ht-pick" type="button"><i class="fas fa-user"></i> Chọn 1 khách hàng…</button>
            </div>
            <div id="cus-ht-targets" class="cus-mt-3"></div>
        </div>
        <div id="cus-ht-body" class="cus-mt-3"></div>
    `;
    const sel = document.getElementById('cus-ht-channel');
    if (target && target.party_type === GROUP) sel.value = target.party;
    sel.addEventListener('change', () => { location.hash = sel.value ? '#/ql-sp?k=' + encodeURIComponent(sel.value) : '#/ql-sp'; });
    document.getElementById('cus-ht-pick').addEventListener('click', () => {
        pickCustomer({ title: 'Cài hiển thị cho khách…' }, (c) => {
            closeModal();
            location.hash = '#/ql-sp?c=' + encodeURIComponent(c.customer);
        });
    });

    loadTargets();
    if (target) await loadSettings();
    else document.getElementById('cus-ht-body').innerHTML = emptyState({
        icon: '👆', title: 'Chọn kênh hoặc khách hàng',
        message: 'Mặc định mọi sản phẩm đều hiện. Cài cho kênh áp dụng cho mọi khách trong kênh; cài cho khách sẽ đè cài đặt của kênh.' });
}

async function loadTargets() {
    const root = document.getElementById('cus-ht-targets');
    try {
        const rows = await api.m('visibility.targets');
        if (!root || !rows.length) return;
        root.innerHTML = html`
            <div class="cus-cn-flabel">Đang có cài đặt riêng</div>
            <div class="cus-chip-row cus-mt-2">
                ${rows.map((t) => html`<a class="cus-chip" href="#/ql-sp?${t.party_type === GROUP ? 'k' : 'c'}=${encodeURIComponent(t.party)}">
                    ${t.party_type === GROUP ? '🏷️' : '👤'} ${escapeHtml(t.party_name)}
                    <span class="cus-text-muted">${t.hidden ? `ẩn ${formatNumber(t.hidden)}` : ''}${t.hidden && t.shown ? ' · ' : ''}${t.shown ? `mở ${formatNumber(t.shown)}` : ''}</span>
                </a>`).join('')}
            </div>`;
    } catch { /* danh sách phụ — lỗi thì bỏ qua */ }
}

async function loadSettings() {
    const root = document.getElementById('cus-ht-body');
    if (!root) return;
    try {
        data = await api.m('visibility.get_settings', { ...target, codes: JSON.stringify(ALL_CODES) });
    } catch (err) {
        root.innerHTML = emptyState({ icon: '⚠️', title: 'Không tải được cài đặt', message: err.message });
        return;
    }
    draw();
}

function switchHtml(scopeType, scope, row) {
    const note = SOURCE_NOTE[row.source] || '';
    return html`
        <span class="cus-ht-note ${row.source === 'own' ? 'cus-ht-own' : ''}">${note}</span>
        <button type="button" class="cus-switch ${row.visible ? 'cus-on' : ''}" role="switch" aria-checked="${row.visible ? 'true' : 'false'}"
                data-st="${scopeType}" data-s="${escapeHtml(scope)}" aria-label="${row.visible ? 'Đang hiện' : 'Đang ẩn'}">
            <span></span>
        </button>`;
}

function draw() {
    const root = document.getElementById('cus-ht-body');
    const byCode = Object.fromEntries(data.items.map((i) => [i.item_code, i]));
    const byGroup = Object.fromEntries(data.groups.map((g) => [g.item_group, g]));
    const isCustomer = data.party_type === CUSTOMER;
    const hiddenCount = data.items.filter((i) => !i.visible).length;

    root.innerHTML = html`
        <div class="cus-card">
            <div class="cus-flex cus-justify-between cus-items-center cus-flex-wrap cus-gap-2">
                <div>
                    <div class="cus-font-bold">${isCustomer ? '👤' : '🏷️'} ${escapeHtml(data.party_name)}</div>
                    <div class="cus-text-sm cus-text-muted">
                        ${isCustomer ? `Khách hàng${data.channel ? ' · kênh ' + escapeHtml(data.channel) : ''}` : 'Kênh — áp dụng cho mọi khách trong kênh'}
                        · đang ẩn <strong>${formatNumber(hiddenCount)}</strong> / ${formatNumber(data.items.length)} sản phẩm
                    </div>
                </div>
                <div class="cus-flex cus-gap-2">
                    ${isCustomer ? `<a class="cus-cn-btn" href="#/dat-hang?c=${encodeURIComponent(data.party)}"><i class="fas fa-eye"></i> Xem form của khách</a>` : ''}
                    <button class="cus-cn-btn" id="cus-ht-reset" type="button" ${data.own_rules ? '' : 'disabled'}><i class="fas fa-rotate-left"></i> Xoá cài đặt riêng (${formatNumber(data.own_rules)})</button>
                </div>
            </div>
            <p class="cus-text-sm cus-text-muted cus-mt-2">
                Gạt tắt = <strong>ẩn</strong> khỏi form đặt hàng, có hiệu lực ngay lần khách mở form kế tiếp (khách cũng không đặt được qua đường khác).
                ${isCustomer ? 'Cài ở đây <strong>đè</strong> cài đặt của kênh.' : 'Từng khách có thể được cài riêng để đè cài đặt này.'}
                Cài theo sản phẩm đè cài theo nhóm sản phẩm.
            </p>
        </div>
        ${Object.values(ITEM_GROUPS).map((tab) => {
            const items = tab.items.map((c) => byCode[c]).filter(Boolean);
            if (!items.length) return '';
            // Nhóm sản phẩm (ERP) của các mã trong tab — thường đúng 1 nhóm = cả tab.
            const groups = [...new Set(items.map((i) => i.item_group).filter(Boolean))];
            return html`<div class="cus-card cus-mt-3">
                <h3 class="cus-font-bold">${tab.icon} ${escapeHtml(tab.label)}</h3>
                ${groups.map((g) => html`<div class="cus-ht-row cus-ht-group">
                    <div class="cus-ht-name"><strong>Cả nhóm: ${escapeHtml(g)}</strong>
                        <span class="cus-text-sm cus-text-muted">${formatNumber(items.filter((i) => i.item_group === g).length)} sản phẩm</span></div>
                    ${switchHtml('Item Group', g, byGroup[g] || { visible: true, source: 'default' })}
                </div>`).join('')}
                ${items.map((i) => html`<div class="cus-ht-row ${i.visible ? '' : 'cus-ht-off'}">
                    <div class="cus-ht-name">${escapeHtml(cleanItemName(i.item_name))}
                        <span class="cus-text-sm cus-text-muted">${escapeHtml(i.item_code)}</span></div>
                    ${switchHtml('Item', i.item_code, i)}
                </div>`).join('')}
            </div>`;
        }).join('')}
    `;

    root.querySelectorAll('.cus-switch').forEach((btn) => btn.addEventListener('click', () => toggle(btn)));
    document.getElementById('cus-ht-reset').addEventListener('click', async (e) => {
        if (!confirm(`Xoá toàn bộ cài đặt riêng của "${data.party_name}"? Sản phẩm sẽ hiển thị theo ${isCustomer ? 'kênh' : 'mặc định (hiện hết)'}.`)) return;
        e.currentTarget.disabled = true;
        try {
            await api.m('visibility.clear_rules', target);
            afterChange('Đã xoá cài đặt riêng');
        } catch (err) {
            showToast(err.message, 'error', 6000);
            e.currentTarget.disabled = false;
        }
    });
}

async function toggle(btn) {
    if (btn.disabled) return;
    const visible = !btn.classList.contains('cus-on');
    btn.disabled = true;
    try {
        await api.m('visibility.set_rule', { ...target, scope_type: btn.dataset.st, scope: btn.dataset.s, visible: visible ? 1 : 0 });
        afterChange(visible ? 'Đã hiện' : 'Đã ẩn');
    } catch (err) {
        showToast(err.message, 'error', 6000);
        btn.disabled = false;
    }
}

// Sau mỗi thay đổi: tải lại bảng (1 thay đổi ở nhóm làm đổi trạng thái nhiều dòng — lấy lại từ
// server thay vì tự suy). Form đặt hàng luôn tải danh mục mới nên khách thấy ngay lần mở kế tiếp.
async function afterChange(message) {
    showToast(message, 'success', 1500);
    const y = window.scrollY;
    await loadSettings();
    window.scrollTo(0, y);
    loadTargets();
}
