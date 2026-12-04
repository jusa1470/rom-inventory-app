import { holdClicked } from '../api.js';
import { esc } from '../util.js';

function show(message, { value, ok = 'Confirm', danger = false } = {}) {
  const restore = holdClicked();
  const input = value !== undefined;
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'dialog';
    d.innerHTML = `
      <form method="dialog">
        <p>${esc(message)}</p>
        ${input ? `<input class="input" value="${esc(value)}">` : ''}
        <div class="dialog-actions">
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" value="ok">${esc(ok)}</button>
          <button class="btn btn-ghost" value="" ${danger ? 'autofocus' : ''}>Cancel</button>
        </div>
      </form>`;
    d.addEventListener('keydown', e => e.stopPropagation());
    d.addEventListener('close', () => {
      const yes = d.returnValue === 'ok';
      const result = input ? (yes ? d.querySelector('input').value : null) : yes;
      d.remove();
      restore();
      resolve(result);
    });
    document.body.appendChild(d);
    d.showModal();
  });
}

export const Dialog = {
  confirm: (message, opts) => show(message, opts),
  prompt: (message, value = '') => show(message, { value, ok: 'OK' }),
};