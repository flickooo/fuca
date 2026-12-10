/* Fudbal Manager — frontend (vanilla JS, no build step) */
'use strict';

// ---------- utilities ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');

async function api(method, url, body) {
  if (method !== 'GET') forgetNews();   // a change may add/remove news: don't reuse the cached list
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  let data = {}; try { data = await r.json(); } catch {}
  if (r.status === 401 && url !== '/api/login') { S.me = null; renderLogin(); throw new Error(data.error || 'Please log in'); }
  if (!r.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}
let toastT;
function toast(msg, isErr) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (isErr ? ' error' : ''); t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2600);
}
const fail = (e) => toast(e.message, true);
// Submit handler with a busy guard: a double tap doesn't send twice; the submit button is disabled while saving.
const busySubmit = (f, fn) => {
  let busy = false;
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const btns = $$('button:not([type=button])', f);
    btns.forEach((b) => (b.disabled = true));
    try { await fn(e); } finally { busy = false; btns.forEach((b) => (b.disabled = false)); }
  };
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dt = (s) => new Date(s);
const fmtTime = (s) => { const d = dt(s); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fmtDate = (s) => { const d = dt(s); return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const fmtShort = (s) => { const d = dt(s); return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };
// ONE minute rule (same as the server): 0:00–0:59 after kick-off is minute 1. Used for the live clock,
// goal minutes and the match length (= minute of the final whistle, so no goal shows a later minute).
const matchMinute = (ms) => Math.max(1, Math.floor(ms / 60000) + 1);
// match length in whole minutes, rounded up (63:00 -> 63', 63:01 -> 64'); a goal before the whistle never exceeds it
const matchLength = (m) => (m.ended_at && m.kicked_off_at ? Math.max(1, Math.ceil((Date.parse(m.ended_at) - Date.parse(m.kicked_off_at)) / 60000)) : null);
const ablCls = (n) => (n >= 8 ? 'g' : n >= 6 ? 'y' : n >= 4 ? 'c' : 'r');
// ability 0-10: number + 10-step bar
const stars = (n) => { const k = Math.round(n); return `<span class="abl"><b class="${ablCls(n)}">${Number.isInteger(n) ? n : fmtAbl(n)}</b><span class="stars">${'▮'.repeat(k)}<span class="off">${'▮'.repeat(10 - k)}</span></span></span>`; };
// v33: ability can have a decimal now (moved by the ability engine): keep the current value as its own option
const ablOptions = (cur) => (cur != null && !Number.isInteger(cur) ? `<option value="${cur}" selected>${fmtAbl(cur)} (now)</option>` : '')
  + Array.from({ length: 11 }, (_, x) => `<option value="${x}" ${x === cur ? 'selected' : ''}>${x} ${'▮'.repeat(x)}${'▯'.repeat(10 - x)}</option>`).join('');
// v33 ability display: one decimal, ▲ / ▼ when it moved 0.2+ over the last 5 games
const fmtAbl = (n) => (Math.round(n * 10) / 10).toFixed(1);
const trendArrow = (t) => (t >= 0.2 ? ' <span class="g abl-tr">▲</span>' : t <= -0.2 ? ' <span class="r abl-tr">▼</span>' : '');
const fmtPts = (x) => (Math.round(x * 100) / 100).toString();
const posBadge = (p) => `<span class="pos ${esc(p)}">${esc(p)}</span>`;
// in goal this match? attendance.role ('gk' / 'out') overrides the usual position for one match
const inGoal = (m, pid) => { const a = m.attendance.find((x) => x.player_id === pid); return a?.role ? a.role === 'gk' : S.pmap[pid]?.position === 'GK'; };
// position used for this match: GK if in goal, OUT for a keeper playing outfield, else the usual one
const effPos = (m, p) => (inGoal(m, p.id) ? 'GK' : p.position === 'GK' ? 'OUT' : p.position);
const roleTag = (m, pid) => { const e = effPos(m, S.pmap[pid]); return e === 'GK' ? ' <span title="In goal this match">🧤</span>' : e === 'OUT' ? ' <span title="Keeper playing outfield this match">⚽</span>' : ''; };
const initials = (name) => name.replace(/\(.*?\)/g, ' ').split(/\s+/).filter((w) => /^\p{L}/u.test(w)).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || name.trim()[0].toUpperCase();
const nameWords = (name) => String(name || '').replace(/\(.*?\)/g, ' ').trim().split(/\s+/).filter(Boolean);
const surnameOf = (name) => { const w = nameWords(name); return w.length > 1 ? w[w.length - 1] : (w[0] || name); };
// surname only; "N. SURNAME" when another active player (S.players) has the same surname
const shortName = (name) => {
  const w = nameWords(name), sn = surnameOf(name);
  if (w.length < 2) return sn;
  const key = sn.toLowerCase();
  const clash = (S.players || []).some((p) => p.name !== name && p.active !== 0 && !p.is_spectator && surnameOf(p.name).toLowerCase() === key);
  return clash ? `${w[0][0]}. ${sn}` : sn;
};

const clockText = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  return `${DAYS[d.getDay()]} ${p(d.getDate())} ${MONTHS[d.getMonth()]} ${p(d.getHours())}:${p(d.getMinutes())}/${p(d.getSeconds())}`; };
setInterval(() => $$('.clock').forEach((c) => (c.textContent = clockText())), 1000);

// ---------- formations ----------
const FORMATIONS = {
  3: ['1-1', '2-0'], 4: ['2-1', '1-2', '1-1-1'], 5: ['2-2', '1-2-1', '2-1-1', '3-1'], 6: ['2-2-1', '3-1-1', '2-1-2', '1-2-2', '3-2'],
  7: ['3-2-1', '2-3-1', '3-1-2', '2-2-2'], 8: ['3-3-1', '3-2-2', '2-3-2', '2-4-1'], 9: ['3-3-2', '4-3-1', '3-4-1'],
  10: ['4-4-1', '3-4-2', '4-3-2'], 11: ['4-4-2', '4-3-3', '3-5-2', '4-5-1', '4-2-3-1'],
};
const BENCH = 4;
function slotLayout(formation, team) {
  // returns [{slot, x, y, role}] with y in % from top; team A defends the bottom goal
  const lines = formation.split('-').map(Number).filter((n) => n > 0);
  const out = [{ slot: 0, x: 50, y: 94, role: 'GK' }];
  let slot = 1;
  const L = lines.length;
  lines.forEach((n, i) => {
    const y = L === 1 ? 72 : 82.5 - (i * (25 / (L - 1)));
    const role = i === 0 ? 'DEF' : i === L - 1 ? 'FWD' : 'MID';
    for (let j = 0; j < n; j++) out.push({ slot: slot++, x: ((j + 1) / (n + 1)) * 100, y, role });
  });
  if (team === 'B') out.forEach((s) => { s.y = 100 - s.y; s.x = 100 - s.x; });
  return out;
}

// ---------- state ----------
const S = { me: null, players: [], pmap: {}, matches: [], nextId: null, tac: null };

async function loadPlayers() {
  const { players } = await api('GET', '/api/players');
  S.players = players; S.pmap = Object.fromEntries(players.map((p) => [p.id, p]));
}
async function loadMatches() {
  const r = await api('GET', '/api/matches'); S.matches = r.matches; S.nextId = r.next_id; S.lastId = r.last_id || null;
}

// ---------- shell ----------
const TABS = [
  { id: 'home', label: 'Home', page: 100, key: 'red' }, { id: 'match', label: 'Match', page: 302, key: 'green' },
  { id: 'tactics', label: 'Teams', page: 303, key: 'yellow' }, { id: 'stats', label: 'Table', page: 305, key: 'cyan' },
  { id: 'admin', label: 'Admin', page: 399, key: 'magenta', admin: true },
];
// pages without their own tab light up the tab they belong to
const TAB_OF = { news: 'home', poll: 'home', updates: 'home', email: 'home', fixtures: 'stats', player: 'stats', live: 'match', rate: 'match' };
function shell(active) {
  const me = S.me;
  active = TAB_OF[active] || active;
  return `
  <header class="topbar">
    <div class="pageline"><span class="w">P${location.hash.startsWith('#/news') ? 101 : location.hash.startsWith('#/poll') ? 320 : location.hash.startsWith('#/updates') ? 190 : location.hash.startsWith('#/email') ? 180 : location.hash.startsWith('#/rate') ? 312 : location.hash.startsWith('#/live') ? 310 : location.hash.startsWith('#/player') ? 306 : location.hash.startsWith('#/fixtures') ? 304 : (TABS.find((t) => t.id === active) || TABS[0]).page}</span><span class="c">FUDBAL</span><span class="y clock">${clockText()}</span></div>
    <div class="titleband"><a class="dh" href="#/home">FUDBAL TEXT</a><span class="who"><span class="c hide-sm">${esc(me.name.toUpperCase())}</span>${me.is_spectator ? ' <span class="c">👀</span>' : ''}${me.is_admin ? ' <span class="m">ADMIN</span>' : me.admin_account ? ' <button class="linkbtn m" id="adminpin">[ADMIN]</button>' : ''} <a class="linkbtn newslink" id="newslink" href="#/news">[NEWS${S.newsUnread ? ` <span class="nb">${S.newsUnread}</span>` : ''}]</a> <button class="linkbtn" id="logout">[EXIT]</button></span></div>
  </header>
  <main id="view"></main>
  <nav class="tabs fastext">${TABS.filter((t) => !t.admin || me.is_admin).map((t) =>
    `<a class="tab k-${t.key} ${t.id === active ? 'active' : ''}" href="#/${t.id}">${t.label}</a>`).join('')}</nav>`;
}
const NEWS_SEEN = 'fm_news_seen';
const newsSeen = () => { try { return Number(localStorage.getItem(NEWS_SEEN)) || 0; } catch { return 0; } };
// mount() and the page both ask for the news: share one request (in flight or < 2 s old).
// Any change sent to the server (non-GET api call) clears the cache, so fresh posts always show.
let newsReq = null, newsAt = 0;
function loadNews(force) {
  if (!force && newsReq && (newsAt === 0 || Date.now() - newsAt < 2000)) return newsReq;
  newsAt = 0;
  const p = newsReq = api('GET', '/api/news?limit=50').then((r) => {
    if (newsReq === p) newsAt = Date.now();
    S.news = r.news;
    S.newsUnread = r.news.filter((n) => n.id > newsSeen()).length;
    const nl = $('#newslink');
    if (nl) nl.innerHTML = `[NEWS${S.newsUnread ? ` <span class="nb">${S.newsUnread}</span>` : ''}]`;
    return r;
  }, (e) => { if (newsReq === p) newsReq = null; throw e; });
  return p;
}
const forgetNews = () => { newsReq = null; newsAt = 0; };
function mount(active) {
  app.innerHTML = shell(active);
  loadNews().catch(() => {});
  $('#logout').onclick = async () => { await api('POST', '/api/logout').catch(() => {}); S.me = null; location.hash = ''; renderLogin(); };
  const ap = $('#adminpin');
  if (ap) ap.onclick = async () => { await api('POST', '/api/logout').catch(() => {}); S.me = null; S.wantPin = true; renderLogin(); toast('Log in again with your admin PIN'); };
  return $('#view');
}

// ---------- router ----------
async function route() {
  if (!S.me) return renderLogin();
  S.lastHash = location.hash;
  const seq = S.routeSeq = (S.routeSeq || 0) + 1;
  const [, page = 'home', arg, arg2] = (location.hash || '#/home').split('/');
  try {
    if (page === 'home') await viewHome(mount('home'));
    else if (page === 'match') await viewMatch(arg ? Number(arg) : null, arg2);
    else if (page === 'tactics') await viewTactics(arg ? Number(arg) : null);
    else if (page === 'live' && arg) await viewLive(Number(arg));
    else if (page === 'player' && arg) await viewProfile(Number(arg));
    else if (page === 'news') await viewNews();
    else if (page === 'updates') viewUpdates();
    else if (page === 'poll') await viewPoll();
    else if (page === 'email') viewEmail();
    else if (page === 'rate' && arg) await viewRate(Number(arg));
    else if (page === 'fixtures') await viewFixtures();
    else if (page === 'stats') await viewStats();
    else if (page === 'admin' && S.me.is_admin) await viewAdmin(arg || 'squad', arg2);
    else location.hash = '#/home';
  } catch (e) {
    if (!S.me) return;
    fail(e);
    if (seq !== S.routeSeq) return;   // the user already went to another page
    // don't leave a blank screen once the toast fades: show what went wrong + a retry button
    const v = $('#view') || mount(TABS.some((t) => t.id === page) ? page : 'home');
    v.innerHTML = `<div class="panel"><div class="panel-h">Error</div><div class="empty-state"><div class="ico">PAGE NOT LOADED</div>
      <p>Couldn't load this page.<br><span class="dim">${esc(e.message)}</span></p><button class="btn primary" id="retry">RETRY</button></div></div>`;
    $('#retry', v).onclick = () => route();
  }
}
window.addEventListener('hashchange', () => {
  // unsaved line-up: ask before leaving the tactics page (beforeunload only covers closing/reloading the tab)
  const prev = S.lastHash || '';
  if (S.tac?.dirty && prev.startsWith('#/tactics') && location.hash !== prev) {
    if (!confirm('Leave without saving the line-up?')) { history.replaceState(null, '', prev); return; }
    S.tac.dirty = false;
  }
  route();
});

// ---------- login ----------
function renderLogin() {
  app.innerHTML = `
  <div class="login-wrap"><div class="login">
    <div class="pageline"><span class="w">P100</span><span class="c">FUDBAL</span><span class="y clock">${clockText()}</span></div>
    <div class="titleband"><span class="dh">FUDBAL TEXT</span></div>
    <div class="brand"><p class="y">FRIDAY FOOTBALL SERVICE</p><p class="c">SIGN IN TO THE SQUAD</p></div>
    <div class="panel"><div class="panel-h">Login</div><div class="panel-b">
      <form id="lf">
        <label class="f"><span>Your phone number (as in WhatsApp)</span><input type="tel" name="phone" inputmode="tel" autocomplete="tel" autocapitalize="off" placeholder="+381 64 123 4567" required></label>
        <label class="f"><span>Group password</span><input type="password" name="password" autocomplete="current-password" required></label>
        <label class="f" id="pinrow" ${S.wantPin ? '' : 'hidden'}><span class="m">Admin PIN</span><input type="password" name="pin" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="only for admins"></label>
        <div class="err" id="lerr"></div>
        <button class="btn primary go">Continue ›</button>
        <p class="pinp"><button type="button" class="linkbtn m" id="pinlink" ${S.wantPin ? 'hidden' : ''}>[ADMIN? ENTER PIN]</button></p>
      </form>
    </div></div>
  </div></div>`;
  try { const saved = localStorage.getItem('fm_phone'); if (saved) $('#lf').phone.value = saved; } catch {}
  $('#pinlink').onclick = () => { $('#pinrow').hidden = false; $('#pinlink').hidden = true; $('#lf').pin.focus(); };
  $('#lf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target; $('#lerr').textContent = '';
    try {
      const { user } = await api('POST', '/api/login', { phone: f.phone.value, password: f.password.value, pin: f.pin.value });
      S.wantPin = false;
      try { localStorage.setItem('fm_phone', f.phone.value); } catch {}
      S.me = user; api('GET', '/api/settings/app').then((r) => (S.cc = r.country_code)).catch(() => {}); route();
    } catch (err) { $('#lerr').textContent = err.message; }
  };
}

// ---------- match view ----------
function fixtureHeader(m) {
  const d = dt(m.starts_at);
  const ins = m.attendance.filter((a) => a.status === 'in' && !a.reserve).length;   // the waiting list is counted separately
  const waiting = m.attendance.filter((a) => a.reserve).length;
  const pct = Math.min(100, Math.round((ins / m.capacity) * 100));
  return `
  <div class="fixture">
    <div class="date-box"><div class="mo">${MONTHS[d.getMonth()]}</div><div class="d">${d.getDate()}</div><div class="wd">${DAYS[d.getDay()]}</div></div>
    <div class="info">
      <div class="time">${fmtTime(m.starts_at)} <span class="tag ${m.status}">${m.status}</span></div>
      <div class="where">${esc(m.location || 'Location TBA')}</div>
      <div class="where">${m.team_size} v ${m.team_size} · <span class="chip-team A"></span> ${esc(m.team_a_name)} vs <span class="chip-team B"></span> ${esc(m.team_b_name)}</div>
    </div>
    <div class="counter"><div class="n">${ins}/${m.capacity}</div><div class="l">Players in${waiting ? `<br><span class="y">+ ${waiting} waiting</span>` : ''}</div></div>
  </div>
  <div class="meter"><i class="${ins >= m.capacity ? 'full' : ''}" style="width:${pct}%"></i></div>
  ${m.notes ? `<div class="notes">${esc(m.notes)}</div>` : ''}`;
}

// Who is where for a match: IN (not waiting), waiting list, watching, out, no reply.
function squadLists(m) {
  const byPid = Object.fromEntries(m.attendance.map((a) => [a.player_id, a]));
  return {
    byPid,
    ins: m.attendance.filter((a) => a.status === 'in' && !a.reserve),
    res: m.attendance.filter((a) => a.reserve),
    outs: m.attendance.filter((a) => a.status === 'out'),
    watch: m.attendance.filter((a) => a.status === 'watch'),
    none: S.players.filter((p) => p.active && !p.is_guest && !p.is_spectator && !byPid[p.id]),
    // admins also see spectators who haven't marked themselves, so they can add them after the game
    specsNone: S.me.is_admin ? S.players.filter((p) => p.active && p.is_spectator && !p.is_guest && !byPid[p.id]) : [],
  };
}
// admin controls shared by the squad table (match page) and manage mode (home)
function statusCtl(pid, st) {
  const p = S.pmap[pid];
  if (!S.me.is_admin || !p || (p.is_guest && !p.is_spectator)) return '';
  const cur = st === 'res' ? 'in' : st;
  const opts = p.is_spectator ? [['none', '–'], ['watch', 'Watch']] : [['none', '–'], ['in', 'In'], ['out', 'Out'], ['watch', 'Watch']];
  return `<select class="admin-status" data-pid="${pid}">${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
}
function paidCtl(a, st) {
  if (!a || !(st === 'in' || st === 'res' || a.paid)) return '';
  return S.me.is_admin ? `<button class="paytog ${a.paid ? 'on' : 'off'}" data-paid="${a.player_id}" data-v="${a.paid ? 0 : 1}">${a.paid ? 'PAID' : 'PAID?'}</button>`
    : a.paid ? '<span class="g">PAID</span>' : '';
}
const guestX = (pid, a) => (S.me.is_admin || a?.invited_by === S.me.id ? ` <button class="x" data-rmguest="${pid}" title="Remove guest">✕</button>` : '');

function squadRows(m) {
  const { byPid, ins, res, outs, none, watch, specsNone } = squadLists(m);
  const row = (pid, st, i) => {
    const p = S.pmap[pid]; if (!p) return '';
    const icon = st === 'in' ? '<span class="st in">IN</span>' : st === 'watch' ? '<span class="st watch">👀</span>' : st === 'res' ? '<span class="st res">RES</span>' : st === 'out' ? '<span class="st out">OUT</span>' : '<span class="st none">???</span>';
    const a = byPid[pid];
    return `<tr class="${pid === S.me.id ? 'sel' : ''}"><td class="num dim">${i ?? ''}</td><td>${icon}</td><td class="name"><a class="plink" href="#/player/${pid}">${esc(p.name)}</a>${st === 'in' || st === 'res' ? roleTag(m, pid) : ''}${p.is_guest ? ` <span class="tag guest">GUEST</span>${a?.invited_by ? ` <span class="dim">+${esc(pname(a.invited_by))}</span>` : ''}${guestX(pid, a)}` : ''}</td><td class="hide-sm">${posBadge(p.position)}</td><td class="hide-sm">${stars(p.rating)}</td><td>${paidCtl(a, st)}</td><td class="num">${statusCtl(pid, st)}</td></tr>`;
  };
  const div = (t, n) => `<tr class="divider"><td colspan="7">${t} (${n})</td></tr>`;
  return `
  ${div('Playing', ins.length)}${ins.map((a, i) => row(a.player_id, 'in', i + 1)).join('') || '<tr><td colspan="7" class="muted">Nobody yet — be the first!</td></tr>'}
  ${res.length ? div('Reserves (waiting list)', res.length) + res.map((a, i) => row(a.player_id, 'res', i + 1)).join('') : ''}
  ${watch.length || specsNone.length ? div('Watching', watch.length) + watch.map((a) => row(a.player_id, 'watch')).join('') + specsNone.map((p) => row(p.id, 'none')).join('') : ''}
  ${div('Not coming', outs.length)}${outs.map((a) => row(a.player_id, 'out')).join('')}
  ${none.length ? div('No reply', none.length) + none.map((p) => row(p.id, 'none')).join('') : ''}`;
}

// ---------- Match page (P302 without an id): next-match card, squad ----------
const DAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// UI state of the home page, kept across re-renders (open groups, manage mode, admin strip)
const ssFlag = (k) => { try { return sessionStorage.getItem(k) === '1'; } catch { return false; } };
S.home = { manage: false, groups: {}, adm: ssFlag('fm_adm'), alr: ssFlag('fm_alr') };

// My status line + IN / OUT / WATCH buttons (+ keeper choice, clear reply). Used on home and on the match page.
function choiceHtml(m) {
  if (m.status !== 'upcoming') return '';
  const L = squadLists(m), st = m.my_status, mine = L.byPid[S.me.id], cap = m.capacity;
  let ms;
  if (S.me.is_spectator) ms = `<span class="c">👀 You're a spectator${st === 'watch' ? ' · watching' : ''}</span><span class="sm">${st === 'watch'
    ? 'After the game you can vote man of the match and pick the best 3.' : 'Coming to the game? Tap so you can vote MOTM and pick the best 3 afterwards.'}</span>`;
  else if (!st) {
    const free = cap - L.ins.length;
    ms = `<span class="m flash">?</span> <span class="y">Are you playing ${DAYS_FULL[dt(m.starts_at).getDay()]}?</span><span class="sm">${free > 0
      ? `${free} place${free > 1 ? 's' : ''} left. First come, first served.` : "Full: you'd go on the waiting list."}</span>`;
  } else if (mine?.reserve) ms = `<span class="y">Waiting list · #${L.res.findIndex((a) => a.player_id === S.me.id) + 1}</span><span class="sm">You'll move up if someone drops out.</span>`;
  else if (st === 'in') ms = `<span class="g">► You're in · #${L.ins.findIndex((a) => a.player_id === S.me.id) + 1} of ${cap}</span>`;
  else if (st === 'watch') ms = '<span class="c">👀 Watching</span>';
  else ms = '<span class="r">Not coming</span>';
  const cls = (s) => (st === s ? 'chosen' : st ? 'idle' : '');
  const btns = S.me.is_spectator
    ? `<div class="choice3 one"><button class="btn watch ${st === 'watch' ? 'chosen' : ''}" data-st="watch">${st === 'watch' ? '✓ WATCHING' : '👀 I\'M COMING TO WATCH'}</button></div>`
    : `<div class="choice3"><button class="btn in ${cls('in')}" data-st="in">IN</button><button class="btn out ${cls('out')}" data-st="out">OUT</button><button class="btn watch ${cls('watch')}" data-st="watch">👀 WATCH</button></div>`;
  const gk = mine?.status === 'in' && !mine.reserve && S.me.position === 'GK' ? `<div class="mc-gk">
    <button class="btn sm ${inGoal(m, S.me.id) ? 'primary' : 'ghost'}" data-myrole="gk">🧤 In goal</button>
    <button class="btn sm ${inGoal(m, S.me.id) ? 'ghost' : 'primary'}" data-myrole="out">⚽ Outfield</button></div>` : '';
  return `<div class="mystatus">${ms}</div>${btns}${gk}${st ? '<button class="clearreply" data-clear>clear my reply</button>' : ''}`;
}

// Handlers shared by home and the match page: sign-up, keeper role, admin status/paid, guests, share.
function bindMatch(v, m, render) {
  let busy = false;
  const attend = async (body) => {
    if (busy) return;
    busy = true;
    const btns = $$('[data-st],[data-clear]', v);
    btns.forEach((b) => (b.disabled = true));
    try { const r = await api('POST', `/api/matches/${m.id}/attendance`, body); render(r.match); }
    catch (e) { fail(e); btns.forEach((b) => (b.disabled = false)); }
    finally { busy = false; }
  };
  $$('[data-st]', v).forEach((b) => (b.onclick = () => {
    const st = b.dataset.st;
    if (st === m.my_status) {
      const res = m.attendance.find((a) => a.player_id === S.me.id)?.reserve;
      return toast(st === 'in' ? (res ? "You're already on the waiting list" : "You're already in") : st === 'out' ? "You're already out" : "You're already watching");
    }
    attend({ status: st });
  }));
  $$('[data-clear]', v).forEach((b) => (b.onclick = () => {
    const h = (Date.parse(m.starts_at) - Date.now()) / 3.6e6;
    const late = m.my_status === 'in' && h < 24 && h > -3;
    if (!confirm(`Clear your reply for ${fmtShort(m.starts_at)}?${S.me.is_spectator ? '' : ` You'll be back on the no-reply list${late ? ' and it counts as a late drop' : ''}.`}`)) return;
    attend({ status: 'none' });
  }));
  $$('[data-myrole]', v).forEach((b) => (b.onclick = async () => {
    try { const r = await api('POST', `/api/matches/${m.id}/role`, { role: b.dataset.myrole }); render(r.match); toast(b.dataset.myrole === 'gk' ? 'In goal this week' : 'Outfield this week'); } catch (e) { fail(e); }
  }));
  $$('.admin-status', v).forEach((s) => (s.onchange = async () => {
    try { const r = await api('POST', `/api/matches/${m.id}/attendance`, { status: s.value, player_id: Number(s.dataset.pid) }); render(r.match); toast('Updated'); } catch (e) { fail(e); }
  }));
  $$('[data-paid]', v).forEach((b) => (b.onclick = async () => {
    try { const r = await api('POST', `/api/matches/${m.id}/paid`, { player_id: Number(b.dataset.paid), paid: b.dataset.v === '1' }); render(r.match); } catch (e) { fail(e); }
  }));
  $$('[data-rmguest]', v).forEach((b) => (b.onclick = async (e) => {
    e.preventDefault(); e.stopPropagation();
    const g = S.pmap[b.dataset.rmguest];
    if (!confirm(`Remove guest ${g?.name} from this match?`)) return;
    try { const r = await api('DELETE', `/api/matches/${m.id}/guests/${b.dataset.rmguest}`); render(r.match); toast('Guest removed'); } catch (err) { fail(err); }
  }));
  $$('[data-act="guest"]', v).forEach((b) => (b.onclick = () => guestForm(m, async (fresh) => { await loadPlayers(); render(fresh); })));
  $$('[data-act="share"]', v).forEach((b) => (b.onclick = () => shareMatch(m)));
}

// Admin alerts count (Home): unsent alerts + no-reply / not-rated lists
const alertCount = (x) => (!x ? 0 : matchAlerts(x).filter((a) => !wasSent(a.key)).length
  + (x.status === 'upcoming' && noReply(x).length ? 1 : 0)
  + (x.status === 'played' && (x.picks ? x.picks.open && x.picks.not_picked?.length : x.ratings?.open && x.ratings.not_rated?.length) ? 1 : 0));
// Admin strip at the bottom of the match card (the WhatsApp alerts live on Home)
function admStrip(m) {
  const open = S.home.adm;
  return `<div class="adm ${open ? 'open' : ''}"><button class="adm-t">⚙ Admin<span class="spacer"></span><span class="arr">${open ? '▾' : '▸'}</span></button>
    <div class="adm-b"><div class="adm-grid">
      <a class="btn primary" href="#/tactics/${m.id}">${m.lineup_published ? 'View line-up ›' : 'Pick teams ›'}</a>
      <button class="btn" data-act="share">Share to WhatsApp</button>
      <a class="btn ghost" href="#/admin/matches/${m.id}">Edit match</a>
      <button class="btn ghost" data-act="guest">+ Guest</button></div></div></div>`;
}

// Next-match card (the only yellow block on home). Compact while the game is live.
function matchCardHtml(m) {
  const L = squadLists(m), d = dt(m.starts_at);
  const day0 = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day0(d) - day0(new Date())) / 864e5);
  const when = `<div class="mc-when"><span class="d">${fmtShort(m.starts_at)}</span><span class="t">${fmtTime(m.starts_at)}</span></div>
    <div class="mc-where">${esc(m.location || 'Location TBA')}</div>`;
  if (m.clock_started) {
    const lu = m.lineup.find((l) => l.player_id === S.me.id);
    const me = lu ? `<span class="g">► You're playing · ${esc(lu.team === 'A' ? m.team_a_name : m.team_b_name)}</span>`
      : m.my_status === 'in' ? '<span class="g">► You\'re in</span>' : m.my_status === 'watch' ? '<span class="c">👀 Watching</span>' : '';
    return `<section class="mcard compact"><div class="mcard-h">${days === 0 ? (d.getHours() >= 17 ? 'Tonight' : 'Today') : 'Live'}<span class="spacer"></span><span class="sub">sign-up closed</span></div>
      <div class="mcard-b">${when}${me ? `<div class="mystatus" style="text-align:left">${me}</div>` : ''}</div></section>`;
  }
  const sub = days < 0 ? fmtShort(m.starts_at) : days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
  const full = L.ins.length >= m.capacity;
  const pct = Math.min(100, Math.round((L.ins.length / m.capacity) * 100));
  const lo = Date.parse(m.live_opens_at);
  const live = m.live_open ? `<a class="mc-live" href="#/live/${m.id}"><span class="flash">●</span> Live score is open ›</a>`
    : lo > Date.now() && days === 0 ? `<div class="mc-live dim">● Live score opens ${fmtTime(m.live_opens_at)}</div>` : '';
  return `<section class="mcard"><div class="mcard-h">Next match<span class="spacer"></span><span class="sub">${sub}</span></div>
    <div class="mcard-b">${when}
      <div class="mc-teams">${m.team_size} v ${m.team_size} · <span class="chip-team A"></span> ${esc(m.team_a_name)} vs <span class="chip-team B"></span> ${esc(m.team_b_name)}</div>
      <div class="mc-counts">
        <a class="in" data-open="in"><b>${L.ins.length}/${m.capacity}</b><span>in${full ? ' · full' : ''}</span></a>
        <a class="wait" data-open="wait"><b>${L.res.length}</b><span>waiting</span></a>
        <a class="nr" data-open="nr"><b>${L.none.length}</b><span>no reply</span></a>
      </div>
      <div class="meter"><i class="${full ? 'full' : ''}" style="width:${pct}%"></i></div>
      ${m.notes ? `<div class="notes">${esc(m.notes)}</div>` : ''}
      ${live}
      ${choiceHtml(m)}
      ${S.me.is_admin ? admStrip(m) : ''}
    </div></section>`;
}

// LIVE NOW block on top of home while the game is running
function liveTopHtml(m) {
  const min = m.kicked_off_at ? matchMinute(Date.now() - Date.parse(m.kicked_off_at)) : null;
  const g = [...m.goals].sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at) || x.id - y.id).pop();
  const last = g ? `Last: ${esc(pname(g.scorer_id))}${g.own_goal ? ' (OG)' : ''} ${goalTime(m, g).label}${g.assist_id ? ` (${esc(pname(g.assist_id))})` : ''}` : '';
  return `<a class="livetop" href="#/live/${m.id}">
    <div class="l1"><span><span class="flash">●</span> Live now</span><span>${min ? `${min}'` : ''}</span></div>
    <div class="sb"><span class="t">${esc(m.team_a_name)}</span><span class="s">${m.score_a ?? 0}-${m.score_b ?? 0}</span><span class="t">${esc(m.team_b_name)}</span></div>
    ${last ? `<div class="last">${last}</div>` : ''}
    <div class="go">Open live score ›</div></a>`;
}

// Last result card (game ended < 72 h ago)
function lastResultHtml(m) {
  const { g } = goalTally(m);
  const side = (team) => {
    const ids = [...new Set(m.goals.filter((x) => x.team === team && !x.own_goal && x.scorer_id).map((x) => x.scorer_id))];
    const multi = ids.filter((id) => g[id] > 1).sort((x, y) => g[y] - g[x]).map((id) => `${esc(pname(id))} ⚽${g[id]}`);
    const single = ids.filter((id) => g[id] === 1).map((id) => esc(pname(id)));
    const og = m.goals.filter((x) => x.team === team && x.own_goal).length;
    return [...multi, single.join(' · '), og ? `<span class="dim">+${og} OG</span>` : ''].filter(Boolean).join('<br>');
  };
  const mo = m.motm;
  let motm = '';
  if (mo?.open && mo.can_vote && !mo.my_vote) motm = `<a class="lr-motm hot" href="#/match/${m.id}/motm"><span>★ Vote MOTM now ›</span><span class="spacer"></span><span>${mo.votes}/${mo.voters} voted</span></a>`;
  else if (mo?.open) motm = `<a class="lr-motm" href="#/match/${m.id}/motm"><span>★ MOTM vote open</span><span class="spacer"></span><span class="dim">${mo.votes}/${mo.voters} voted ›</span></a>`;
  else if (mo?.winners?.length) {
    const n = mo.counts[mo.winners[0]] || 0;
    motm = `<a class="lr-motm" href="#/match/${m.id}/motm"><span>★ MOTM</span><b style="font-weight:normal;color:var(--wh)">${mo.winners.map((w) => esc(pname(w))).join(' &amp; ')}</b><span class="spacer"></span><span class="dim">${n} vote${n === 1 ? '' : 's'} ›</span></a>`;
  }
  const links = [
    m.picks ? (m.picks.open && m.picks.can_pick ? `<a class="btn" href="#/rate/${m.id}">⭐ Pick 3</a>` : '')
      : m.ratings?.open && m.ratings.can_rate ? `<a class="btn" href="#/rate/${m.id}">⭐ Rate</a>` : '',
    m.photo ? `<a class="btn ghost" href="${photoUrl(m.photo)}" target="_blank" rel="noopener">Photo</a>` : '<label class="btn ghost">+ Photo<input type="file" accept="image/*" id="photoin" hidden></label>',
    m.video_url ? `<a class="btn ghost" href="${esc(m.video_url)}" target="_blank" rel="noopener">▶ Video</a>` : '',
    `<a class="btn ghost" href="#/match/${m.id}">More ›</a>`,
  ].filter(Boolean);
  return `<section class="lastres"><div class="ph2">Last result<span class="spacer"></span><span class="sub">${fmtShort(m.starts_at)} · FT</span></div>
    <div class="lr-score"><span class="ta">${esc(m.team_a_name)}</span><span class="s">${m.score_a ?? 0}-${m.score_b ?? 0}</span><span class="tb">${esc(m.team_b_name)}</span></div>
    ${m.goals.length ? `<div class="lr-goals"><div class="A">${side('A')}</div><div class="B">${side('B')}</div></div>` : ''}
    ${motm}
    <div class="lr-links" style="grid-template-columns:repeat(${links.length},1fr)">${links.join('')}</div></section>`;
}

// Squad on home: two-column IN list + collapsible groups; admins can switch to manage mode
function squadBlock(m) {
  const L = squadLists(m), H = S.home, admin = S.me.is_admin;
  const mine = L.byPid[S.me.id];
  // + Guest: admins, or a player who is IN with a place (not on the waiting list)
  const canGuest = admin || (m.status === 'upcoming' && !S.me.is_spectator && mine?.status === 'in' && !mine.reserve);
  // paid: counts the players with a place (the waiting list doesn't pay yet)
  const sub = admin && L.ins.length ? `${L.ins.filter((a) => a.paid).length}/${L.ins.length} paid` : `${L.ins.length} in`;
  const head = `<div class="ph2">Squad<span class="spacer"></span><span class="sub">${sub}</span>${canGuest && !(admin && H.manage) ? '<button class="btn sm" data-act="guest">+ Guest</button>' : ''}${admin ? `<button class="btn sm ${H.manage ? 'on' : ''}" data-act="manage">${H.manage ? '✓ Manage' : 'Manage'}</button>` : ''}</div>`;
  if (admin && H.manage) {
    const row = (pid, st, n) => {
      const p = S.pmap[pid]; if (!p) return '';
      const a = L.byPid[pid];
      return `<div class="sq-m ${pid === S.me.id ? 'me' : ''}"><span class="nm">${n != null ? `${n} ` : ''}${esc(p.name)}${st === 'in' || st === 'res' ? roleTag(m, pid) : ''}${p.is_guest ? ' <span class="tag guest">GUEST</span>' : ''}</span>${p.is_guest ? guestX(pid, a) : statusCtl(pid, st)}${paidCtl(a, st)}</div>`;
    };
    const h = (t, list) => (list.length ? `<div class="sq-m-h">${t} (${list.length})</div>` : '');
    // spectators who haven't replied are listed under Watching (so an admin can set them) but not counted
    const watchers = [...L.watch.map((a) => a.player_id), ...L.specsNone.map((p) => p.id)];
    return `<section class="sq2" id="squad">${head}
      <div class="sq-m-h">Playing (${L.ins.length})</div>${L.ins.map((a, i) => row(a.player_id, 'in', i + 1)).join('')}
      ${h('Waiting', L.res)}${L.res.map((a, i) => row(a.player_id, 'res', i + 1)).join('')}
      ${watchers.length ? `<div class="sq-m-h">Watching (${L.watch.length})</div>` : ''}${watchers.map((pid) => row(pid, L.byPid[pid] ? 'watch' : 'none')).join('')}
      ${h('Out', L.outs)}${L.outs.map((a) => row(a.player_id, 'out')).join('')}
      ${h('No reply', L.none)}${L.none.map((p) => row(p.id, 'none')).join('')}</section>`;
  }
  const item = (pid, n, playing) => {
    const p = S.pmap[pid]; if (!p) return '';
    const inner = `${n != null ? `<span class="n">${n}</span>` : ''}<span class="nm">${esc(p.name)}</span>${playing && inGoal(m, pid) ? '<span class="gk">GK</span>' : ''}${p.is_guest ? `<span class="gst">+1</span>${m.status === 'upcoming' ? guestX(pid, L.byPid[pid]) : ''}` : ''}`;
    return p.is_guest ? `<a class="sq-p" data-guest="${pid}">${inner}</a>` : `<a class="sq-p ${pid === S.me.id ? 'me' : ''}" href="#/player/${pid}">${inner}</a>`;
  };
  const mineRes = L.res.some((a) => a.player_id === S.me.id);
  const grp = (key, label, pids, numbered) => {
    if (!pids.length) return '';
    const open = H.groups[key] ?? (key === 'wait' && mineRes);
    return `<div class="grp ${open ? 'open' : ''}" data-grp="${key}"><button class="grp-t"><span class="k ${key}"></span>${label} (${pids.length})<span class="spacer"></span><span class="peek">${esc(pids.map((pid) => surnameOf(S.pmap[pid]?.name || '?')).join(', '))}</span><span class="arr">›</span></button>
      <div class="grp-b">${pids.map((pid, i) => item(pid, numbered ? i + 1 : null, key === 'wait')).join('')}</div></div>`;
  };
  return `<section class="sq2" id="squad">${head}
    ${L.ins.length ? `<div class="sq-in" style="--rows:${Math.ceil(L.ins.length / 2)}">${L.ins.map((a, i) => item(a.player_id, i + 1, true)).join('')}</div>` : '<p class="muted" style="padding:6px 8px;margin:0">Nobody yet — be the first!</p>'}
    ${grp('wait', 'Waiting', L.res.map((a) => a.player_id), true)}
    ${grp('watch', 'Watching', L.watch.map((a) => a.player_id))}
    ${grp('out', 'Out', L.outs.map((a) => a.player_id))}
    ${grp('nr', 'No reply', L.none.map((p) => p.id))}</section>`;
}

let homeTimer = null;
// while the next game is live, refresh it every 15 s (home and match page)
function liveRefresh(v, seq, getM, setM) {
  clearTimeout(homeTimer);
  const tick = async () => {
    const m = getM();
    if (!v.isConnected || seq !== S.routeSeq || !m || m.status !== 'upcoming' || !m.clock_started) return;
    try { setM((await api('GET', `/api/matches/${m.id}`)).match); } catch {}
    homeTimer = setTimeout(tick, 15000);
  };
  if (getM()?.clock_started) homeTimer = setTimeout(tick, 15000);
}

// Prediction stepper (match page + match detail)
function bindPred(v, m, render) {
  const pf = $('#predf', v);
  if (!pf) return;
  const val = (k) => Number(pf.dataset[k]);
  const show = () => { $('#pa', v).textContent = val('a'); $('#pb', v).textContent = val('b'); };
  $$('[data-step]', pf).forEach((b) => (b.onclick = () => { const [k, d] = b.dataset.step.split(':'); pf.dataset[k] = Math.max(0, Math.min(30, val(k) + Number(d))); show(); }));
  $('#predsave', v).onclick = async () => {
    try { const r = await api('POST', `/api/matches/${m.id}/prediction`, { a: val('a'), b: val('b') }); toast('Prediction saved'); render(r.match); } catch (e) { fail(e); }
  };
  const clr = $('#predclear', v);
  if (clr) clr.onclick = async () => { try { const r = await api('POST', `/api/matches/${m.id}/prediction`, { clear: true }); render(r.match); } catch (e) { fail(e); } };
}

// ---------- Match page (P302 without an id): the next match only ----------
async function viewNext(v) {
  const seq = S.routeSeq, H = S.home;
  await Promise.all([loadPlayers(), loadMatches()]);
  let m = S.nextId ? (await api('GET', `/api/matches/${S.nextId}`)).match : null;
  const setM = (nm) => { m = nm; draw(); };
  const draw = () => {
    if (!v.isConnected || seq !== S.routeSeq) return;
    if (!m) {
      v.innerHTML = `<section class="mcard"><div class="mcard-h">Next match</div><div class="mcard-b"><div class="empty-state"><div class="ico">NO MATCH</div>
        <p>No match scheduled yet.</p>${S.me.is_admin ? '<a class="btn primary" href="#/admin/matches/new">Schedule a match</a>' : '<p>Ask an admin to create one.</p>'}</div></div></section>`;
      return;
    }
    const liveNow = m.status === 'upcoming' && m.clock_started;
    const teams = `<section class="nx-teams"><div class="ph2">Teams<span class="spacer"></span><span class="sub">${m.lineup_published ? 'published' : 'not picked yet'}</span></div>
      <div class="nx-tb">${m.lineup_published ? `<a class="btn" href="#/tactics/${m.id}">View line-up ›</a>`
        : S.me.is_admin ? `<a class="btn primary" href="#/tactics/${m.id}">Pick teams ›</a>` : '<span class="muted">The manager hasn\'t announced the teams yet.</span>'}</div></section>`;
    v.innerHTML = `${liveNow ? liveTopHtml(m) : ''}${matchCardHtml(m)}${teams}${m.predictions && !m.predictions.locked ? predHtml(m) : ''}${squadBlock(m)}${prevRow(false)}`;
    bindMatch(v, m, setM);
    bindPred(v, m, setM);
    const at = $('.adm-t', v);
    if (at) at.onclick = () => {
      H.adm = at.parentElement.classList.toggle('open');
      $('.arr', at).textContent = H.adm ? '▾' : '▸';
      try { sessionStorage.setItem('fm_adm', H.adm ? '1' : '0'); } catch {}
    };
    const mg = $('[data-act="manage"]', v);
    if (mg) mg.onclick = () => { H.manage = !H.manage; draw(); };
    $$('.grp-t', v).forEach((b) => (b.onclick = () => { const g = b.parentElement; H.groups[g.dataset.grp] = g.classList.toggle('open'); }));
    $$('[data-open]', v).forEach((b) => (b.onclick = () => {
      const g = $(`.grp[data-grp="${b.dataset.open}"]`, v);
      if (g) { g.classList.add('open'); H.groups[g.dataset.grp] = true; }
      (g || $('#squad', v))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    $$('[data-guest]', v).forEach((b) => (b.onclick = () => {
      const a = m.attendance.find((x) => x.player_id === Number(b.dataset.guest));
      toast(`${S.pmap[b.dataset.guest]?.name || 'Guest'} · guest${a?.invited_by ? ` of ${S.pmap[a.invited_by]?.name || '?'}` : ''}`);
    }));
  };
  draw();
  liveRefresh(v, seq, () => m, setM);
}

// ---------- Home (P100): to-do, next match teaser, last result, alerts, season, news ----------
// Table / Results switch at the top of P305 and P304 (both keep the Table tab lit)
function resSwitch(active) {
  return `<nav class="ressw">${[['stats', 'Table'], ['fixtures', 'Results']].map(([h, l]) =>
    `<a class="${h === active ? 'on' : ''}" href="#/${h}"${h === active ? ' aria-current="page"' : ''}>[ ${l} ]</a>`).join('')}</nav>`;
}
// row to the Results page; withLast adds the latest played match
function prevRow(withLast) {
  const last = (S.matches || []).filter((x) => x.status === 'played' && x.score_a != null)
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at) || b.id - a.id)[0];
  if (withLast && !last) return '';
  return `<a class="prevrow" href="#/fixtures"><span class="hl">📋 Previous matches${withLast
    ? `<small>last: ${esc(last.team_a_name)} ${last.score_a}-${last.score_b} ${esc(last.team_b_name)} · ${fmtShort(last.starts_at)}</small>` : ''}</span><span class="go">›</span></a>`;
}
// one tappable row that sends you to the Match page
function teaserHtml(m) {
  if (!m) return `<${S.me.is_admin ? 'a href="#/admin/matches/new"' : 'div'} class="nxt"><span class="nx-b"><span class="nx-l">Next match</span>
    <span class="nx-1">No match scheduled</span>${S.me.is_admin ? '<span class="nx-2 y">Schedule a match ›</span>' : ''}</span>${S.me.is_admin ? '<span class="go">›</span>' : ''}</${S.me.is_admin ? 'a' : 'div'}>`;
  const L = squadLists(m), st = m.my_status, mine = L.byPid[S.me.id];
  const day0 = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day0(dt(m.starts_at)) - day0(new Date())) / 864e5);
  const sub = m.clock_started ? 'live' : days < 0 ? '' : days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
  const me = S.me.is_spectator ? (st === 'watch' ? '<span class="c">👀 Watching</span>' : '<span class="c">👀 Spectator</span>')
    : !st ? (m.clock_started ? '' : '<span class="y">You haven\'t replied</span>')
    : mine?.reserve ? `<span class="y">Waiting list #${L.res.findIndex((a) => a.player_id === S.me.id) + 1}</span>`
    : st === 'in' ? '<span class="g">You\'re in</span>' : st === 'watch' ? '<span class="c">👀 Watching</span>' : '<span class="r">You\'re out</span>';
  const lo = Date.parse(m.live_opens_at);
  const live = m.clock_started ? '<span class="r"><span class="flash">●</span> Live now</span>'
    : m.live_open ? '<span class="r">● Live score is open</span>'
    : days === 0 && lo > Date.now() ? `<span class="dim">Live score opens ${fmtTime(m.live_opens_at)}</span>` : '';
  const bits = [`${L.ins.length}/${m.capacity} in`, L.res.length ? `${L.res.length} waiting` : '', me].filter(Boolean).join(' · ');
  return `<a class="nxt" href="#/match"><span class="nx-b"><span class="nx-l">Next match${sub ? ` · ${sub}` : ''}</span>
    <span class="nx-1">${fmtShort(m.starts_at)} · <span class="y">${fmtTime(m.starts_at)}</span> · ${esc(m.location || 'Location TBA')}</span>
    <span class="nx-2">${bits}</span>${live ? `<span class="nx-2">${live}</span>` : ''}</span><span class="go">›</span></a>`;
}

// "THIS SEASON": top 3 of the table + leaders, from /api/stats
function seasonHtml(st) {
  const rows = (st?.players || []).filter((p) => p.played > 0);
  if (!rows.length) return '';
  const top = [...rows].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name)).slice(0, 3);
  // leader of one stat (ties: first + "+n")
  const lead = (key, min = 1, filter = () => true) => {
    const list = rows.filter((p) => filter(p) && p[key] != null && p[key] >= min).sort((a, b) => b[key] - a[key] || a.name.localeCompare(b.name));
    if (!list.length) return null;
    const tied = list.filter((p) => p[key] === list[0][key]).length - 1;
    return { p: list[0], v: list[0][key], more: tied };
  };
  const tile = (ico, label, x, fmt = (v) => v) => (x ? `<a class="ss-t" href="#/player/${x.p.id}"><span class="ss-l">${ico} ${label}</span>
    <span class="ss-n">${esc(shortName(x.p.name))}${x.more ? ` <span class="dim">+${x.more}</span>` : ''}</span><b class="ss-v">${fmt(x.v)}</b></a>` : '');
  const tiles = [
    tile('⚽', 'Top scorer', lead('goals')), tile('🅰', 'Assists', lead('assists')),
    tile('★', 'MOTM', lead('motm')), tile('⭐', 'Best rated', lead('rtg', 0, (p) => p.rated >= 3), (v) => v.toFixed(1)),
  ].filter(Boolean);
  return `<section class="season"><div class="ph2">This season<span class="spacer"></span><span class="sub">${st.total_played} played</span><a class="btn sm" href="#/stats">Table ›</a></div>
    <div class="ss-top">${top.map((p, i) => `<a class="ss-r ${p.id === S.me.id ? 'me' : ''}" href="#/player/${p.id}"><span class="rk">${i + 1}</span><span class="nm">${esc(p.name)}</span><b>${fmtPts(p.points)}</b><span class="u">pts</span></a>`).join('')}</div>
    ${tiles.length ? `<div class="ss-grid">${tiles.join('')}</div>` : ''}</section>`;
}

function pollTeaser(p) {
  if (!p || p.status !== 'open') return '';
  return `<a class="pollrow" href="#/poll"><span class="lb">🍽 Poll</span><span class="hl">${esc(p.title)}<small>${p.total_votes} voted</small></span>
    <span class="go">${p.my_vote ? 'See ›' : 'Vote ›'}</span></a>`;
}

async function viewHome(v) {
  const seq = S.routeSeq, H = S.home;
  let todo = [], stats = null, poll = null;
  const loadTodo = () => api('GET', '/api/todo').then((r) => (todo = r.items)).catch(() => {});
  await Promise.all([loadPlayers(), loadMatches(), loadTodo(),
    api('GET', '/api/stats').then((r) => (stats = r)).catch(() => {}),
    api('GET', '/api/polls/current').then((r) => (poll = r.poll)).catch(() => {})]);
  const get = (id) => (id ? api('GET', `/api/matches/${id}`).then((r) => r.match) : null);
  let [m, lm] = await Promise.all([get(S.nextId), S.lastId && S.lastId !== S.nextId ? get(S.lastId).catch(() => null) : null, loadNews().catch(() => {})]);
  const draw = () => {
    if (!v.isConnected || seq !== S.routeSeq) return;
    const liveNow = m && m.status === 'upcoming' && m.clock_started;
    const td = todoHtml(todo.filter((t) => !(m && t.match_id === m.id && ((t.type === 'predict' && m.predictions?.mine) || (t.type === 'reply' && m.my_status)))));
    // admin alerts for the next and the last match, folded under one row
    const al = S.me.is_admin ? [[m, 'm'], [lm, 'l']].filter(([x]) => x).map(([x, k]) => [alertsHtml(x), k]).filter(([h]) => h) : [];
    const n = alertCount(m) + alertCount(lm);
    const alerts = al.length ? `<div class="adm homealr ${H.alr ? 'open' : ''}"><button class="adm-t">📣 Alerts${n ? ` (${n})` : ''}<span class="spacer"></span>${n ? '<span class="nb">NEW</span>' : ''}<span class="arr">${H.alr ? '▾' : '▸'}</span></button>
      <div class="adm-b">${al.map(([h, k]) => `<div class="adm-al" data-al="${k}">${h}</div>`).join('')}</div></div>` : '';
    const news = (S.news || []).slice(0, 5);
    const newsHtml = news.length ? `<section class="homenews"><div class="ph2">News${S.newsUnread ? ` <span class="nb">${S.newsUnread} NEW</span>` : ''}<span class="spacer"></span><a class="btn sm" href="#/news">All news ›</a></div>
      <div class="hn-b">${news.map((x) => newsItem(x, false)).join('')}</div></section>` : '';
    v.innerHTML = `${liveNow ? liveTopHtml(m) : ''}${td}${teaserHtml(m)}${lm ? lastResultHtml(lm) : ''}${prevRow(true)}${alerts}${pollTeaser(poll)}${seasonHtml(stats)}${newsHtml}`;
    if (lm) bindPhoto(v, lm, (nl) => { lm = nl; draw(); });
    $$('.adm-al', v).forEach((el) => bindAlerts(el, el.dataset.al === 'm' ? m : lm, draw));
    const at = $('.adm-t', v);
    if (at) at.onclick = () => {
      H.alr = at.parentElement.classList.toggle('open');
      $('.arr', at).textContent = H.alr ? '▾' : '▸';
      try { sessionStorage.setItem('fm_alr', H.alr ? '1' : '0'); } catch {}
    };
  };
  draw();
  liveRefresh(v, seq, () => m, (nm) => { m = nm; draw(); });
}

async function viewMatch(id, focus) {
  const v = mount('match');
  if (!id) return viewNext(v);
  await Promise.all([loadPlayers(), loadMatches()]);
  const [{ match: m }] = await Promise.all([api('GET', `/api/matches/${id}`), loadNews().catch(() => {})]);
  const render = (m) => {
    const open = m.status === 'upcoming';
    const played = m.status === 'played' && m.score_a != null;
    const liveNow = m.status === 'upcoming' && m.clock_started;
    v.innerHTML = `
    ${liveNow ? `<a class="livestrip" href="#/live/${m.id}"><span><span class="flash">●</span> LIVE</span> <b><span class="chip-team A"></span> ${m.score_a ?? 0}-${m.score_b ?? 0} <span class="chip-team B" style="outline:1px solid #fff"></span></b> <span>WATCH ›</span></a>` : ''}
    ${S.me.is_admin && m.status === 'played' ? `<div class="md-adm"><a class="btn ghost" href="#/admin/matches/${m.id}">✎ Edit match</a>${m.can_edit_goals ?? true ? `<a class="btn ghost" href="#/live/${m.id}">⚽ Edit goals</a>` : ''}</div>` : ''}
    ${S.me.is_admin ? alertsHtml(m) : ''}
    ${newsStrip()}
    <div class="grid2">
      <div>
        <div class="panel"><div class="panel-h${id === S.nextId && open ? ' k-ye' : ''}">${id === S.nextId ? 'Next Match' : 'Match'}<span class="spacer"></span>
          ${S.me.is_admin ? `<button class="btn sm" data-act="share">Share to WhatsApp</button> <a class="btn sm" href="#/admin/matches/${m.id}">Edit</a>` : ''}</div>
          <div class="panel-b">
            ${fixtureHeader(m)}
            ${played ? `<div class="scoreline">${esc(m.team_a_name)} ${m.score_a} – ${m.score_b} ${esc(m.team_b_name)}<small>Full time</small></div>` : ''}
            ${choiceHtml(m)}
          </div>
        </div>
        ${m.goals.length || played ? `<div class="panel"><div class="panel-h${played ? ' k-gr' : ''}">${played ? 'Result' : 'Goals'}<span class="spacer"></span>${played ? '<button class="btn sm" id="report">Share report</button>' : ''}</div><div class="panel-b">${m.goals.length ? scorersHtml(m) + goalTimeline(m) : '<span class="dim">No goals were recorded live.</span>'}${pointsHtml(m)}</div></div>` : ''}
        ${photoPanel(m)}
        ${videoPanel(m)}
        ${m.predictions ? predHtml(m) : ''}
        ${m.motm ? motmHtml(m) : ''}
        ${m.picks ? picksPanel(m) : m.ratings ? ratingsPanel(m) : ''}
        <div class="panel"><div class="panel-h">Teams</div><div class="panel-b">
          ${m.lineup_published ? `<div class="btn-row"><a class="btn" href="#/tactics/${m.id}">View line-up ›</a>
              ${m.status === 'played' && m.can_edit_goals ? `<a class="btn ghost" href="#/live/${m.id}">Edit goals</a>` : ''}</div>`
            : S.me.is_admin ? `<p class="muted">Teams not published yet.</p><a class="btn primary" href="#/tactics/${m.id}">Pick teams ›</a>`
            : '<p class="muted">The manager hasn\'t announced the teams yet.</p>'}
        </div></div>
      </div>
      <div class="panel"><div class="panel-h">Squad<span class="spacer"></span>${(open && !S.me.is_spectator) || S.me.is_admin ? '<button class="btn sm" data-act="guest">+ Guest</button>' : ''}<span class="sub">${S.me.is_admin && m.attendance.some((a) => a.status === 'in' && !a.reserve)
          ? `${m.attendance.filter((a) => a.status === 'in' && !a.reserve && a.paid).length}/${m.attendance.filter((a) => a.status === 'in' && !a.reserve).length} paid` : 'first come, first served'}</span></div>
        <div class="table-wrap"><table class="fm"><thead><tr><th class="num">#</th><th></th><th>Name</th><th class="hide-sm">Pos</th><th class="hide-sm">Ability</th><th>Paid</th><th></th></tr></thead>
        <tbody>${squadRows(m)}</tbody></table></div>
      </div>
    </div>`;
    bindMatch(v, m, render);
    bindPred(v, m, render);
    $$('[data-vote]', v).forEach((b) => (b.onclick = async () => {
      try { const r = await api('POST', `/api/matches/${m.id}/motm`, { player_id: Number(b.dataset.vote) }); render(r.match); toast('Vote saved'); } catch (e) { fail(e); }
    }));
    const rp = $('#report', v);
    if (rp) rp.onclick = () => shareReport(m);
    bindPhoto(v, m, (nm) => render(nm));
    const vs = $('#vidshare', v);
    if (vs) vs.onclick = () => shareVideo(m);
    const ve = $('#videdit', v);
    if (ve) ve.onclick = () => videoForm(m, (nm) => render(nm));
    if (S.me.is_admin) bindAlerts(v, m, () => render(m));
    if (focus) { const t = document.getElementById(focus); if (t) { t.scrollIntoView({ block: 'start' }); t.classList.add('focus'); } focus = null; }
  };
  render(m);
}

function newsStrip() {
  const recent = (S.news || []).filter((n) => n.pinned || Date.now() - new Date(n.created_at) < 14 * 864e5).slice(0, 3);
  return recent.length ? `<div class="panel newsstrip"><div class="panel-h"><span>News</span>${S.newsUnread ? `<span class="nb flash">${S.newsUnread} NEW</span>` : ''}<span class="spacer"></span><a class="btn sm" href="#/news">All news ›</a></div>
      <div class="panel-b">${recent.map((n) => newsItem(n, false)).join('')}</div></div>` : '';
}

// ---------- personal to-do on the main page ----------
function todoHtml(items) {
  if (!items || !items.length) return '';
  const hours = (iso) => (Date.parse(iso) - Date.now()) / 3.6e6;
  const left = (iso) => { const h = hours(iso); return h < 1 ? 'closes soon' : h < 24 ? `${Math.round(h)}h left` : `to ${DAYS[dt(iso).getDay()]}`; };
  const row = (t, i) => {
    const [href, ico, text, tm, hot] =
      t.type === 'reply' ? ['#/match', '✋', `Reply for ${DAYS_FULL[dt(t.starts_at).getDay()]}`, t.capacity - t.count_in > 0 ? `${t.capacity - t.count_in} spot${t.capacity - t.count_in > 1 ? 's' : ''} left` : 'full', true]
      : t.type === 'motm' ? [`#/match/${t.match_id}/motm`, '★', 'Vote man of the match', left(t.closes_at), hours(t.closes_at) < 24]
      : t.type === 'rate' ? [`#/rate/${t.match_id}`, '⭐', `Rate the players${t.done ? ` ${t.done}/${t.total}` : ''}`, left(t.closes_at), hours(t.closes_at) < 12]
      : t.type === 'picks' ? [`#/rate/${t.match_id}`, '⭐', `Pick the best 3 (${t.done || 0}/3)`, left(t.closes_at), hours(t.closes_at) < 12]
      : t.type === 'poll' ? ['#/poll', '🍽', `Vote: ${t.title}`, `to ${DAYS[dt(t.closes_at).getDay()]}`, hours(t.closes_at) < 12]
      : t.type === 'email' ? ['#/email', '📧', 'Add your email', '10 sec', false]
      : [`#/match/${t.match_id}/predict`, '🔮', `Predict ${DAYS[dt(t.starts_at).getDay()]}'s score`, `${t.count} guess${t.count === 1 ? '' : 'es'}`, false];
    const urgent = (i === 0 && t.type === 'reply') || (t.closes_at && hours(t.closes_at) < 12);
    // MOTM / rate: which match (two rows of the same kind must be told apart)
    const sub = (t.type === 'motm' || t.type === 'rate' || t.type === 'picks') && t.label ? `${t.label}${t.starts_at ? ` · ${fmtShort(t.starts_at)}` : ''}` : '';
    return `<a class="td2-r ${urgent ? 'urgent' : ''}" ${href ? `href="${href}"` : `data-todo="${t.type}"`}><span class="ti">${ico}</span><span class="tt">${esc(text)}${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="tm ${hot ? 'hot' : ''}">${esc(tm)}</span><span class="go">›</span></a>`;
  };
  return `<section class="td2"><div class="td2-h">Your to-do · ${items.length}</div>${items.map(row).join('')}</section>`;
}

// ---------- player ratings ----------
function ratingsPanel(m) {
  const R = m.ratings;
  const closes = `${fmtShort(R.closes_at)} ${fmtTime(R.closes_at)}`;
  if (R.open) {
    const done = Object.keys(R.mine).length;
    return `<div class="panel"><div class="panel-h k-ye">⭐ Player ratings<span class="spacer"></span><span class="sub">${R.raters}/${R.eligible} rated</span></div><div class="panel-b">
      ${R.can_rate ? `<a class="btn ${done < R.to_rate ? 'primary flash-soft' : 'ghost'}" href="#/rate/${m.id}" style="width:100%">${done ? `⭐ Your ratings: ${done}/${R.to_rate} — edit` : '⭐ Rate the players (1 min)'}</a>` : '<span class="muted">Only players who played (or watched) can rate.</span>'}
      <p class="dim" style="font-size:17px;margin:6px 0 0">Open until ${closes}. Averages are revealed when rating closes.</p></div></div>`;
  }
  if (!R.results.length) return '';
  return `<div class="panel"><div class="panel-h k-gr">⭐ Player ratings<span class="spacer"></span><span class="sub">${R.raters} raters</span></div><div class="panel-b rlist">
    ${R.results.filter((r) => S.pmap[r.player_id]).map((r, i) => { const team = m.lineup.find((l) => l.player_id === r.player_id)?.team;
      return `<div class="rrow"><span class="dim">${i + 1}</span><span class="chip-team ${team}"></span><a class="plink nm" href="#/player/${r.player_id}">${esc(shortName(S.pmap[r.player_id].name).toUpperCase())}</a>
        <span class="rbar"><i style="width:${r.avg * 10}%" class="${ratingCls(r.avg)}"></i></span><b class="${ratingCls(r.avg)}">${r.avg.toFixed(1)}</b>${i === 0 ? ' <span class="y">★</span>' : ''}</div>`; }).join('')}
  </div></div>`;
}
const ratingCls = (x) => (x >= 8 ? 'g' : x >= 6.5 ? 'y' : x >= 5 ? 'c' : 'r');

// ---------- v33 picks: best attacker / defender / keeper (P312, replaces ratings for new matches) ----------
const PICK_KINDS = [['attack', '⚔', 'Best attacker'], ['defence', '🛡', 'Best defender'], ['keeper', '🧤', 'Best keeper']];
const picksDone = (P) => PICK_KINDS.filter(([k]) => P.mine[k] != null).length;
const picksLeft = (iso) => { const h = (Date.parse(iso) - Date.now()) / 3.6e6; return h < 1 ? 'closes soon' : `closes in ${Math.round(h)}h`; };
const pickTeam = (m, pid) => m.lineup.find((l) => l.player_id === pid)?.team || '';
function pickResultsHtml(m) {
  const P = m.picks, R = P.results;
  if (!R) return '';
  const any = PICK_KINDS.some(([k]) => R[k].length);
  if (!any) return '<p class="muted" style="margin:6px 0 0">No picks were made.</p>';
  return `<div class="pk-res">${PICK_KINDS.map(([k, ico, lbl]) => `<div class="pk-rk"><div class="pk-rh">${ico} ${esc(lbl.toUpperCase())}</div>
    ${R[k].length ? R[k].map((r, i) => `<div class="pk-rr${i === 0 ? ' top' : ''}"><span class="dim">${i + 1}</span><span class="chip-team ${pickTeam(m, r.player_id)}"></span>
      <a class="plink nm" href="#/player/${r.player_id}">${esc(pname(r.player_id).toUpperCase())}</a><b>${r.n} vote${r.n === 1 ? '' : 's'}</b></div>`).join('')
      : '<div class="dim pk-rr">–</div>'}</div>`).join('')}</div>`;
}
function picksPanel(m) {
  const P = m.picks;
  const closes = `${fmtShort(P.closes_at)} ${fmtTime(P.closes_at)}`;
  if (P.open) {
    const done = picksDone(P);
    return `<div class="panel" id="picks"><div class="panel-h k-ye">⭐ Picks<span class="spacer"></span><span class="sub">${P.voters}${P.eligible != null ? `/${P.eligible}` : ''} voted</span></div><div class="panel-b">
      ${P.can_pick ? `<a class="btn ${done < 3 ? 'primary flash-soft' : 'ghost'}" href="#/rate/${m.id}" style="width:100%">${done ? `⭐ Your picks: ${done}/3 — edit ›` : '⭐ Pick the best 3 ›'}</a>` : '<span class="muted">Only players who played (or watched) can pick.</span>'}
      <p class="dim" style="font-size:17px;margin:6px 0 0">Best attacker, defender and keeper. Open until ${closes}. Results are shown when picks close.</p>
      ${S.me.is_admin && P.results ? `<div class="pk-adm"><div class="dim">ADMIN PREVIEW (hidden from players until close)</div>${pickResultsHtml(m)}</div>` : ''}</div></div>`;
  }
  return `<div class="panel" id="picks"><div class="panel-h k-gr">⭐ Picks<span class="spacer"></span><span class="sub">Votes: ${P.voters}</span></div><div class="panel-b">${pickResultsHtml(m)}</div></div>`;
}
function viewPicks(v, m) {
  const head = (P) => `<div class="panel-b"><div class="y" style="text-align:center;font-size:24px">${esc(m.team_a_name.toUpperCase())} ${m.score_a ?? 0}-${m.score_b ?? 0} ${esc(m.team_b_name.toUpperCase())}</div>
    <p class="dim" style="font-size:17px;margin:4px 0 0;text-align:center">${fmtShort(m.starts_at)}${P.open ? ` · open until ${fmtShort(P.closes_at)} ${fmtTime(P.closes_at)}` : ' · closed'}</p></div>`;
  const back = `<div class="btn-row" style="justify-content:space-between;margin-top:12px"><a class="btn ghost" href="#/match/${m.id}">‹ Match</a></div>`;
  const draw = () => {
    const P = m.picks;
    if (!P.open || !P.can_pick) {
      v.innerHTML = `<div class="panel"><div class="panel-h ${P.open ? '' : 'k-gr'}">⭐ Picks<span class="spacer"></span><span class="sub">Votes: ${P.voters}</span></div>${head(P)}
        <div class="panel-b">${P.open ? `<p class="muted" style="margin-top:0">Only players who played in (or watched) this match can pick.</p>${S.me.is_admin && P.results ? `<div class="pk-adm"><div class="dim">ADMIN PREVIEW</div>${pickResultsHtml(m)}</div>` : ''}`
          : pickResultsHtml(m)}${back}</div></div>`;
      return;
    }
    const { g } = goalTally(m);
    const order = (ids) => [...ids].filter((id) => S.pmap[id]).sort((x, y) => pickTeam(m, x).localeCompare(pickTeam(m, y)) || pname(x).localeCompare(pname(y)));
    const btn = (k, pid) => { const me = pid === S.me.id, on = P.mine[k] === pid;
      return `<button class="pk-b ${on ? 'on' : ''}" data-k="${k}" data-pid="${pid}" ${me ? 'disabled' : ''}><span class="chip-team ${pickTeam(m, pid)}"></span><span class="nm">${esc(pname(pid).toUpperCase())}</span>${g[pid] ? `<span class="gl">${'⚽'.repeat(Math.min(g[pid], 3))}</span>` : ''}${on ? '<span class="ck">✓</span>' : ''}</button>`; };
    const section = ([k, ico, lbl]) => { const ids = order(k === 'keeper' ? P.keepers : P.outfield);
      return `<div class="pk-sec"><div class="pk-h">${ico} ${esc(lbl.toUpperCase())}<span class="spacer"></span><span class="${P.mine[k] != null ? 'g' : 'dim'}">${P.mine[k] != null ? '✓ picked' : 'tap one'}</span></div>
        ${ids.length ? `<div class="pk-grid">${ids.map((pid) => btn(k, pid)).join('')}</div>` : '<p class="dim" style="margin:4px 0">Nobody to pick here.</p>'}</div>`; };
    const done = picksDone(P);
    v.innerHTML = `<div class="panel"><div class="panel-h k-ye">⭐ Pick the best 3<span class="spacer"></span><span class="sub">${done}/3 picks · ${picksLeft(P.closes_at)}</span></div>${head(P)}
      <div class="panel-b"><p class="dim" style="font-size:17px;margin:0 0 4px">One tap saves, tap again to clear. Any player from either team, not yourself. Private until picks close.</p>
      ${PICK_KINDS.map(section).join('')}
      ${S.me.is_admin && P.results ? `<div class="pk-adm"><div class="dim">ADMIN PREVIEW (hidden from players until close)</div>${pickResultsHtml(m)}</div>` : ''}
      <div class="btn-row" style="justify-content:space-between;margin-top:12px"><a class="btn ghost" href="#/match/${m.id}">‹ Match</a>
        <a class="btn ${done >= 3 ? 'primary' : ''}" href="#/match/${m.id}">${done >= 3 ? '✓ Done' : `Done (${done}/3)`}</a></div></div></div>`;
    $$('.pk-b[data-k]', v).forEach((b) => (b.onclick = async () => {
      const k = b.dataset.k, pid = Number(b.dataset.pid);
      const val = m.picks.mine[k] === pid ? null : pid;
      const prev = m.picks.mine[k];
      m.picks.mine[k] = val; draw();
      try { const r = await api('POST', `/api/matches/${m.id}/picks`, { [k]: val }); m = r.match; draw(); toast(val == null ? 'Cleared' : 'Saved'); }
      catch (e) { m.picks.mine[k] = prev; draw(); fail(e); }
    }));
  };
  draw();
}

async function viewRate(id) {
  const v = mount('match');
  await loadPlayers();
  let m = (await api('GET', `/api/matches/${id}`)).match;
  if (m.picks) return viewPicks(v, m);          // v33: matches ended from 10 Dec 2026 on use picks
  const R = m.ratings;
  if (!R || !R.open || !R.can_rate) {
    v.innerHTML = `<div class="panel"><div class="panel-h">Rate the players</div><div class="empty-state"><div class="ico">${!R ? 'NOT YET' : !R.open ? 'CLOSED' : 'PLAYERS ONLY'}</div>
      <p>${!R ? 'Ratings open after full time.' : !R.open ? 'Rating for this match has closed.' : 'Only players who played in (or watched) this match can rate.'}</p><a class="btn" href="#/match/${id}">‹ Match</a></div></div>`;
    return;
  }
  const mine = { ...R.mine };
  const { g, a } = goalTally(m);
  const team = (t) => m.lineup.filter((l) => l.team === t && l.player_id !== S.me.id && S.pmap[l.player_id]).sort((x, y) => x.slot - y.slot);
  const inLineup = new Set(m.lineup.map((l) => l.player_id));
  const extra = (m.played_ids || []).filter((pid) => !inLineup.has(pid) && pid !== S.me.id && S.pmap[pid]).map((pid) => ({ player_id: pid, slot: 999 }));
  const row = (l) => { const p = S.pmap[l.player_id], cur = mine[l.player_id];
    return `<div class="rate-row" data-pid="${l.player_id}"><div class="rn"><span class="nm">${esc(p.name.toUpperCase())}</span>
      <span class="ra" title="Ability">${stars(p.rating)}</span><span class="rx">${l.slot === 0 ? '🧤' : ''}${'⚽'.repeat(g[l.player_id] || 0)}${a[l.player_id] ? ` <span class="c">${'A'.repeat(a[l.player_id])}</span>` : ''}</span><span class="rs ${cur ? ratingCls(cur) : 'dim'}">${cur ?? '–'}</span></div>
      <div class="rbtns">${Array.from({ length: 10 }, (_, i) => i + 1).map((n) => `<button class="rb ${cur === n ? 'on' : ''}" data-s="${n}">${n}</button>`).join('')}</div></div>`; };
  const draw = () => {
    const done = Object.keys(mine).length;
    v.innerHTML = `<div class="panel"><div class="panel-h k-ye">⭐ Rate the players<span class="spacer"></span><span class="sub">${done}/${R.to_rate}</span></div>
      <div class="panel-b"><div class="y" style="text-align:center;font-size:24px">${esc(m.team_a_name.toUpperCase())} ${m.score_a}-${m.score_b} ${esc(m.team_b_name.toUpperCase())}</div>
      <p class="dim" style="font-size:17px;margin:4px 0 0;text-align:center">1 = awful · 5 = ok · 10 = legend. Anonymous — only averages are shown, after ${fmtShort(R.closes_at)} ${fmtTime(R.closes_at)}. Saved as you tap; tap again to clear.</p></div>
      ${['A', 'B'].map((t) => `<div class="rteam ${t}">${esc((t === 'A' ? m.team_a_name : m.team_b_name).toUpperCase())}</div>${team(t).map(row).join('')}`).join('')}
      ${extra.length ? `<div class="rteam">ALSO PLAYED</div>${extra.map(row).join('')}` : ''}
      <div class="btn-row" style="justify-content:space-between;margin-top:12px"><a class="btn ghost" href="#/match/${m.id}">‹ Match</a>
        <a class="btn ${done >= R.to_rate ? 'primary' : ''}" href="#/match/${m.id}">${done >= R.to_rate ? '✓ Done' : `Done (${done}/${R.to_rate})`}</a></div></div>`;
    $$('.rate-row', v).forEach((r) => $$('[data-s]', r).forEach((b) => (b.onclick = async () => {
      const pid = Number(r.dataset.pid), n = Number(b.dataset.s);
      const val = mine[pid] === n ? null : n;
      const prev = mine[pid];
      if (val == null) delete mine[pid]; else mine[pid] = val;
      draw();
      try { await api('POST', `/api/matches/${m.id}/ratings`, { scores: { [pid]: val } }); }
      catch (e) { if (prev == null) delete mine[pid]; else mine[pid] = prev; draw(); fail(e); }
    })));
  };
  draw();
}

// ---------- score predictions ----------
function predHtml(m) {
  const P = m.predictions;
  if (!P) return '';
  const A = esc(m.team_a_name.toUpperCase()), B = esc(m.team_b_name.toUpperCase());
  if (!P.locked) {
    const a = P.mine ? P.mine.a : 0, b = P.mine ? P.mine.b : 0;
    return `<div class="panel" id="predict"><div class="panel-h k-ye">🔮 Predict the score<span class="spacer"></span><span class="sub">${P.count} guess${P.count === 1 ? '' : 'es'}</span></div>
      <div class="panel-b"><div class="pred" id="predf" data-a="${a}" data-b="${b}">
        <div class="pside"><div class="pt A">${A}</div><div class="pstep"><button class="btn sm" data-step="a:-1">−</button><span class="pn" id="pa">${a}</span><button class="btn sm" data-step="a:1">+</button></div></div>
        <div class="pdash">-</div>
        <div class="pside"><div class="pt B">${B}</div><div class="pstep"><button class="btn sm" data-step="b:-1">−</button><span class="pn" id="pb">${b}</span><button class="btn sm" data-step="b:1">+</button></div></div>
      </div>
      <div class="btn-row" style="justify-content:center;margin-top:8px"><button class="btn primary" id="predsave">${P.mine ? 'Update guess' : 'Save guess'}</button>${P.mine ? '<button class="btn sm ghost" id="predclear">Remove</button>' : ''}</div>
      ${P.mine?.flipped ? `<p class="y" style="font-size:17px;text-align:center;margin:8px 0 0">⇄ You were moved to the other team, so your guess was flipped to keep its meaning. Change it if you like.</p>` : ''}
      <p class="dim" style="font-size:17px;text-align:center;margin:8px 0 0">${P.mine ? `Your guess: <span class="y">${P.mine.a}-${P.mine.b}</span> · ` : ''}Hidden until kick-off. Exact score +3, right result +1 in the Predictor league.</p></div></div>`;
  }
  if (!P.list.length) return '';
  const played = m.status === 'played';
  const rows = [...P.list].sort((x, y) => (y.score ?? 0) - (x.score ?? 0)).map((x) => `<div class="prow ${x.player_id === S.me.id ? 'me' : ''}">
    <span class="nm">${esc(pname(x.player_id).toUpperCase())}</span><span class="y">${x.a}-${x.b}</span>
    ${played ? `<span class="${x.score === 3 ? 'g' : x.score === 1 ? 'c' : 'dim'}">${x.score === 3 ? '🔮 +3' : x.score === 1 ? '+1' : '0'}</span>` : ''}</div>`).join('');
  return `<div class="panel"><div class="panel-h${played ? ' k-gr' : ''}">🔮 Predictions<span class="spacer"></span><span class="sub">${played ? 'final' : 'locked'}</span></div>
    <div class="panel-b"><div class="plist">${rows}</div></div></div>`;
}

// ---------- points earned in a match ----------
function pointsHtml(m) {
  const e = Object.entries(m.points || {}).filter(([pid]) => S.pmap[pid]).sort((a, b) => b[1].pts - a[1].pts);
  if (!e.length) return '';
  return `<div class="c" style="margin-top:10px">POINTS THIS MATCH</div><div class="mpts">${e.map(([pid, x]) => {
    const team = m.lineup.find((l) => l.player_id === Number(pid))?.team;
    return `<a class="plink" href="#/player/${pid}"><span class="chip-team ${team}"></span> ${esc(shortName(S.pmap[pid].name).toUpperCase())}${x.gk ? ' 🧤' : ''}
      <b class="${x.pts >= 0 ? 'y' : 'r'}">${x.pts > 0 ? '+' : ''}${fmtPts(x.pts)}</b></a>`;
  }).join('')}</div>${gkBreakdown(m)}`;
}
function gkBreakdown(m) {
  const keepers = Object.entries(m.points || {}).filter(([pid, x]) => x.gk && S.pmap[pid]);
  if (!keepers.length) return '';
  return `<div class="gkb">${keepers.map(([pid, x]) => `<div>🧤 <b>${esc(shortName(S.pmap[pid].name).toUpperCase())}</b>: ${x.conceded} conceded ·
    ${x.timed ? (x.live_goals ? `<span class="g">${x.blocks} clean block${x.blocks === 1 ? '' : 's'}</span> · keeper bonus <b class="g">+${fmtPts(x.gk_pts || 0)}</b>` : '<span class="r">goals not recorded live — no keeper points</span>')
      : `<span class="r">clock not started — no keeper points</span>${S.me.is_admin ? ` <a class="c" href="#/live/${m.id}">[set kick-off]</a>` : ''}`}</div>`).join('')}</div>`;
}

// ---------- goals / motm helpers ----------
const pname = (id) => (id && S.pmap[id] ? shortName(S.pmap[id].name) : '?');
function goalTally(m) {
  const g = {}, a = {};
  for (const x of m.goals) {
    if (!x.own_goal && x.scorer_id) g[x.scorer_id] = (g[x.scorer_id] || 0) + 1;
    if (x.assist_id) a[x.assist_id] = (a[x.assist_id] || 0) + 1;
  }
  return { g, a };
}
// Goal time: match minute when the clock was started with Kick off, otherwise the clock time it was recorded.
// Uses the server's goal.minute; falls back to computing it when an older server doesn't send it.
function goalTime(m, g) {
  if (m.clock_started && m.kicked_off_at) {
    const min = g.minute !== undefined ? g.minute : matchMinute(Date.parse(g.created_at) - Date.parse(m.kicked_off_at));
    if (min != null && min >= 1 && min <= 200) return { label: `${min}'`, minute: true };
  }
  return { label: fmtTime(g.created_at), minute: false };
}
function goalTimeline(m) {
  let a = 0, b = 0;
  const rows = [...m.goals].sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at) || x.id - y.id).map((g) => {
    g.team === 'A' ? a++ : b++;
    const t = goalTime(m, g);
    return `<div class="tl ${g.team}"><span class="tm ${t.minute ? 'c' : 'dim'}">${t.label}</span><span class="chip-team ${g.team}"></span>
      <span class="who"><a class="plink" href="#/player/${g.scorer_id}">${esc(pname(g.scorer_id).toUpperCase())}</a>${g.own_goal ? ' <span class="r">OG</span>' : ''}${g.assist_id ? ` <span class="c">(${esc(pname(g.assist_id))})</span>` : ''}</span>
      <span class="sc y">${a}-${b}</span></div>`;
  }).join('');
  const clockNote = m.clock_started ? '' : `<div class="dim note" style="margin-top:4px">Times are when each goal was recorded (kick-off wasn't pressed).</div>`;
  return `<div class="timeline">${rows}</div>${clockNote}`;
}
function scorersHtml(m) {
  const side = (team) => {
    const list = [];
    const seen = {};
    for (const x of m.goals.filter((x) => x.team === team)) {
      const key = x.own_goal ? `og${x.scorer_id}` : x.scorer_id;
      if (seen[key]) { seen[key].n++; continue; }
      seen[key] = { n: 1, name: pname(x.scorer_id) + (x.own_goal ? ' (OG)' : '') }; list.push(seen[key]);
    }
    return list.map((s) => `${esc(s.name.toUpperCase())}${s.n > 1 ? ' ' + s.n : ''}`).join(', ') || '<span class="dim">—</span>';
  };
  return `<div class="scorers"><div><span class="chip-team A"></span> <b class="y">${m.score_a ?? 0}</b> ${side('A')}</div>
    <div><span class="chip-team B"></span> <b class="y">${m.score_b ?? 0}</b> ${side('B')}</div></div>`;
}
function motmHtml(m) {
  const mo = m.motm;
  const played = m.played_ids || [...new Set(m.lineup.map((l) => l.player_id))];
  const { g, a } = goalTally(m);
  const badge = (pid) => `${'⚽'.repeat(g[pid] || 0)}${' A'.repeat(a[pid] || 0)}`;
  const closes = new Date(mo.closes_at);
  if (!mo.open) {
    if (!mo.winners.length) return `<div class="panel"><div class="panel-h">Man of the match</div><div class="panel-b muted">No votes were cast.</div></div>`;
    const ranked = Object.entries(mo.counts).sort((x, y) => y[1] - x[1]).slice(0, 5);
    return `<div class="panel"><div class="panel-h k-gr">★ Man of the match</div><div class="panel-b">
      <div class="motm-win flash-once">${mo.winners.map((w) => esc((S.pmap[w]?.name || '?').toUpperCase())).join(' &amp; ')}</div>
      <table class="fm"><tbody>${ranked.map(([pid, n]) => `<tr><td class="name">${esc(S.pmap[pid]?.name || '?')}</td><td class="num y">${n} vote${n > 1 ? 's' : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  return `<div class="panel" id="motm"><div class="panel-h k-ye">★ Vote: man of the match</div><div class="panel-b">
    <p class="muted" style="margin-top:0">${mo.can_vote ? 'Pick one (not yourself).' : 'Only players who played (or watched) can vote.'}
    Closes ${DAYS[closes.getDay()]} ${fmtTime(closes.toISOString())}. <span class="y">${mo.votes}/${mo.voters} voted</span></p>
    ${mo.can_vote ? played.filter((pid) => pid !== S.me.id && S.pmap[pid]).map((pid) =>
      `<button class="pbtn ${mo.my_vote === pid ? 'me' : ''}" data-vote="${pid}">${esc(S.pmap[pid].name)}<span class="g">${badge(pid)}${mo.my_vote === pid ? ' ✓ YOUR VOTE' : ''}</span></button>`).join('') : ''}
  </div></div>`;
}

// Entry to the live score (on the Teams page). Opens 30 min before kick-off.
function liveEntry(m) {
  if (m.status === 'played') return (m.can_edit_goals ?? S.me.is_admin) ? `<div class="liveentry done"><a class="btn ghost" href="#/live/${m.id}">Edit goals ›</a></div>` : '';
  if (m.live_open) return `<div class="liveentry"><a class="btn danger live-go" href="#/live/${m.id}"><span class="flash">●</span> ${m.clock_started ? 'LIVE NOW — open live score' : 'LIVE SCORE'} ›</a>
    <div class="dim">${m.clock_started ? 'Record goals as they happen.' : 'Press ▶ Kick off there when the game actually starts.'}</div></div>`;
  return `<div class="liveentry closed"><span class="dim">● LIVE SCORE opens at <b class="y">${fmtTime(m.live_opens_at)}</b> (30 min before kick-off)</span></div>`;
}

// ---------- live scoring ----------
let livePoll = null;
async function viewLive(id) {
  const v = mount('match');
  await loadPlayers();
  let m = (await api('GET', `/api/matches/${id}`)).match;
  if (m.status === 'upcoming' && !m.live_open) {
    v.innerHTML = `<div class="panel"><div class="panel-h">Live score</div><div class="empty-state"><div class="ico">NOT YET</div>
      <p>Live score opens at <span class="y">${fmtTime(m.live_opens_at)}</span>, 30 minutes before kick-off.</p><a class="btn" href="#/tactics/${m.id}">‹ Teams</a></div></div>`;
    return;
  }
  // sheet: { mode:'add', scorer, team, when } (assist step) · { mode:'og', when } (own goal picker)
  //        · { mode:'edit', orig, scorer, assist, og, minute, tab } (change a recorded goal)
  // when: null (= now) · { ago: 0|1|5 } · { minute: n }   (only for late entry)
  let sheet = null;
  let busy = false;
  let undo = null, undoT = null; // { gid, text, at } — the "GOAL! … [UNDO]" bar after recording

  const teamList = (team) => m.lineup.filter((l) => l.team === team).sort((x, y) => x.slot - y.slot).map((l) => l.player_id).filter((pid) => S.pmap[pid]);
  const lineTeam = (pid) => m.lineup.find((l) => l.player_id === pid)?.team;
  const canEdit = () => m.can_edit_goals ?? (m.status !== 'played' || !!S.me.is_admin);
  // elapsedMin: whole minutes since kick-off (only for thresholds); liveMin: the minute shown on the clock (matchMinute)
  const elapsedMin = () => (m.kicked_off_at ? Math.max(0, Math.floor((Date.now() - Date.parse(m.kicked_off_at)) / 60000)) : null);
  const liveMin = () => (m.kicked_off_at ? matchMinute(Date.now() - Date.parse(m.kicked_off_at)) : null);
  const hasClock = () => !!(m.clock_started && m.kicked_off_at);
  // the server only lets non-admins press Full time from 30' after kick-off
  const ftLocked = () => !S.me.is_admin && (!m.kicked_off_at || Date.now() - Date.parse(m.kicked_off_at) < 30 * 60000);
  // reopened match: the clock ran out long ago, so goals are entered by minute
  const stale = () => m.status !== 'played' && hasClock() && elapsedMin() > 150;
  const gMin = (x) => (x.minute !== undefined ? x.minute : m.kicked_off_at ? matchMinute(Date.parse(x.created_at) - Date.parse(m.kicked_off_at)) : null);
  const maxMin = () => (m.status === 'played' && matchLength(m) ? matchLength(m)
    : stale() || !m.kicked_off_at ? 200 : Math.min(200, liveMin()));
  const maxMsg = () => (m.status === 'played' ? `Max ${maxMin()}' — the match ended then` : `Max ${maxMin()}' — that minute hasn't been played yet`);
  const clampMin = (n) => Math.min(maxMin(), Math.max(1, Math.round(n) || 1));
  // late entry: adding a goal to a finished match, or the clock says 65'+
  const lateEntry = () => hasClock() && (m.status === 'played' || elapsedMin() >= 65);
  const defaultWhen = () => {
    if (!lateEntry()) return null;
    if (m.status === 'played') return { minute: maxMin() };
    if (stale()) return { minute: Math.max(1, ...m.goals.map(gMin).filter(Boolean)) };
    return { ago: 0 };
  };
  const whenBody = () => { const w = sheet && sheet.when; return !w ? {} : w.minute != null ? { minute: w.minute } : w.ago ? { minutes_ago: w.ago } : {}; };
  const other = (t) => (t === 'A' ? 'B' : 'A');
  const stepper = (key, val, on) => `<div class="minstep${on ? ' on' : ''}"><button class="btn" data-step="${key}" data-d="-1" aria-label="One minute earlier">−</button><input id="${key}" type="number" inputmode="numeric" min="1" max="${maxMin()}" value="${val}"><span class="u">'</span><button class="btn" data-step="${key}" data-d="1" aria-label="One minute later">+</button></div>`;
  const whenRow = () => {
    const w = sheet.when; if (!w) return '';
    const quick = m.status !== 'played' && !stale();
    return `<div class="gs-l">When? <span class="dim">${m.status === 'played' ? `match lasted ${maxMin()} min` : quick ? `clock ${liveMin()}'` : 'minute of the goal'}</span></div>
      <div class="gs-row gs-when">${quick ? [0, 1, 5].map((x) => `<button class="gs-p${w.minute == null && w.ago === x ? ' on' : ''}" data-wago="${x}">${x ? `−${x}${x === 5 ? ' min' : ''}` : 'Now'}</button>`).join('') : ''}
      ${stepper('wmin', w.minute ?? Math.max(1, liveMin() - w.ago), w.minute != null)}</div>`;
  };
  // edit sheet note: the time that goes with the minute in the stepper (the real tap time while the minute is unchanged)
  const atNote = () => {
    const x = sheet.orig;
    const at = sheet.minute === gMin(x) ? x.created_at : new Date(Date.parse(m.kicked_off_at) + (sheet.minute - 1) * 60000).toISOString();
    return `${sheet.minute === gMin(x) ? 'Recorded at' : 'Moves to'} ${fmtTime(at)} · kick-off ${fmtTime(m.kicked_off_at)}`;
  };
  const reload = async () => { try { m = (await api('GET', `/api/matches/${id}`)).match; } catch {} };
  // someone else changed the same goal (409 duplicate / 404 gone): close the sheet and show the fresh match
  const goalErr = async (err) => {
    fail(err);
    if (/just recorded|not found/i.test(err.message)) { sheet = null; await reload(); draw(); }
  };
  const showUndo = (g) => {
    const t = goalTime(m, g);
    clearTimeout(undoT); const tt = $('#toast'); if (tt) tt.hidden = true; // same spot as the undo bar
    undo = { gid: g.id, at: Date.now(), text: `${g.own_goal ? 'Own goal' : 'Goal!'} ${pname(g.scorer_id)}${t.minute ? ' ' + t.label : ''}`,
      sub: `${g.assist_id ? `assist ${pname(g.assist_id)} · ` : ''}${g.team === 'A' ? m.team_a_name : m.team_b_name} ${m.score_a ?? 0}-${m.score_b ?? 0}` };
    undoT = setTimeout(() => { undo = null; const u = $('.undotoast', v); if (u) u.remove(); const r = $('.feed .fi.new', v); if (r) r.classList.remove('new'); }, 6000);
  };
  const record = async (body, text) => {
    if (busy) return; busy = true;
    const before = new Set(m.goals.map((g) => g.id));
    try {
      m = (await api('POST', `/api/matches/${m.id}/goals`, { ...body, ...whenBody() })).match;
      const mine = m.goals.filter((g) => !before.has(g.id) && g.scorer_id === body.scorer_id).sort((x, y) => y.id - x.id)[0];
      sheet = null;
      if (mine) showUndo(mine); else toast(text);
      draw();
    } catch (err) { await goalErr(err); } finally { busy = false; }
  };

  const draw = () => {
    if (!m.lineup_published || !m.lineup.length) {
      v.innerHTML = `<div class="panel"><div class="panel-h">Live score</div><div class="empty-state"><div class="ico">NO TEAMS</div>
        <p>Teams have to be published before the match can be scored.</p><a class="btn" href="#/match/${m.id}">‹ Back</a></div></div>`;
      return;
    }
    const { g, a } = goalTally(m);
    const ended = m.status === 'played';
    const edit = canEdit();
    const elapsed = elapsedMin();
    const tname = (t) => (t === 'A' ? m.team_a_name : m.team_b_name);
    const name = (pid) => esc(shortName(S.pmap[pid]?.name || '?'));
    const col = (team) => `<div class="${team}"><h5>${esc(tname(team))}</h5>
      ${teamList(team).map((pid) => `<button class="pbtn ${sheet && sheet.mode === 'add' && sheet.scorer === pid ? 'hot' : ''}${edit ? '' : ' ro'}" ${edit ? `data-scorer="${pid}" data-team="${team}"` : 'disabled'}>
        <span class="pn">${name(pid)}</span><span class="g">${'⚽'.repeat(g[pid] || 0)}${' A'.repeat(a[pid] || 0)}</span></button>`).join('')}</div>`;
    const feed = [...m.goals].reverse().map((x) => { const t = goalTime(m, x); return `<div class="fi${edit ? ' can' : ''}${undo && undo.gid === x.id ? ' new' : ''}"${edit ? ` data-goal="${x.id}" role="button" tabindex="0"` : ''}>
        <span class="min${t.minute ? '' : ' dim'}">${t.label}</span><span class="chip-team ${x.team}"></span>
        <span class="what">${esc(pname(x.scorer_id).toUpperCase())}${x.own_goal ? ' <span class="r">OG</span>' : ''}${x.assist_id ? ` <span class="c">(${esc(pname(x.assist_id))})</span>` : ''}</span>
        <span class="by dim">by ${esc(pname(x.created_by))}</span>${edit ? `<button class="x" data-del="${x.id}" title="Remove goal" aria-label="Remove goal">✕</button>` : ''}</div>`; }).join('');

    let sheetHtml = '';
    if (sheet && edit) {
      let body = '';
      if (sheet.mode === 'add') {
        const mates = teamList(sheet.team).filter((pid) => pid !== sheet.scorer);
        body = `<h4>⚽ ${esc(pname(sheet.scorer).toUpperCase())} scores! Assist?</h4>${whenRow()}
          <div class="grid">${mates.map((pid) => `<button class="btn" data-assist="${pid}">${name(pid)}</button>`).join('')}
            <button class="btn ghost" data-assist="">No assist</button></div>
          <div class="sheet-foot"><button class="btn danger" id="og">Own goal</button><span class="spacer"></span><button class="btn ghost" id="cancel">Cancel</button></div>`;
      } else if (sheet.mode === 'og') {
        body = `<h4>Own goal by…<span class="spacer"></span><button class="gx" id="cancel" aria-label="Close">✕</button></h4>
          <div class="gs-note gs-left">Tap the player who put it in his own net. The goal counts for the other team.</div>${whenRow()}
          ${['A', 'B'].map((t) => `<div class="gs-l"><span><span class="chip-team ${t}"></span> ${esc(tname(t))}</span><span class="dim">goal for ${esc(tname(other(t)))}</span></div>
            <div class="gs-grid">${teamList(t).map((pid) => `<button class="gs-p" data-ogby="${pid}">${name(pid)}</button>`).join('')}</div>`).join('')}`;
      } else {
        // tab = the side the scorer is picked from; the goal counts for that side, or the other one when it's an own goal
        const sc = sheet.scorer, side = sheet.tab, credited = sheet.og ? other(side) : side, x = sheet.orig;
        const mates = teamList(side).filter((pid) => pid !== sc);
        body = `<h4><span class="chip-team ${credited}"></span> ${sc ? `${sheet.og ? 'Own goal by' : 'Goal:'} ${esc(pname(sc).toUpperCase())}` : sheet.og ? 'Own goal by…' : 'Goal'}${hasClock() ? ` · ${sheet.minute}'` : ''}<span class="spacer"></span><button class="gx" id="cancel" aria-label="Close">✕</button></h4>
          <div class="gs-l">${sheet.og ? 'Own goal by' : 'Scorer'} <button class="gs-team" id="gtab" title="Pick from the other team">${esc(tname(side))}${sheet.og ? ` player · counts for ${esc(tname(credited))}` : ''} ⇄</button></div>
          <div class="gs-grid">${teamList(side).map((pid) => `<button class="gs-p ${side}${pid === sc ? ' on' : ''}" data-es="${pid}">${name(pid)}</button>`).join('')}</div>
          ${sheet.og ? '' : `<div class="gs-l">Assist</div>
          <div class="gs-grid"><button class="gs-p none${sheet.assist == null ? ' on' : ''}" data-ea="">No assist</button>${mates.map((pid) => `<button class="gs-p${sheet.assist === pid ? ' on' : ''}" data-ea="${pid}">${name(pid)}</button>`).join('')}</div>`}
          <div class="gs-row"><button class="ogtog${sheet.og ? ' on' : ''}" id="ogt" aria-pressed="${sheet.og}"><span class="box"></span>Own goal</button>
            ${hasClock() ? stepper('gmin', sheet.minute, true) : ''}</div>
          <div class="gs-note" id="gnote">${hasClock() ? atNote() : 'No match clock: set the kick-off time to change minutes.'}</div>
          <div class="gs-foot"><button class="btn danger" id="gdel">🗑 Delete</button><button class="btn ghost" id="cancel2">Cancel</button><button class="btn primary" id="gsave"${sc ? '' : ' disabled'}>✓ Save</button></div>`;
      }
      sheetHtml = `<div class="sheet-bg"></div><div class="sheet${sheet.mode === 'add' ? '' : ' gsheet'}">${body}</div>`;
    }
    const undoHtml = undo ? `<div class="undotoast" role="status"><div class="ut"><span class="msg">⚽ ${esc(undo.text)}<small>${esc(undo.sub || '')}</small></span><button class="btn" id="undo">Undo</button></div>
      <div class="bar"><i style="animation-delay:-${((Date.now() - undo.at) / 1000).toFixed(2)}s"></i></div></div>` : '';
    const clk = ended ? `FULL TIME${matchLength(m) ? ` · ${matchLength(m)}'` : ''}`
      : stale() ? 'REOPENED · fix the goals, then press Full time'
      : m.clock_started ? `${liveMin()}'${edit ? ' · tap the scorer' : ''}` : edit ? 'Tap a scorer to record a goal' : '';
    const sheetScroll = $('.sheet', v)?.scrollTop || 0;

    v.innerHTML = `
    <div class="live">
      <div class="panel-h ${ended ? 'k-gr' : 'k-re'}">${ended ? 'Full time' : m.clock_started ? '<span class="flash">●</span> Live' : 'Ready'}
        <span class="spacer"></span><span class="sub">${fmtShort(m.starts_at)}</span></div>
      <div class="sb"><div class="t ta">${esc(m.team_a_name)}</div><div class="s">${m.score_a ?? 0}-${m.score_b ?? 0}</div><div class="t tb">${esc(m.team_b_name)}</div></div>
      ${!m.clock_started && edit ? `<div class="kobox">
        <button class="btn primary ko-btn ${ended ? '' : 'flash-bg'}" id="ko">▶ ${m.goals.length || ended ? 'Set kick-off time' : 'Kick off'}</button>
        <div class="dim">${m.goals.length || ended ? 'The clock wasn\'t started — goalkeepers only earn clean-minute points once you set when the game began.' : 'Press when the game starts. It runs the match clock and the goalkeepers\' clean-minute points.'}</div></div>` : ''}
      <div class="clk">${clk}</div>
      ${edit ? '<div class="ls-ogtop"><button class="btn" id="ogtop">Own goal…</button></div>' : ''}
      ${!edit && ended ? '<div class="ls-ro">Only admins can change a finished match.</div>' : ''}
      <div class="cols">${col('A')}${col('B')}</div>
      ${m.goals.length ? `<div class="panel-h" style="margin-top:12px">Goals<span class="spacer"></span><span class="sub">${edit ? 'tap a goal to change it' : ''}</span></div><div class="feed">${feed}</div>` : ''}
      <div class="btn-row ls-foot" style="margin-top:14px;justify-content:space-between">
        <a class="btn ghost" href="#/tactics/${m.id}">‹ Teams</a>
        ${S.me.is_admin && m.status === 'upcoming' && (m.clock_started || m.goals.length) ? '<button class="btn danger" id="resetlive">Reset kick-off</button>' : ''}
        ${!ended ? (edit && !ftLocked() ? '<button class="btn primary" id="ft">Full time</button>' : '')
          : S.me.is_admin ? `${m.kicked_off_at ? '<button class="btn" id="ftfix">Change full-time</button>' : ''}<button class="btn danger" id="reopen">Reopen match</button>` : ''}
      </div>
      ${!ended && edit && ftLocked() ? '<p class="dim ls-ftnote">Full time can be pressed from 30\' (admins any time)</p>' : ''}
    </div>${sheetHtml}${undoHtml}`;
    if (sheetScroll) { const sh = $('.sheet', v); if (sh) sh.scrollTop = sheetScroll; }

    const closeSheet = () => { sheet = null; draw(); };
    $$('[data-scorer]', v).forEach((b) => (b.onclick = () => { sheet = { mode: 'add', scorer: Number(b.dataset.scorer), team: b.dataset.team, when: defaultWhen() }; draw(); }));
    const ogTop = $('#ogtop', v); if (ogTop) ogTop.onclick = () => { sheet = { mode: 'og', when: defaultWhen() }; draw(); };
    $$('[data-del]', v).forEach((b) => (b.onclick = async (e) => {
      e.stopPropagation();
      const x = m.goals.find((q) => q.id === Number(b.dataset.del));
      if (busy || !confirm(`Remove goal by ${pname(x?.scorer_id)}?`)) return;
      busy = true;
      try { m = (await api('DELETE', `/api/matches/${m.id}/goals/${b.dataset.del}`)).match; toast('Goal removed'); draw(); } catch (err) { await goalErr(err); } finally { busy = false; }
    }));
    $$('[data-goal]', v).forEach((row) => (row.onclick = () => {
      const x = m.goals.find((q) => q.id === Number(row.dataset.goal));
      if (!x) return;
      sheet = { mode: 'edit', orig: x, scorer: x.scorer_id, assist: x.assist_id ?? null, og: !!x.own_goal, minute: clampMin(gMin(x) || 1), tab: lineTeam(x.scorer_id) || (x.own_goal ? other(x.team) : x.team) };
      draw();
    }));
    // "When?" row (late entry) and minute steppers
    $$('[data-wago]', v).forEach((b) => (b.onclick = () => { sheet.when = { ago: Number(b.dataset.wago) }; draw(); }));
    const setMin = (key, n) => { if (key === 'wmin') sheet.when = { minute: n }; else sheet.minute = n; };
    $$('[data-step]', v).forEach((b) => (b.onclick = () => {
      const k = b.dataset.step, want = (Number($('#' + k, v).value) || 1) + Number(b.dataset.d);
      if (want > maxMin()) toast(maxMsg(), true);
      setMin(k, clampMin(want)); draw();
    }));
    $$('.minstep input', v).forEach((inp) => {
      // typing updates the state without redrawing (so a tap on Save / a name right after still lands)
      inp.oninput = () => {
        const n = Number(inp.value);
        if (n > maxMin()) toast(maxMsg(), true);
        if (n >= 1) setMin(inp.id, clampMin(n));
        if (inp.id === 'wmin') { $$('[data-wago]', v).forEach((b) => b.classList.remove('on')); inp.parentNode.classList.add('on'); }
        else { const nt = $('#gnote', v); if (nt && hasClock()) nt.textContent = atNote(); }
      };
      inp.onchange = () => { const n = clampMin(Number(inp.value)); inp.value = n; setMin(inp.id, n); if (inp.id === 'gmin') { const nt = $('#gnote', v); if (nt && hasClock()) nt.textContent = atNote(); } };
      inp.onfocus = () => inp.select();
    });
    // record: scorer → assist (2 taps); own goal from the assist sheet or the OWN GOAL picker
    $$('[data-assist]', v).forEach((b) => (b.onclick = () => {
      const assist = b.dataset.assist ? Number(b.dataset.assist) : null;
      record({ scorer_id: sheet.scorer, assist_id: assist }, `GOAL! ${pname(sheet.scorer)}${assist ? ` (assist ${pname(assist)})` : ''}`);
    }));
    const og = $('#og', v);
    if (og) og.onclick = () => record({ scorer_id: sheet.scorer, own_goal: true }, `OWN GOAL by ${pname(sheet.scorer)}`);
    $$('[data-ogby]', v).forEach((b) => (b.onclick = () => { const pid = Number(b.dataset.ogby); record({ scorer_id: pid, own_goal: true }, `OWN GOAL by ${pname(pid)}`); }));
    // edit sheet
    // switching side / own goal: back at the original state → original scorer + assist, otherwise pick again
    const reside = () => {
      const x = sheet.orig, same = sheet.og === !!x.own_goal && sheet.tab === lineTeam(x.scorer_id);
      sheet.scorer = same ? x.scorer_id : null; sheet.assist = same ? x.assist_id ?? null : null;
      draw();
    };
    const gtab = $('#gtab', v); if (gtab) gtab.onclick = () => { sheet.tab = other(sheet.tab); reside(); };
    $$('[data-es]', v).forEach((b) => (b.onclick = () => {
      const pid = Number(b.dataset.es); sheet.scorer = pid;
      if (sheet.assist != null && (sheet.assist === pid || lineTeam(sheet.assist) !== lineTeam(pid))) sheet.assist = null;
      draw();
    }));
    $$('[data-ea]', v).forEach((b) => (b.onclick = () => { sheet.assist = b.dataset.ea ? Number(b.dataset.ea) : null; draw(); }));
    // own goal keeps the team the goal counts for: the list switches to the other side
    const ogt = $('#ogt', v); if (ogt) ogt.onclick = () => { sheet.og = !sheet.og; sheet.tab = other(sheet.tab); reside(); };
    const gsave = $('#gsave', v);
    if (gsave) gsave.onclick = async () => {
      if (busy) return;
      if (!sheet.scorer) return toast('Pick who scored', true);
      const x = sheet.orig, body = {};
      if (sheet.scorer !== x.scorer_id) body.scorer_id = sheet.scorer;
      if (sheet.og !== !!x.own_goal) body.own_goal = sheet.og;
      const assist = sheet.og ? null : sheet.assist;
      if (assist !== (x.assist_id ?? null)) body.assist_id = assist;
      if (hasClock() && sheet.minute !== gMin(x)) body.minute = sheet.minute;
      if (!Object.keys(body).length) return closeSheet();
      busy = true;
      try { m = (await api('PUT', `/api/matches/${m.id}/goals/${x.id}`, body)).match; sheet = null; toast('Goal saved'); draw(); }
      catch (err) { await goalErr(err); } finally { busy = false; }
    };
    const gdel = $('#gdel', v);
    if (gdel) gdel.onclick = async () => {
      const x = sheet.orig;
      if (busy || !confirm(`Delete this goal?\n\n${goalTime(m, x).label} ${pname(x.scorer_id)}${x.own_goal ? ' (own goal)' : ''}`)) return;
      busy = true;
      try { m = (await api('DELETE', `/api/matches/${m.id}/goals/${x.id}`)).match; sheet = null; toast('Goal deleted'); draw(); }
      catch (err) { await goalErr(err); } finally { busy = false; }
    };
    $$('#cancel, #cancel2', v).forEach((b) => (b.onclick = closeSheet));
    const bg = $('.sheet-bg', v); if (bg) bg.onclick = closeSheet;
    // undo the goal just recorded (no confirm)
    const ub = $('#undo', v);
    if (ub) ub.onclick = async () => {
      if (busy || !undo) return; busy = true;
      const gid = undo.gid; clearTimeout(undoT); undo = null;
      try { m = (await api('DELETE', `/api/matches/${m.id}/goals/${gid}`)).match; toast('Goal undone'); } catch (err) { fail(err); await reload(); }
      finally { busy = false; draw(); }
    };
    const reopen = $('#reopen', v);
    if (reopen) reopen.onclick = async () => {
      if (!confirm('Reopen this match?\n\nIt goes back to live so you can fix it here. Goals, votes and ratings are kept.\nPress Full time again when you are done (you can pick the real end time).')) return;
      try { m = (await api('POST', `/api/matches/${m.id}/reopen`)).match; toast('Match reopened'); draw(); } catch (err) { fail(err); }
    };
    const ko = $('#ko', v);
    if (ko) ko.onclick = () => {
      const late = m.goals.length || m.status === 'played';
      const go = async (body) => { try { m = (await api('POST', `/api/matches/${m.id}/kickoff`, body)).match; toast('Clock started'); draw(); return true; } catch (err) { fail(err); return false; } };
      if (!late) {
        if (!confirm('Start the match clock NOW?\n\nOnly press this when the game actually kicks off — predictions lock and keepers\' clean minutes start counting.')) return;
        return go({});
      }
      const d = dt(m.starts_at), p2 = (n) => String(n).padStart(2, '0');
      const firstGoal = m.goals.length ? Math.min(...m.goals.map((g) => Date.parse(g.created_at))) : null;
      modal('When did the game start?', `
        ${m.status === 'played' ? '' : `<div class="grid2b">${[0, 5, 10, 15, 20, 30, 45, 60].filter((x) => !firstGoal || Date.now() - x * 60e3 <= firstGoal)
          .map((x) => `<button class="btn" data-ago="${x}">${x ? x + ' min ago' : 'Just now'}</button>`).join('')}</div>
        <div class="c" style="margin:12px 0 4px">OR EXACT TIME</div>`}
        <form id="kof" class="btn-row"><input type="date" name="d" value="${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}" style="max-width:170px">
          <input type="time" name="t" value="${p2(d.getHours())}:${p2(d.getMinutes())}" style="max-width:120px" required><button class="btn primary">Set</button></form>
        <p class="dim" style="font-size:17px">${firstGoal ? `First goal was recorded at <span class="y">${fmtTime(new Date(firstGoal).toISOString())}</span> — kick-off must be before that.` : ''}</p>`, (root, close) => {
        $$('[data-ago]', root).forEach((b) => (b.onclick = async () => { if (await go({ minutes_ago: Number(b.dataset.ago), fix: true })) close(); }));
        $('#kof', root).onsubmit = async (e) => { e.preventDefault(); const f = e.target;
          if (await go({ at: new Date(`${f.d.value}T${f.t.value}`).toISOString(), fix: true })) close(); };
      });
    };
    const rl = $('#resetlive', v);
    if (rl) rl.onclick = async () => {
      if (!confirm(`Reset this match to "not started"?${m.goals.length ? `\n\nThe ${m.goals.length} recorded goal${m.goals.length > 1 ? 's' : ''} will be deleted.` : ''}\nPredictions open again.`)) return;
      try { m = (await api('POST', `/api/matches/${m.id}/reset-live`)).match; toast('Match reset'); draw(); } catch (err) { fail(err); }
    };
    // full time; if the clock has run long (or it's a correction), ask when the game really ended
    const endAt = (fixing) => {
      const goFt = async (body) => {
        // goals tapped in after this time were entered late: keep them, moved to the final whistle
        const t = body.at ? Date.parse(body.at) : Date.now() - body.minutes_ago * 60e3;
        const late = m.goals.filter((g) => Date.parse(g.created_at) > t);
        if (late.length) {
          if (!confirm(`${late.length === 1 ? 'This goal was' : 'These goals were'} recorded after ${fmtTime(new Date(t).toISOString())}:\n\n${late.map((g) => `• ${fmtTime(g.created_at)} ${pname(g.scorer_id)}${g.own_goal ? ' (own goal)' : ''}`).join('\n')}\n\nKeep ${late.length === 1 ? 'it' : 'them'} and move ${late.length === 1 ? 'it' : 'them'} to the final whistle?\n(If a goal is wrong, cancel and delete it with ✕ first.)`)) return false;
          body = { ...body, move_late_goals: true };
        }
        try {
          m = (await api('POST', `/api/matches/${m.id}/fulltime`, body)).match;
          if (fixing) { toast('Full time changed'); draw(); } else location.hash = `#/match/${m.id}`;
          return true;
        } catch (err) { fail(err); return false; }
      };
      const ko = m.kicked_off_at ? Date.parse(m.kicked_off_at) : null;
      const lastGoal = m.goals.length ? Math.max(...m.goals.map((g) => Date.parse(g.created_at))) : null;
      const ok = (t) => !ko || t > ko;
      const d = fixing && m.ended_at ? dt(m.ended_at) : new Date(ko ? Math.min(Date.now(), ko + 60 * 60e3) : Date.now()), p2 = (n) => String(n).padStart(2, '0');
      modal(fixing ? 'When did the game end?' : `End the match at ${m.score_a ?? 0}-${m.score_b ?? 0}?`, `
        ${fixing ? '' : stale() ? '<p>Pick when the game really ended.</p>' : `<p>The clock says <span class="y">${liveMin()}'</span>. If you forgot to press Full time, pick when the game really ended.</p>
        <div class="grid2b">${[0, 10, 15, 20, 30, 45, 60].filter((x) => ok(Date.now() - x * 60e3))
          .map((x) => `<button class="btn${x ? '' : ' primary'}" data-ftago="${x}">${x ? x + ' min ago' : 'Just now'}</button>`).join('')}</div>
        <div class="c" style="margin:12px 0 4px">OR EXACT TIME</div>`}
        <form id="ftf" class="btn-row"><input type="date" name="d" value="${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}" style="max-width:170px">
          <input type="time" name="t" value="${p2(d.getHours())}:${p2(d.getMinutes())}" style="max-width:120px" required><button class="btn primary">Set</button></form>
        <p class="dim" style="font-size:17px">${ko ? `Kick-off was at <span class="y">${fmtTime(m.kicked_off_at)}</span>.` : ''}${lastGoal ? ` Last goal recorded at <span class="y">${fmtTime(new Date(lastGoal).toISOString())}</span> (goals entered after full time can be moved to the final whistle).` : ''}
          ${fixing ? '' : ' Man-of-the-match voting opens.'}</p>`, (root, close) => {
        $$('[data-ftago]', root).forEach((b) => (b.onclick = async () => { if (await goFt({ minutes_ago: Number(b.dataset.ftago) })) close(); }));
        $('#ftf', root).onsubmit = async (e) => { e.preventDefault(); const f = e.target;
          if (await goFt({ at: new Date(`${f.d.value}T${f.t.value}`).toISOString() })) close(); };
      });
    };
    const ft = $('#ft', v);
    if (ft) ft.onclick = async () => {
      if (elapsed == null || elapsed < 65) {
        if (!confirm(`End the match at ${m.score_a ?? 0}-${m.score_b ?? 0}? Man-of-the-match voting opens.`)) return;
        try { m = (await api('POST', `/api/matches/${m.id}/fulltime`)).match; location.hash = `#/match/${m.id}`; } catch (err) { fail(err); }
        return;
      }
      endAt(false);
    };
    const ftfix = $('#ftfix', v);
    if (ftfix) ftfix.onclick = () => endAt(true);
  };
  draw();

  // keep in sync with other people scoring the same match
  clearInterval(livePoll);
  livePoll = setInterval(async () => {
    if (!location.hash.startsWith(`#/live/${id}`)) { clearInterval(livePoll); return; }
    if (document.hidden || sheet || busy) return;
    try {
      const fresh = (await api('GET', `/api/matches/${id}`)).match;
      if (sheet || busy) return; // the user opened a sheet / saved while we were fetching
      const key = (x) => JSON.stringify([x.goals, x.status, x.kicked_off_at, x.ended_at, !!x.clock_started, x.score_a, x.score_b, x.can_edit_goals]);
      if (key(fresh) !== key(m)) { m = fresh; draw(); }
      else if (!$('#ft', v) && canEdit() && m.status !== 'played' && !ftLocked()) draw();   // 30' reached: show Full time
      else { const c = $('.clk', v); if (c && m.clock_started && m.status !== 'played' && !stale()) c.textContent = `${liveMin()}'${canEdit() ? ' · tap the scorer' : ''}`; }
    } catch {}
  }, 4000);
}

// ---------- news ----------
const fmtStamp = (iso) => { const d = new Date(iso); return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${fmtTime(iso)}`; };
function newsItem(n, full) {
  const admin = S.me.is_admin && full;
  const who = n.player_id && S.pmap[n.player_id];
  let head, bodyHtml = n.body ? `<div class="nbody">${esc(n.body)}</div>` : '';
  if (n.kind === 'ability') {
    const up = n.new_val > n.old_val;
    head = `<span class="${up ? 'g' : 'r'}">${up ? '▲' : '▼'} ${up ? 'ABILITY UP' : 'ABILITY DOWN'}</span>`;
    bodyHtml = `<div class="nabl"><a class="plink" href="#/player/${n.player_id}">${esc((who?.name || (n.title.split(': ')[1] || '').replace(/ (REACHES|BELOW) \d+$/, '')).toUpperCase())}</a>
      <span class="${ablCls(n.old_val)}">${n.old_val}</span> <span class="w">→</span> <b class="${ablCls(n.new_val)}">${n.new_val}</b></div>` + bodyHtml;
  } else if (n.kind === 'motm') {
    head = `<span class="m">★ MAN OF THE MATCH</span>`;
    bodyHtml = `<div class="nabl"><b class="y">${esc(n.title.split(': ').slice(1).join(': '))}</b></div>
      <div class="nbody">${n.match_id ? `<a class="plink c" href="#/match/${n.match_id}">${esc(n.body)} ›</a>` : esc(n.body)}</div>`;
  } else if (n.kind === 'milestone') {
    const [label, ...rest] = n.title.split(': ');
    head = `<span class="c">${esc(label)}</span>`;
    bodyHtml = `<div class="nabl"><b class="y">${n.player_id ? `<a class="plink" href="#/player/${n.player_id}">${esc(rest.join(': '))}</a>` : esc(rest.join(': '))}</b></div>
      <div class="nbody">${n.match_id ? `<a class="plink dim" href="#/match/${n.match_id}">${esc(n.body)} ›</a>` : esc(n.body)}</div>`;
  } else if (n.kind === 'photo') {
    head = `<span class="c">📸 TEAM PHOTO</span>`;
    bodyHtml = `<div class="nabl"><b class="y">${n.match_id ? `<a class="plink" href="#/match/${n.match_id}">${esc(n.title.split(': ').slice(1).join(': '))}</a>` : esc(n.title)}</b></div>
      <a href="${n.match_id ? `#/match/${n.match_id}` : photoUrl(n.body)}"><img class="newsphoto" src="${photoUrl(n.body)}" alt="Team photo" loading="lazy"></a>`;
  } else if (n.kind === 'video') {
    head = `<span class="r">🎥 MATCH VIDEO</span>`;
    bodyHtml = `<div class="nabl"><b class="y">${n.match_id ? `<a class="plink" href="#/match/${n.match_id}">${esc(n.title.split(': ').slice(1).join(': '))}</a>` : esc(n.title)}</b></div>
      <div class="nbody"><a class="btn sm primary" href="${esc(n.body)}" target="_blank" rel="noopener">▶ Watch on YouTube</a></div>`;
  } else if (n.kind === 'poll') {
    const [label, ...rest] = n.title.split(': ');
    head = `<span class="g">${label.startsWith('🍽') ? '' : '🍽 '}${esc(label)}</span>`;
    bodyHtml = `<div class="nabl"><b class="y"><a class="plink" href="#/poll">${esc(rest.join(': '))} ›</a></b></div><div class="nbody">${esc(n.body)}</div>`;
  } else head = `<span class="y">${esc(n.title.toUpperCase())}</span>`;
  return `<div class="news-item ${n.pinned ? 'pinned' : ''} ${n.id > newsSeen() ? 'unread' : ''}">
    <div class="nhead">${n.pinned ? '<span class="m">📌</span> ' : ''}${head}<span class="spacer"></span><span class="dim nd">${fmtStamp(n.created_at)}</span></div>
    ${bodyHtml}
    ${admin ? `<div class="btn-row nact">
      ${n.kind === 'post' ? `<button class="btn sm ghost" data-nedit="${n.id}">Edit</button>` : ''}
      <button class="btn sm ghost" data-npin="${n.id}" data-v="${n.pinned ? 0 : 1}">${n.pinned ? 'Unpin' : 'Pin'}</button>
      <button class="btn sm ghost" data-nshare="${n.id}">WhatsApp</button>
      <button class="btn sm danger" data-ndel="${n.id}">Delete</button></div>` : ''}
  </div>`;
}
function newsShare(n) {
  if (n.kind === 'photo') {
    const m = S.matches.find((x) => x.id === n.match_id);
    if (m) return sharePhoto({ ...m, photo: n.body });
  }
  if (n.kind === 'video') {
    const m = S.matches.find((x) => x.id === n.match_id) || { team_a_name: '', team_b_name: '', starts_at: n.created_at };
    return window.open(`https://wa.me/?text=${encodeURIComponent(videoText(m, n.body))}`, '_blank');
  }
  const who = n.player_id && S.pmap[n.player_id];
  const text = n.kind === 'milestone' ? `📺 *FUDBAL TEXT P101*\n*${n.title}*\n${n.body}` : n.kind === 'motm' ? `📺 *FUDBAL TEXT P101*\n⭐ *${n.title}*\n${n.body}` : n.kind === 'ability'
    ? `📺 *FUDBAL TEXT P101*\n${n.new_val > n.old_val ? '▲ ABILITY UP' : '▼ ABILITY DOWN'}: *${who?.name || ''}* ${n.old_val} → ${n.new_val}${n.body ? `\n${n.body}` : ''}`
    : `📺 *FUDBAL TEXT P101*\n*${n.title}*${n.body ? `\n${n.body}` : ''}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(text + `\n\n${location.origin}/#/news`)}`, '_blank');
}
// ---------- what's new in the app (P190) ----------
// Newest first. `en` is shown on the page, `sr` goes into the WhatsApp message (Serbian latin, no diacritics).
const UPDATES = [
  { date: '2026-12-10', title: 'Defence points and ability that moves by itself', en: [
    '🛡 Defenders now earn points like keepers, at half the rate: +0.125 for every 5 minutes without conceding, −0.125 per goal against (never below 0 for a match). Only when ▶ Kick off was used and the goals were recorded live. New DEF column in the table.',
    'Ability can now move by itself after every game, a little at a time (max ±0.25): picks of the best players, the result against what the teams\' strength expected, and stats for your position. It shows with one decimal and ▲ / ▼ in the table.',
    'Your profile says why: e.g. "picked best defender in 2 of the last 5 · teams won 60 % · 3.1 goals against per hour vs group 3.5". Admins switch it on and can lock a player\'s ability.',
  ], sr: [
    '🛡 Odbrambeni igraci sada dobijaju poene kao golmani, upola manje: +0.125 za svakih 5 minuta bez primljenog gola, −0.125 po primljenom golu (nikad ispod 0 za mec). Samo kad je pritisnut ▶ Kick off i golovi upisivani uzivo. Nova kolona DEF u tabeli.',
    'Sposobnost (ability) moze sama da se menja posle svake utakmice, malo po malo (najvise ±0.25): glasovi za najbolje igrace, rezultat u odnosu na ocekivani po jacini timova i statistika za tvoju poziciju. Prikazuje se sa jednom decimalom i ▲ / ▼ u tabeli.',
    'Na profilu pise zasto: npr. "izabran za najboljeg odbrambenog 2 od poslednjih 5 · timovi pobedili 60 % · 3.1 primljenih gola po satu, grupa 3.5". Admini ga ukljucuju i mogu da zakljucaju necije ability.',
  ] },
  { date: '2026-12-10', title: 'Pick the best 3 instead of ratings', en: [
    'After full time you no longer rate everyone 1–10. Instead pick three players: ⚔ best attacker, 🛡 best defender and 🧤 best keeper (either team, not yourself).',
    'One tap each, changeable for 72 hours. Picks are private; the top 3 per category show on the match page when voting closes.',
    'Older matches keep their ratings as they were.',
  ], sr: [
    'Posle utakmice vise ne ocenjujete sve od 1 do 10. Umesto toga birate tri igraca: ⚔ najbolji napadac, 🛡 najbolji odbrambeni i 🧤 najbolji golman (iz oba tima, ne sebe).',
    'Jedan klik za svaki, moze da se menja 72 sata. Glasovi su tajni; prva 3 po kategoriji se vide na strani meca kad glasanje zavrsi.',
    'Stari mecevi zadrzavaju svoje ocene.',
  ] },
  { date: '2026-12-10', title: 'Home and Match are now separate pages', en: [
    'New Home page (P100, the red tab): your to-do, a short line about the next match, the last result, an open poll, this season\'s leaders and the latest news.',
    'The Match page (green tab) is just the next match: IN / OUT / WATCH, teams, score prediction and the squad.',
    'Results are on the Table page: tap [ RESULTS ] at the top, or "Previous matches" on Home. Tap FUDBAL TEXT at the top to go home.',
  ], sr: [
    'Nova pocetna strana Home (P100, crveni tab): vasi zadaci, kratko o sledecoj utakmici, poslednji rezultat, otvorena anketa, lideri sezone i najnovije vesti.',
    'Strana Match (zeleni tab) je samo sledeca utakmica: IN / OUT / WATCH, timovi, prognoza rezultata i ekipa.',
    'Rezultati su na strani Table: kliknite [ RESULTS ] na vrhu, ili "Previous matches" na pocetnoj. Klik na FUDBAL TEXT gore vodi na pocetnu.',
  ] },
  { date: '2026-12-10', title: 'New home page', en: [
    'The Match page is tidier: the next match card on top with big IN / OUT / WATCH buttons, then your to-do, the last result, the latest news and the squad.',
    'Tapping the button you already chose does nothing now. Changed your mind completely? Use "clear my reply" under the buttons.',
    'The squad shows who is IN in two columns; tap Waiting, Watching, Out or No reply to open the list. While a game is on, the live score is at the top.',
  ], sr: [
    'Strana Match je preglednija: gore kartica sledece utakmice sa velikim dugmicima IN / OUT / WATCH, pa vasi zadaci, poslednji rezultat, najnovija vest i ekipa.',
    'Klik na dugme koje ste vec izabrali vise nista ne menja. Ako hocete da ponistite odgovor, kliknite "clear my reply" ispod dugmica.',
    'Ekipa prikazuje ko je IN u dve kolone; kliknite Waiting, Watching, Out ili No reply da otvorite listu. Dok traje utakmica, live rezultat je na vrhu.',
  ] },
  { date: '2026-12-10', title: 'Fix goals after the game', en: [
    'Tap any goal on the live score to change the scorer, assist, own goal or minute, or to delete it.',
    'New OWN GOAL button on the live score, and an UNDO bar for 6 seconds after every goal.',
    'Forgot to record a goal? Pick when it happened: now, 1 or 5 min ago, or the exact minute. Admins can fix the goals of finished matches too.',
  ], sr: [
    'Kliknite na bilo koji gol na live score strani da promenite strelca, asistenciju, autogol ili minut, ili da ga obrisete.',
    'Novo dugme OWN GOAL (autogol) i UNDO traka 6 sekundi posle svakog gola.',
    'Zaboravili ste da upisete gol? Izaberite kad je pao: sada, pre 1 ili 5 min, ili tacan minut. Admini mogu da isprave golove i posle utakmice.',
  ] },
  { date: '2026-12-06', title: 'Polls: where do we go for dinner?', en: [
    'New page P320 (🍽 Poll, in the News page). Suggest a restaurant and vote where we go. One vote each; tap again to change or take it back until the poll closes.',
    'Everyone sees who voted for what. At closing time the winner goes in the news; admins can share the result to WhatsApp.',
  ], sr: [
    'Nova strana P320 (🍽 Poll, na strani News): predlozite restoran i glasajte gde idemo. Jedan glas po osobi, moze da se promeni dok glasanje traje.',
    'Svi vide ko je za sta glasao. Kad se glasanje zatvori, pobednik ide u vesti.',
  ] },
  { date: '2026-11-07', title: 'Everyone who was IN can rate and vote', en: [
    'Everyone marked IN for a match (waiting list too) can rate players and vote man of the match, and can be rated, even if they were missing from the line-up.',
    'Auto-balance puts everyone on a team: the bench grows as needed instead of stopping at 4.',
  ], sr: [
    'Svi koji su bili IN (i sa liste cekanja) mogu da ocenjuju i glasaju za igraca utakmice, i mogu da budu ocenjeni, cak i ako nisu bili u postavi.',
    'Auto-balance stavlja sve u timove: klupa se siri koliko treba.',
  ] },
  { date: '2026-10-29', title: 'Team photo for every match', en: [
    'Took a picture after the game? Open the match and tap + Add photo. It shows on the match page and in the news.',
    'Share sends the picture itself to WhatsApp from your phone.',
  ], sr: [
    'Slikali ste se posle utakmice? Otvorite utakmicu i dodajte sliku (+ Add photo). Vidi se na stranici utakmice i u vestima.',
    'Share salje sliku direktno na WhatsApp sa telefona.',
  ] },
  { date: '2026-10-22', title: 'Match videos on the page', en: [
    'When an admin adds the YouTube link of a match video, it shows up in the news (marked NEW) and as a big WATCH ON YOUTUBE button on the match page.',
    'Admins: on a finished match, tap + Add YouTube link; after saving you can send it straight to WhatsApp.',
  ], sr: [
    'Kad admin doda YouTube link snimka, pojavi se u vestima (NEW) i kao veliko dugme WATCH ON YOUTUBE na stranici utakmice.',
    'Snimci su privatni: upisite email od Google naloga u aplikaciji (P180) da biste mogli da ih gledate.',
  ] },
  { date: '2026-10-21', title: 'Main page works without a match', en: [
    'When no match is scheduled yet, the main page still shows your to-do, the news and (for admins) the WhatsApp alerts.',
  ], sr: [
    'Kad jos nema zakazane utakmice, pocetna i dalje prikazuje vas to-do, vesti i (za admine) WhatsApp poruke.',
  ] },
  { date: '2026-10-15', title: 'Add your email for the match videos', en: [
    'Match videos go on YouTube and are shared privately. Add the email of your Google account (P180, or tap 📧 in your to-do).',
    'Only you and the admins can see it. Admins have an Emails list with a copy button.',
  ], sr: [
    'Snimci utakmica idu na YouTube i dele se privatno. Upisite email od Google naloga (Gmail) — stoji u vasem to-do na pocetnoj.',
    'Email vide samo vi i admini.',
  ] },
  { date: '2026-10-15', title: 'Moved team? Your prediction follows you', en: [
    'If an admin moves you to the other team after you predicted the score, your guess is flipped so it still means the same for your team. You see a note and can change it until kick-off.',
  ], sr: [
    'Ako te admin prebaci u drugi tim posle tvoje prognoze, prognoza se okrene da i dalje vazi za tvoj tim. Vidis poruku i mozes da je promenis do pocetka.',
  ] },
  { date: '2026-10-15', title: 'Forgot to press Full time?', en: [
    'If the clock has run past 65 minutes, Full time asks when the game really ended: just now, minutes ago, or an exact time.',
    'Admins can change the full-time of a finished match (Edit goals › Change full-time). The match length shows next to FULL TIME.',
  ], sr: [
    'Ako sat predje 65 minuta, Full time pita kada se utakmica stvarno zavrsila: sad, pre par minuta ili tacno vreme.',
    'Admini mogu da promene kraj zavrsene utakmice (Edit goals › Change full-time).',
  ] },
  { date: '2026-10-13', title: 'Auto-balance includes the waiting list', en: [
    'Everyone who is IN is now split into teams, the waiting list too. Extra players go on the bench and rotate in.',
  ], sr: [
    'Auto-balance sada deli sve koji su IN, i one sa liste cekanja. Visak igraca ide na klupu i ulazi u rotaciji.',
  ] },
  { date: '2026-10-13', title: 'In goal or outfield this week', en: [
    'Keepers can choose 🧤 In goal or ⚽ Outfield for each match, right under the IN button.',
    'Admins can switch anyone on the Teams page, so an outfield player can volunteer in goal.',
    'Auto-balance follows this week\'s choice, and the squad list shows 🧤 / ⚽ next to the name.',
  ], sr: [
    'Golmani mogu da izaberu 🧤 In goal ili ⚽ Outfield za svaki mec, odmah ispod IN dugmeta.',
    'Admini mogu da promene za bilo koga na Teams stranici, pa i igrac iz polja moze da stane na gol.',
    'Auto-balance prati izbor za tu nedelju, a u listi igraca se vidi 🧤 / ⚽ pored imena.',
  ] },
  { date: '2026-10-11', title: 'Watch instead of play', en: [
    'Not playing this week? Tap 👀 NOT PLAYING, COMING TO WATCH on the match page.',
    'Everyone who watched can vote man of the match and rate the players after the game.',
  ], sr: [
    'Ne igras ove nedelje? Klikni 👀 NOT PLAYING, COMING TO WATCH na stranici utakmice.',
    'Ko je gledao moze da glasa za igraca utakmice i da oceni igrace posle meca.',
  ] },
  { date: '2026-10-10', title: 'Fairer teams, keepers protected', en: [
    'Auto-balance now uses ability plus recent form (team-mate ratings) and checks every possible split.',
    'Only keepers matter for positions: the two goalkeepers always go to different teams.',
    '🔀 Shuffle gives another split that is just as fair. Team strength is shown under the pitch.',
    'Keeper points can no longer go below 0, and they only count when the clock was used.',
    'Spectators can sign up to watch, then vote man of the match and rate players.',
    'The rate page shows each player\'s ability next to their name.',
  ], sr: [
    'Auto-balance sada gleda ability + formu (ocene saigraca) i proverava svaku mogucu podelu.',
    'Od pozicija je bitan samo golman: dva golmana su uvek u razlicitim timovima.',
    '🔀 Shuffle daje drugu, isto tako fer podelu. Jacina timova se vidi ispod terena.',
    'Golmanski poeni vise ne mogu ispod 0, i racunaju se samo kad je sat pokrenut.',
    'Gledaoci mogu da se prijave da gledaju, pa da glasaju za igraca utakmice i ocenjuju igrace.',
    'Na stranici za ocenjivanje se vidi ability svakog igraca.',
  ] },
  { date: '2026-10-01', title: 'Spectators', en: [
    'Spectators can log in, follow the game, keep the live score and predict, without signing up to play.',
  ], sr: [
    'Gledaoci mogu da se uloguju, prate mec, vode live rezultat i prognoziraju, bez prijave za igru.',
  ] },
  { date: '2026-09-30', title: 'Player ratings and your to-do', en: [
    'After full time, rate your team-mates 1–10 for 72 hours. Averages are revealed when rating closes.',
    '"Your to-do" on the main page reminds you to vote, rate and predict.',
  ], sr: [
    'Posle meca ocenite saigrace od 1 do 10, imate 72 sata. Proseci se vide kad se ocenjivanje zatvori.',
    '"Your to-do" na pocetnoj te podseca da glasas, ocenis i prognoziras.',
  ] },
  { date: '2026-09', title: 'The first month', en: [
    'Sign up IN/OUT with a waiting list, teams with auto-balance, live score with goal times.',
    'Points and league table, man of the match vote, news, badges, score predictions.',
    'Guests, profiles, head-to-head, WhatsApp reports.',
  ], sr: [
    'Prijava IN/OUT sa listom cekanja, timovi sa auto-balance, live rezultat sa vremenom golova.',
    'Poeni i tabela, glasanje za igraca utakmice, vesti, bedzevi, prognoze rezultata.',
    'Gosti, profili, medjusobni skor, izvestaji za WhatsApp.',
  ] },
];
const updDate = (d) => (d.length === 7 ? `${MONTHS[Number(d.slice(5)) - 1]} ${d.slice(0, 4)}` : fmtDate(d + 'T12:00'));
function viewUpdates() {
  const v = mount('news');
  v.innerHTML = `<div class="panel"><div class="panel-h">What's new in the app<span class="spacer"></span><a class="btn sm" href="#/news">‹ News</a></div>
    <div class="panel-b">${UPDATES.map((u, i) => `<div class="upd">
      <div class="upd-h"><span class="y">${esc(updDate(u.date))}</span> <b>${esc(u.title.toUpperCase())}</b><span class="spacer"></span>
        <button class="btn sm" data-upd="${i}">Share to WhatsApp</button></div>
      <ul>${u.en.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('')}</div></div>`;
  $$('[data-upd]', v).forEach((b) => (b.onclick = () => {
    const u = UPDATES[Number(b.dataset.upd)];
    const text = `📺 *FUDBAL TEXT P190*\n🆕 *STA JE NOVO* (${updDate(u.date)})\n\n${u.sr.map((x) => `• ${x}`).join('\n')}\n\n${location.origin}/#/updates`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  }));
}

// ---------- polls (P320): suggest places, one vote each ----------
const localInput = (d) => { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const SR_DAYS = ['ned', 'pon', 'uto', 'sre', 'cet', 'pet', 'sub'];
function pollText(p) {
  const head = `📺 *FUDBAL TEXT P320*\n🍽 *${p.title.toUpperCase()}*\n\n`;
  const glas = (n) => `${n} ${n === 1 ? 'glas' : 'glasova'}`;
  const list = p.options.filter((o) => o.votes).map((o, i) => `${i + 1}. ${o.name} – ${glas(o.votes)}`);
  let body;
  if (p.status === 'open') {
    const d = dt(p.closes_at);
    body = `Gde idemo? Predlozite mesto i glasajte do ${SR_DAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}. u ${fmtTime(p.closes_at)}.` +
      (list.length ? `\n\nTrenutno:\n${list.join('\n')}` : '');
  } else {
    const w = p.options.find((o) => o.id === p.winner_id);
    const others = p.options.filter((o) => o.votes && o.id !== p.winner_id).map((o, i) => `${i + 2}. ${o.name} – ${glas(o.votes)}`);
    body = w ? `Pobednik: *${w.name.toUpperCase()}*${w.place ? ` (${w.place})` : ''} – ${glas(w.votes)}${others.length ? `\n${others.join('\n')}` : ''}`
      : p.tie.length ? `Nereseno: ${p.options.filter((o) => p.tie.includes(o.id)).map((o) => `*${o.name}*`).join(' i ')} – ${glas(p.options[0].votes)}` : 'Niko nije glasao.';
  }
  return `${head}${body}\n\n${location.origin}/#/poll`;
}
function pollForm(p, done) {
  const isNew = !p;
  const def = new Date(Date.now() + 5 * 864e5); def.setHours(22, 0, 0, 0);
  modal(isNew ? 'New poll' : p.status === 'open' ? 'Change poll' : 'Reopen poll', `
    <form id="plf">
      <label class="f"><span>Title</span><input type="text" name="title" value="${esc(isNew ? 'Half-season dinner' : p.title)}" maxlength="60" required></label>
      <label class="f"><span>Voting closes</span><input type="datetime-local" name="closes_at" value="${esc(isNew || p.status !== 'open' ? localInput(def) : p.closes_at)}" required></label>
      ${isNew ? '<p class="muted" style="margin-top:0">It goes in the news and on everyone\'s to-do. Anyone can suggest places; one vote each, changeable until it closes.</p>' : ''}
      <div class="err" id="plerr"></div>
      <div class="btn-row" style="justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary">${isNew ? 'Start poll' : p.status === 'open' ? 'Save' : 'Reopen'}</button></div>
    </form>`, (root, close) => {
    busySubmit($('#plf', root), async (e) => {
      const body = { title: e.target.title.value, closes_at: e.target.closes_at.value };
      try { const r = isNew ? await api('POST', '/api/polls', body) : await api('PUT', `/api/polls/${p.id}`, body); close(); toast(isNew ? 'Poll started' : 'Poll saved'); done(r.poll); }
      catch (err) { $('#plerr', root).textContent = err.message; }
    });
  });
}
function pollOptionForm(p, done) {
  modal('Suggest a place', `
    <form id="pof">
      <label class="f"><span>Restaurant name</span><input type="text" name="name" maxlength="50" required></label>
      <label class="f"><span>Where? (optional)</span><input type="text" name="place" maxlength="60" placeholder="e.g. Zemun, by the river"></label>
      <label class="f"><span>Google Maps / website link (optional)</span><input type="text" name="link" maxlength="300" placeholder="https://maps.app.goo.gl/…"></label>
      <label class="f"><span>Why there? (optional)</span><input type="text" name="note" maxlength="120" placeholder="e.g. big tables, cheap beer"></label>
      <label class="check"><input type="checkbox" name="vote" ${p.my_vote ? '' : 'checked'}> Also vote for it</label>
      <div class="err" id="poerr"></div>
      <div class="btn-row" style="justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary">Add</button></div>
    </form>`, (root, close) => {
    busySubmit($('#pof', root), async (e) => {
      const f = e.target;
      try { const r = await api('POST', `/api/polls/${p.id}/options`, { name: f.name.value, place: f.place.value, link: f.link.value, note: f.note.value, vote: f.vote.checked }); close(); toast('Added'); done(r.poll); }
      catch (err) { $('#poerr', root).textContent = err.message; }
    });
  });
}
async function viewPoll() {
  const v = mount('poll');
  let { poll: p } = await api('GET', '/api/polls/current');
  const admin = S.me.is_admin;
  const draw = () => {
    if (!p) {
      v.innerHTML = `<div class="panel"><div class="panel-h">Poll</div><div class="empty-state"><div class="ico">NO POLL</div>
        <p>${admin ? 'Start one, e.g. where we go for dinner.' : 'Nothing to vote on right now.'}</p>
        ${admin ? '<button class="btn primary" id="plnew">+ Start a poll</button>' : ''}</div></div>
        <div class="btn-row backrow"><a class="btn ghost" href="#/news">‹ News</a></div>`;
      const nb = $('#plnew', v); if (nb) nb.onclick = () => pollForm(null, (np) => { p = np; draw(); });
      return;
    }
    const open = p.status === 'open';
    const max = Math.max(1, ...p.options.map((o) => o.votes));
    const w = p.options.find((o) => o.id === p.winner_id);
    const left = p.eligible - p.total_votes;
    const opt = (o) => {
      const mine = o.id === p.my_vote, lead = o.votes && o.votes === p.options[0].votes;
      const canDel = open && (admin || o.added_by === S.me.id);
      return `<div class="opt ${mine ? 'mine' : ''} ${lead ? 'lead' : ''} ${open ? 'can' : ''}" data-o="${o.id}">
        <span class="nm">${esc(o.name)}</span><span class="ct">${o.votes}</span>
        <span class="info">${[o.place, o.note].filter(Boolean).map(esc).join(' · ')}${o.added_by_name ? `${o.place || o.note ? ' · ' : ''}by ${esc(o.added_by_name)}` : ''}${o.link ? ` · <a href="${esc(o.link)}" target="_blank" rel="noopener" data-stop>map ›</a>` : ''}</span>
        <span class="bar"><i style="width:${Math.round((o.votes / max) * 100)}%"></i></span>
        ${o.voters.length ? `<span class="who">${o.voters.map(esc).join(', ')}</span>` : ''}
        ${canDel || (admin && p.tie.includes(o.id)) ? `<span class="oact">${admin && p.tie.includes(o.id) ? `<button class="btn sm primary" data-win="${o.id}" data-stop>Pick this one</button>` : ''}${canDel ? `<button class="btn sm ghost" data-del="${o.id}" data-stop>Remove</button>` : ''}</span>` : ''}
      </div>`;
    };
    const mineName = p.options.find((o) => o.id === p.my_vote)?.name;
    v.innerHTML = `<div class="panel"><div class="panel-h">${esc(p.title)}<span class="spacer"></span>${open ? '' : '<span class="sub">closed</span>'}</div>
      <div class="panel-b">
        ${open ? `<div class="poll-meta"><span class="c">WHERE DO WE GO?</span><span class="y">CLOSES ${esc(fmtShort(p.closes_at).toUpperCase())} ${fmtTime(p.closes_at)}</span></div>
          <div class="poll-meta" style="padding-top:0">${mineName ? `<span class="g">YOUR VOTE: ${esc(mineName.toUpperCase())}</span>` : '<span class="m flash">TAP A PLACE TO VOTE</span>'}<span class="dim">${p.total_votes} OF ${p.eligible} VOTED</span></div>`
        : `<div class="winner">${w ? `<div class="t">WE'RE GOING TO</div><div class="n">${esc(w.name.toUpperCase())}</div><div class="d">${w.place ? `${esc(w.place)} · ` : ''}${w.votes} of ${p.total_votes} vote${p.total_votes === 1 ? '' : 's'}</div>`
          : p.tie.length ? `<div class="t">IT'S A TIE</div><div class="n">${p.options.filter((o) => p.tie.includes(o.id)).map((o) => esc(o.name.toUpperCase())).join(' / ')}</div><div class="d">${admin ? 'Pick the winner below, or reopen the vote' : 'The admin will pick one'}</div>`
          : '<div class="t">NO VOTES</div>'}</div>`}
        ${p.options.map(opt).join('') || '<p class="dim">No places yet. Be the first to suggest one.</p>'}
        <div class="btn-row" style="margin-top:12px">
          ${open ? '<button class="btn primary" id="psug">+ Suggest a place</button>' : ''}
          <button class="btn" id="pshare">Share to WhatsApp</button>
          ${admin && open ? '<button class="btn sm ghost" id="pedit">Change</button><button class="btn sm danger" id="pclose">Close now</button>' : ''}
          ${admin && !open ? '<button class="btn sm ghost" id="preopen">Reopen</button><button class="btn sm ghost" id="pnew">+ New poll</button>' : ''}
        </div>
        ${open && left > 0 ? `<p class="tip">${left} haven't voted yet</p>` : ''}
      </div></div>
      <div class="btn-row backrow"><a class="btn ghost" href="#/news">‹ News</a></div>`;
    const upd = (np) => { p = np; draw(); };
    if (open) $$('.opt[data-o]', v).forEach((el) => (el.onclick = async (e) => {
      if (e.target.closest('[data-stop]')) return;
      const id = Number(el.dataset.o);
      const takeBack = id === p.my_vote;   // decide before the redraw replaces p
      try { upd((await api('POST', `/api/polls/${p.id}/vote`, { option_id: takeBack ? null : id })).poll); toast(takeBack ? 'Vote taken back' : 'Voted'); } catch (err) { fail(err); }
    }));
    $$('[data-del]', v).forEach((b) => (b.onclick = async () => {
      const o = p.options.find((x) => x.id === Number(b.dataset.del));
      if (!confirm(`Remove ${o.name}${o.votes ? ` and its ${o.votes} vote${o.votes === 1 ? '' : 's'}` : ''}?`)) return;
      try { upd((await api('DELETE', `/api/polls/${p.id}/options/${o.id}`)).poll); } catch (err) { fail(err); }
    }));
    $$('[data-win]', v).forEach((b) => (b.onclick = async () => {
      try { upd((await api('POST', `/api/polls/${p.id}/winner`, { option_id: Number(b.dataset.win) })).poll); toast('Winner picked'); } catch (err) { fail(err); }
    }));
    const on = (id, fn) => { const b = $(id, v); if (b) b.onclick = fn; };
    on('#psug', () => pollOptionForm(p, upd));
    on('#pshare', () => window.open(`https://wa.me/?text=${encodeURIComponent(pollText(p))}`, '_blank'));
    on('#pedit', () => pollForm(p, upd));
    on('#preopen', () => pollForm(p, upd));
    on('#pnew', () => pollForm(null, upd));
    on('#pclose', async () => {
      if (!confirm('Close the vote now?')) return;
      try { upd((await api('POST', `/api/polls/${p.id}/close`)).poll); toast('Poll closed'); } catch (err) { fail(err); }
    });
  };
  draw();
}

// ---------- your email (P180): for sharing the match videos on YouTube ----------
function viewEmail() {
  const v = mount('news');
  const draw = () => {
    const e = S.me.email || '';
    v.innerHTML = `<div class="panel"><div class="panel-h">📧 Your email<span class="spacer"></span><a class="btn sm" href="#/home">‹ Home</a></div>
      <div class="panel-b">
        <p>We put the match videos on YouTube and share them privately. Add the email of your <span class="y">Google account (Gmail)</span> so you can watch them.</p>
        <form id="emf" class="btn-row"><input type="email" name="email" value="${esc(e)}" placeholder="name@gmail.com" autocomplete="email" maxlength="200" style="max-width:340px" required>
          <button class="btn primary">${e ? 'Update' : 'Save'}</button></form>
        <p class="dim" style="font-size:17px">${e ? `Saved: <span class="g">${esc(e)}</span> · ` : ''}Only you and the admins can see it.</p>
      </div></div>`;
    $('#emf', v).onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        const r = await api('POST', '/api/me/email', { email: ev.target.email.value });
        S.me.email = r.email; toast('Email saved, thanks!'); draw();
      } catch (err) { fail(err); }
    };
  };
  draw();
}

async function adminEmails(el) {
  await loadPlayers();
  const members = S.players.filter((p) => p.active && !p.is_guest);
  const have = members.filter((p) => p.email), missing = members.filter((p) => !p.email);
  el.innerHTML = `<div class="panel"><div class="panel-h">Emails<span class="spacer"></span><span class="sub">${have.length}/${members.length} added</span></div>
    <div class="panel-b">
      <div class="btn-row"><button class="btn primary" id="emcopy" ${have.length ? '' : 'disabled'}>Copy all ${have.length} emails</button>
        ${missing.length ? '<button class="btn" id="emnudge">Ask the missing on WhatsApp</button>' : ''}</div>
      <p class="dim" style="font-size:17px">Copied as a comma-separated list, ready to paste into YouTube's "Share privately".</p>
      <div class="table-wrap"><table class="fm"><tbody>${[...have, ...missing].map((p) => `<tr><td class="name">${esc(p.name)}${p.is_spectator ? ' <span class="dim">SPECTATOR</span>' : ''}</td>
        <td>${p.email ? `<span class="g">${esc(p.email)}</span>` : '<span class="r">— missing</span>'}</td></tr>`).join('')}</tbody></table></div>
    </div></div>`;
  $('#emcopy', el).onclick = () => navigator.clipboard?.writeText(have.map((p) => p.email).join(', ')).then(() => toast(`Copied ${have.length} emails`), () => fail(new Error('Could not copy')));
  const nudge = $('#emnudge', el);
  if (nudge) nudge.onclick = () => waOpen(`📺 *FUDBAL TEXT P180*\n📧 *UPISITE SVOJ EMAIL*\nSnimke utakmica stavljamo na YouTube i delimo privatno. Upisite email od Google naloga (Gmail) da biste mogli da ih gledate:\n\n${missing.map((p) => `• ${p.name}`).join('\n')}\n\n${location.origin}/#/email`);
}

function newsForm(n, done) {
  n = n || { title: '', body: '', pinned: false };
  modal(n.id ? 'Edit announcement' : 'New announcement', `
    <form id="nf">
      <label class="f"><span>Headline</span><input type="text" name="title" maxlength="80" required value="${esc(n.title)}" placeholder="e.g. NEW PITCH FROM NEXT WEEK"></label>
      <label class="f"><span>Text (optional)</span><textarea name="body" rows="4" maxlength="1000" placeholder="Details…">${esc(n.body)}</textarea></label>
      <label class="check"><input type="checkbox" name="pinned" ${n.pinned ? 'checked' : ''}> Pin to the top (stays on the match page)</label>
      <div class="err" id="nerr"></div>
      <div class="btn-row" style="justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary">${n.id ? 'Save' : 'Publish'}</button></div>
    </form>`, (root, close) => {
    busySubmit($('#nf', root), async (e) => {
      const f = e.target;
      const body = { title: f.title.value, body: f.body.value, pinned: f.pinned.checked };
      try { n.id ? await api('PUT', `/api/news/${n.id}`, body) : await api('POST', '/api/news', body); close(); toast(n.id ? 'Saved' : 'Published'); done(); }
      catch (err) { $('#nerr', root).textContent = err.message; }
    });
  });
}
function bindNews(root, reload) {
  $$('[data-nedit]', root).forEach((b) => (b.onclick = () => newsForm(S.news.find((n) => n.id === Number(b.dataset.nedit)), reload)));
  $$('[data-npin]', root).forEach((b) => (b.onclick = async () => { try { await api('PUT', `/api/news/${b.dataset.npin}`, { pinned: b.dataset.v === '1' }); reload(); } catch (e) { fail(e); } }));
  $$('[data-nshare]', root).forEach((b) => (b.onclick = () => newsShare(S.news.find((n) => n.id === Number(b.dataset.nshare)))));
  $$('[data-ndel]', root).forEach((b) => (b.onclick = async () => { if (!confirm('Delete this announcement?')) return; try { await api('DELETE', `/api/news/${b.dataset.ndel}`); toast('Deleted'); reload(); } catch (e) { fail(e); } }));
}
async function viewNews() {
  const v = mount('news');
  await loadPlayers();
  const r = await loadNews();
  const seenBefore = newsSeen();
  const draw = () => {
    v.innerHTML = `<div class="panel"><div class="panel-h">News<span class="spacer"></span><a class="btn sm" href="#/poll">🍽 Poll</a> <a class="btn sm" href="#/updates">What's new in the app ›</a> ${S.me.is_admin ? '<button class="btn sm primary" id="newpost">+ Announcement</button>' : ''}</div>
      <div class="panel-b">${S.news.map((n) => newsItem(n, true)).join('') || '<div class="empty-state"><div class="ico">NO NEWS</div><p>Nothing announced yet.</p></div>'}</div></div>
      <div class="btn-row backrow"><a class="btn ghost" href="#/home">‹ Home</a></div>`;
    const np = $('#newpost', v);
    if (np) np.onclick = () => newsForm(null, reload);
    bindNews(v, reload);
  };
  const reload = async () => { await loadNews(); draw(); };
  draw();
  // mark as read (keep the "unread" highlight visible on this visit)
  try { localStorage.setItem(NEWS_SEEN, String(Math.max(r.latest_id, seenBefore))); } catch {}
  S.newsUnread = 0; const nl = $('#newslink'); if (nl) nl.innerHTML = '[NEWS]';
}

// ---------- guests ----------
async function guestForm(m, done) {
  let guests = [];
  try { guests = (await api('GET', '/api/guests')).guests; } catch {}
  const onList = new Set(m.attendance.map((a) => a.player_id));
  const prev = guests.filter((g) => !onList.has(g.id));
  modal('Add a guest', `
    <p class="muted" style="margin-top:0">A one-off player without a login. They take a spot like anyone else and show as <span class="tag guest">GUEST</span> invited by you.</p>
    ${prev.length ? `<div class="c" style="margin-bottom:4px">PLAYED WITH US BEFORE</div>
      <div class="guest-prev">${prev.map((g) => `<button class="pbtn" data-g="${g.id}"><span class="pn">${esc(g.name)}</span><span class="g">${g.games}× ${esc(g.position)}</span></button>`).join('')}</div>
      <div class="c" style="margin:12px 0 4px">OR SOMEONE NEW</div>` : ''}
    <form id="gf">
      <div class="form-grid">
        <label class="f"><span>Name</span><input type="text" name="name" placeholder="e.g. Marko's colleague Ivan" maxlength="40"></label>
        <label class="f"><span>Position</span><select name="position">${['GK', 'DEF', 'MID', 'FWD'].map((x) => `<option ${x === 'MID' ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label class="f"><span>How good? (for team balance)</span><select name="rating">${ablOptions(5)}</select></label>
      </div>
      <div class="err" id="gerr"></div>
      <div class="btn-row" style="justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary">Add guest</button></div>
    </form>`, (root, close) => {
    let busy = false;
    const add = async (body) => {
      if (busy) return;
      busy = true;
      const btns = $$('button.primary,[data-g]', root);
      btns.forEach((b) => (b.disabled = true));
      try { const r = await api('POST', `/api/matches/${m.id}/guests`, body); close(); toast('Guest added'); done(r.match); }
      catch (err) { $('#gerr', root).textContent = err.message; }
      finally { busy = false; btns.forEach((b) => (b.disabled = false)); }
    };
    $$('[data-g]', root).forEach((b) => (b.onclick = () => add({ guest_id: Number(b.dataset.g) })));
    $('#gf', root).onsubmit = (e) => { e.preventDefault(); const f = e.target; add({ name: f.name.value, position: f.position.value, rating: Number(f.rating.value) }); };
  });
}

// ---------- WhatsApp match report ----------
// ---------- team photo ----------
const photoUrl = (f) => `/api/photos/${f}`;
function photoPanel(m) {
  const canEdit = S.me.is_admin || m.photo_by === S.me.id;
  if (!m.photo) return m.status === 'played' || m.status === 'upcoming' && m.clock_started ? `<div class="panel"><div class="panel-h">📸 Team photo</div><div class="panel-b">
    <p class="muted">Took a picture after the game? Add it here: everyone sees it in the news.</p>
    <label class="btn primary">+ Add photo<input type="file" accept="image/*" id="photoin" hidden></label></div></div>` : '';
  return `<div class="panel"><div class="panel-h">📸 Team photo<span class="spacer"></span>
      <button class="btn sm" id="photoshare">Share</button>
      ${canEdit ? `<label class="btn sm">Change<input type="file" accept="image/*" id="photoin" hidden></label> <button class="btn sm danger" id="photorm">✕</button>` : ''}</div>
    <div class="panel-b"><a href="${photoUrl(m.photo)}" target="_blank" rel="noopener"><img class="teamphoto" src="${photoUrl(m.photo)}" alt="Team photo"></a></div></div>`;
}
// shrink to <= 1920 px on the long side and re-encode as JPEG (iPhone photos are 3-5 MB, HEIC)
async function shrinkPhoto(file) {
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Could not read that picture')); i.src = URL.createObjectURL(file); });
  const k = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(img.src);
  return c.toDataURL('image/jpeg', 0.85);
}
function bindPhoto(root, m, done) {
  const inp = $('#photoin', root);
  if (inp) inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    if (!f || bindPhoto.busy) return;   // busy: a second pick while uploading is ignored
    const lbl = inp.closest('label'), txt = lbl && lbl.firstChild, old = txt && txt.textContent;
    const busy = (on) => { bindPhoto.busy = on; inp.disabled = on; if (lbl) lbl.classList.toggle('busy', on); if (txt) txt.textContent = on ? 'Uploading… ' : old; };
    busy(true);
    try {
      toast('Uploading photo…');
      const r = await api('POST', `/api/matches/${m.id}/photo`, { data: await shrinkPhoto(f) });
      busy(false); toast('Photo added'); done(r.match);
    } catch (err) { busy(false); inp.value = ''; fail(err); }
  };
  const rm = $('#photorm', root);
  if (rm) rm.onclick = async () => {
    if (!confirm('Remove the team photo?')) return;
    try { const r = await api('POST', `/api/matches/${m.id}/photo`, { remove: true }); toast('Photo removed'); done(r.match); } catch (err) { fail(err); }
  };
  const sh = $('#photoshare', root);
  if (sh) sh.onclick = () => sharePhoto(m);
}
function photoText(m) {
  const line = m.score_a != null ? `${m.team_a_name} ${m.score_a}-${m.score_b} ${m.team_b_name}` : `${m.team_a_name} vs ${m.team_b_name}`;
  return `📺 *FUDBAL TEXT*\n📸 *SLIKA EKIPE* (${fmtShort(m.starts_at)})\n${line}\n\n${location.origin}/#/match/${m.id}`;
}
// on phones: share the picture itself (WhatsApp shows it as a photo); elsewhere: a WhatsApp message with the link
async function sharePhoto(m) {
  const wa = `https://wa.me/?text=${encodeURIComponent(photoText(m))}`;
  let canFiles = false;
  try { canFiles = !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.jpg', { type: 'image/jpeg' })] })); } catch {}
  if (!canFiles) return openWa(wa);   // no file sharing here: open WhatsApp right away, still inside the tap
  try {
    const blob = await (await fetch(photoUrl(m.photo))).blob();
    const file = new File([blob], `fudbal-${m.starts_at.slice(0, 10)}.jpg`, { type: 'image/jpeg' });
    if (navigator.canShare({ files: [file] })) return await navigator.share({ files: [file], text: photoText(m).replace(/\*/g, '') });
  } catch (e) { if (e && e.name === 'AbortError') return; }
  openWa(wa);   // after an await: a pop-up may be blocked, openWa then opens it in this tab
}
// Open a wa.me link. iOS Safari blocks window.open after an await (no longer "inside the tap"):
// pass a window opened synchronously in the tap handler, or we fall back to opening it in this tab.
function openWa(url, win) {
  if (win && !win.closed) { win.location.href = url; return win; }
  const w = window.open(url, '_blank');
  if (!w) location.href = url;
  return w;
}

// ---------- match video (YouTube) ----------
function videoPanel(m) {
  if (!m.video_url && !(S.me.is_admin && m.status === 'played')) return '';
  if (!m.video_url) return `<div class="panel"><div class="panel-h">🎥 Match video</div><div class="panel-b">
    <p class="muted">Uploaded the video to YouTube? Add the link: everyone gets it in the news, and you can send it on WhatsApp.</p>
    <button class="btn primary" id="videdit">+ Add YouTube link</button></div></div>`;
  return `<div class="panel"><div class="panel-h">🎥 Match video<span class="spacer"></span>
      ${S.me.is_admin ? '<button class="btn sm" id="vidshare">WhatsApp</button> <button class="btn sm" id="videdit">Change</button>' : ''}</div>
    <div class="panel-b"><a class="btn primary vidbtn" href="${esc(m.video_url)}" target="_blank" rel="noopener">▶ WATCH ON YOUTUBE</a>
    <p class="dim" style="font-size:17px;margin:8px 0 0">Can't open it? The video is private: add the email of your Google account on <a class="c" href="#/email">P180</a>${S.me.email ? '' : ' <span class="y">(you haven\'t yet)</span>'}.</p></div></div>`;
}
function videoText(m, url) {
  const line = m.score_a != null ? `${m.team_a_name} ${m.score_a}-${m.score_b} ${m.team_b_name}` : `${m.team_a_name} vs ${m.team_b_name}`;
  return `📺 *FUDBAL TEXT*\n🎥 *SNIMAK UTAKMICE* (${fmtShort(m.starts_at)})\n${line}\n\n▶ ${url}\n\nNe mozete da otvorite? Upisite email od Google naloga u aplikaciji: ${location.origin}/#/email`;
}
const shareVideo = (m) => openWa(`https://wa.me/?text=${encodeURIComponent(videoText(m, m.video_url))}`);
function videoForm(m, done) {
  modal(m.video_url ? 'Change the video link' : 'Add the match video', `
    <form id="vf">
      <label class="f"><span>YouTube link</span><input type="url" name="url" value="${esc(m.video_url || '')}" placeholder="https://youtu.be/…" required></label>
      <p class="dim" style="font-size:17px">Everyone sees it in the news and on this match page.${m.video_url ? '' : ' Then you can send it on WhatsApp.'}</p>
      <div class="btn-row">${m.video_url ? '<button type="button" class="btn danger" id="vrm">Remove</button>' : ''}<span class="spacer"></span><button class="btn primary">Save</button></div>
    </form>`, (root, close) => {
    $('#vf', root).onsubmit = async (e) => {
      e.preventDefault();
      try {
        const first = !m.video_url;
        const r = await api('POST', `/api/matches/${m.id}/video`, { url: e.target.url.value });
        close(); toast('Video link saved'); done(r.match);
        // a confirm() after the await would lose the tap, so WhatsApp gets its own button (fresh tap)
        if (first) modal('Video link saved', `<p style="margin-top:0">Send the video link on WhatsApp now?</p>
          <div class="btn-row" style="justify-content:flex-end"><button class="btn ghost" data-close>Not now</button><button class="btn primary" id="vwa">💬 WhatsApp</button></div>`,
        (rootW, closeW) => { $('#vwa', rootW).onclick = () => { shareVideo(r.match); closeW(); }; });
      } catch (err) { fail(err); }
    };
    const rm = $('#vrm', root);
    if (rm) rm.onclick = async () => {
      if (!confirm('Remove the video link (and its news item)?')) return;
      try { const r = await api('POST', `/api/matches/${m.id}/video`, { url: '' }); close(); toast('Video link removed'); done(r.match); } catch (err) { fail(err); }
    };
  });
}

// WhatsApp report (Serbian latin, no diacritics, like videoText/pollText)
function shareReport(m) {
  const d = dt(m.starts_at);
  const DANI = ['NED', 'PON', 'UTO', 'SRE', 'CET', 'PET', 'SUB'], MESECI = ['JAN', 'FEB', 'MAR', 'APR', 'MAJ', 'JUN', 'JUL', 'AVG', 'SEP', 'OKT', 'NOV', 'DEC'];
  const scorers = (team) => {
    const c = {}; const order = [];
    for (const x of m.goals.filter((x) => x.team === team)) {
      const k = (x.own_goal ? 'og' : '') + x.scorer_id;
      if (!c[k]) { c[k] = { times: [], name: pname(x.scorer_id) + (x.own_goal ? ' (autogol)' : '') }; order.push(c[k]); }
      const t = goalTime(m, x); if (t.minute) c[k].times.push(t.label);
    }
    return order.map((s) => s.name + (s.times.length ? ' ' + s.times.join(', ') : '')).join(' · ');
  };
  const pad = (t, n) => (t + ' '.repeat(n)).slice(0, n);
  const A = m.team_a_name.toUpperCase(), B = m.team_b_name.toUpperCase();
  const lines = [
    '```',
    `P304 FUDBAL TEXT  ${DANI[d.getDay()]} ${String(d.getDate()).padStart(2, '0')} ${MESECI[d.getMonth()]}`,
    '================================',
    `${pad(A, 12)} ${String(m.score_a ?? 0).padStart(2)} - ${String(m.score_b ?? 0).padEnd(2)} ${B.slice(0, 12)}`,
    `                  KRAJ${matchLength(m) ? ` (${matchLength(m)}')` : ''}`,
    '```',
  ];
  const sa = scorers('A'), sb = scorers('B');
  if (sa || sb) lines.push('⚽ *Golovi*');
  if (sa) lines.push(`⚪ ${sa}`);
  if (sb) lines.push(`🔴 ${sb}`);
  if (!m.goals.length) lines.push('Golovi nisu upisivani uzivo.');
  const mo = m.motm;
  if (mo && !mo.open && mo.winners.length) lines.push(`⭐ Igrac utakmice: *${mo.winners.map((w) => S.pmap[w]?.name || '?').join(' i ')}*`);
  else if (mo && mo.open) lines.push(`⭐ Glasanje za igraca utakmice je otvoreno → ${location.origin}/#/match/${m.id}/motm`);
  lines.push('', `Rezultat i statistika: ${location.origin}/#/match/${m.id}`);
  openWa(`https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`);
}

// ---------- player profile ----------
async function viewProfile(id) {
  const v = mount('stats');
  await loadPlayers();
  const { player: p, totals: t, games, ability_history: ah, ability: ab = null, ratings: rt = {}, badges = [], best_mates = [], worst_mate, nemesis, victim } = await api('GET', `/api/players/${id}/profile`);
  const form = games.slice(0, 5);
  const chip = (r) => `<span class="res res-${r}">${r}</span>`;
  const tile = (n, l, cls = '') => `<div class="tile"><div class="n ${cls}">${n}</div><div class="l">${l}</div></div>`;
  v.innerHTML = `
  <div class="panel"><div class="panel-h">${esc(p.name)}${p.is_guest ? ' <span class="tag guest">GUEST</span>' : ''}${p.is_spectator ? ' <span class="tag spec">👀 SPECTATOR</span>' : ''}<span class="spacer"></span><span class="sub">${esc(p.position)}</span></div>
    <div class="panel-b">
      <div class="form-line"><span class="c">FORM</span> ${form.length ? form.map((g) => chip(g.result)).join('') : '<span class="dim">no games yet</span>'}</div>
      ${ab && !p.is_spectator ? `<div class="abl-line"><span class="c">ABILITY</span> <b class="${ablCls(ab.rating)}">${fmtAbl(ab.rating)}</b>${trendArrow(ab.trend)}${ab.locked && S.me.is_admin ? ' 🔒' : ''}
        ${ab.n ? `<span class="dim">(${(() => { const t = Math.round(ab.trend * 10) / 10; return t ? `${t > 0 ? '+' : ''}${t.toFixed(1)}` : '±0.0'; })()} in the last ${ab.n})</span>` : ''}
        ${ab.why ? `<div class="abl-why"><span class="c">WHY</span> ${esc(ab.why)}</div>` : ''}</div>` : ''}
      <div class="tiles">
        ${tile(fmtPts(t.points), 'Points', 'y')}${tile(t.played ? fmtPts(t.ppg) : '–', 'Pts/game', 'g')}${tile(`<span class="${ablCls(p.rating)}">${fmtAbl(p.rating)}</span>`, 'Ability')}${tile(rt.avg != null ? `<span class="${ratingCls(rt.avg)}">${rt.avg.toFixed(1)}</span>` : '–', `Rating${rt.games ? ` (${rt.games})` : ''}`)}
        ${tile(t.played, 'Apps')}${tile(t.goals, 'Goals', 'y')}${tile(t.assists, 'Assists', 'c')}${tile(t.motm, 'MOTM ★', 'm')}
        ${tile(t.win_pct + '%', 'Win rate', 'g')}${tile(`${t.won}-${t.drawn}-${t.lost}`, 'W-D-L', 'wdl')}
        ${t.played ? tile(((t.goals) / t.played).toFixed(1), 'Goals/game', 'y') : ''}${p.is_guest ? '' : tile(t.signed_in, 'Sign-ups')}
      </div>
      ${t.def_games ? `<p class="abl-def"><span class="c">🛡 DEFENCE POINTS</span> <b class="g">${fmtPts(t.def_pts)}</b> <span class="dim">in ${t.def_games} game${t.def_games === 1 ? '' : 's'} as DEF</span></p>` : ''}
      ${t.own_goals ? `<p class="r" style="margin:0">Own goals: ${t.own_goals} 🙈</p>` : ''}
      ${ah && ah.length ? `<div class="c" style="margin-top:8px">ABILITY HISTORY</div>${ah.map((h) => `<div class="ahist"><span class="dim">${fmtShort(h.created_at)}</span>
        <span class="${ablCls(h.old_val)}">${h.old_val}</span> → <b class="${ablCls(h.new_val)}">${h.new_val}</b> <span class="${h.new_val > h.old_val ? 'g' : 'r'}">${h.new_val > h.old_val ? '▲' : '▼'}</span>
        ${h.body ? `<span class="dim">· ${esc(h.body)}</span>` : ''}</div>`).join('')}` : ''}
    </div>
  </div>
  ${badges.length ? `<div class="panel"><div class="panel-h">Badges<span class="spacer"></span><span class="sub">${badges.filter((b) => b.earned && b.tone !== 'shame').length}/${badges.filter((b) => b.tone !== 'shame').length}</span></div>
    <div class="panel-b badges">${[...badges].sort((x, y) => y.earned - x.earned).map((b) => `<div class="badge ${b.earned ? 'on' : 'off'} ${b.tone}">
      <div class="bi">${b.icon}</div><div class="bn">${esc(b.name)}${b.earned && b.count > 1 ? ` <span class="bx">×${b.count}</span>` : ''}</div>
      <div class="bd">${esc(b.desc)}${!b.earned && b.progress ? ` <span class="bp">(${esc(b.progress)})</span>` : ''}</div></div>`).join('')}</div></div>` : ''}
  <div class="panel"><div class="panel-h">Partners &amp; rivals</div><div class="panel-b">
    ${relHtml(best_mates, worst_mate, nemesis, victim)}
    <div class="c" style="margin-top:10px">HEAD-TO-HEAD</div>
    <div class="btn-row"><select id="h2hsel" style="max-width:260px"><option value="">Compare with…</option>${S.players.filter((x) => x.active && x.id !== p.id && !x.is_guest && !x.is_spectator).map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></div>
    <div id="h2hout"></div>
  </div></div>
  <div class="panel"><div class="panel-h">Recent matches</div>
    <div class="table-wrap"><table class="fm"><tbody>
    ${games.map((g) => `<tr class="click" data-m="${g.match_id}"><td>${chip(g.result)}</td><td>${fmtShort(g.starts_at)}</td>
      <td class="num y">${g.for}-${g.against}</td><td class="hide-sm dim">${esc(g.team_name)}${g.sub ? ' (sub)' : ''}</td>
      <td>${'⚽'.repeat(g.goals)}${g.assists ? ` <span class="c">${'A'.repeat(g.assists)}</span>` : ''}${g.motm ? ' <span class="m">★</span>' : ''}${g.gk ? ' <span class="c">🧤</span>' : ''}</td><td class="num">${(() => { const r = (rt.last || []).find((x) => x.match_id === g.match_id); return r ? `<span class="${ratingCls(r.avg)}">${r.avg.toFixed(1)}</span>` : ''; })()}</td><td class="num y">${g.pts > 0 ? '+' : ''}${fmtPts(g.pts)}</td></tr>`).join('')
      || '<tr><td class="muted">No played matches yet.</td></tr>'}
    </tbody></table></div>
  </div>
  <a class="btn ghost" href="#/stats">‹ Table</a>`;
  $$('tr[data-m]', v).forEach((tr) => (tr.onclick = () => (location.hash = `#/match/${tr.dataset.m}`)));
  $('#h2hsel', v).onchange = async (e) => {
    const other = Number(e.target.value), out = $('#h2hout', v);
    if (!other) { out.innerHTML = ''; return; }
    try {
      const r = await api('GET', `/api/h2h/${p.id}/${other}`);
      const A = esc(shortName(p.name).toUpperCase()), B = esc(shortName(S.pmap[other].name).toUpperCase());
      const T = r.together, X = r.against;
      out.innerHTML = `<div class="h2h">
        <div><span class="c">TOGETHER</span> ${T.games ? `${T.games} games · <span class="g">${T.W}W</span> <span class="y">${T.D}D</span> <span class="r">${T.L}L</span> · <b class="g">${Math.round(T.W / T.games * 100)}%</b> wins` : '<span class="dim">never on the same team</span>'}</div>
        <div><span class="c">AGAINST</span> ${X.games ? `${X.games} games · ${A} <b class="g">${X.a}</b> — <b class="y">${X.draws}</b> — <b class="r">${X.b}</b> ${B}
          <div class="dim">Goals in those games: ${A} ${X.a_goals} · ${B} ${X.b_goals}</div>` : '<span class="dim">never played against each other</span>'}</div></div>`;
    } catch (err) { fail(err); }
  };
}
function relHtml(best, worst, nemesis, victim) {
  const nm = (r) => (r && S.pmap[r.id] ? `<a class="plink" href="#/player/${r.id}">${esc(S.pmap[r.id].name.toUpperCase())}</a>` : '');
  const rec = (r) => `<span class="dim">${r.games} games · ${r.W}-${r.D}-${r.L}</span>`;
  const lines = [];
  best.filter((r) => S.pmap[r.id]).forEach((r, i) => lines.push(`<div class="rel"><span class="g">${i ? '🤝' : '💚 BEST PARTNER'}</span> ${nm(r)} <b class="g">${r.pct}%</b> ${rec(r)}</div>`));
  if (worst && S.pmap[worst.id]) lines.push(`<div class="rel"><span class="r">💔 WORST PARTNER</span> ${nm(worst)} <b class="r">${worst.pct}%</b> ${rec(worst)}</div>`);
  if (nemesis && S.pmap[nemesis.id]) lines.push(`<div class="rel"><span class="m">😈 NEMESIS</span> ${nm(nemesis)} <span class="dim">you win</span> <b class="r">${nemesis.pct}%</b> ${rec(nemesis)}</div>`);
  if (victim && S.pmap[victim.id]) lines.push(`<div class="rel"><span class="y">😎 FAVOURITE VICTIM</span> ${nm(victim)} <span class="dim">you win</span> <b class="g">${victim.pct}%</b> ${rec(victim)}</div>`);
  return lines.join('') || '<p class="dim" style="margin:0">Needs at least 3 games with or against someone — keep playing!</p>';
}

// Generic "message these players one by one" modal
function dmModal(list, keyPrefix, textFor) {
  const draw = (rootM) => {
    $('#nlist', rootM).innerHTML = list.map((p) => { const k = `${keyPrefix}-${p.id}`; const sent = wasSent(k); return `<div class="nrow">
      <span class="nm">${esc(p.name)}</span>${p.phone && !String(p.phone).startsWith('guest:') ? `<button class="btn sm ${sent ? 'ghost' : 'primary'}" data-dm="${p.id}">${sent ? '✓ Sent' : '💬 Message'}</button>` : '<span class="dim">no number</span>'}</div>`; }).join('');
    $$('[data-dm]', rootM).forEach((b) => (b.onclick = () => { const p = S.pmap[b.dataset.dm]; waOpen(textFor(p), p.phone); markSent(`${keyPrefix}-${p.id}`); draw(rootM); }));
  };
  modal(`Message ${list.length} player${list.length === 1 ? '' : 's'}`, `
    <p class="muted" style="margin-top:0">Each button opens a private WhatsApp chat with the message ready — press send, then come back for the next one.</p>
    <div id="nlist"></div><div class="btn-row" style="justify-content:flex-end;margin-top:10px"><button class="btn ghost" data-close>Done</button></div>`, (rootM) => draw(rootM));
}

// ---------- WhatsApp alerts (admin) ----------
// WhatsApp doesn't allow a website to post into a group by itself, so the app writes the message
// and one tap opens WhatsApp with it ready to send.
const waNum = (phone) => {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = (S.cc || '381') + d.slice(1);
  return d;
};
const waOpen = (text, phone) => openWa(`https://wa.me/${phone ? waNum(phone) : ''}?text=${encodeURIComponent(text)}`);
const sentKey = (k) => `fm_sent_${k}`;
const wasSent = (k) => { try { return !!localStorage.getItem(sentKey(k)); } catch { return false; } };
const markSent = (k) => { try { localStorage.setItem(sentKey(k), '1'); } catch {} };
const firstName = (n) => n.trim().split(/\s+/)[0];

// Serbian date for WhatsApp texts, e.g. "13.12. u 21:05"
const srDate = (iso) => { const d = dt(iso); return `${d.getDate()}.${d.getMonth() + 1}. u ${fmtTime(iso)}`; };
function matchAlerts(m) {
  if (m.status === 'played' && m.picks) {     // v33 picks (new matches)
    if (!m.picks.open) return [];
    return [{ key: `${m.id}-picks`, icon: '⭐', title: 'PICKS OPEN', text:
      `⭐ Glasanje za najbolje igrace (napad, odbrana, golman) je otvoreno do ${srDate(m.picks.closes_at)}: ${location.origin}/#/rate/${m.id}` }];
  }
  if (m.status === 'played' && m.ratings?.open) {
    const c = `${fmtShort(m.ratings.closes_at)} ${fmtTime(m.ratings.closes_at)}`;
    return [{ key: `${m.id}-rate`, icon: '⭐', title: 'RATINGS OPEN', text:
      `⭐ *Rate the players* from ${fmtShort(m.starts_at)} (${m.team_a_name} ${m.score_a}-${m.score_b} ${m.team_b_name}).\nTakes a minute, anonymous — open until ${c} 👉 ${location.origin}/#/rate/${m.id}` }];
  }
  if (m.status !== 'upcoming') return [];
  const url = `${location.origin}/#/match/${m.id}`;
  const when = `${fmtShort(m.starts_at)} at ${fmtTime(m.starts_at)}`;
  const ins = m.attendance.filter((a) => a.status === 'in' && !a.reserve);
  const res = m.attendance.filter((a) => a.reserve);
  const cap = m.capacity, free = cap - ins.length;
  const hours = (Date.parse(m.starts_at) - Date.now()) / 3.6e6;
  const out = [];
  if (free <= 0) {
    const need = Math.max(0, 2 - res.length);
    out.push({ key: `${m.id}-full-${res.length}`, icon: '✅', title: `SQUAD FULL ${cap}/${cap}`, text:
      `✅ *We're full for ${when}!* ${cap}/${cap} in.\n` + (need
        ? `We need ${need} more as reserve${need > 1 ? 's' : ''} in case someone drops out — sign up here 👉 ${url}`
        : `Reserves: ${res.map((r) => pname(r.player_id)).join(', ')}. See you there! 👉 ${url}`) });
  }
  const drops = (m.late_drops || []).filter((d) => !m.attendance.some((a) => a.player_id === d.player_id && a.status === 'in'));
  if (drops.length && free > 0) {
    const names = drops.map((d) => pname(d.player_id)).join(', ');
    out.push({ key: `${m.id}-drop-${drops.map((d) => d.player_id).join('.')}`, icon: '⚠️', title: `${names.toUpperCase()} DROPPED OUT`, text:
      `⚠️ *${names} dropped out* — ${free} spot${free > 1 ? 's' : ''} open for ${when}!\nWho's in? 👉 ${url}` });
  } else if (free > 0 && hours > 0 && hours < 48) {
    out.push({ key: `${m.id}-free-${free}`, icon: '⏰', title: `${free} SPOT${free > 1 ? 'S' : ''} LEFT`, text:
      `⏰ *${free} spot${free > 1 ? 's' : ''} left* for ${when} (${ins.length}/${cap} in).\nSign up here 👉 ${url}` });
  }
  return out;
}
function noReply(m) {
  const replied = new Set(m.attendance.map((a) => a.player_id));
  return S.players.filter((p) => p.active && !p.is_guest && !p.is_spectator && !replied.has(p.id));
}
function alertsHtml(m) {
  const alerts = matchAlerts(m);
  const nr = m.status === 'upcoming' ? noReply(m) : [];
  const nrt = m.status !== 'played' ? [] : m.picks ? (m.picks.open ? (m.picks.not_picked || []).map((id) => S.pmap[id]).filter(Boolean) : [])
    : m.ratings?.open ? m.ratings.not_rated.map((id) => S.pmap[id]).filter(Boolean) : [];
  if (!alerts.length && !nr.length && !nrt.length) return '';
  return `<div class="panel alerts"><div class="panel-h k-ma">📣 WhatsApp alerts<span class="spacer"></span><span class="sub">admins only</span></div><div class="panel-b">
    ${alerts.map((x) => { const sent = wasSent(x.key); return `<div class="alert ${sent ? 'sent' : 'new'}">
      <div class="ah"><span>${x.icon} ${esc(x.title)}</span>${sent ? '<span class="dim">✓ sent</span>' : '<span class="nb flash">NEW</span>'}</div>
      <div class="apre">${esc(x.text)}</div>
      <button class="btn sm ${sent ? 'ghost' : 'primary'}" data-alert="${esc(x.key)}">📣 ${sent ? 'Send again' : 'Send to group'}</button></div>`; }).join('')}
    ${nr.length ? `<div class="alert"><div class="ah"><span>💬 ${nr.length} HAVEN'T REPLIED</span></div>
      <div class="dim" style="font-size:17px">${nr.map((p) => esc(p.name)).join(', ')}</div>
      <div class="btn-row" style="margin-top:6px"><button class="btn sm primary" id="nudge">💬 Message them one by one</button><button class="btn sm" id="nudgegroup">📋 Post list to group</button></div></div>` : ''}
    ${nrt.length ? `<div class="alert"><div class="ah"><span>⭐ ${nrt.length} HAVEN'T ${m.picks ? 'PICKED' : 'RATED'} YET</span></div>
      <div class="dim" style="font-size:17px">${nrt.map((p) => esc(p.name)).join(', ')}</div>
      <div class="btn-row" style="margin-top:6px"><button class="btn sm primary" id="nudgerate">💬 Message them one by one</button></div></div>` : ''}
  </div></div>`;
}
function bindAlerts(root, m, rerender) {
  const alerts = matchAlerts(m);
  $$('[data-alert]', root).forEach((b) => (b.onclick = () => {
    const x = alerts.find((q) => q.key === b.dataset.alert); if (!x) return;
    waOpen(x.text); markSent(x.key); setTimeout(rerender, 300);
  }));
  const url = `${location.origin}/#/match/${m.id}`, when = `${fmtShort(m.starts_at)} at ${fmtTime(m.starts_at)}`;
  const ins = m.attendance.filter((a) => a.status === 'in' && !a.reserve).length;
  const ng = $('#nudgegroup', root);
  if (ng) ng.onclick = () => waOpen(`📋 *Football ${when}* — ${ins}/${m.capacity} in.\nStill waiting for: ${noReply(m).map((p) => p.name).join(', ')}\nIn or out? 👉 ${url}`);
  const nr8 = $('#nudgerate', root);
  if (nr8 && m.picks) nr8.onclick = () => dmModal((m.picks.not_picked || []).map((id) => S.pmap[id]).filter(Boolean), `${m.id}-pdm`,
    (p) => `Cao ${firstName(p.name)}! ⭐ Izaberi najbolje igrace sa meca ${m.team_a_name} ${m.score_a}-${m.score_b} ${m.team_b_name} (napad, odbrana, golman), otvoreno do ${srDate(m.picks.closes_at)} 👉 ${location.origin}/#/rate/${m.id}`);
  else if (nr8) nr8.onclick = () => dmModal(m.ratings.not_rated.map((id) => S.pmap[id]).filter(Boolean), `${m.id}-rdm`,
    (p) => `Hey ${firstName(p.name)}! ⭐ Rate the players from ${fmtShort(m.starts_at)} (${m.team_a_name} ${m.score_a}-${m.score_b} ${m.team_b_name}) — takes a minute, anonymous 👉 ${location.origin}/#/rate/${m.id}`);
  const nb = $('#nudge', root);
  if (nb) nb.onclick = () => dmModal(noReply(m), `${m.id}-dm`,
    (p) => `Hey ${firstName(p.name)}! ⚽ Football ${when} — ${ins}/${m.capacity} in so far. Are you in? Tap IN or OUT here 👉 ${url}`);
}

function shareMatch(m) {
  const ins = m.attendance.filter((a) => a.status === 'in' && !a.reserve).length;
  const url = `${location.origin}/#/match/${m.id}`;
  const text = `⚽ *Football ${fmtShort(m.starts_at)} at ${fmtTime(m.starts_at)}*\n📍 ${m.location || 'TBA'}\n👥 ${m.team_size}v${m.team_size} — ${ins}/${m.capacity} in\n\nSign up here 👉 ${url}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
}
function shareLineup(m, lineup) {
  const team = (t) => lineup.filter((l) => l.team === t).sort((a, b) => a.slot - b.slot)
    .map((l) => `${l.slot >= 100 ? '(sub) ' : l.slot === 0 ? '🧤 ' : ''}${S.pmap[l.player_id]?.name || '?'}`).join('\n');
  const text = `⚽ *Teams for ${fmtShort(m.starts_at)} ${fmtTime(m.starts_at)}*\n\n⚪ *${m.team_a_name}*\n${team('A')}\n\n🔴 *${m.team_b_name}*\n${team('B')}\n\n${location.origin}/#/tactics/${m.id}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
}

// ---------- tactics (line-up) ----------
async function viewTactics(id) {
  const v = mount('tactics');
  await Promise.all([loadPlayers(), loadMatches()]);
  id = id || S.nextId;
  if (!id) { v.innerHTML = `<div class="panel"><div class="panel-h">Line-up</div><div class="empty-state"><div class="ico">NO MATCH</div><p>No match scheduled.</p></div></div>`; return; }
  const { match: m } = await api('GET', `/api/matches/${id}`);
  const admin = S.me.is_admin;
  if (!admin && !m.lineup_published) {
    v.innerHTML = `<div class="panel"><div class="panel-h">Line-up · ${fmtShort(m.starts_at)}</div><div class="empty-state"><div class="ico">COMING SOON</div>
      <p>The manager is still picking the teams.<br>Check back closer to kick-off.</p><a class="btn" href="#/match/${m.id}">Back to match</a></div></div>`;
    return;
  }
  const forms = FORMATIONS[m.team_size] || FORMATIONS[6];
  const T = S.tac = {
    m, editable: admin, dirty: false, sel: null,
    fa: forms.includes(m.formation_a) ? m.formation_a : forms[0],
    fb: forms.includes(m.formation_b) ? m.formation_b : forms[0],
    // assignment: key "A:3" -> player_id
    asg: {},
  };
  for (const l of m.lineup) if (l.slot >= 100 || l.slot <= m.team_size - 1) T.asg[`${l.team}:${l.slot}`] = l.player_id;
  renderTactics(v);
}

function tacPool(T) {
  const placed = new Set(Object.values(T.asg));
  const ins = T.m.attendance.filter((a) => a.status === 'in');
  return ins.map((a) => ({ ...a, p: S.pmap[a.player_id] })).filter((a) => a.p).map((a) => ({ ...a, placed: placed.has(a.player_id) }))
    .sort((x, y) => (x.reserve - y.reserve) || POS_ORDER[x.p.position] - POS_ORDER[y.p.position] || y.p.rating - x.p.rating || x.p.name.localeCompare(y.p.name));
}
function teamOf(T, pid) { const k = Object.keys(T.asg).find((k) => T.asg[k] === pid); return k ? k.split(':') : null; }

function renderTactics(v) {
  const T = S.tac, m = T.m, ed = T.editable;
  const forms = FORMATIONS[m.team_size] || FORMATIONS[6];
  const la = slotLayout(T.fa, 'A'), lb = slotLayout(T.fb, 'B');
  const slotHtml = (team, s, bench) => {
    const key = `${team}:${s.slot}`; const pid = T.asg[key]; const p = pid && S.pmap[pid];
    const sel = T.sel && T.sel.key === key;
    const target = ed && T.sel && !sel;
    const style = bench ? '' : `style="left:${s.x}%;top:${s.y}%"`;
    const role = bench ? 'SUB' : s.role;
    return `<div class="slot ${team} ${p ? '' : 'empty'} ${role === 'GK' ? 'gk' : ''} ${sel ? 'sel' : ''} ${target ? 'target' : ''}" data-key="${key}" ${style} ${ed && p ? 'draggable="true"' : ''}>
      <div class="shirt">${p ? esc(initials(p.name)) : role}</div><div class="nm">${p ? esc(shortName(p.name)) : ed ? '+' : ''}</div>
      ${p ? (() => { const ep = effPos(T.m, p), oop = !bench && ep !== role && !(ep === 'OUT' && role !== 'GK');
        return `<div class="pa ${oop ? 'oop' : ''}" title="${oop ? `Natural ${ep}, playing ${role}` : ''}"><span class="pos ${ep}">${ep === 'OUT' ? '⚽' : ep}</span><span class="an ${ablCls(p.rating)}">${p.rating}</span></div>`; })() : ''}</div>`;
  };
  const benchSlots = (team) => {
    const used = Object.keys(T.asg).filter((k) => k.startsWith(team + ':')).map((k) => Number(k.slice(2))).filter((x) => x >= 100);
    const n = Math.max(BENCH, used.length ? Math.max(...used) - 99 + 1 : 0);   // always one free place
    return Array.from({ length: n }, (_, i) => slotHtml(team, { slot: 100 + i }, true)).join('');
  };
  const sum = (team) => Object.entries(T.asg).filter(([k]) => k.startsWith(team + ':')).map(([, pid]) => (S.pmap[pid] ? strength(S.pmap[pid]) : 0));
  const ra = sum('A'), rb = sum('B');
  const tot = ra.reduce((a, b) => a + b, 0), totB = rb.reduce((a, b) => a + b, 0);
  const pool = tacPool(T);
  const selPid = T.sel?.pid;

  v.innerHTML = `
  ${m.lineup_published && m.status !== 'cancelled' ? liveEntry(m) : ''}
  <div class="panel"><div class="panel-h">Tactics · ${fmtShort(m.starts_at)} ${fmtTime(m.starts_at)}<span class="spacer"></span>
    <span class="sub">${m.team_size} v ${m.team_size}${ed ? (m.lineup_published ? ' · <b class="g">Published</b>' : ' · Draft (only admins see it)') : ''}</span></div>
    ${ed ? `<div class="panel-b btn-row" style="justify-content:space-between">
      <div class="btn-row">
        <button class="btn" id="auto" title="Split everyone who is IN (waiting list too) into the fairest two teams (ability, keepers apart)">⚖ Auto-balance</button>
        <button class="btn" id="shuffle" title="Another split that is just as fair">🔀 Shuffle</button>
        <button class="btn ghost" id="clear">Clear</button>
      </div>
      <div class="btn-row">
        <button class="btn" id="save">Save draft</button>
        <button class="btn primary" id="publish">${m.lineup_published ? 'Update & publish' : 'Publish teams'}</button>
        ${m.lineup_published ? '<button class="btn ghost" id="unpub">Unpublish</button>' : ''}
        ${m.lineup.length ? '<button class="btn" id="wa">Share</button>' : ''}
      </div></div>` : ''}
  </div>
  <div class="tactics">
    <div class="panel">
      ${ed ? `<div class="hint">${T.sel ? `<b>${esc(S.pmap[selPid]?.name)}</b> selected — tap a position to place ${T.sel.key ? '(or swap)' : ''}, or tap again to cancel.${T.sel.key ? ' <button class="btn sm danger" id="unassign">Remove</button>' : ''}`
        : 'Tap a player in the list, then tap a position on the pitch. Drag &amp; drop works on desktop. <span class="oop-key">DEF</span> = out of position.'}</div>` : ''}
      <div class="panel-b fm-select" style="justify-content:space-between">
        <span><span class="chip-team B"></span> <b>${esc(m.team_b_name)}</b></span>
        ${ed ? `<select id="fb">${forms.map((f) => `<option ${f === T.fb ? 'selected' : ''}>${f}</option>`).join('')}</select>` : `<span class="muted">${esc(T.fb)}</span>`}
      </div>
      <div class="pitch-wrap"><div class="pitch ${ed ? 'editable' : ''}" id="pitch">
        <div class="mk half"></div><div class="mk circle"></div><div class="mk spot"></div>
        <div class="mk box-t"></div><div class="mk six-t"></div><div class="mk box-b"></div><div class="mk six-b"></div>
        ${lb.map((s) => slotHtml('B', s)).join('')}${la.map((s) => slotHtml('A', s)).join('')}
      </div></div>
      <div class="panel-b fm-select" style="justify-content:space-between">
        <span><span class="chip-team A"></span> <b>${esc(m.team_a_name)}</b></span>
        ${ed ? `<select id="fa">${forms.map((f) => `<option ${f === T.fa ? 'selected' : ''}>${f}</option>`).join('')}</select>` : `<span class="muted">${esc(T.fa)}</span>`}
      </div>
      <div class="bench">
        <div><h4><span class="chip-team A"></span> ${esc(m.team_a_name)} subs</h4><div class="slots">${benchSlots('A')}</div></div>
        <div><h4><span class="chip-team B"></span> ${esc(m.team_b_name)} subs</h4><div class="slots">${benchSlots('B')}</div></div>
      </div>
      <div class="strength" title="Team strength = sum of abilities">
        <span>${esc(m.team_a_name.toUpperCase())} <b>${fmt1(tot)}</b></span>
        <div class="bar"><i class="a" style="width:${tot + totB ? (tot / (tot + totB)) * 100 : 50}%"></i><i class="b" style="flex:1"></i></div>
        <span><b>${fmt1(totB)}</b> ${esc(m.team_b_name.toUpperCase())}</span>
      </div>
      <div class="dim note" style="text-align:center">Strength ${ra.length} v ${rb.length} · difference ${fmt1(Math.abs(tot - totB))}</div>
    </div>
    <div class="side">
      <div class="panel drop-pool" id="pool"><div class="panel-h">Available players<span class="spacer"></span><span class="sub">${pool.filter((a) => !a.placed).length} unassigned</span></div>
        <div class="table-wrap"><table class="fm"><thead><tr><th></th><th>Name</th><th class="hide-sm">Pos</th><th title="In goal or outfield this match">🧤</th><th class="hide-sm">Ability</th><th class="num" title="Strength = ability">Str</th><th>Team</th></tr></thead><tbody>
        ${pool.map((a) => {
          const tm = teamOf(T, a.player_id);
          return `<tr class="${ed ? 'click' : ''} ${selPid === a.player_id ? 'sel' : ''} ${a.placed && selPid !== a.player_id ? 'placed' : ''}" data-pid="${a.player_id}" ${ed ? 'draggable="true"' : ''}>
            <td>${a.reserve ? '<span class="st res" title="Reserve">RES</span>' : '<span class="st in">IN</span>'}</td>
            <td class="name">${esc(a.p.name)}</td><td class="hide-sm">${posBadge(a.p.position)}</td>
            <td>${ed ? `<button class="gktog ${inGoal(m, a.player_id) ? 'on' : ''}" data-gk="${a.player_id}" title="Tap to switch: in goal / outfield this match">${inGoal(m, a.player_id) ? '🧤' : '⚽'}</button>` : inGoal(m, a.player_id) ? '🧤' : ''}</td><td class="hide-sm">${stars(a.p.rating)}</td>
            <td class="num" title="Strength = ability"><span class="${ablCls(strength(a.p))}">${fmt1(strength(a.p))}</span></td>
            <td>${tm ? `<span class="chip-team ${tm[0]}"></span> ${Number(tm[1]) >= 100 ? '<span class="dim">sub</span>' : ''}` : '<span class="dim">—</span>'}</td></tr>`;
        }).join('') || '<tr><td colspan="7" class="muted">Nobody has signed up yet.</td></tr>'}
        </tbody></table></div>
      </div>
      <a class="btn ghost" href="#/match/${m.id}" style="margin-top:8px">‹ Back to match</a>
    </div>
  </div>`;

  if (!ed) return;
  const rerender = () => renderTactics(v);
  $('#fa').onchange = (e) => { T.fa = e.target.value; T.dirty = true; rerender(); };
  $('#fb').onchange = (e) => { T.fb = e.target.value; T.dirty = true; rerender(); };
  $('#auto').onclick = () => { autoBalance(T); T.sel = null; T.dirty = true; rerender(); };
  $('#shuffle').onclick = () => { autoBalance(T, true); T.sel = null; T.dirty = true; rerender(); };
  $('#clear').onclick = () => { T.asg = {}; T.sel = null; T.dirty = true; rerender(); };
  $('#save').onclick = () => saveLineup(false);
  $('#publish').onclick = () => saveLineup(true);
  const un = $('#unpub'); if (un) un.onclick = () => saveLineup(false, 'Teams hidden from players');
  const wa = $('#wa'); if (wa) wa.onclick = () => shareLineup(m, Object.entries(T.asg).map(([k, pid]) => ({ team: k[0], slot: Number(k.slice(2)), player_id: pid })));
  const ua = $('#unassign'); if (ua) ua.onclick = () => { delete T.asg[T.sel.key]; T.sel = null; T.dirty = true; rerender(); };

  $$('[data-gk]', v).forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation();
    const pid = Number(b.dataset.gk);
    try { const r = await api('POST', `/api/matches/${m.id}/role`, { player_id: pid, role: inGoal(m, pid) ? 'out' : 'gk' }); T.m = r.match; rerender(); }
    catch (err) { fail(err); }
  }));
  // tap interactions
  $$('#pool tr[data-pid]', v).forEach((tr) => (tr.onclick = () => {
    const pid = Number(tr.dataset.pid);
    if (T.sel && T.sel.pid === pid) T.sel = null;
    else { const k = Object.keys(T.asg).find((k) => T.asg[k] === pid); T.sel = { pid, key: k || null }; }
    rerender();
  }));
  $$('.slot', v).forEach((el) => (el.onclick = () => { slotTap(T, el.dataset.key); rerender(); }));

  // drag & drop (desktop)
  let dragPid = null, dragKey = null;
  $$('[draggable=true]', v).forEach((el) => el.addEventListener('dragstart', (e) => {
    dragKey = el.dataset.key || null; dragPid = dragKey ? T.asg[dragKey] : Number(el.dataset.pid);
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragPid));
  }));
  $$('.slot', v).forEach((el) => {
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
    el.addEventListener('dragleave', () => el.classList.remove('over'));
    el.addEventListener('drop', (e) => {
      e.preventDefault(); if (!dragPid) return;
      if (!dragKey) dragKey = Object.keys(T.asg).find((k) => T.asg[k] === dragPid) || null;
      T.sel = { pid: dragPid, key: dragKey }; slotTap(T, el.dataset.key); dragPid = null; rerender();
    });
  });
  const pool$ = $('#pool');
  pool$.addEventListener('dragover', (e) => { if (dragKey) { e.preventDefault(); pool$.classList.add('over'); } });
  pool$.addEventListener('dragleave', () => pool$.classList.remove('over'));
  pool$.addEventListener('drop', (e) => { e.preventDefault(); if (dragKey) { delete T.asg[dragKey]; T.sel = null; T.dirty = true; rerender(); } });
}

function slotTap(T, key) {
  const occupant = T.asg[key];
  if (!T.sel) { if (occupant) T.sel = { pid: occupant, key }; return; }
  if (T.sel.key === key) { T.sel = null; return; }
  const { pid, key: from } = T.sel;
  // remove the selected player from wherever they are
  if (from) delete T.asg[from];
  else { const k = Object.keys(T.asg).find((k) => T.asg[k] === pid); if (k) delete T.asg[k]; }
  // swap occupant into the old spot (if the selected came from a slot); otherwise occupant goes back to the pool
  if (occupant && from) T.asg[from] = occupant;
  T.asg[key] = pid;
  T.sel = null; T.dirty = true;
}

const POS_ORDER = { GK: 0, DEF: 1, MID: 2, FWD: 3 };
// Strength used for balancing = ability. v33: FORM_WEIGHT 0 because form is now inside ability (the ability engine);
// the formula is kept so form could be mixed in again (/api/players still returns form, form_n)
const FORM_WEIGHT = 0, FORM_MIN_GAMES = 2;
const strength = (p) => (p.form != null && p.form_n >= FORM_MIN_GAMES ? Math.round(((1 - FORM_WEIGHT) * p.rating + FORM_WEIGHT * p.form) * 10) / 10 : p.rating);
const fmt1 = (x) => (Math.round(x * 10) / 10).toString();
// Split the IN players into two teams as even as possible on strength. Only keepers matter for positions:
// the two best GKs always go to different teams. Every possible split is checked and the fairest is picked.
// shuffle = pick any split that is nearly as fair (within SHUFFLE_TOL), avoiding the current one (prevKey).
const SHUFFLE_TOL = 1;
function balanceSplit(players, shuffle, prevKey) {
  const n = players.length;
  const str = players.map(strength);
  const total = str.reduce((x, y) => x + y, 0);
  const gks = players.map((p, i) => i).filter((i) => players[i].position === 'GK').sort((x, y) => str[y] - str[x]);
  const [g1, g2] = gks;
  const sizes = [Math.floor(n / 2), Math.ceil(n / 2)];
  const splits = [];
  if (n > 20) { // too many to try every split: snake draft by strength
    const order = players.map((p, i) => i).sort((x, y) => str[y] - str[x]);
    splits.push({ a: order.filter((_, k) => k % 4 === 0 || k % 4 === 3), diff: 0 });
  } else {
    // player 0 is always on side A so each split is only counted once
    for (let mask = 0; mask < 1 << (n - 1); mask++) {
      const a = [0];
      for (let i = 1; i < n; i++) if (mask & (1 << (i - 1))) a.push(i);
      if (!sizes.includes(a.length)) continue;
      if (g2 != null && a.includes(g1) === a.includes(g2)) continue;
      const sa = a.reduce((x, i) => x + str[i], 0);
      splits.push({ a, diff: Math.abs(total - 2 * sa) });
    }
  }
  if (!splits.length) return [players, []];
  const best = splits.reduce((m, x) => Math.min(m, x.diff), Infinity);
  const key = (a) => a.map((i) => players[i].id).sort((x, y) => x - y).join(',');
  const otherKey = (a) => players.map((p, i) => i).filter((i) => !a.includes(i)).map((i) => players[i].id).sort((x, y) => x - y).join(',');
  let pool = splits.filter((x) => x.diff <= best + (shuffle ? SHUFFLE_TOL : 0.05));
  if (prevKey) { const fresh = pool.filter((x) => key(x.a) !== prevKey && otherKey(x.a) !== prevKey); if (fresh.length) pool = fresh; }
  const pick = pool[Math.floor(Math.random() * pool.length)].a;
  const A = players.filter((p, i) => pick.includes(i)), B = players.filter((p, i) => !pick.includes(i));
  return Math.random() < 0.5 ? [A, B] : [B, A];
}

function autoBalance(T, shuffle) {
  // this match's role counts, not the profile: keepers playing outfield are normal players, volunteers in goal are keepers
  // everyone who is IN counts, waiting list included: we rotate, so extras go on the bench and still play
  const players = T.m.attendance.filter((a) => a.status === 'in').map((a) => S.pmap[a.player_id]).filter(Boolean)
    .map((p) => { const ep = effPos(T.m, p); return { ...p, position: ep === 'OUT' ? 'MID' : ep }; });
  const prevKey = Object.entries(T.asg).filter(([k]) => k.startsWith('A:')).map(([, pid]) => pid).sort((x, y) => x - y).join(',');
  const [A, B] = balanceSplit(players, shuffle, prevKey);
  // who can cover a role if nobody has that exact position (best fit first)
  const FALLBACK = { GK: ['GK', 'DEF', 'MID', 'FWD'], DEF: ['DEF', 'MID', 'FWD', 'GK'], MID: ['MID', 'DEF', 'FWD', 'GK'], FWD: ['FWD', 'MID', 'DEF', 'GK'] };
  const place = (team, list, formation) => {
    const layout = slotLayout(formation, team);
    const pool = [...list].sort((x, y) => y.rating - x.rating);
    const asg = {};
    // goal first (a GK always goes in goal), then the scarcest roles so specialists land in their own position
    const roles = ['GK', ...['DEF', 'MID', 'FWD'].sort((r1, r2) =>
      (pool.filter((p) => p.position === r1).length - layout.filter((s) => s.role === r1).length) -
      (pool.filter((p) => p.position === r2).length - layout.filter((s) => s.role === r2).length))];
    const starters = Math.min(layout.length, pool.length);
    let placed = 0;
    for (const role of roles) {
      for (const s of layout.filter((x) => x.role === role)) {
        if (placed >= starters) break;
        let i = -1;
        for (const pos of FALLBACK[role]) { i = pool.findIndex((p) => p.position === pos); if (i >= 0) break; }
        if (i < 0) continue;
        asg[s.slot] = pool.splice(i, 1)[0]; placed++;
      }
    }
    pool.sort((x, y) => POS_ORDER[x.position] - POS_ORDER[y.position]).forEach((p, i) => (asg[100 + i] = p));   // nobody left out
    return asg;
  };
  // pick the formation that puts the most players in their natural position (keep the current one on a tie)
  const forms = FORMATIONS[T.m.team_size] || FORMATIONS[6];
  const oop = (team, list, f) => Object.entries(place(team, list, f)).filter(([slot, p]) => Number(slot) < 100 &&
    p.position !== slotLayout(f, team).find((s) => s.slot === Number(slot)).role).length;
  const bestForm = (team, list, cur) => forms.reduce((best, f) => (oop(team, list, f) < oop(team, list, best) ? f : best), cur);
  T.fa = bestForm('A', A, T.fa); T.fb = bestForm('B', B, T.fb);
  T.asg = {};
  for (const [slot, p] of Object.entries(place('A', A, T.fa))) T.asg[`A:${slot}`] = p.id;
  for (const [slot, p] of Object.entries(place('B', B, T.fb))) T.asg[`B:${slot}`] = p.id;
}

async function saveLineup(publish, msg) {
  const T = S.tac;
  const lineup = Object.entries(T.asg).map(([k, pid]) => ({ team: k[0], slot: Number(k.slice(2)), player_id: pid }));
  try {
    const r = await api('PUT', `/api/matches/${T.m.id}/lineup`, { lineup, formation_a: T.fa, formation_b: T.fb, publish });
    T.m = r.match; T.dirty = false;
    toast(msg || (publish ? 'Teams published — everyone can see them now' : 'Draft saved'));
    renderTactics($('#view'));
  } catch (e) { fail(e); }
}
window.addEventListener('beforeunload', (e) => { if (S.tac?.dirty && location.hash.startsWith('#/tactics')) { e.preventDefault(); e.returnValue = ''; } });

// ---------- fixtures ----------
async function viewFixtures() {
  const v = mount('fixtures');   // lights up the Table tab (TAB_OF)
  await loadMatches();
  const up = S.matches.filter((m) => m.status === 'upcoming').sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const past = S.matches.filter((m) => m.status !== 'upcoming');
  const row = (m) => `<tr class="click" data-id="${m.id}">
    <td>${fmtShort(m.starts_at)} <span class="dim">${fmtTime(m.starts_at)}</span></td>
    <td class="hide-sm">${esc(m.location)}</td><td class="hide-sm">${m.team_size}v${m.team_size}</td>
    <td>${m.status === 'played' && m.score_a != null ? `<b>${esc(m.team_a_name)} ${m.score_a}–${m.score_b} ${esc(m.team_b_name)}</b>` : m.status === 'upcoming' ? `${m.in_count} in` : ''}</td>
    <td class="fx-st">${S.me.is_admin && m.status !== 'cancelled' ? `<span class="tag ${m.status} hide-sm">${m.status}</span> <a class="btn sm ghost fx-edit" href="#/admin/matches/${m.id}">Edit</a>` : `<span class="tag ${m.status}">${m.status}</span>`}</td></tr>`;
  const table = (list, empty) => `<div class="table-wrap"><table class="fm"><thead><tr><th>Date</th><th class="hide-sm">Venue</th><th class="hide-sm">Format</th><th>Result</th><th></th></tr></thead>
    <tbody>${list.map(row).join('') || `<tr><td colspan="5" class="muted">${empty}</td></tr>`}</tbody></table></div>`;
  v.innerHTML = `${resSwitch('fixtures')}
    ${S.me.is_admin ? '<p class="fx-help dim">Tap a match for details · EDIT changes date/score · goals are edited on the match page</p>' : ''}
    <div class="panel"><div class="panel-h">Upcoming<span class="spacer"></span>${S.me.is_admin ? '<a class="btn sm primary" href="#/admin/matches/new">+ New match</a>' : ''}</div>${table(up, 'Nothing scheduled.')}</div>
    <div class="panel"><div class="panel-h">Results</div>${table(past, 'No matches played yet.')}</div>`;
  $$('tr[data-id]', v).forEach((tr) => (tr.onclick = (e) => { if (!e.target.closest('a')) location.hash = `#/match/${tr.dataset.id}`; }));
}

// ---------- stats ----------
let statSort = { key: 'pts', dir: -1 };
async function viewStats() {
  const v = mount('stats');
  const { players, total_played, rules: R, predictors = [] } = await api('GET', '/api/stats');
  await loadPlayers();
  const rows = players.map((p) => ({ ...p, pct: p.played ? Math.round((p.won / p.played) * 100) : 0, pts: p.points, gd: p.gf - p.ga }));
  // [key, label, numeric, hideOnPhone, cell]
  const cols = [
    ['name', 'Player', 0, 0, (r) => `<td class="name"><a class="plink" href="#/player/${r.id}">${esc(r.name)}</a></td>`],
    ['position', 'Pos', 0, 1, (r) => `<td class="hide-sm">${posBadge(r.position)}</td>`],
    ['rating', 'Abl', 1, 0, (r) => `<td class="num abl-cell"><b class="${ablCls(r.rating)}">${fmtAbl(r.rating)}</b>${trendArrow(r.trend || 0)}</td>`],
    ['played', 'Apps', 1, 1, (r) => `<td class="num hide-sm">${r.played}</td>`],
    ['won', 'W', 1, 1, (r) => `<td class="num hide-sm">${r.won}</td>`],
    ['drawn', 'D', 1, 1, (r) => `<td class="num hide-sm">${r.drawn}</td>`],
    ['lost', 'L', 1, 1, (r) => `<td class="num hide-sm">${r.lost}</td>`],
    ['goals', 'G', 1, 0, (r) => `<td class="num y">${r.goals}</td>`],
    ['assists', 'A', 1, 0, (r) => `<td class="num c">${r.assists}</td>`],
    ['motm', '★', 1, 1, (r) => `<td class="num m hide-sm">${r.motm}</td>`],
    ['def_pts', 'DEF', 1, 0, (r) => `<td class="num ${r.def_pts ? 'g' : 'dim'}">${r.def_pts ? fmtPts(r.def_pts) : '–'}</td>`],
    ['pct', 'Win %', 1, 1, (r) => `<td class="num hide-sm">${r.played ? r.pct + '%' : '–'}</td>`],
    ['gd', 'GD', 1, 1, (r) => `<td class="num hide-sm">${r.gd > 0 ? '+' : ''}${r.gd}</td>`],
    ['ppg', 'P/G', 1, 1, (r) => `<td class="num hide-sm">${r.played ? fmtPts(r.ppg) : '–'}</td>`],
    ['pts', 'Pts', 1, 0, (r) => `<td class="num pts"><b>${fmtPts(r.pts)}</b></td>`],
    ['signed_in', 'Sign-ups', 1, 1, (r) => `<td class="num hide-sm">${r.signed_in}</td>`],
  ];
  const draw = () => {
    const { key, dir } = statSort;
    rows.sort((a, b) => (typeof a[key] === 'string' ? a[key].localeCompare(b[key]) : a[key] - b[key]) * dir || b.pts - a.pts || a.name.localeCompare(b.name));
    v.innerHTML = `${resSwitch('stats')}<div class="panel"><div class="panel-h">League table<span class="spacer"></span><span class="sub">${total_played} played</span></div>
      <div class="table-wrap"><table class="fm stats"><thead><tr><th class="num">#</th>${cols.map(([k, l, n, h]) =>
        `<th class="sortable ${n ? 'num' : ''} ${h ? 'hide-sm' : ''} ${k === key ? 'sorted' : ''}" data-k="${k}">${l}${k === key ? (dir < 0 ? '▾' : '▴') : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r, i) => `<tr class="${r.id === S.me.id ? 'sel' : ''}"><td class="num dim">${i + 1}</td>${cols.map((c) => c[4](r)).join('')}</tr>`).join('')}
      </tbody></table></div>
      </div>
      <div class="panel"><div class="panel-h">🔮 Predictor league<span class="spacer"></span><span class="sub">exact +3 · result +1</span></div>
        ${predictors.length ? `<div class="table-wrap"><table class="fm"><thead><tr><th class="num">#</th><th>Player</th><th class="num">Guesses</th><th class="num">Exact</th><th class="num">Result</th><th class="num">Pts</th></tr></thead><tbody>
        ${predictors.filter((r) => S.pmap[r.id]).map((r, i) => `<tr class="${r.id === S.me.id ? 'sel' : ''}"><td class="num dim">${i + 1}</td><td class="name"><a class="plink" href="#/player/${r.id}">${esc(S.pmap[r.id].name)}</a></td>
          <td class="num">${r.n}</td><td class="num g">${r.exact}</td><td class="num c">${r.result}</td><td class="num pts"><b>${r.pts}</b></td></tr>`).join('')}
        </tbody></table></div>` : '<div class="panel-b dim">No predictions scored yet — guess the score on the match page before kick-off.</div>'}
      </div>
      <div class="panel"><div class="panel-h">How points work</div><div class="panel-b rules">
        <div class="rgrid">
          <span>Win</span><b class="g">+${R.win}</b><span>Draw</span><b class="y">+${R.draw}</b><span>Loss</span><b>${R.loss >= 0 ? '+' : ''}${R.loss}</b>
          <span>Goal</span><b class="g">+${R.goal}</b><span>Assist</span><b class="g">+${R.assist}</b><span>Own goal</span><b class="r">${R.own_goal}</b>
          <span>Man of the match</span><b class="m">+${R.motm}</b>
        </div>
        <div class="c" style="margin-top:8px">GOALKEEPER (whoever starts in goal)</div>
        <div class="rgrid">
          <span>Every ${R.gk_block_minutes} min without conceding</span><b class="g">+${R.gk_clean_block}</b>
          <span>Every goal conceded</span><b class="r">${R.gk_conceded}</b>
        </div>
        <div class="c" style="margin-top:8px">DEFENDER (DEF that night, not in goal)</div>
        <div class="rgrid">
          <span>Every ${R.gk_block_minutes} min without conceding</span><b class="g">+${R.def_block}</b>
          <span>Every goal conceded</span><b class="r">${R.def_conceded}</b>
        </div>
        <p class="dim" style="margin:8px 0 0;font-size:17px">Keeper and defender points only count when ▶ Kick off was used and goals were recorded live, and they never go below 0 for a match. Abl = ability (0–10), ▲/▼ = it moved 0.2+ over the last 5 games. DEF = defence points. P/G = points per game. ★ = man-of-the-match wins.</p>
        ${S.me.is_admin ? '<a class="btn sm" href="#/admin/settings" style="margin-top:8px">Change rules</a>' : ''}
      </div></div>`;
    $$('th[data-k]', v).forEach((th) => (th.onclick = () => {
      statSort = { key: th.dataset.k, dir: statSort.key === th.dataset.k ? -statSort.dir : (th.dataset.k === 'name' || th.dataset.k === 'position' ? 1 : -1) }; draw();
    }));
  };
  draw();
}

// ---------- admin ----------
async function viewAdmin(sub, arg) {
  const v = mount('admin');
  const subs = [['squad', 'Squad'], ['matches', 'Matches'], ['activity', 'Activity'], ['emails', 'Emails'], ['settings', 'Settings']];
  v.innerHTML = `<div class="subtabs">${subs.map(([k, l]) => `<a class="btn sm ${k === sub ? 'active' : ''}" href="#/admin/${k}">${l}</a>`).join('')}</div><div id="adm"></div>`;
  const el = $('#adm');
  if (sub === 'squad') return adminSquad(el);
  if (sub === 'matches') return adminMatches(el, arg);
  if (sub === 'settings') return adminSettings(el);
  if (sub === 'activity') return adminActivity(el);
  if (sub === 'emails') return adminEmails(el);
}

const ago = (iso) => {
  if (!iso) return null;
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 14) return `${Math.round(s / 86400)} day${Math.round(s / 86400) === 1 ? '' : 's'} ago`;
  return fmtShort(iso);
};
async function adminActivity(el) {
  await loadPlayers();
  const { players } = await api('GET', '/api/admin/activity');
  const list = players.filter((p) => p.active).sort((a, b) => (b.last_seen_at || '').localeCompare(a.last_seen_at || '') || a.name.localeCompare(b.name));
  const age = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 864e5 : Infinity);
  const week = list.filter((p) => age(p.last_seen_at) < 7).length, never = list.filter((p) => !p.last_seen_at && !p.last_login_at);
  const cls = (iso) => { const d = age(iso); return d === Infinity ? 'm' : d < 1 ? 'g' : d < 7 ? 'y' : 'r'; };
  el.innerHTML = `
  <div class="panel"><div class="panel-h">Activity<span class="spacer"></span><span class="sub">${week}/${list.length} active this week</span></div>
    <div class="table-wrap"><table class="fm"><thead><tr><th>Player</th><th>Last seen</th><th class="hide-sm">Last login</th><th class="hide-sm">Device</th><th></th></tr></thead><tbody>
    ${list.map((p) => `<tr><td class="name"><a class="plink" href="#/player/${p.id}">${esc(p.name)}</a>${p.is_admin ? ' <span class="tag admin">A</span>' : ''}${p.is_spectator ? ' <span class="tag spec">👀</span>' : ''}
        <div class="show-sm dim sub2">${p.last_login_at ? 'login ' + esc(ago(p.last_login_at)) : ''}${p.devices.length ? ' · ' + esc(p.devices.join(', ')) : ''}</div></td>
      <td class="${cls(p.last_seen_at || p.last_login_at)}">${esc(ago(p.last_seen_at || p.last_login_at) || 'never')}</td>
      <td class="hide-sm dim">${p.last_login_at ? `${fmtShort(p.last_login_at)} ${fmtTime(p.last_login_at)}` : '—'}</td>
      <td class="hide-sm dim">${esc(p.devices.join(', ') || '—')}</td>
      <td>${!p.last_seen_at && !p.last_login_at && S.pmap[p.id]?.phone ? `<button class="btn sm" data-invite="${p.id}">💬 Invite</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="panel-b muted" style="font-size:17px">"Last seen" updates whenever someone opens the app (at most every 5 minutes). Tracking started with this update, so older activity isn't shown.
      ${never.length ? `<br><span class="m">${never.length} never logged in</span> — tap 💬 Invite to send them the link.` : ''}</div>
  </div>`;
  $$('[data-invite]', el).forEach((b) => (b.onclick = () => {
    const p = S.pmap[b.dataset.invite];
    waOpen(`Hey ${firstName(p.name)}! ⚽ We organise football on FUDBAL TEXT now — sign up for games, see teams and the table:\n${location.origin}\nLog in with your phone number and the group password.`, p.phone);
  }));
}

async function adminSquad(el) {
  await loadPlayers();
  let sugg = [];
  try { sugg = (await api('GET', '/api/admin/ability-suggestions')).suggestions; } catch {}
  const all = [...S.players].sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
  const list = all.filter((p) => !p.is_guest && !p.is_spectator), guests = all.filter((p) => p.is_guest), specs = all.filter((p) => p.is_spectator && !p.is_guest);
  el.innerHTML = `
  ${sugg.length ? `<div class="panel"><div class="panel-h k-ma">⭐ Ability suggestions<span class="spacer"></span><span class="sub">from team-mate ratings</span></div><div class="panel-b">
    ${sugg.map((x) => `<div class="sug"><span class="nm">${esc(x.name.toUpperCase())}</span><span class="dim">rated ${x.avg.toFixed(1)} (${x.games} games)</span>
      <span><span class="${ablCls(x.rating)}">${x.rating}</span> → <b class="${ablCls(x.suggest)}">${x.suggest}</b> <span class="${x.suggest > x.rating ? 'g' : 'r'}">${x.suggest > x.rating ? '▲' : '▼'}</span></span>
      <button class="btn sm primary" data-apply="${x.id}" data-to="${x.suggest}" data-avg="${x.avg}">Apply</button></div>`).join('')}
    <p class="dim" style="font-size:17px;margin:6px 0 0">Based on the last 10 rated games (min 3). Apply = set the new ability and announce it in the news.</p></div></div>` : ''}
  <div class="panel"><div class="panel-h">Squad<span class="spacer"></span><span class="sub">${list.filter((p) => p.active).length} active</span>
    <button class="btn sm primary" id="add">+ Add player</button><button class="btn sm" id="addspec">+ Spectator</button><button class="btn sm" id="bulk">Bulk add</button></div>
    <div class="table-wrap"><table class="fm"><thead><tr><th>Name</th><th class="hide-sm">Phone</th><th>Pos</th><th class="hide-sm">Ability</th><th class="hide-sm"></th></tr></thead><tbody>
    ${list.map((p) => `<tr class="click" data-id="${p.id}" style="${p.active ? '' : 'opacity:.5'}"><td class="name">${esc(p.name)}${p.ability_locked ? ' <span title="Ability locked: it doesn\'t move by itself">🔒</span>' : ''}<div class="show-sm dim sub2">${esc(p.phone)} ${stars(p.rating)} ${p.is_admin ? '<span class="tag admin">ADMIN</span>' + (p.has_pin ? '' : ' <span class="r">NO PIN</span>') : ''}${p.active ? '' : ' <span class="tag">INACTIVE</span>'}</div></td><td class="dim hide-sm">${esc(p.phone)}</td>
      <td>${posBadge(p.position)}</td><td class="hide-sm">${stars(p.rating)}</td><td class="hide-sm">${p.is_admin ? '<span class="tag admin">Admin</span>' + (p.has_pin ? '' : ' <span class="r flash">NO PIN</span>') : ''} ${p.active ? '' : '<span class="tag">Inactive</span>'}</td></tr>`).join('')}
    ${specs.length ? `<tr class="divider"><td colspan="5">Spectators (${specs.length}) — can keep the live score, don't play</td></tr>
      ${specs.map((p) => `<tr class="click" data-id="${p.id}" style="${p.active ? '' : 'opacity:.5'}"><td class="name">${esc(p.name)} <span class="tag spec">👀</span><div class="show-sm dim sub2">${esc(p.phone)}</div></td><td class="dim hide-sm">${esc(p.phone)}</td><td></td><td class="hide-sm"></td><td class="hide-sm">${p.is_admin ? '<span class="tag admin">Admin</span>' : ''}</td></tr>`).join('')}` : ''}
    ${guests.length ? `<tr class="divider"><td colspan="5">Guests (${guests.length})</td></tr>
      ${guests.map((p) => `<tr class="click" data-id="${p.id}"><td class="name">${esc(p.name)} <span class="tag guest">GUEST</span></td><td class="dim hide-sm">—</td><td>${posBadge(p.position)}</td><td class="hide-sm">${stars(p.rating)}</td><td class="hide-sm"></td></tr>`).join('')}` : ''}
    </tbody></table></div>
    <div class="panel-b muted" style="font-size:18px">Only phone numbers on this list can log in. Ability drives Auto-balance (it can move by itself after games: Settings → Ability; 🔒 = locked). Tap a guest to rename them, or add their number to make them a member.</div>
  </div>`;
  $$('[data-apply]', el).forEach((b) => (b.onclick = async () => {
    const p = S.pmap[b.dataset.apply], to = Number(b.dataset.to);
    if (!confirm(`Set ${p.name}'s ability ${p.rating} → ${to} and announce it in the news?`)) return;
    try { await api('PUT', `/api/players/${p.id}`, { rating: to, announce: true, note: `Team-mates rate ${firstName(p.name)} ${Number(b.dataset.avg).toFixed(1)} on average` }); toast('Ability updated'); adminSquad(el); }
    catch (e) { fail(e); }
  }));
  $('#add').onclick = () => playerForm(null, () => adminSquad(el));
  $('#addspec').onclick = () => playerForm({ name: '', phone: '', position: 'MID', rating: 5, is_admin: false, active: true, is_spectator: true, _new: true }, () => adminSquad(el));
  $('#bulk').onclick = () => bulkForm(() => adminSquad(el));
  $$('tr[data-id]', el).forEach((tr) => (tr.onclick = () => playerForm(S.pmap[tr.dataset.id], () => adminSquad(el))));
}

function modal(title, bodyHtml, onMount) {
  const md = $('#modal');
  md.innerHTML = `<div class="panel"><div class="panel-h">${esc(title)}<span class="spacer"></span><button class="btn sm ghost" data-close>✕</button></div><div class="panel-b">${bodyHtml}</div></div>`;
  md.hidden = false;
  if (md._esc) document.removeEventListener('keydown', md._esc);
  const close = () => { md.hidden = true; md.innerHTML = ''; document.removeEventListener('keydown', md._esc); md._esc = null; };
  // backdrop tap / Esc: close straight away only if nothing was typed or changed, otherwise ask first
  const snap = () => $$('input, select, textarea', md).map((x) => (x.type === 'checkbox' || x.type === 'radio' ? x.checked : x.value)).join('\u0000');
  let start = '';
  const softClose = () => { if (snap() === start || confirm('Close without saving? What you typed will be lost.')) close(); };
  md.onclick = (e) => { if (e.target.closest('[data-close]')) close(); else if (e.target === md) softClose(); };
  md._esc = (e) => { if (e.key === 'Escape' && !md.hidden) { e.preventDefault(); softClose(); } };
  document.addEventListener('keydown', md._esc);
  onMount($('.panel', md), close);
  start = snap();
}

function playerForm(p, done) {
  const isNew = !p || p._new; p = p || { name: '', phone: '', position: 'MID', rating: 5, is_admin: false, active: true };
  const guest = !!p.is_guest;
  modal(isNew ? (p.is_spectator ? 'New spectator' : 'New player') : `Edit ${p.name}`, `
    <form id="pf">
      <div class="form-grid">
        <label class="f"><span>Name</span><input type="text" name="name" value="${esc(p.name)}" required></label>
        <label class="f"><span>Phone (WhatsApp)</span><input type="tel" name="phone" value="${esc(guest ? '' : p.phone)}" ${guest ? '' : 'required'} placeholder="${guest ? 'add to make them a member' : '+381641234567'}"></label>
        <label class="f playonly" ${p.is_spectator ? 'hidden' : ''}><span>Position</span><select name="position">${['GK', 'DEF', 'MID', 'FWD'].map((x) => `<option ${x === p.position ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label class="f playonly" ${p.is_spectator ? 'hidden' : ''}><span>Ability (0–10)</span><select name="rating">${ablOptions(p.rating)}</select></label>
      </div>
      <div id="annrow" hidden class="annrow">
        <label class="check"><input type="checkbox" name="announce"> <span id="anntxt">Announce this change in the news</span></label>
        <label class="f"><span>Comment (optional)</span><input type="text" name="note" maxlength="300" placeholder="e.g. 3 goals in 2 games — earned it"></label>
      </div>
      <div ${guest ? 'hidden' : ''}>
      <label class="check"><input type="checkbox" name="is_admin" ${p.is_admin ? 'checked' : ''}> Admin (can create matches &amp; pick teams)</label>
      <label class="f" id="pinf" ${p.is_admin ? '' : 'hidden'}><span class="m">Admin PIN ${p.has_pin ? '(set — type to change)' : '(required for admin rights)'}</span>
        <input type="password" name="pin" inputmode="numeric" autocomplete="new-password" placeholder="4–8 digits"></label>
      <label class="check"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Active (can log in, shows in squad)</label>
      <label class="check"><input type="checkbox" name="is_spectator" ${p.is_spectator ? 'checked' : ''}> 👀 Spectator — doesn't play, but can log in, keep the live score and predict</label>
      <label class="check playonly" ${p.is_spectator ? 'hidden' : ''}><input type="checkbox" name="ability_locked" ${p.ability_locked ? 'checked' : ''}> 🔒 Lock ability — it never moves by itself (you can still change it here)</label>
      </div>
      <div class="err" id="perr"></div>
      <div class="btn-row" style="justify-content:space-between">
        ${isNew ? '<span></span>' : '<button type="button" class="btn danger" id="pdel">Delete</button>'}
        <div class="btn-row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary">Save</button></div>
      </div>
    </form>`, (root, close) => {
    const f = $('#pf', root);
    f.is_admin.onchange = () => { $('#pinf', root).hidden = !f.is_admin.checked; };
    f.is_spectator.onchange = () => $$('.playonly', root).forEach((x) => (x.hidden = f.is_spectator.checked));
    f.rating.onchange = () => {
      const nv = Number(f.rating.value), changed = !isNew && nv !== p.rating, up = nv > p.rating;
      $('#annrow', root).hidden = !changed;
      if (changed) { f.announce.checked = up; $('#anntxt', root).innerHTML = `Announce in the news: <span class="${up ? 'g' : 'r'}">${up ? '▲' : '▼'} ${p.rating} → ${nv}</span>${up ? '' : ' <span class="dim">(off by default)</span>'}`; }
    };
    busySubmit(f, async () => {
      const body = { name: f.name.value, phone: f.phone.value, position: f.position.value, rating: Number(f.rating.value), is_admin: f.is_admin.checked, active: f.active.checked, pin: f.pin.value, is_spectator: f.is_spectator.checked, ability_locked: f.ability_locked.checked };
      if (guest && !f.phone.value.trim()) { delete body.phone; delete body.is_admin; delete body.active; delete body.pin; delete body.is_spectator; }
      if (!isNew && Number(f.rating.value) !== p.rating) { body.announce = f.announce.checked; body.note = f.note.value; }
      try { isNew ? await api('POST', '/api/players', body) : await api('PUT', `/api/players/${p.id}`, body); close(); toast('Saved'); done(); }
      catch (err) { $('#perr', root).textContent = err.message; }
    });
    const del = $('#pdel', root);
    if (del) del.onclick = async () => {
      if (!confirm(`Delete ${p.name} for good? Their history and stats are removed too. (Tip: untick "Active" instead to keep stats.)`)) return;
      try { await api('DELETE', `/api/players/${p.id}`); close(); toast('Deleted'); done(); } catch (err) { $('#perr', root).textContent = err.message; }
    };
  });
}

function bulkForm(done) {
  modal('Bulk add players', `
    <p class="muted" style="margin-top:0">One player per line: <b>Name, phone</b> — optionally <b>, position, ability</b>.<br>
    e.g. <code>Marko Petrović, +381641234567, DEF, 7</code> (ability 0–10)</p>
    <textarea id="bt" rows="10" placeholder="Marko Petrović, +381641234567&#10;Nikola, 0631234567, GK"></textarea>
    <div class="err" id="berr"></div>
    <div class="btn-row" style="justify-content:flex-end"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="bgo">Add all</button></div>`,
  (root, close) => {
    $('#bgo', root).onclick = async () => {
      const lines = $('#bt', root).value.split('\n').map((l) => l.trim()).filter(Boolean);
      let ok = 0; const errs = [];
      for (const line of lines) {
        const [name, phone, position, rating] = line.split(/[,;\t]/).map((s) => s.trim());
        try { await api('POST', '/api/players', { name, phone, position: position || 'MID', rating: rating !== undefined && rating !== '' && !isNaN(rating) ? Number(rating) : 5 }); ok++; }
        catch (e) { errs.push(`${name || line}: ${e.message}`); }
      }
      toast(`Added ${ok} player${ok === 1 ? '' : 's'}`);
      if (errs.length) $('#berr', root).innerHTML = errs.map(esc).join('<br>'); else close();
      done();
    };
  });
}

async function adminMatches(el, arg) {
  await loadMatches();
  el.innerHTML = `
  <div class="panel"><div class="panel-h">Matches<span class="spacer"></span><button class="btn sm primary" id="new">+ New match</button></div>
    <div class="table-wrap"><table class="fm"><thead><tr><th>Date</th><th class="hide-sm">Venue</th><th>Format</th><th>In</th><th>Score</th><th></th></tr></thead><tbody>
    ${S.matches.map((m) => `<tr class="click" data-id="${m.id}"><td>${fmtShort(m.starts_at)} <span class="dim">${fmtTime(m.starts_at)}</span></td><td class="hide-sm">${esc(m.location)}</td>
      <td>${m.team_size}v${m.team_size}</td><td>${m.in_count}${m.waiting_count ? ` <span class="y">+${m.waiting_count}</span>` : ''}</td><td>${m.score_a != null ? `${m.score_a}–${m.score_b}` : ''}</td><td><span class="tag ${m.status}">${m.status}</span></td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">No matches yet.</td></tr>'}
    </tbody></table></div></div>`;
  const refresh = () => adminMatches(el);
  $('#new').onclick = () => matchForm(null, refresh);
  $$('tr[data-id]', el).forEach((tr) => (tr.onclick = () => matchForm(S.matches.find((m) => m.id === Number(tr.dataset.id)), refresh)));
  if (arg === 'new') { history.replaceState(null, '', '#/admin/matches'); matchForm(null, refresh); }
  else if (arg) { history.replaceState(null, '', '#/admin/matches'); const m = S.matches.find((m) => m.id === Number(arg)); if (m) matchForm(m, refresh); }
}

function defaultKickoff() {
  // first weekly slot after the latest match (same weekday/time, never in the past), otherwise next day at 20:00
  const last = [...S.matches].filter((m) => m.status !== 'cancelled').sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0]
    || [...S.matches].sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0];
  let d;
  if (last) { d = dt(last.starts_at); do d.setDate(d.getDate() + 7); while (d < new Date()); }
  else { d = new Date(); d.setDate(d.getDate() + 1); d.setHours(20, 0, 0, 0); }
  const p = (n) => String(n).padStart(2, '0');
  return { at: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`, last };
}

function matchForm(m, done) {
  const isNew = !m;
  if (isNew) { const { at, last } = defaultKickoff(); m = { starts_at: at, location: last?.location || '', team_size: last?.team_size || 6, team_a_name: last?.team_a_name || 'Whites', team_b_name: last?.team_b_name || 'Colours', notes: '', status: 'upcoming', score_a: null, score_b: null }; }
  modal(isNew ? 'Schedule match' : 'Edit match', `
    <form id="mf">
      <div class="form-grid">
        <label class="f"><span>Kick-off</span><input type="datetime-local" name="starts_at" value="${esc(m.starts_at)}" required><span class="r" id="mclash" hidden></span></label>
        <label class="f"><span>Players per side</span><select name="team_size">${[3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `<option value="${n}" ${n === m.team_size ? 'selected' : ''}>${n} v ${n}</option>`).join('')}</select></label>
      </div>
      <label class="f"><span>Venue</span><input type="text" name="location" value="${esc(m.location)}" placeholder="e.g. SC Tašmajdan, pitch 2"></label>
      <div class="form-grid">
        <label class="f"><span>Team A (white)</span><input type="text" name="team_a_name" value="${esc(m.team_a_name)}"></label>
        <label class="f"><span>Team B (red)</span><input type="text" name="team_b_name" value="${esc(m.team_b_name)}"></label>
      </div>
      <label class="f"><span>Notes for players</span><textarea name="notes" rows="2" placeholder="Bring both shirts, 500 din each…">${esc(m.notes)}</textarea></label>
      ${isNew ? '' : `
      <div class="form-grid">
        <label class="f"><span>Status</span><select name="status">${['upcoming', 'played', 'cancelled'].map((s) => `<option ${s === m.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <label class="f"><span>Score ${esc(m.team_a_name)}</span><input type="number" min="0" max="99" name="score_a" value="${m.score_a ?? ''}"></label>
        <label class="f"><span>Score ${esc(m.team_b_name)}</span><input type="number" min="0" max="99" name="score_b" value="${m.score_b ?? ''}"></label>
      </div>
      <p class="muted" style="margin-top:0;font-size:18px">The score normally comes from the <b>live page</b> (goals tapped in during the game, then Full time). Only type a score here for a game that wasn't scored live: set status to <b>played</b> and enter it — it goes into the stats.</p>`}
      <div class="err" id="merr"></div>
      <div class="btn-row" style="justify-content:space-between">
        ${isNew ? '<span></span>' : '<button type="button" class="btn danger" id="mdel">Delete</button>'}
        <div class="btn-row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary">${isNew ? 'Create' : 'Save'}</button></div>
      </div>
    </form>`, (root, close) => {
    const f = $('#mf', root);
    const clash = () => {
      const o = S.matches.find((x) => x.id !== m.id && x.starts_at === f.starts_at.value);
      const w = $('#mclash', root);
      w.hidden = !o; w.textContent = o ? `⚠ There is already a match at this time (${o.status})` : '';
    };
    f.starts_at.oninput = clash; f.starts_at.onchange = clash; clash();
    busySubmit(f, async () => {
      const body = Object.fromEntries(new FormData(f)); body.team_size = Number(body.team_size);
      if (body.status === 'played' && (body.score_a === '' || body.score_b === '')) { $('#merr', root).textContent = 'Enter the score for a played match'; return; }
      try {
        if (!isNew && body.status === 'played') {
          // goals recorded live? a different typed score would not match them
          const { match: full } = await api('GET', `/api/matches/${m.id}`);
          const goals = full.goals || [];
          const ga = goals.filter((g) => g.team === 'A').length, gb = goals.filter((g) => g.team === 'B').length;
          if (goals.length && (Number(body.score_a) !== ga || Number(body.score_b) !== gb)
            && !confirm(`This match has ${goals.length} live goal${goals.length === 1 ? '' : 's'} (${ga}-${gb}). The score you typed (${body.score_a}-${body.score_b}) will differ from the goals. Save anyway?`)) return;
        }
        if (isNew) { const r = await api('POST', '/api/matches', body); close(); toast('Match scheduled'); location.hash = `#/match/${r.id}`; }
        else { await api('PUT', `/api/matches/${m.id}`, body); close(); toast('Saved'); done(); }
      } catch (err) { $('#merr', root).textContent = err.message; }
    });
    const del = $('#mdel', root);
    if (del) del.onclick = async () => {
      if (!confirm('Delete this match, its sign-ups and line-up?')) return;
      try { await api('DELETE', `/api/matches/${m.id}`); close(); toast('Deleted'); done(); } catch (err) { $('#merr', root).textContent = err.message; }
    };
  });
}

function adminSettings(el) {
  el.innerHTML = `
  <div class="panel"><div class="panel-h">Group password</div><div class="panel-b">
    <p class="muted" style="margin-top:0">Everyone uses this password together with their own phone number. Changing it doesn't log out people who are already signed in.</p>
    <form id="sf" class="btn-row"><input type="text" name="password" placeholder="New group password" style="max-width:260px" required minlength="4"><button class="btn primary">Change</button></form>
  </div></div>
  <div class="panel"><div class="panel-h">WhatsApp</div><div class="panel-b">
    <p class="muted" style="margin-top:0">Country code used when opening private chats for numbers saved without it (e.g. 064… → +381 64…).</p>
    <form id="ccf" class="btn-row"><span class="y">+</span><input type="text" name="cc" inputmode="numeric" maxlength="4" style="max-width:90px" value="${esc(S.cc || '381')}"><button class="btn primary">Save</button></form>
  </div></div>
  <div class="panel"><div class="panel-h">Point rules</div><div class="panel-b">
    <p class="muted" style="margin-top:0">Used for the league table. Changing them recalculates every past match too.</p>
    <form id="prf"><div class="form-grid" id="prfields"><span class="dim">Loading…</span></div>
      <div class="btn-row"><button class="btn primary">Save rules</button><button type="button" class="btn ghost" id="prreset">Reset to defaults</button></div></form>
  </div></div>
  <div class="panel" id="ablpanel"><div class="panel-h">Ability<span class="spacer"></span><span class="sub">auto</span></div><div class="panel-b"><span class="dim">Loading…</span></div></div>
  <div class="panel"><div class="panel-h">Backup</div><div class="panel-b">
    <p class="muted" style="margin-top:0">Download a copy of everything (players, matches, goals, votes). Keep it somewhere safe — once a month is plenty.</p>
    <a class="btn primary" href="/api/backup" download>Download backup</a>
  </div></div>
  <div class="panel"><div class="panel-h">Admin PIN</div><div class="panel-b">
    <p class="muted" style="margin-top:0">Admins log in with number + group password + their personal PIN. Without the PIN they're a normal player — so a friend who knows your number can't get admin rights.
    Set yours with the <b class="y">ADMIN_PIN</b> variable on Railway, or give other admins a PIN in Squad.</p>
  </div></div>
  <div class="panel"><div class="panel-h">Invite link</div><div class="panel-b">
    <p class="muted" style="margin-top:0">Post this in the WhatsApp group description:</p>
    <div class="btn-row"><input type="text" readonly value="${esc(location.origin)}" style="max-width:320px"><button class="btn" id="cp">Copy</button></div>
  </div></div>`;
  $('#sf').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('PUT', '/api/settings/password', { password: e.target.password.value }); e.target.reset(); toast('Group password changed'); } catch (err) { fail(err); }
  };
  const LABELS = { win: 'Win', draw: 'Draw', loss: 'Loss', goal: 'Goal', assist: 'Assist', own_goal: 'Own goal', motm: 'Man of the match',
    gk_clean_block: 'GK: clean block', gk_block_minutes: 'GK: block length (min)', gk_conceded: 'GK: per goal conceded', match_minutes: 'Match length if no full time (min)',
    def_block: 'DEF: clean block', def_conceded: 'DEF: per goal conceded' };
  api('GET', '/api/settings/points').then(({ rules, defaults }) => {
    $('#prfields').innerHTML = Object.keys(defaults).map((k) => `<label class="f"><span>${LABELS[k] || k}</span>
      <input type="number" step="${/minutes/.test(k) ? 1 : 'any'}" name="${k}" value="${rules[k]}"></label>`).join('');
    $('#prreset').onclick = () => { for (const k of Object.keys(defaults)) $('#prf')[k].value = defaults[k]; };
  }).catch(fail);
  $('#prf').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('PUT', '/api/settings/points', Object.fromEntries(new FormData(e.target))); toast('Point rules saved'); } catch (err) { fail(err); }
  };
  abilitySettings($('#ablpanel'));
  $('#ccf').onsubmit = async (e) => {
    e.preventDefault();
    try { const r = await api('PUT', '/api/settings/app', { country_code: e.target.cc.value }); S.cc = r.country_code; toast('Saved'); } catch (err) { fail(err); }
  };
  $('#cp').onclick = () => {
    const showLink = () => toast(`Couldn't copy — the link is ${location.origin}`);
    if (!navigator.clipboard) return showLink();
    navigator.clipboard.writeText(location.origin).then(() => toast('Copied'), showLink);
  };
}

// v33 Admin → Settings → Ability: auto ON/OFF, weights + K, dry run of the last 6 games, recompute the season
function abilitySettings(box) {
  const sg = (x, d = 2) => {
    if (x == null) return '<span class="dim">–</span>';
    const v = Math.round(x * 10 ** d) / 10 ** d;
    return `<span class="${v > 0 ? 'g' : v < 0 ? 'r' : 'dim'}">${v > 0 ? '+' : ''}${(v || 0).toFixed(d)}</span>`;
  };
  const W_LABELS = { pick: 'Picks weight', result: 'Result weight', stat: 'Stats weight', k: 'K (max move per game)' };
  const draw = ({ auto, weights, defaults }) => {
    $('.panel-b', box).innerHTML = `
      <p class="muted" style="margin-top:0">When ON, ability moves by itself after every game (when the 72 h pick window closes): picks of the best attacker / defender / keeper, the result against what the teams' strength expected, and stats for the position played. At most ±K per game, only after 3 games, never for 🔒 locked players.</p>
      <div class="abl-switch" role="group" aria-label="Auto ability">
        <button type="button" class="btn ${auto ? 'primary' : 'ghost'}" data-auto="1">ON</button>
        <button type="button" class="btn ${auto ? 'ghost' : 'primary'}" data-auto="0">OFF</button>
        <span class="${auto ? 'g' : 'dim'}">${auto ? '● Ability moves by itself' : '○ Off: nothing changes'}</span>
      </div>
      <form id="ablw"><div class="form-grid">${Object.keys(defaults).map((k) => `<label class="f"><span>${W_LABELS[k]}</span>
        <input type="number" step="any" min="0" max="1" name="${k}" value="${weights[k]}"></label>`).join('')}</div>
        <div class="btn-row"><button class="btn primary">Save weights</button><button type="button" class="btn ghost" id="ablreset">Reset to defaults</button></div></form>
      <div class="btn-row abl-actions"><button type="button" class="btn" id="abldry">Dry run (last 6 games)</button><button type="button" class="btn danger" id="ablrec">Recompute season</button></div>
      <div id="ablout"></div>`;
    $$('[data-auto]', box).forEach((b) => (b.onclick = async () => {
      const on = b.dataset.auto === '1';
      if (on === auto) return;
      if (on && !confirm('Turn auto ability ON? From the next finished game on, ability moves by itself. Past games are not replayed (use Recompute season for that).')) return;
      try { draw(await api('PUT', '/api/settings/ability', { auto: on })); toast(on ? 'Auto ability ON' : 'Auto ability OFF'); } catch (err) { fail(err); }
    }));
    $('#ablreset', box).onclick = () => { for (const k of Object.keys(defaults)) $('#ablw', box)[k].value = defaults[k]; };
    $('#ablw', box).onsubmit = async (e) => {
      e.preventDefault();
      try { draw(await api('PUT', '/api/settings/ability', { weights: Object.fromEntries(new FormData(e.target)) })); toast('Weights saved'); } catch (err) { fail(err); }
    };
    $('#ablrec', box).onclick = async () => {
      if (!confirm(auto ? 'Recompute the season? Every automatic ability move is undone and all finished games are replayed in order with the current weights.'
        : 'Auto ability is OFF: this undoes every automatic ability move (back to the numbers before). Continue?')) return;
      try { const r = await api('POST', '/api/admin/ability/recompute'); toast(r.auto ? `Recomputed: ${r.moves} moves` : 'All automatic moves undone'); await loadPlayers(); } catch (err) { fail(err); }
    };
    $('#abldry', box).onclick = async () => {
      const out = $('#ablout', box);
      out.innerHTML = '<p class="dim">Working…</p>';
      try {
        const d = await api('GET', '/api/admin/ability/dryrun');
        out.innerHTML = `<div class="c" style="margin-top:10px">DRY RUN · nothing is saved</div>
          <p class="dim abl-src">${d.matches.map((m) => `${fmtShort(m.starts_at)}: ${m.picks === 'picks' ? `picks (${m.voters})` : m.picks === 'stand-in' ? 'MOTM + ratings' : 'no picks'}`).join(' · ')}</p>
          <div class="table-wrap"><table class="fm abl-dry"><thead><tr><th>Player</th><th class="num">Now</th><th class="num">Would</th><th class="num">Δ</th>
            <th class="num" title="Picks term (average)">P</th><th class="num" title="Result term (average)">R</th><th class="num" title="Stats term (average)">S</th></tr></thead><tbody>
          ${d.players.map((p) => `<tr><td class="name"><a class="plink" href="#/player/${p.player_id}">${esc(shortName(p.name))}</a></td>
            <td class="num ${ablCls(p.now)}">${fmtAbl(p.now)}</td><td class="num"><b class="${ablCls(p.would_be)}">${fmtAbl(p.would_be)}</b></td><td class="num">${sg(p.would_be - p.now)}</td>
            <td class="num">${sg(p.pick, 1)}</td><td class="num">${sg(p.result, 1)}</td><td class="num">${sg(p.stat, 1)}</td></tr>`).join('')}
          </tbody></table></div>
          <p class="dim abl-src">P / R / S = average picks, result and stats terms (−1 … +1) over the games played. Would = ability after these ${d.matches.length} games if auto had been ON (locks ignored). Without real picks, MOTM votes and team-mate ratings stand in.</p>`;
      } catch (err) { out.innerHTML = ''; fail(err); }
    };
  };
  api('GET', '/api/settings/ability').then(draw).catch(fail);
}

// ---------- boot ----------
(async () => {
  try { const { user } = await api('GET', '/api/me'); S.me = user; api('GET', '/api/settings/app').then((r) => (S.cc = r.country_code)).catch(() => {}); route(); } catch { renderLogin(); }
})();