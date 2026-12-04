import { API } from '../api.js';
import { errorMessage } from '../util.js';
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
  for (const [i, group] of groups.entries()) {
    btn.textContent = `Pushing ${i + 1} of ${groups.length}…`;
    try {
      const r = await push(group);
      if (r.dry_run) { dry = true; break; }
      results.push(r);
      errors.push(...r.errors);
    } catch (e) { errors.push(errorMessage(e)); }
  }
  if (results.length) await API.post('/api/sync/shopify').catch(() => {});
  btn.disabled = false;
  btn.classList.remove('busy');
  btn.textContent = label;
  return { results, errors, dry };
}