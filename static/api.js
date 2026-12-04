let onUnauthorized = null;

export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

const AUTH_PATHS = new Set(['/api/login', '/api/me']);

let clicked = null;
function setClicked(btn) {
  clicked = btn;
  setTimeout(() => { clicked = null; });
}
document.addEventListener('click', e => {
  if (e.target instanceof Element) {
      setClicked(e.target.closest('button'));
  }
}, true);

export function holdClicked() {
  const btn = clicked;
  return () => setClicked(btn);
}

function track(promise) {
  const btn = clicked;
  if (!btn || btn.querySelector('.spinner')) return promise;
  btn.pending = (btn.pending || 0) + 1;
  btn.classList.add('loading');
  return promise.finally(() => {
    if (!--btn.pending) btn.classList.remove('loading');
  });
}

function errorMessage(data, resp) {
  const detail = data && data.detail;
  if (Array.isArray(detail)) {
    return detail
      .map(e => `${(e.loc || []).filter(p => p !== 'body').join('.')}: ${e.msg}`)
      .join('; ');
  }
  return detail || `HTTP ${resp.status}`;
}

async function request(method, path, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const resp = await fetch(path, opts);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status === 401 && onUnauthorized && !AUTH_PATHS.has(path)) onUnauthorized();
    throw Object.assign(new Error(errorMessage(data, resp)), { status: resp.status });
  }
  return data;
}

export const API = {
  get: path => track(request('GET', path)),
  post: (path, body) => track(request('POST', path, body)),
  put: (path, body) => track(request('PUT', path, body)),
  delete: path => track(request('DELETE', path)),
};

function report(msg) {
  import('./components/toast.js').then(({ Toast }) => Toast.error(msg));
}

window.addEventListener('unhandledrejection', e => {
  const err = e.reason;
  if (err && err.status) return; // API errors are toasted by their callers
  report(`Unexpected error: ${(err && err.message) || err}`);
});

window.addEventListener('error', e => report(`Unexpected error: ${e.message}`));