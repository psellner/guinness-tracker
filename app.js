import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import * as CFG from './config.js';
const { SUPABASE_URL, SUPABASE_ANON_KEY, GROUP_NAME, PINT_LITERS } = CFG;

/* ============================================================
   Einstellungen
   ============================================================ */
const BUCKET = 'photos';
const ROLLOVER_H = 6;           // Ein Abend zählt bis 6 Uhr früh
const ATTACH_WINDOW_MIN = 60;   // So lange kann man ein Foto ans letzte Guinness hängen
const FEED_PAGE = 8;
const COLORS = ['#caa553', '#e06a52', '#5fb3a6', '#9a85e0', '#e48fb4', '#6fa8e4', '#9cc56c', '#e3a15a'];
const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const MONTHS_LONG = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const LITERS = Number(PINT_LITERS) || 0.5;
const DEFAULT_PRICE = Number.isFinite(Number(CFG.DEFAULT_PRICE)) ? Number(CFG.DEFAULT_PRICE) : 5.9;
const GROUP = GROUP_NAME || 'Guinness Crew';

const configured =
  /^https:\/\//.test(SUPABASE_URL || '') && !String(SUPABASE_URL).includes('DEIN-PROJEKT') &&
  !!SUPABASE_ANON_KEY && !String(SUPABASE_ANON_KEY).startsWith('DEIN-');

const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const state = {
  session: null,
  me: null,
  profiles: new Map(),
  statsYear: new Date().getFullYear(),
  installPrompt: null,
};

const $view = document.getElementById('view');
const $tabbar = document.getElementById('tabbar');
const $toast = document.getElementById('toast');
const $modalRoot = document.getElementById('modal-root');

/* ============================================================
   Helfer
   ============================================================ */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#caa553');
const pintSvg = (cls = '') => `<svg class="pint ${cls}" viewBox="0 0 64 96" aria-hidden="true"><use href="#pint-glass"/></svg>`;
const fmtNum = (n, d = 0) => Number(n).toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtEur = (n, d = 2) => Number(n || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR', minimumFractionDigits: d, maximumFractionDigits: d });
const fmtEurShort = (n) => fmtEur(n, Math.abs(n) >= 1000 ? 0 : 2);
const sumPrice = (rows) => rows.reduce((a, r) => a + (Number(r.price) || 0), 0);
function parsePrice(v) {
  const str = String(v ?? '').trim().replace(/\s|€/g, '').replace(',', '.');
  if (!str) return null;
  const n = Number(str);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : null;
}
const priceInput = (n) => Number(n).toFixed(2).replace('.', ',');
// Persönlicher Standardpreis (pro Gerät gemerkt)
function myPrice() {
  try { const v = parsePrice(localStorage.getItem('price')); return v ?? DEFAULT_PRICE; } catch { return DEFAULT_PRICE; }
}
function setMyPrice(n) { try { localStorage.setItem('price', String(n)); } catch { /* egal */ } }

const ICON = {
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V4.8c0-.4.4-.8.8-.8h4.4c.4 0 .8.4.8.8V7M6.5 7l.8 12.2c.1.9.8 1.8 1.8 1.8h5.8c1 0 1.7-.9 1.8-1.8L17.5 7"/></svg>',
  camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M4 8.5c0-1.1.9-2 2-2h1.8l1.4-2h5.6l1.4 2H18c1.1 0 2 .9 2 2V18c0 1.1-.9 2-2 2H6c-1.1 0-2-.9-2-2Z"/><circle cx="12" cy="13" r="3.6"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3.5M8 7.5l4-4 4 4"/><path d="M7 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};

// Ein "Abend" geht bis ROLLOVER_H Uhr früh
const shifted = (ts) => new Date(new Date(ts).getTime() - ROLLOVER_H * 3600e3);
const dayKey = (ts) => { const d = shifted(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
function nightStart(now = new Date()) { const d = shifted(now); d.setHours(ROLLOVER_H, 0, 0, 0); return d; }
function weekStart(now = new Date()) { const d = nightStart(now); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; }
const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

const rtf = new Intl.RelativeTimeFormat('de', { numeric: 'auto' });
function ago(ts) {
  const s = (Date.now() - new Date(ts).getTime()) / 1000;
  if (s < 60) return 'gerade eben';
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  if (s < 7 * 86400) return rtf.format(-Math.round(s / 86400), 'day');
  const d = new Date(ts);
  return d.toLocaleDateString('de-AT', { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
const fmtDateTime = (ts) => new Date(ts).toLocaleString('de-AT', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtDay = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('de-AT', { weekday: 'short', day: 'numeric', month: 'long' }); };

let toastTimer;
function toast(msg, opts = {}) {
  clearTimeout(toastTimer);
  $toast.className = `toast show ${opts.kind || ''}`;
  $toast.innerHTML = `<span>${esc(msg)}</span>${opts.action ? `<button>${esc(opts.action.label)}</button>` : ''}`;
  if (opts.action) $toast.querySelector('button').onclick = () => { hideToast(); opts.action.fn(); };
  toastTimer = setTimeout(hideToast, opts.action ? 6000 : 2800);
}
const hideToast = () => $toast.classList.remove('show');

function errMsg(e) {
  const m = e?.message || String(e);
  if (e?.code === '23505' || /duplicate key/i.test(m)) return 'Der Name ist schon vergeben.';
  if (/Invalid login/i.test(m)) return 'E-Mail oder Passwort falsch.';
  if (/Email not confirmed/i.test(m)) return 'Bitte zuerst die E-Mail bestätigen.';
  if (/already registered/i.test(m)) return 'Diese E-Mail hat schon ein Konto – bitte anmelden.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Keine Verbindung – nochmal probieren.';
  if (/row-level security/i.test(m)) return 'Keine Berechtigung.';
  return m;
}
function fail(e) { console.error(e); toast(errMsg(e), { kind: 'error' }); }

function openModal(html, { onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  $modalRoot.append(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    wrap.classList.remove('open');
    setTimeout(() => { wrap.remove(); onClose?.(); }, 220);
  };
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  return { el: wrap.querySelector('.modal'), close };
}

/* ============================================================
   Daten
   ============================================================ */
async function fetchAll(build, page = 1000) {
  const out = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await build().range(from, from + page - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < page) return out;
  }
}

async function loadMe() {
  const { data, error } = await sb.from('profiles').select('*').eq('id', state.session.user.id).maybeSingle();
  if (error) throw error;
  state.me = data;
  if (data) await loadProfiles();
}

async function loadProfiles() {
  const { data, error } = await sb.from('profiles').select('id, username, color, created_at').order('username');
  if (error) throw error;
  state.profiles = new Map(data.map((p) => [p.id, p]));
}

const prof = (id) => state.profiles.get(id) || { id, username: 'Ehemalig', color: '#6b625a' };
const avatar = (p, size = '') => `<span class="avatar ${size}" style="--c:${safeColor(p.color)}">${esc((p.username || '?').trim().charAt(0).toUpperCase())}</span>`;
const photoUrl = (path) => sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

async function addPint(fields = {}) {
  const { data, error } = await sb.from('pints').insert({ user_id: state.me.id, ...fields }).select().single();
  if (error) throw error;
  return data;
}

async function deletePint(p) {
  const { error } = await sb.from('pints').delete().eq('id', p.id);
  if (error) throw error;
  if (p.photo_path) await sb.storage.from(BUCKET).remove([p.photo_path]);
}

async function compressImage(file, maxSide = 1600, quality = 0.82) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    return await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Bild konnte nicht verarbeitet werden.'))), 'image/jpeg', quality));
  } catch (e) {
    throw new Error('Dieses Bildformat kann der Browser nicht lesen. Bitte als JPG/PNG probieren.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function uploadPhoto(blob) {
  const path = `${state.me.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
  if (error) throw error;
  return path;
}

function pickPhoto(cb) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => input.files?.[0] && cb(input.files[0]);
  input.click();
}

function openComposer(file, { pint } = {}) {
  const preview = URL.createObjectURL(file);
  const attach = !!pint;
  const m = openModal(`
    <h2>${attach ? 'Foto zum Guinness' : 'Foto posten'}</h2>
    <img class="composer-img" src="${preview}" alt="Vorschau">
    <div class="stack">
      <label>Bildtext <input name="caption" maxlength="280" placeholder="Wo, mit wem, wie war's?"></label>
      ${attach ? '' : `<div class="row two">
        <label>Wann? <input type="datetime-local" name="when" value="${toLocalInput(new Date())}" max="${toLocalInput(new Date())}"></label>
        <label>Preis (€) <input name="price" inputmode="decimal" value="${priceInput(myPrice())}"></label>
      </div>`}
      <p class="muted small">${attach ? 'Wird an dein letztes Guinness gehängt – zählt nicht doppelt.' : 'Zählt automatisch als +1 Guinness.'}</p>
      <div class="row">
        <button class="btn ghost" data-close>Abbrechen</button>
        <button class="btn primary" id="post">Posten</button>
      </div>
    </div>`, { onClose: () => URL.revokeObjectURL(preview) });

  const btn = m.el.querySelector('#post');
  btn.onclick = async () => {
    btn.disabled = true;
    btn.textContent = 'Lädt hoch …';
    let path;
    try {
      const caption = m.el.querySelector('[name=caption]').value.trim() || null;
      const blob = await compressImage(file);
      path = await uploadPhoto(blob);
      if (attach) {
        const { error } = await sb.from('pints').update({ photo_path: path, caption }).eq('id', pint.id);
        if (error) throw error;
      } else {
        const price = parsePrice(m.el.querySelector('[name=price]').value);
        if (price === null) throw new Error('Preis prüfen (z. B. 5,90)');
        const whenVal = m.el.querySelector('[name=when]').value;
        let when = whenVal ? new Date(whenVal) : new Date();
        if (when > new Date()) when = new Date();
        await addPint({ photo_path: path, caption, drunk_at: when.toISOString(), price });
      }
      m.close();
      toast(attach ? 'Foto hinzugefügt 📸' : 'Gepostet – +1 Guinness 🍺');
      navigator.vibrate?.(25);
      rerender();
    } catch (e) {
      if (path) sb.storage.from(BUCKET).remove([path]);
      fail(e);
      btn.disabled = false;
      btn.textContent = 'Posten';
    }
  };
}

function openPriceEditor({ title, note = '', value, onSave }) {
  const presets = [...new Set([DEFAULT_PRICE, 5.5, 6.5, 7].map((n) => Math.round(n * 100) / 100))].sort((a, b) => a - b);
  const m = openModal(`
    <h2>${esc(title)}</h2>
    <form class="stack" id="price-form">
      <label>Preis in € <input name="price" inputmode="decimal" autocomplete="off" value="${priceInput(value)}"></label>
      <div class="presets">${presets.map((n) => `<button type="button" class="preset" data-v="${n}">${fmtEur(n)}${n === DEFAULT_PRICE ? ' · Standard' : ''}</button>`).join('')}</div>
      ${note ? `<p class="muted small">${esc(note)}</p>` : ''}
      <div class="row">
        <button type="button" class="btn ghost" data-close>Abbrechen</button>
        <button class="btn primary">Speichern</button>
      </div>
    </form>`);
  const form = m.el.querySelector('#price-form');
  const input = form.price;
  setTimeout(() => { input.focus(); input.select(); }, 250);
  form.querySelectorAll('.preset').forEach((b) => { b.onclick = () => { input.value = priceInput(Number(b.dataset.v)); }; });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const v = parsePrice(input.value);
    if (v === null) return toast('Preis prüfen (z. B. 5,90)', { kind: 'error' });
    try { await onSave(v); m.close(); } catch (err) { fail(err); }
  };
}

/* ============================================================
   Router
   ============================================================ */
const routes = { track: viewTrack, feed: viewFeed, stats: viewStats, me: viewMe };
let routeToken = 0;

function currentRoute() {
  const name = location.hash.replace(/^#\/?/, '').split(/[?&]/)[0];
  return routes[name] ? name : 'track';
}

function showChrome(on) {
  $tabbar.hidden = !on;
  document.body.classList.toggle('authed', on);
}

async function route({ quiet = false } = {}) {
  const token = ++routeToken;
  const alive = () => token === routeToken;
  if (!configured) { showChrome(false); return viewSetup(); }
  if (!state.session) { showChrome(false); return viewAuth(); }
  if (!state.me) { showChrome(false); return viewJoin(); }

  const name = currentRoute();
  showChrome(true);
  $tabbar.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.tab === name));
  if (!quiet) {
    $view.innerHTML = `<div class="loading">${pintSvg('spin')}</div>`;
    window.scrollTo(0, 0);
  }
  try {
    await routes[name](alive);
  } catch (e) {
    if (!alive()) return;
    console.error(e);
    $view.innerHTML = `<div class="card error-card"><h3>Da ist was schiefgelaufen</h3><p class="muted">${esc(errMsg(e))}</p><button class="btn" id="retry">Nochmal</button></div>`;
    document.getElementById('retry').onclick = () => route();
  }
}
const rerender = () => route({ quiet: true });

/* ============================================================
   Ansicht: Einrichtung fehlt
   ============================================================ */
function viewSetup() {
  $view.innerHTML = `
    <section class="auth">
      <div class="brand">${pintSvg('big')}<h1>Sláinte</h1><p class="muted">Fast fertig</p></div>
      <div class="card stack">
        <p>Die App ist noch nicht mit Supabase verbunden.</p>
        <p class="muted small">Trage in <code>config.js</code> deine <b>SUPABASE_URL</b> und den <b>anon/publishable Key</b> ein. Die Schritte stehen in der README.</p>
      </div>
    </section>`;
}

/* ============================================================
   Ansicht: Login / Registrierung
   ============================================================ */
function viewAuth() {
  $view.innerHTML = `
    <section class="auth">
      <div class="brand">${pintSvg('big')}<h1>Sláinte</h1><p class="muted">Guinness-Tracker · ${esc(GROUP)}</p></div>
      <form id="auth-form" class="card stack" novalidate>
        <label>E-Mail <input type="email" name="email" autocomplete="email" inputmode="email" required></label>
        <label>Passwort <input type="password" name="password" autocomplete="current-password" minlength="6" required></label>
        <p class="form-msg" id="auth-msg" hidden></p>
        <button class="btn primary" value="login">Anmelden</button>
        <button class="btn ghost" value="signup">Neues Konto erstellen</button>
        <button type="button" class="link" id="forgot">Passwort vergessen?</button>
      </form>
    </section>`;

  const form = document.getElementById('auth-form');
  const msg = document.getElementById('auth-msg');
  const say = (t, kind = '') => { msg.hidden = false; msg.className = `form-msg ${kind}`; msg.textContent = t; };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const mode = e.submitter?.value || 'login';
    const email = form.email.value.trim();
    const password = form.password.value;
    if (!email || password.length < 6) return say('E-Mail und Passwort (mind. 6 Zeichen) eingeben.', 'error');
    const buttons = form.querySelectorAll('button');
    buttons.forEach((b) => (b.disabled = true));
    try {
      if (mode === 'signup') {
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
        if (error) throw error;
        if (!data.session) say('Fast geschafft: Bitte den Link in der Bestätigungs-Mail antippen, dann hier anmelden.', 'ok');
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (err) {
      say(errMsg(err), 'error');
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  });

  document.getElementById('forgot').onclick = async () => {
    const email = form.email.value.trim();
    if (!email) return say('Gib oben zuerst deine E-Mail ein.', 'error');
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) return say(errMsg(error), 'error');
    say('Wenn es ein Konto gibt, ist ein Link zum Zurücksetzen unterwegs.', 'ok');
  };
}

function openPasswordReset() {
  const m = openModal(`
    <h2>Neues Passwort</h2>
    <form class="stack" id="pw-form">
      <label>Neues Passwort <input type="password" name="pw" minlength="6" autocomplete="new-password" required></label>
      <button class="btn primary">Speichern</button>
    </form>`);
  m.el.querySelector('#pw-form').onsubmit = async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: e.target.pw.value });
    if (error) return fail(error);
    m.close();
    toast('Passwort geändert');
  };
}

/* ============================================================
   Ansicht: Gruppe beitreten
   ============================================================ */
function colorPicker(selected) {
  return `<div class="swatches">${COLORS.map((c) => `
    <label class="swatch" style="--c:${c}"><input type="radio" name="color" value="${c}" ${c === selected ? 'checked' : ''}><span></span></label>`).join('')}</div>`;
}

function viewJoin() {
  const suggestion = (state.session.user.email || '').split('@')[0].slice(0, 24);
  $view.innerHTML = `
    <section class="auth">
      <div class="brand">${pintSvg('big')}<h1>Willkommen</h1><p class="muted">Tritt der ${esc(GROUP)} bei</p></div>
      <form id="join-form" class="card stack">
        <label>Dein Name in der Runde <input name="username" maxlength="24" minlength="2" required value="${esc(suggestion)}"></label>
        <label>Gruppen-Code <input name="code" autocomplete="off" autocapitalize="characters" required placeholder="vom Gruppen-Admin"></label>
        <div><span class="field-label">Deine Farbe</span>${colorPicker(COLORS[Math.floor(Math.random() * COLORS.length)])}</div>
        <p class="form-msg error" id="join-msg" hidden></p>
        <button class="btn primary">Beitreten</button>
        <button type="button" class="link" id="logout">Abmelden</button>
      </form>
    </section>`;

  const form = document.getElementById('join-form');
  const msg = document.getElementById('join-msg');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('.btn.primary');
    btn.disabled = true;
    msg.hidden = true;
    try {
      const { data, error } = await sb.rpc('join_group', {
        p_code: form.code.value.trim(),
        p_username: form.username.value.trim(),
        p_color: form.color.value,
      });
      if (error) throw error;
      state.me = data;
      await loadProfiles();
      location.hash = '#/track';
      route();
      toast(`Willkommen, ${data.username}! 🍺`);
    } catch (err) {
      msg.hidden = false;
      msg.textContent = errMsg(err);
      btn.disabled = false;
    }
  };
  document.getElementById('logout').onclick = () => sb.auth.signOut();
}

/* ============================================================
   Ansicht: Zapfen (Tracken)
   ============================================================ */
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function installDismissed() { try { return localStorage.getItem('install-dismissed') === '1'; } catch { return false; } }
function dismissInstall() { try { localStorage.setItem('install-dismissed', '1'); } catch { /* egal */ } }

function installCard() {
  if (isStandalone() || installDismissed()) return '';
  let body;
  if (state.installPrompt) {
    body = `<p class="muted small">Leg dir Sláinte als App auf den Startbildschirm.</p><button class="btn primary sm" id="install-btn">Installieren</button>`;
  } else if (isIOS()) {
    body = `<p class="muted small">In Safari unten auf <span class="kbd">${ICON.share} Teilen</span> tippen, dann <b>„Zum Home-Bildschirm“</b>.</p>`;
  } else {
    body = `<p class="muted small">Im Browser-Menü <b>⋮</b> → <b>„Zum Startbildschirm hinzufügen“</b> bzw. <b>„App installieren“</b>.</p>`;
  }
  return `<section class="card install" id="install">
    <button class="icon-btn close" id="install-x" aria-label="Ausblenden">${ICON.close}</button>
    <h3>Als App aufs Handy</h3>${body}</section>`;
}

async function viewTrack(alive) {
  const me = state.me;
  const now = new Date();
  const year = now.getFullYear();
  const [yr, wk, tonight, recent] = await Promise.all([
    fetchAll(() => sb.from('pints').select('price').eq('user_id', me.id).gte('drunk_at', new Date(year, 0, 1).toISOString()).order('id'))
      .then((data) => ({ data, error: null }), (error) => ({ error })),
    sb.from('pints').select('id', { count: 'exact', head: true }).eq('user_id', me.id).gte('drunk_at', weekStart(now).toISOString()),
    sb.from('pints').select('user_id, price').gte('drunk_at', nightStart(now).toISOString()),
    sb.from('pints').select('id, drunk_at, created_at, photo_path, caption, price').eq('user_id', me.id)
      .order('drunk_at', { ascending: false }).order('id', { ascending: false }).limit(6),
  ]);
  for (const r of [yr, wk, tonight, recent]) if (r.error) throw r.error;
  if (!alive()) return;

  const round = new Map();
  for (const r of tonight.data) round.set(r.user_id, (round.get(r.user_id) || 0) + 1);
  const mine = round.get(me.id) || 0;
  const mineSpent = sumPrice(tonight.data.filter((r) => r.user_id === me.id));
  const yearCount = yr.data.length;
  const yearSpent = sumPrice(yr.data);
  const price = myPrice();
  const roundList = [...round.entries()].sort((a, b) => b[1] - a[1]);
  const last = recent.data[0];
  const canAttach = last && !last.photo_path && Date.now() - new Date(last.created_at).getTime() < ATTACH_WINDOW_MIN * 60e3;
  const hour = now.getHours();
  const greet = hour < 5 ? 'Noch wach' : hour < 11 ? 'Guten Morgen' : hour < 17 ? 'Servus' : 'Guten Abend';

  $view.innerHTML = `
    <section class="track">
      <p class="eyebrow">${esc(GROUP)}</p>
      <h1 class="hello">${greet}, ${esc(me.username)}</h1>

      <div class="tally">
        <div><b>${mine}</b><span>Heute</span></div>
        <div><b>${wk.count ?? 0}</b><span>Woche</span></div>
        <div><b>${yearCount}</b><span>${year}</span></div>
      </div>
      <p class="spent"><span>Heute <b>${fmtEur(mineSpent)}</b></span><span>${year} <b>${fmtEurShort(yearSpent)}</b></span></p>

      <button class="pour" id="pour" aria-label="Ein Guinness eintragen">
        ${pintSvg()}
        <span class="pour-label">+1 Guinness</span>
      </button>
      <button class="price-chip" id="price">${fmtEur(price)} pro Guinness <span aria-hidden="true">✎</span></button>
      <p class="hint">Ein Abend zählt bis ${ROLLOVER_H} Uhr früh.</p>

      ${canAttach ? `
        <button class="card attach" id="attach">
          <span class="attach-icon">${ICON.camera}</span>
          <span><b>Foto zum letzten Guinness</b><small>zählt nicht doppelt</small></span>
        </button>` : ''}

      ${installCard()}

      <section class="card">
        <h3>Heute in der Runde <span class="muted">${tonight.data.length || ''}</span></h3>
        ${roundList.length ? `<ul class="people">${roundList.map(([uid, c]) => {
          const p = prof(uid);
          return `<li class="${uid === me.id ? 'me' : ''}">${avatar(p)}<span class="name">${esc(p.username)}</span>
            <span class="minis">${pintSvg().repeat(Math.min(c, 8))}${c > 8 ? '<em>+</em>' : ''}</span><b>${c}</b></li>`;
        }).join('')}</ul>` : '<p class="muted">Noch keiner. Mach den Anfang.</p>'}
      </section>

      <section class="card">
        <h3>Deine letzten</h3>
        ${recent.data.length ? `<ul class="list">${recent.data.map((p) => `
          <li><span>${fmtDateTime(p.drunk_at)}</span>${p.photo_path ? '<span class="tag">Foto</span>' : ''}<span class="price">${fmtEur(p.price)}</span>
            <button class="icon-btn" data-del="${p.id}" aria-label="Löschen">${ICON.trash}</button></li>`).join('')}</ul>`
          : '<p class="muted">Noch nichts eingetragen.</p>'}
        <details class="backfill">
          <summary>Guinness nachtragen</summary>
          <form id="backfill" class="row">
            <input type="datetime-local" name="when" required max="${toLocalInput(now)}" value="${toLocalInput(new Date(now.getTime() - 3600e3))}">
            <button class="btn sm">Eintragen</button>
          </form>
        </details>
      </section>
    </section>`;

  const pour = document.getElementById('pour');
  pour.onclick = async () => {
    pour.disabled = true;
    navigator.vibrate?.(30);
    pour.classList.remove('pop'); void pour.offsetWidth; pour.classList.add('pop');
    try {
      const p = await addPint({ price });
      toast(`Sláinte! Nr. ${mine + 1} heute · ${fmtEur(price)} 🍺`, {
        action: { label: 'Rückgängig', fn: async () => { try { await deletePint(p); toast('Rückgängig gemacht'); rerender(); } catch (e) { fail(e); } } },
      });
      await rerender();
    } catch (e) {
      fail(e);
      pour.disabled = false;
    }
  };

  document.getElementById('attach')?.addEventListener('click', () => pickPhoto((f) => openComposer(f, { pint: last })));

  document.getElementById('install-x')?.addEventListener('click', () => { dismissInstall(); document.getElementById('install').remove(); });
  document.getElementById('install-btn')?.addEventListener('click', async () => {
    const prompt = state.installPrompt;
    if (!prompt) return;
    state.installPrompt = null;
    prompt.prompt();
    await prompt.userChoice.catch(() => null);
    document.getElementById('install')?.remove();
  });

  $view.querySelectorAll('[data-del]').forEach((btn) => {
    btn.onclick = async () => {
      const p = recent.data.find((x) => String(x.id) === btn.dataset.del);
      if (!p || !confirm(`Guinness vom ${fmtDateTime(p.drunk_at)} löschen?${p.photo_path ? ' Das Foto wird mitgelöscht.' : ''}`)) return;
      try { await deletePint(p); toast('Gelöscht'); rerender(); } catch (e) { fail(e); }
    };
  });

  document.getElementById('backfill').onsubmit = async (e) => {
    e.preventDefault();
    const when = new Date(e.target.when.value);
    if (isNaN(when) || when > new Date()) return toast('Zeitpunkt prüfen', { kind: 'error' });
    try { await addPint({ drunk_at: when.toISOString(), price }); toast(`Nachgetragen: ${fmtDateTime(when)} · ${fmtEur(price)}`); rerender(); } catch (err) { fail(err); }
  };

  document.getElementById('price').onclick = () => openPriceEditor({
    title: 'Preis pro Guinness',
    note: 'Gilt ab jetzt für deine neuen Guinness (auf diesem Gerät). Einzelne Einträge änderst du unter „Ich“.',
    value: price,
    onSave: (v) => { setMyPrice(v); toast(`Neuer Preis: ${fmtEur(v)}`); rerender(); },
  });
}

/* ============================================================
   Ansicht: Feed
   ============================================================ */
function postHtml(p) {
  const u = prof(p.user_id);
  const mine = p.user_id === state.me.id;
  return `
    <article class="post" data-id="${p.id}">
      <header>
        ${avatar(u)}
        <div class="who"><b>${esc(u.username)}</b><time datetime="${esc(p.drunk_at)}" title="${esc(fmtDateTime(p.drunk_at))}">${esc(ago(p.drunk_at))}</time></div>
        ${mine ? `<button class="icon-btn" data-act="del" aria-label="Beitrag löschen">${ICON.trash}</button>` : ''}
      </header>
      <div class="photo" data-act="photo">
        <img src="${esc(photoUrl(p.photo_path))}" loading="lazy" decoding="async" alt="Guinness von ${esc(u.username)}">
        <span class="burst">🍻</span>
      </div>
      <footer>
        ${cheerBtn(p)}
        ${p.caption ? `<p class="caption"><b>${esc(u.username)}</b> ${esc(p.caption)}</p>` : ''}
      </footer>
    </article>`;
}

function cheerBtn(p) {
  const on = p.cheers.includes(state.me.id);
  const names = p.cheers.map((id) => prof(id).username).join(', ');
  return `<button class="cheer ${on ? 'on' : ''}" data-act="cheer" title="${esc(names)}" aria-pressed="${on}">🍻 <span>Sláinte</span>${p.cheers.length ? `<b>${p.cheers.length}</b>` : ''}</button>`;
}

async function viewFeed(alive) {
  $view.innerHTML = `
    <section class="feed">
      <h1 class="page-title">Feed</h1>
      <button class="card upload" id="upload">
        <span class="attach-icon">${ICON.camera}</span>
        <span><b>Foto posten</b><small>zählt automatisch als +1 Guinness</small></span>
      </button>
      <div id="posts"></div>
      <button class="btn ghost" id="more" hidden>Mehr laden</button>
    </section>`;

  const $posts = document.getElementById('posts');
  const $more = document.getElementById('more');
  const byId = new Map();
  let offset = 0;

  async function load() {
    $more.disabled = true;
    const { data, error } = await sb.from('pints').select('id, user_id, drunk_at, photo_path, caption')
      .not('photo_path', 'is', null)
      .order('drunk_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + FEED_PAGE - 1);
    if (error) throw error;
    let cheers = [];
    if (data.length) {
      const r = await sb.from('cheers').select('pint_id, user_id').in('pint_id', data.map((p) => p.id));
      if (r.error) throw r.error;
      cheers = r.data;
    }
    if (!alive()) return;
    if (!offset && !data.length) {
      $posts.innerHTML = `<div class="empty">${pintSvg('big')}<p>Noch keine Fotos.<br>Das erste Guinness-Foto gehört dir.</p></div>`;
    }
    for (const p of data) {
      p.cheers = cheers.filter((c) => c.pint_id === p.id).map((c) => c.user_id);
      byId.set(p.id, p);
      $posts.insertAdjacentHTML('beforeend', postHtml(p));
    }
    offset += data.length;
    $more.hidden = data.length < FEED_PAGE;
    $more.disabled = false;
  }

  await load();
  $more.onclick = () => load().catch(fail);
  document.getElementById('upload').onclick = () => pickPhoto((f) => openComposer(f));

  async function toggleCheer(p, el, force) {
    const on = p.cheers.includes(state.me.id);
    if (force && on) return;
    // optimistisch aktualisieren
    p.cheers = on ? p.cheers.filter((id) => id !== state.me.id) : [...p.cheers, state.me.id];
    el.querySelector('.cheer').outerHTML = cheerBtn(p);
    if (!on) navigator.vibrate?.(15);
    const { error } = on
      ? await sb.from('cheers').delete().eq('pint_id', p.id).eq('user_id', state.me.id)
      : await sb.from('cheers').insert({ pint_id: p.id, user_id: state.me.id });
    if (error) {
      p.cheers = on ? [...p.cheers, state.me.id] : p.cheers.filter((id) => id !== state.me.id);
      el.querySelector('.cheer').outerHTML = cheerBtn(p);
      fail(error);
    }
  }

  let lastTap = { id: null, t: 0 };
  $posts.addEventListener('click', async (e) => {
    const actEl = e.target.closest('[data-act]');
    const art = e.target.closest('.post');
    if (!actEl || !art) return;
    const p = byId.get(Number(art.dataset.id));
    if (!p) return;
    const act = actEl.dataset.act;

    if (act === 'cheer') return toggleCheer(p, art);

    if (act === 'photo') { // Doppeltipp = Sláinte
      const t = Date.now();
      if (lastTap.id === p.id && t - lastTap.t < 320) {
        const burst = art.querySelector('.burst');
        burst.classList.remove('go'); void burst.offsetWidth; burst.classList.add('go');
        toggleCheer(p, art, true);
        lastTap = { id: null, t: 0 };
      } else lastTap = { id: p.id, t };
      return;
    }

    if (act === 'del') {
      if (!confirm('Beitrag löschen? Das zugehörige Guinness wird ebenfalls entfernt.')) return;
      try {
        await deletePint(p);
        art.remove();
        byId.delete(p.id);
        offset = Math.max(0, offset - 1);
        toast('Gelöscht');
      } catch (err) { fail(err); }
    }
  });
}

/* ============================================================
   Ansicht: Statistik
   ============================================================ */
function computeStats(rows) {
  const users = new Map();
  const months = Array(12).fill(0);
  const monthsMe = Array(12).fill(0);
  const weekdays = Array(7).fill(0);
  const nights = new Set();
  let first = null;
  let photos = 0;
  let spent = 0;
  let priciest = null;

  for (const r of rows) {
    const d = new Date(r.drunk_at);
    let u = users.get(r.user_id);
    if (!u) users.set(r.user_id, (u = { id: r.user_id, count: 0, photos: 0, spent: 0, days: new Map() }));
    u.count++;
    const pr = Number(r.price) || 0;
    u.spent += pr;
    spent += pr;
    if (!priciest || pr > Number(priciest.price)) priciest = r;
    if (r.photo_path) { u.photos++; photos++; }
    const k = dayKey(d);
    u.days.set(k, (u.days.get(k) || 0) + 1);
    nights.add(k);
    months[d.getMonth()]++;
    if (r.user_id === state.me.id) monthsMe[d.getMonth()]++;
    weekdays[(shifted(d).getDay() + 6) % 7]++;
    if (!first || d < new Date(first.drunk_at)) first = r;
  }

  const ids = new Set([...state.profiles.keys(), ...users.keys()]);
  const ranking = [...ids].map((id) => users.get(id) || { id, count: 0, photos: 0, spent: 0, days: new Map() })
    .sort((a, b) => b.count - a.count || prof(a.id).username.localeCompare(prof(b.id).username, 'de'));

  let record = null;
  for (const u of users.values()) {
    for (const [day, count] of u.days) {
      if (!record || count > record.count || (count === record.count && day < record.day)) record = { id: u.id, day, count };
    }
  }
  const active = [...users.values()];
  const photoKing = active.filter((u) => u.photos).sort((a, b) => b.photos - a.photos)[0];
  const bigSpender = [...active].sort((a, b) => b.spent - a.spent)[0];
  const regular = active.sort((a, b) => b.days.size - a.days.size)[0];
  const maxMonth = Math.max(...months);
  const maxWd = Math.max(...weekdays);

  return {
    total: rows.length, photos, nights: nights.size, spent, priciest, bigSpender, users, ranking, months, monthsMe, weekdays, record, first,
    photoKing, regular,
    topMonth: maxMonth ? months.indexOf(maxMonth) : -1,
    topWeekday: maxWd ? weekdays.indexOf(maxWd) : -1,
  };
}

async function viewStats(alive) {
  const y = state.statsYear;
  const nowY = new Date().getFullYear();
  const [rows, firstRes] = await Promise.all([
    fetchAll(() => sb.from('pints').select('id, user_id, drunk_at, photo_path, price')
      .gte('drunk_at', new Date(y, 0, 1).toISOString())
      .lt('drunk_at', new Date(y + 1, 0, 1).toISOString())
      .order('id')),
    sb.from('pints').select('drunk_at').order('drunk_at', { ascending: true }).limit(1),
  ]);
  if (firstRes.error) throw firstRes.error;
  if (!alive()) return;

  const minYear = firstRes.data[0] ? Math.min(new Date(firstRes.data[0].drunk_at).getFullYear(), nowY) : nowY;
  const s = computeStats(rows);
  const leader = s.ranking[0]?.count || 0;
  const maxM = Math.max(1, ...s.months);
  const maxW = Math.max(1, ...s.weekdays);
  const meCount = s.users.get(state.me.id)?.count || 0;

  // Rang mit Gleichstand
  let lastCount = null, lastRank = 0;
  const ranked = s.ranking.map((u, i) => {
    if (u.count !== lastCount) { lastRank = i + 1; lastCount = u.count; }
    return { ...u, rank: lastRank };
  });
  const medal = (r, c) => (c === 0 ? '–' : ['🥇', '🥈', '🥉'][r - 1] || r);

  let projection = '';
  if (y === nowY && meCount) {
    const start = new Date(y, 0, 1), end = new Date(y + 1, 0, 1);
    const frac = (Date.now() - start) / (end - start);
    const meSpent = s.users.get(state.me.id)?.spent || 0;
    if (frac > 0.02) projection = `<p class="projection">Hochrechnung: Du landest bei <b>~${Math.round(meCount / frac)}</b> Guinness bzw. <b>~${fmtEur(meSpent / frac, 0)}</b> bis Silvester.</p>`;
  }

  const fact = (label, value, sub = '') => `<li><span class="muted small">${label}</span><b>${value}</b>${sub ? `<span class="muted small">${sub}</span>` : ''}</li>`;

  $view.innerHTML = `
    <section class="stats">
      <div class="yearnav">
        <button class="icon-btn" data-y="-1" ${y <= minYear ? 'disabled' : ''} aria-label="Vorjahr">‹</button>
        <h1>${y}</h1>
        <button class="icon-btn" data-y="1" ${y >= nowY ? 'disabled' : ''} aria-label="Nächstes Jahr">›</button>
      </div>

      <div class="kpis">
        <div class="kpi"><b>${fmtNum(s.total)}</b><span>Guinness gesamt</span></div>
        <div class="kpi"><b>${fmtNum(s.total * LITERS, s.total * LITERS < 100 ? 1 : 0)}</b><span>Liter</span></div>
        <div class="kpi"><b>${fmtNum(s.nights)}</b><span>Abende</span></div>
        <div class="kpi"><b>${fmtNum(s.photos)}</b><span>Fotos</span></div>
        <div class="kpi"><b>${fmtEurShort(s.spent)}</b><span>ausgegeben</span></div>
        <div class="kpi"><b>${s.total ? fmtEur(s.spent / s.total) : '–'}</b><span>Ø pro Guinness</span></div>
      </div>

      ${s.total === 0 ? `<div class="empty">${pintSvg('big')}<p>In ${y} wurde noch kein Guinness eingetragen.</p></div>` : `
      <section class="card">
        <h3>Rangliste</h3>
        <ol class="ranking">${ranked.map((u) => {
          const p = prof(u.id);
          return `<li class="${u.id === state.me.id ? 'me' : ''} ${u.count === 0 ? 'zero' : ''}">
            <span class="pos">${medal(u.rank, u.count)}</span>
            ${avatar(p)}
            <span class="rank-main"><span class="name">${esc(p.username)}${u.count ? ` <small class="muted">${fmtEurShort(u.spent)}</small>` : ''}</span>
              <span class="bar"><i style="width:${leader ? (u.count / leader) * 100 : 0}%; --c:${safeColor(p.color)}"></i></span></span>
            <b>${u.count}</b>
          </li>`;
        }).join('')}</ol>
        ${projection}
      </section>

      <section class="card">
        <h3>Pro Monat <span class="legend"><i class="lg-all"></i>alle <i class="lg-me"></i>du</span></h3>
        <div class="months">${s.months.map((v, i) => `
          <div class="mcol" title="${MONTHS_LONG[i]}: ${v} (du: ${s.monthsMe[i]})">
            <div class="mtrack">
              <span class="mval">${v || ''}</span>
              <div class="mbar" style="height:calc((100% - 18px) * ${v / maxM})"><div class="mme" style="height:${v ? (s.monthsMe[i] / v) * 100 : 0}%"></div></div>
            </div>
            <span class="mlab">${MONTHS[i]}</span>
          </div>`).join('')}</div>
      </section>

      <section class="card">
        <h3>Wochentage</h3>
        <ul class="weekdays">${s.weekdays.map((v, i) => `
          <li><span>${WEEKDAYS[i]}</span><span class="bar"><i style="width:${(v / maxW) * 100}%"></i></span><b>${v}</b></li>`).join('')}</ul>
      </section>

      <section class="card">
        <h3>Auszeichnungen</h3>
        <ul class="facts">
          ${s.record ? fact('Rekordabend', `${esc(prof(s.record.id).username)} · ${s.record.count} Guinness`, fmtDay(s.record.day)) : ''}
          ${s.regular ? fact('Stammgast', esc(prof(s.regular.id).username), `an ${s.regular.days.size} Abenden dabei`) : ''}
          ${s.photoKing ? fact('Foto-König:in', esc(prof(s.photoKing.id).username), `${s.photoKing.photos} Fotos`) : ''}
          ${s.bigSpender?.spent ? fact('Spendierhosen', esc(prof(s.bigSpender.id).username), `${fmtEurShort(s.bigSpender.spent)} ausgegeben`) : ''}
          ${s.priciest && Number(s.priciest.price) > 0 ? fact('Teuerstes Guinness', fmtEur(s.priciest.price), `${esc(prof(s.priciest.user_id).username)} · ${new Date(s.priciest.drunk_at).toLocaleDateString('de-AT', { day: 'numeric', month: 'short' })}`) : ''}
          ${s.topMonth >= 0 ? fact('Stärkster Monat', MONTHS_LONG[s.topMonth], `${s.months[s.topMonth]} Guinness`) : ''}
          ${s.topWeekday >= 0 ? fact('Lieblingstag', ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'][s.topWeekday], `${s.weekdays[s.topWeekday]} Guinness`) : ''}
          ${s.first ? fact(`Erstes Guinness ${y}`, esc(prof(s.first.user_id).username), fmtDateTime(s.first.drunk_at)) : ''}
        </ul>
      </section>`}
    </section>`;

  $view.querySelectorAll('[data-y]').forEach((b) => {
    b.onclick = () => { state.statsYear += Number(b.dataset.y); route(); };
  });
}

/* ============================================================
   Ansicht: Ich
   ============================================================ */
async function viewMe(alive) {
  const me = state.me;
  const year = new Date().getFullYear();
  const allRows = await fetchAll(() => sb.from('pints').select('price, drunk_at').eq('user_id', me.id).order('id'));
  if (!alive()) return;
  const yStart = new Date(year, 0, 1);
  const yrRows = allRows.filter((r) => new Date(r.drunk_at) >= yStart);

  const since = new Date(me.created_at).toLocaleDateString('de-AT', { month: 'long', year: 'numeric' });
  $view.innerHTML = `
    <section class="me">
      <div class="me-head">${avatar(me, 'xl')}<div><h1>${esc(me.username)}</h1><p class="muted">${esc(state.session.user.email)} · dabei seit ${since}</p></div></div>

      <div class="kpis">
        <div class="kpi"><b>${allRows.length}</b><span>Guinness insgesamt</span></div>
        <div class="kpi"><b>${yrRows.length}</b><span>in ${year}</span></div>
        <div class="kpi"><b>${fmtEurShort(sumPrice(allRows))}</b><span>insgesamt ausgegeben</span></div>
        <div class="kpi"><b>${fmtEurShort(sumPrice(yrRows))}</b><span>ausgegeben ${year}</span></div>
      </div>

      <section class="card">
        <h3>Meine Guinness</h3>
        <ul class="list" id="my-list"></ul>
        <button class="btn ghost sm" id="my-more" hidden>Mehr anzeigen</button>
      </section>

      <section class="card">
        <h3>Profil</h3>
        <form id="profile-form" class="stack">
          <label>Name <input name="username" maxlength="24" minlength="2" required value="${esc(me.username)}"></label>
          <div><span class="field-label">Farbe</span>${colorPicker(me.color)}</div>
          <button class="btn">Speichern</button>
        </form>
      </section>

      <button class="btn ghost danger" id="logout">Abmelden</button>
    </section>`;

  const $list = document.getElementById('my-list');
  const $more = document.getElementById('my-more');
  const mineById = new Map();
  let offset = 0;
  const PAGE = 20;
  async function loadMine() {
    const { data, error } = await sb.from('pints').select('id, drunk_at, photo_path, caption, price').eq('user_id', me.id)
      .order('drunk_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + PAGE - 1);
    if (error) throw error;
    if (!alive()) return;
    if (!offset && !data.length) $list.innerHTML = '<li class="muted">Noch nichts eingetragen.</li>';
    for (const p of data) {
      mineById.set(p.id, p);
      $list.insertAdjacentHTML('beforeend', `
        <li data-id="${p.id}">
          ${p.photo_path ? `<img class="thumb" src="${esc(photoUrl(p.photo_path))}" alt="" loading="lazy">` : `<span class="thumb none">${pintSvg()}</span>`}
          <span class="li-main"><span>${fmtDateTime(p.drunk_at)}</span>${p.caption ? `<small class="muted">${esc(p.caption)}</small>` : ''}</span>
          <button class="price-btn" data-price aria-label="Preis ändern">${fmtEur(p.price)}</button>
          <button class="icon-btn" data-del aria-label="Löschen">${ICON.trash}</button>
        </li>`);
    }
    offset += data.length;
    $more.hidden = data.length < PAGE;
  }
  await loadMine();
  $more.onclick = () => loadMine().catch(fail);

  $list.addEventListener('click', async (e) => {
    if (e.target.closest('[data-price]')) {
      const li = e.target.closest('li');
      const p = mineById.get(Number(li.dataset.id));
      if (!p) return;
      return openPriceEditor({
        title: 'Preis ändern',
        note: `Guinness vom ${fmtDateTime(p.drunk_at)}`,
        value: Number(p.price),
        onSave: async (v) => {
          const { error } = await sb.from('pints').update({ price: v }).eq('id', p.id);
          if (error) throw error;
          toast(`Preis geändert: ${fmtEur(v)}`);
          rerender();
        },
      });
    }
    if (!e.target.closest('[data-del]')) return;
    const li = e.target.closest('li');
    const p = mineById.get(Number(li.dataset.id));
    if (!p || !confirm(`Guinness vom ${fmtDateTime(p.drunk_at)} löschen?${p.photo_path ? ' Das Foto wird mitgelöscht.' : ''}`)) return;
    try { await deletePint(p); li.remove(); offset = Math.max(0, offset - 1); toast('Gelöscht'); } catch (err) { fail(err); }
  });

  document.getElementById('profile-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const { data, error } = await sb.from('profiles')
      .update({ username: f.username.value.trim(), color: f.color.value })
      .eq('id', me.id).select().single();
    if (error) return fail(error);
    state.me = data;
    state.profiles.set(data.id, data);
    toast('Gespeichert');
    rerender();
  };

  document.getElementById('logout').onclick = async () => {
    await sb.auth.signOut();
  };
}

/* ============================================================
   Start
   ============================================================ */
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.installPrompt = e;
  if (state.me && currentRoute() === 'track' && !document.getElementById('install-btn')) rerender();
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

async function init() {
  if (!configured) return route();

  try {
    const { data } = await sb.auth.getSession();
    state.session = data.session;
    if (state.session) await loadMe();
  } catch (e) {
    fail(e);
  }

  sb.auth.onAuthStateChange((event, session) => {
    // Supabase empfiehlt, im Callback keine weiteren Supabase-Aufrufe direkt zu awaiten
    setTimeout(async () => {
      if (event === 'PASSWORD_RECOVERY') openPasswordReset();
      const prev = state.session?.user?.id;
      const next = session?.user?.id;
      state.session = session;
      if (prev !== next) {
        state.me = null;
        state.profiles = new Map();
        if (session) { try { await loadMe(); } catch (e) { fail(e); } }
        if (!session) location.hash = '';
        route();
      }
    }, 0);
  });

  window.addEventListener('hashchange', () => route());
  route();
}

init();
