import { Dialog } from './dialog.js';

let overlay = null;
let box;
let titleEl;
let bodyEl;
let footerEl;
let dirty = false;

async function dismiss() {
  if (!overlay.isConnected) return;
  if (!dirty || await Dialog.confirm('Discard changes?', { ok: 'Discard', danger: true })) close();
}

function init() {
  overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  box = document.createElement('div');
  box.className = 'modal-box';
  titleEl = document.createElement('h2');
  bodyEl = document.createElement('div');
  footerEl = document.createElement('div');
  footerEl.className = 'modal-footer';
  box.append(titleEl, bodyEl, footerEl);
  overlay.appendChild(box);
  bodyEl.addEventListener('input', () => { dirty = true; });
  overlay.addEventListener('click', e => { if (e.target === overlay) dismiss(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    dismiss();
  });
}

function open({ title = '', body, buttons = [], width = '520px' }) {
  if (!overlay) init();
  dirty = false;
  box.style.width = width;
  titleEl.textContent = title;
  bodyEl.replaceChildren();
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else bodyEl.appendChild(body);
  footerEl.replaceChildren();
  buttons.forEach(({ label, cls = 'btn-ghost', onClick }) => {
    const btn = document.createElement('button');
    btn.className = `btn ${cls}`;
    btn.textContent = label;
    btn.addEventListener('click', () => { if (onClick) onClick(btn); });
    footerEl.appendChild(btn);
  });
  document.body.appendChild(overlay);
}

function close() {
  if (overlay) overlay.remove();
}

export const Modal = { open, close };