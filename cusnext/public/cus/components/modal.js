import { html } from '../lib/dom.js';

let closeHandler = null;

export function showModal({ title, body, footer = '' }) {
    const root = document.getElementById('cus-modal-mount');
    if (!root) return;
    root.innerHTML = html`
        <div class="cus-modal-content" role="dialog" aria-modal="true">
            <div class="cus-modal-header cus-flex cus-items-center cus-justify-between">
                <h3 class="cus-text-lg cus-font-bold">${title}</h3>
                <button class="cus-icon-btn" id="cus-modal-close" type="button" aria-label="Đóng">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="cus-modal-body cus-mt-3">${body}</div>
            ${footer ? html`<div class="cus-modal-footer cus-mt-4">${footer}</div>` : ''}
        </div>
    `;
    root.classList.add('cus-show');
    document.getElementById('cus-modal-close').onclick = closeModal;
    root.onclick = (e) => { if (e.target === root) closeModal(); };
}

export function setModalCloseHandler(fn) { closeHandler = fn; }

export function closeModal() {
    const root = document.getElementById('cus-modal-mount');
    if (!root) return;
    root.classList.remove('cus-show');
    root.innerHTML = '';
    if (closeHandler) { try { closeHandler(); } catch {} closeHandler = null; }
}
