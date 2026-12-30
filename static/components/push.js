import { API } from '../api.js';
import { errorMessage } from '../util.js';
import { resolveConflicts } from './conflicts.js';
import { openDialog } from './dialog.js';
import { Toast } from './toast.js';

export function pushToast({ errors, dry }, message) {
  if (dry) Toast.warning('Test mode: nothing written');
  else if (errors.length) Toast.warning(`${message}; ${errors.length} failed: ${errors[0]}`);
  else Toast.success(message);
}

export async function pushEach(btn, groups, push) {
  const label = btn.textContent;
  const results = [];
  const errors = [];
  let dry = false;
  btn.disabled = true;
  btn.classList.add('busy');
  const d = openDialog('<p></p>');
  const msg = d.querySelector('p');
  d.addEventListener('keydown', e => e.preventDefault());
  const warn = e => e.preventDefault();
  window.addEventListener('beforeunload', warn);
  let todo = groups, resolutions = {};
  const changes = [];
  while (todo.length && !dry) {
    const again = [], conflicts = [];
    for (const [i, group] of todo.entries()) {
      btn.textContent = msg.textContent = `Pushing ${i + 1} of ${todo.length}…`;
      try {
        const r = await push(group, resolutions);
        if (r.dry_run) { dry = true; break; }
        results.push(r);
        changes.push(...(r.changes || []));
        errors.push(...r.errors);
        if (r.conflicts?.length) { again.push(group); conflicts.push(...r.conflicts); }
      } catch (e) { errors.push(errorMessage(e)); }
    }
    if (!conflicts.length) break;
    const picked = await resolveConflicts(conflicts, changes.splice(0));
    if (!picked) break;
    resolutions = { ...resolutions, ...picked };
    todo = again;
  }
  if (changes.length) await resolveConflicts([], changes);
  if (results.length) await API.post('/api/sync/shopify').catch(() => {});
  btn.disabled = false;
  btn.classList.remove('busy');
  btn.textContent = label;
  d.close();
  window.removeEventListener('beforeunload', warn);
  return { results, errors, dry };
}