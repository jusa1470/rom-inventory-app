import { API, setUnauthorizedHandler } from './api.js';
import { DashboardPage } from './pages/dashboard_page.js';
import { MatchesPage } from './pages/matches_page.js';
import { MissingPage } from './pages/missing_page.js';
import { OrdersPage } from './pages/orders_page.js';
import { PricesPage } from './pages/prices_page.js';
import { ProductsPage } from './pages/products_page.js';
import { renderLogin } from './pages/login_page.js';
import { SettingsPage } from './pages/settings_page.js';
import { Modal } from './components/modal.js';
import { openFlags } from './components/flags.js';
import { sleep } from './util.js';

const NAV = [
  { hash: '#dashboard', label: 'Dashboard' },
  { hash: '#products', label: 'Products' },
  { hash: '#matches', label: 'Matches' },
  { hash: '#missing', label: 'Missing' },
  { hash: '#prices', label: 'Prices' },
  { hash: '#orders', label: 'Orders' },
  { hash: '#settings', label: 'Settings' },
];

const PAGES = {
  '#dashboard': DashboardPage,
  '#products': ProductsPage,
  '#matches': MatchesPage,
  '#missing': MissingPage,
  '#prices': PricesPage,
  '#orders': OrdersPage,
  '#settings': SettingsPage,
};

const root = document.getElementById('root');
let currentPage = null;
let pages = {};
const KEEP = new Set(['#products', '#matches', '#missing', '#prices', '#orders']);
const AUTO_SYNC_MS = 30 * 60 * 1000;
const WEBAMI_MS = 24 * 60 * 60 * 1000;
let autoSyncTimer = null;
let autoSyncBusy = false;
let bannerTimer = null;

async function openDup(flag) {
  const [pid, other] = flag.ref.split('|');
  const [p, ex] = await Promise.all([API.get(`/api/products/${pid}`), API.get(`/api/products/${other}`)]);
  history.replaceState(null, '', '#products');
  await navigate('#products');
  const dismiss = () => {
    Modal.close();
    API.post('/api/conflicts/resolve', { kind: flag.kind, ref: flag.ref, choice: 'dismiss' });
  };
  await pages['#products']._handleConflict(p, {}, p.variants, ex,
    { msg: `${flag.detail}. Same product?`, onNo: dismiss, onCancel: Modal.close });
}

async function runJob(url, name) {
  try {
    const { jobs } = await API.get('/api/sync/running');
    let id = (jobs.find(j => j.name === name) || {}).id;
    if (!id) id = (await API.post(url)).job_id;
    while ((await API.get(`/api/sync/status/${id}`)).status === 'running') await sleep(2000);
  } catch (_) {}
}

async function pollBanner() {
  const b = document.getElementById('sync-banner');
  if (!b) return;
  try {
    const { jobs } = await API.get('/api/sync/running');
    b.textContent = jobs.map(j => `${j.name} running…`).join(' · ');
    b.style.display = jobs.length ? 'flex' : 'none';
  } catch (_) {}
  const f = document.getElementById('flag-btn');
  if (f && (pollBanner.n = (pollBanner.n || 0) + 1) % 6 === 1) try {
    const { items } = await API.get('/api/conflicts');
    f.textContent = `Conflicts (${items.length})`;
    f.style.display = items.length ? '' : 'none';
  } catch (_) {}
}

async function autoSync() {
  if (autoSyncBusy) return;
  autoSyncBusy = true;
  await runJob('/api/sync/shopify?full=false', 'Shopify Sync');
  let last = 0;
  try { last = +localStorage.getItem('webamiLastSync') || 0; } catch (_) {}
  if (Date.now() - last >= WEBAMI_MS) {
    await runJob('/api/sync/webami', 'WebAMI Sync');
    try { localStorage.setItem('webamiLastSync', String(Date.now())); } catch (_) {}
  }
  autoSyncBusy = false;
}

function renderShell() {
  root.innerHTML = `
    <div class="app-shell">
      <nav class="navbar">
        <span class="navbar-brand">Record<span>Sync</span></span>
        ${NAV.map(n => `<button class="nav-btn" data-hash="${n.hash}">${n.label}</button>`).join('')}
        <div id="dry-run-banner" class="test-banner" style="display:none">TEST MODE</div>
        <div id="sync-banner" class="test-banner" style="display:none"></div>
        <button class="nav-btn" id="flag-btn" style="display:none"></button>
        <div class="nav-spacer"></div>
        <button class="nav-btn danger" id="nav-logout">Lock</button>
      </nav>
      <main id="page-content"></main>
    </div>`;
  document.getElementById('nav-logout').addEventListener('click', logout);
  document.getElementById('flag-btn').addEventListener('click', () => openFlags(openDup));
  root.querySelectorAll('.nav-btn[data-hash]').forEach(btn =>
    btn.addEventListener('click', () => { location.hash = btn.getAttribute('data-hash'); }));
}

function baseHash(hash) {
  const base = (hash || '#dashboard').split('?')[0];
  return PAGES[base] ? base : '#dashboard';
}

async function navigate(hash) {
  const base = baseHash(hash);
  root.querySelectorAll('.nav-btn[data-hash]').forEach(btn =>
    btn.classList.toggle('active', btn.getAttribute('data-hash') === base));
  const content = document.getElementById('page-content');
  if (!content) return;
  if (currentPage && currentPage.destroy) currentPage.destroy();
  content.innerHTML = '<div class="page muted">Loading…</div>';
  currentPage = pages[base] || new PAGES[base]();
  if (KEEP.has(base)) pages[base] = currentPage;
  await currentPage.render(content);
}

function showLogin() {
  clearInterval(autoSyncTimer);
  clearInterval(bannerTimer);
  window.onhashchange = null;
  if (currentPage && currentPage.destroy) currentPage.destroy();
  currentPage = null;
  pages = {};
  renderLogin(root, start);
}

async function logout() {
  await API.post('/api/logout').catch(() => {});
  location.hash = '';
  showLogin();
}

async function start() {
  renderShell();
  autoSync();
  clearInterval(autoSyncTimer);
  autoSyncTimer = setInterval(autoSync, AUTO_SYNC_MS);
  clearInterval(bannerTimer);
  bannerTimer = setInterval(pollBanner, 5000);
  window.onhashchange = () => navigate(location.hash);
  navigate(location.hash);
  API.get('/api/settings')
    .then(s => {
      const banner = document.getElementById('dry-run-banner');
      if (banner) banner.style.display = s.dry_run ? 'flex' : 'none';
    })
    .catch(() => {});
}

async function init() {
  setUnauthorizedHandler(showLogin);
  try {
    await API.get('/api/me');
    start();
  } catch (_) {
    showLogin();
  }
}

init();