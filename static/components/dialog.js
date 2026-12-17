import { holdClicked } from '../api.js';
import { esc } from '../util.js';

export function openDialog(html, { width, onClose } = {}) {
  const d = document.createElement('dialog');
  d.className = 'dialog';
  if (width) d.style.width = width;
  d.innerHTML = html;
  d.addEventListener('keydown', e => e.stopPropagation());
  d.addEventListener('close', () => {
    onClose?.(d);
    d.remove();
  });
  document.body.appendChild(d);
  d.showModal();
  return d;
}

function show(message, { value, ok = 'Confirm', danger = false } = {}) {
  const restore = holdClicked();
  const input = value !== undefined;
  return new Promise(resolve => {
    openDialog(`
      <form method="dialog">
        <p>${esc(message)}</p>
        ${input ? `<input class="input" value="${esc(value)}">` : ''}
        <div class="dialog-actions">
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" value="ok">${esc(ok)}</button>
          <button class="btn btn-ghost" value="" ${danger ? 'autofocus' : ''}>Cancel</button>
        </div>
      </form>`, {
      onClose: d => {
        const yes = d.returnValue === 'ok';
        restore();
        resolve(input ? (yes ? d.querySelector('input').value : null) : yes);
      },
    });
  });
}

export const Dialog = {
  confirm: (message, opts) => show(message, opts),
  prompt: (message, value = '') => show(message, { value, ok: 'OK' }),
};