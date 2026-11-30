import { html } from '../lib/dom.js';
import { escapeHtml } from '../lib/format.js';

export function emptyState({ icon = '📭', title = 'Không có dữ liệu', message = '' } = {}) {
    return html`
        <div class="cus-empty">
            <div class="cus-empty-icon">${icon}</div>
            <div class="cus-empty-title">${escapeHtml(title)}</div>
            ${message ? html`<div class="cus-text-sm">${escapeHtml(message)}</div>` : ''}
        </div>
    `;
}
