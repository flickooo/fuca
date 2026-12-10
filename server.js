// Fudbal Manager — zero-dependency server (Node >= 22.13, uses built-in node:sqlite)
'use strict';
// Match times are stored as local wall-clock time; interpret them in the group's timezone.
process.env.TZ = process.env.TZ || 'Europe/Belgrade';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'fudbal.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  position TEXT NOT NULL DEFAULT 'MID',
  rating INTEGER NOT NULL DEFAULT 3,
  is_admin INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  starts_at TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  team_size INTEGER NOT NULL DEFAULT 6,
  team_a_name TEXT NOT NULL DEFAULT 'Whites',
  team_b_name TEXT NOT NULL DEFAULT 'Colours',
  formation_a TEXT NOT NULL DEFAULT '',
  formation_b TEXT NOT NULL DEFAULT '',
  lineup_published INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'upcoming',
  score_a INTEGER, score_b INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS attendance (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now')),
  PRIMARY KEY (match_id, player_id)
);
CREATE TABLE IF NOT EXISTS lineups (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  team TEXT NOT NULL,
  slot INTEGER NOT NULL,
  PRIMARY KEY (match_id, player_id)
);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team TEXT NOT NULL,                       -- team credited with the goal (A/B)
  scorer_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
  assist_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
  own_goal INTEGER NOT NULL DEFAULT 0,      -- 1 = scorer played for the other team
  created_by INTEGER REFERENCES players(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS motm_votes (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  voter_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  PRIMARY KEY (match_id, voter_id)
);
`);
db.exec(`CREATE TABLE IF NOT EXISTS news (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'post',          -- post | ability
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  player_id INTEGER REFERENCES players(id) ON DELETE CASCADE,
  old_val INTEGER, new_val INTEGER,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES players(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);`);
// column migrations for databases created by older versions
const addCol = (table, col, def) => {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
};
addCol('attendance', 'paid', 'INTEGER NOT NULL DEFAULT 0');
addCol('matches', 'kicked_off_at', 'TEXT');
addCol('matches', 'ended_at', 'TEXT');
addCol('players', 'pin_hash', 'TEXT');
addCol('news', 'match_id', 'INTEGER');
addCol('matches', 'clock_started', 'INTEGER NOT NULL DEFAULT 0');
addCol('news', 'ukey', 'TEXT');
addCol('players', 'last_login_at', 'TEXT');
addCol('players', 'last_seen_at', 'TEXT');
addCol('sessions', 'last_seen_at', 'TEXT');
addCol('sessions', 'user_agent', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS predictions (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  a INTEGER NOT NULL, b INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (match_id, player_id)
);
CREATE TABLE IF NOT EXISTS ratings (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  rater_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  score INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (match_id, rater_id, player_id)
);
CREATE TABLE IF NOT EXISTS late_drops (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (match_id, player_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS news_ukey ON news(ukey) WHERE ukey IS NOT NULL;`);
// polls (P320), e.g. where the half-season dinner is: anyone suggests places, one vote each
db.exec(`CREATE TABLE IF NOT EXISTS polls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  closes_at TEXT NOT NULL,                    -- local time 'YYYY-MM-DDTHH:MM', like matches.starts_at
  status TEXT NOT NULL DEFAULT 'open',        -- open | closed
  winner_id INTEGER,                          -- poll_options.id; NULL = no votes or a tie the admin hasn't settled
  created_by INTEGER REFERENCES players(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS poll_options (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  place TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  added_by INTEGER REFERENCES players(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS poll_votes (
  poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  option_id INTEGER NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (poll_id, player_id)
);`);
// v33 picks (P312): after full time everyone who played or watched picks best attacker, defender and keeper (replaces 0-10 ratings)
db.exec(`CREATE TABLE IF NOT EXISTS picks (
  match_id INTEGER,
  voter_id INTEGER,
  kind TEXT CHECK(kind IN ('attack','defence','keeper')),
  player_id INTEGER,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (match_id, voter_id, kind)
);`);
addCol('players', 'is_guest', 'INTEGER NOT NULL DEFAULT 0');
addCol('players', 'is_spectator', 'INTEGER NOT NULL DEFAULT 0');
addCol('sessions', 'elevated', 'INTEGER NOT NULL DEFAULT 0');
addCol('attendance', 'invited_by', 'INTEGER');
// this week only: 'gk' = plays in goal, 'out' = plays outfield; NULL = follow the player's position
addCol('attendance', 'role', 'TEXT');
addCol('predictions', 'flipped', 'INTEGER NOT NULL DEFAULT 0'); // 1 = swapped because the player moved team
addCol('players', 'email', 'TEXT'); // for sharing the match videos (YouTube); seen only by the player and admins
addCol('matches', 'video_url', 'TEXT'); // YouTube link of the match video (admins set it after uploading)
addCol('matches', 'photo', 'TEXT');       // team photo file name in DATA_DIR/photos
addCol('matches', 'photo_by', 'INTEGER');
// v33 ability engine: ability (players.rating, now a real number) moves by itself after each match; history in ability_log
db.exec(`CREATE TABLE IF NOT EXISTS ability_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  match_id INTEGER REFERENCES matches(id) ON DELETE CASCADE,   -- NULL = set by an admin
  before REAL NOT NULL, after REAL NOT NULL,
  pick_term REAL, result_term REAL, stat_term REAL,             -- NULL = skipped
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS ability_log_player ON ability_log(player_id);
CREATE INDEX IF NOT EXISTS ability_log_match ON ability_log(match_id);`);
addCol('players', 'ability_locked', 'INTEGER NOT NULL DEFAULT 0');
addCol('matches', 'expected_a', 'REAL');          // team A's chance from the strength totals at publish (Elo-style)
addCol('matches', 'ability_applied_at', 'TEXT');  // when the ability engine handled this match
// ability = ability_base (the admin's starting number) + replay of the logged match deltas after ability_base_key
// (matches up to that key were already in the number when the admin set it). Clamps 0–10 apply to the running value only.
addCol('players', 'ability_base', 'REAL');
addCol('players', 'ability_base_key', 'TEXT');   // match order key "starts_at#0000000id"; NULL = replay every match
addCol('ability_log', 'delta', 'REAL');          // raw move of that match (before/after = values as actually applied)
db.exec(`UPDATE ability_log SET delta = after - before WHERE delta IS NULL AND match_id IS NOT NULL;
UPDATE players SET ability_base = rating, ability_base_key = (SELECT MAX(m.starts_at || '#' || substr('0000000000' || m.id, -10))
  FROM ability_log l JOIN matches m ON m.id=l.match_id WHERE l.player_id=players.id) WHERE ability_base IS NULL;`);

// ---------- helpers ----------
const normPhone = (p) => {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  return d;
};
// Match numbers regardless of +381 / 0 prefix: compare the last 8 digits (and require >= 8 digits)
const phoneKey = (p) => normPhone(p).slice(-8);

const hashPw = (pw) => {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(pw), salt, 32).toString('hex');
};
const checkPw = (pw, stored) => {
  if (!stored) return false;
  const [salt, h] = stored.split(':');
  const a = Buffer.from(h, 'hex');
  const b = crypto.scryptSync(String(pw), salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const getSetting = (k) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value;
const setSetting = (k, v) =>
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);

// ---------- bootstrap ----------
// Ability scale moved from 1-5 to 0-10: double existing ratings once.
if (getSetting('rating_scale') !== '10') {
  const n = db.prepare('UPDATE players SET rating = MIN(10, rating * 2)').run().changes;
  setSetting('rating_scale', '10');
  if (n) console.log(`[setup] Converted ${n} abilities to the 0-10 scale`);
}
// Env values are cleaned (Railway/Docker users often paste quotes or trailing spaces).
const envVal = (k) => {
  const v = process.env[k];
  if (v == null) return '';
  return String(v).trim().replace(/^(["'])(.*)\1$/, '$2').trim();
};
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// GROUP_PASSWORD: applied on first start, and again whenever the env value changes.
// (A password changed in Admin > Settings stays until GROUP_PASSWORD itself is changed.)
{
  const envPw = envVal('GROUP_PASSWORD');
  if (envPw && getSetting('group_password_env') !== sha(envPw)) {
    setSetting('group_password', hashPw(envPw));
    setSetting('group_password_env', sha(envPw));
    console.log(`[setup] Group password set from GROUP_PASSWORD (${envPw.length} characters)`);
  } else if (!getSetting('group_password')) {
    setSetting('group_password', hashPw('fudbal'));
    console.log('[setup] No GROUP_PASSWORD set - using default password "fudbal"');
  } else {
    console.log('[setup] Group password unchanged');
  }
}

// ADMIN_PHONE: make sure this number exists and is an active admin (every start).
{
  const phone = normPhone(envVal('ADMIN_PHONE'));
  const name = envVal('ADMIN_NAME') || 'Admin';
  if (phone.length >= 8) {
    const ex = db.prepare('SELECT * FROM players').all().find((p) => phoneKey(p.phone) === phoneKey(phone));
    if (!ex) {
      db.prepare('INSERT INTO players(name, phone, is_admin, rating) VALUES(?,?,1,5)').run(name, phone);
      console.log(`[setup] Created admin ${name} (${phone})`);
    } else if (!ex.is_admin || !ex.active) {
      db.prepare('UPDATE players SET is_admin=1, active=1 WHERE id=?').run(ex.id);
      console.log(`[setup] Restored admin rights for ${ex.name}`);
    } else {
      console.log(`[setup] Admin ${ex.name} OK`);
    }
    // ADMIN_PIN: personal PIN for this admin, applied whenever the env value changes.
    const pin = envVal('ADMIN_PIN');
    const me = db.prepare('SELECT * FROM players').all().find((p) => phoneKey(p.phone) === phoneKey(phone));
    if (pin && me && getSetting('admin_pin_env') !== sha(me.id + ':' + pin)) {
      if (!/^\d{4,8}$/.test(pin)) console.log('[setup] ADMIN_PIN must be 4-8 digits - ignored');
      else {
        db.prepare('UPDATE players SET pin_hash=? WHERE id=?').run(hashPw(pin), me.id);
        db.prepare('DELETE FROM sessions WHERE player_id=?').run(me.id); // log out old sessions
        setSetting('admin_pin_env', sha(me.id + ':' + pin));
        console.log(`[setup] Admin PIN set for ${me.name} (${pin.length} digits)`);
      }
    } else if (!pin && me && !me.pin_hash) {
      console.log('[setup] WARNING: no ADMIN_PIN set - anyone with your number and the group password gets admin rights');
    }
  } else if (!db.prepare('SELECT 1 FROM players LIMIT 1').get()) {
    console.log('[setup] No players yet. Set ADMIN_PHONE (and ADMIN_NAME) and restart to create the first admin.');
  }
}
console.log(`[setup] Data stored in ${path.join(DATA_DIR, 'fudbal.db')}`);

// ---------- tiny http framework ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  routes.push({ method, re, keys, handler, ...opts });
};
const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
};
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => { throw new HttpError(400, msg); };

const readBody = (req, max = 1e6) => new Promise((resolve, reject) => {
  let size = 0; const chunks = [];
  req.on('data', (c) => { size += c.length; if (size > max) { reject(new HttpError(413, 'Too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => {
    if (!chunks.length) return resolve({});
    try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Bad JSON')); }
  });
  req.on('error', reject);
});
const parseCookies = (h = '') => Object.fromEntries(h.split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => { try { return [k, decodeURIComponent(v.join('='))]; } catch { return [k, '']; } }));

const currentUser = (req) => currentUserByToken(parseCookies(req.headers.cookie).fm_session);
const currentUserByToken = (token) => {
  if (!token) return null;
  const u = db.prepare(`SELECT p.*, s.elevated FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.token=? AND p.active=1 AND p.is_guest=0`).get(token);
  if (!u) return null;
  // An admin with a PIN only gets admin rights in a session that was opened with that PIN.
  u.admin_account = !!u.is_admin;
  u.is_admin = u.is_admin && (!u.pin_hash || u.elevated) ? 1 : 0;
  const nowIso = new Date().toISOString();
  if (!u.last_seen_at || Date.now() - Date.parse(u.last_seen_at) > 5 * 60e3) {
    db.prepare('UPDATE players SET last_seen_at=? WHERE id=?').run(nowIso, u.id);
    db.prepare('UPDATE sessions SET last_seen_at=? WHERE token=?').run(nowIso, token);
  }
  return u;
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const PUBLIC = path.join(__dirname, 'public');
const serveStatic = (req, res, urlPath) => {
  let p = path.normalize(path.join(PUBLIC, urlPath === '/' ? 'index.html' : urlPath));
  if (!p.startsWith(PUBLIC)) p = path.join(PUBLIC, 'index.html');
  fs.stat(p, (err, st) => {
    if (err || !st.isFile()) p = path.join(PUBLIC, 'index.html');
    fs.readFile(p, (e2, buf) => {
      if (e2) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(buf);
    });
  });
};

// Simple login rate limit: failed attempts per IP and per phone number (10 per 10 minutes each)
const attempts = new Map();
const limited = (key) => {
  const now = Date.now(); const a = (attempts.get(key) || []).filter((t) => now - t < 10 * 60e3);
  if (a.length) attempts.set(key, a); else attempts.delete(key);
  return a.length >= 10;
};
const failed = (...keys) => keys.filter(Boolean).forEach((k) => attempts.set(k, [...(attempts.get(k) || []), Date.now()]));
setInterval(() => { for (const k of [...attempts.keys()]) limited(k); }, 10 * 60e3).unref();

// ---------- domain ----------
const pubPlayer = (p, admin) => ({
  id: p.id, name: p.name, position: p.position, rating: Math.round(p.rating * 10) / 10, is_admin: !!p.is_admin, active: !!p.active, is_guest: !!p.is_guest, is_spectator: !!p.is_spectator,
  ...(admin && !p.is_guest ? { phone: p.phone, email: p.email || null } : {}),
  ...(admin ? { has_pin: !!p.pin_hash, ability_locked: !!p.ability_locked } : {}),
});
const meJson = (u) => ({ ...pubPlayer(u, true), admin_account: !!u.admin_account });

// ---- man of the match ----
const VOTE_HOURS = 24;
const voteClosesAt = (m) => {
  if (m.status !== 'played') return null;
  const base = m.ended_at ? Date.parse(m.ended_at) : Date.parse(m.starts_at); // starts_at is local time
  return new Date(base + VOTE_HOURS * 3600e3).toISOString();
};
// who played: everyone in the line-up PLUS everyone who was IN (waiting list too: we all rotate), even if missing from the line-up
const playedIds = (matchId) => new Set(db.prepare(`SELECT player_id FROM lineups WHERE match_id=?
  UNION SELECT a.player_id FROM attendance a JOIN players p ON p.id=a.player_id WHERE a.match_id=? AND a.status='in' AND p.active=1`)
  .all(matchId, matchId).map((r) => r.player_id));
// people who marked themselves as watching this match (spectators, or players sitting a week out): they may vote MOTM and rate too
const watcherIds = (matchId) => new Set(db.prepare(`SELECT a.player_id FROM attendance a JOIN players p ON p.id=a.player_id
  WHERE a.match_id=? AND a.status='watch' AND p.active=1`).all(matchId).map((r) => r.player_id));
const motmWinners = (matchId) => {
  const rows = db.prepare('SELECT player_id, COUNT(*) AS n FROM motm_votes WHERE match_id=? GROUP BY player_id ORDER BY n DESC').all(matchId);
  if (!rows.length) return [];
  return rows.filter((r) => r.n === rows[0].n).map((r) => r.player_id);
};
const motmInfo = (m, user) => {
  const closes = voteClosesAt(m);
  if (!closes) return null;
  const open = new Date() < new Date(closes);
  const played = playedIds(m.id), watchers = watcherIds(m.id);
  const guests = guestIds();
  const voters = [...played].filter((id) => !guests.has(id) && !watchers.has(id)).length + watchers.size;
  const mine = db.prepare('SELECT player_id FROM motm_votes WHERE match_id=? AND voter_id=?').get(m.id, user.id);
  const total = db.prepare('SELECT COUNT(*) AS n FROM motm_votes WHERE match_id=?').get(m.id).n;
  const counts = open ? null : Object.fromEntries(db.prepare('SELECT player_id, COUNT(*) AS n FROM motm_votes WHERE match_id=? GROUP BY player_id').all(m.id).map((r) => [r.player_id, r.n]));
  return { open, closes_at: closes, can_vote: open && (played.has(user.id) || watchers.has(user.id)), my_vote: mine ? mine.player_id : null,
    votes: total, voters, counts, winners: open ? [] : motmWinners(m.id) };
};

// ---- score predictions ----
const PRED_EXACT = 3, PRED_RESULT = 1;
const predLocked = (m) => m.status !== 'upcoming' || !!m.clock_started || Date.now() >= Date.parse(m.starts_at);
const sign = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);
const predScore = (p, m) => {
  if (m.status !== 'played' || m.score_a == null || m.score_b == null) return null;
  if (p.a === m.score_a && p.b === m.score_b) return PRED_EXACT;
  return sign(p.a - p.b) === sign(m.score_a - m.score_b) ? PRED_RESULT : 0;
};
const predInfo = (m, user) => {
  if (m.status === 'cancelled') return null;
  const locked = predLocked(m);
  const all = db.prepare('SELECT player_id, a, b, flipped FROM predictions WHERE match_id=? ORDER BY created_at').all(m.id).map((p) => ({ ...p, flipped: !!p.flipped }));
  const mine = all.find((p) => p.player_id === user.id) || null;
  return { locked, count: all.length, mine, list: locked ? all.map((p) => ({ ...p, score: predScore(p, m) })) : [] };
};

// ---- team-mate ratings (1-10), open for RATE_HOURS after full time, averages hidden until closed ----
const RATE_HOURS = 72;
const rateClosesAt = (m) => {
  if (m.status !== 'played') return null;
  const base = m.ended_at ? Date.parse(m.ended_at) : Date.parse(m.starts_at);
  return new Date(base + RATE_HOURS * 3600e3).toISOString();
};
// trimmed mean: with 5+ ratings the single highest and lowest are dropped (anti-troll)
const trimmedAvg = (arr) => {
  if (!arr.length) return null;
  const a = [...arr].sort((x, y) => x - y);
  const use = a.length >= 5 ? a.slice(1, -1) : a;
  return Math.round((use.reduce((x, y) => x + y, 0) / use.length) * 10) / 10;
};
const matchRatings = (mid) => {
  const by = {};
  for (const r of db.prepare('SELECT player_id, score FROM ratings WHERE match_id=?').all(mid)) (by[r.player_id] ||= []).push(r.score);
  return Object.entries(by).map(([pid, arr]) => ({ player_id: Number(pid), avg: trimmedAvg(arr), n: arr.length })).sort((a, b) => b.avg - a.avg);
};
const ratingInfo = (m, user) => {
  const closes = rateClosesAt(m);
  if (!closes) return null;
  const open = Date.now() < Date.parse(closes);
  const played = playedIds(m.id), guests = guestIds();
  const watchers = watcherIds(m.id);
  const eligible = [...[...played].filter((id) => !guests.has(id) && !watchers.has(id)), ...watchers];
  const mine = Object.fromEntries(db.prepare('SELECT player_id, score FROM ratings WHERE match_id=? AND rater_id=?').all(m.id, user.id).map((r) => [r.player_id, r.score]));
  const raters = db.prepare('SELECT DISTINCT rater_id FROM ratings WHERE match_id=?').all(m.id).map((r) => r.rater_id);
  return { open, closes_at: closes, can_rate: open && (played.has(user.id) || watchers.has(user.id)) && !user.is_guest, mine, to_rate: played.size - (played.has(user.id) ? 1 : 0),
    raters: raters.length, eligible: eligible.length, not_rated: eligible.filter((id) => !raters.includes(id)),
    results: open ? [] : matchRatings(m.id) };
};

// ---- v33 picks: best attacker / defender / keeper, same RATE_HOURS window; matches that ended from PICKS_FROM on ----
const PICKS_FROM = '2026-12-10';               // ended_at >= this: picks instead of ratings (older matches keep their ratings)
const PICK_KINDS = ['attack', 'defence', 'keeper'];
const isPicksMatch = (m) => m.status === 'played' && !!m.ended_at && m.ended_at >= PICKS_FROM;
// keepers = in goal that night (line-up slot 0 or role gk); outfield = the rest of the line-up
const pickRoles = (mid) => {
  const rows = db.prepare(`SELECT l.player_id, l.slot, a.role FROM lineups l
    LEFT JOIN attendance a ON a.match_id=l.match_id AND a.player_id=l.player_id WHERE l.match_id=?`).all(mid);
  const keepers = rows.filter((r) => r.slot === 0 || r.role === 'gk').map((r) => r.player_id);
  return { keepers, outfield: rows.filter((r) => !keepers.includes(r.player_id)).map((r) => r.player_id) };
};
// picks that still count: the player is in the line-up now, in goal for keeper / outfield for the other two
// (votes for someone taken out of the line-up later are ignored, the rows stay)
const validPicks = (mid) => {
  const { keepers, outfield } = pickRoles(mid);
  return db.prepare('SELECT voter_id, kind, player_id FROM picks WHERE match_id=? AND player_id IS NOT NULL').all(mid)
    .filter((r) => (r.kind === 'keeper' ? keepers : outfield).includes(r.player_id));
};
const pickResults = (mid) => {
  const out = { attack: [], defence: [], keeper: [] }, n = {};
  for (const r of validPicks(mid)) { const k = r.kind + ':' + r.player_id; n[k] = (n[k] || 0) + 1; }
  for (const [k, c] of Object.entries(n).sort((a, b) => b[1] - a[1] || Number(a[0].split(':')[1]) - Number(b[0].split(':')[1]))) {
    const [kind, pid] = k.split(':');
    if (out[kind] && out[kind].length < 3) out[kind].push({ player_id: Number(pid), n: c });
  }
  return out;
};
const picksInfo = (m, user) => {
  if (!isPicksMatch(m)) return null;
  const closes = rateClosesAt(m);
  const open = Date.now() < Date.parse(closes);
  const played = playedIds(m.id), watchers = watcherIds(m.id), guests = guestIds();
  const mine = { attack: null, defence: null, keeper: null };
  for (const r of db.prepare('SELECT kind, player_id FROM picks WHERE match_id=? AND voter_id=?').all(m.id, user.id)) mine[r.kind] = r.player_id;
  const voterIds = db.prepare('SELECT DISTINCT voter_id FROM picks WHERE match_id=?').all(m.id).map((r) => r.voter_id);
  const { keepers, outfield } = pickRoles(m.id);
  const info = { open, closes_at: closes, can_pick: open && (played.has(user.id) || watchers.has(user.id)) && !user.is_guest,
    mine, voters: voterIds.length, keepers, outfield, results: !open || user.is_admin ? pickResults(m.id) : null };
  if (user.is_admin) {
    const eligible = [...[...played].filter((id) => !guests.has(id) && !watchers.has(id)), ...watchers];
    info.eligible = eligible.length;
    info.not_picked = eligible.filter((id) => !voterIds.includes(id));
  }
  return info;
};

const matchDetail = (id, user) => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(id);
  const picks = m ? picksInfo(m, user) : null;
  if (!m) throw new HttpError(404, 'Match not found');
  const att = db.prepare(`SELECT a.player_id, a.status, a.updated_at, a.paid, a.invited_by, a.role FROM attendance a JOIN players p ON p.id=a.player_id
    WHERE a.match_id=? AND p.active=1 ORDER BY a.updated_at ASC`).all(id);
  const cap = m.team_size * 2;
  let n = 0;
  const attendance = att.map((a) => ({ player_id: a.player_id, status: a.status, at: a.updated_at, paid: !!a.paid, invited_by: a.invited_by, role: a.role || null, reserve: a.status === 'in' ? ++n > cap : false }));
  const showLineup = m.lineup_published || user.is_admin;
  const lineup = showLineup ? db.prepare('SELECT player_id, team, slot FROM lineups WHERE match_id=?').all(id) : [];
  const mine = att.find((a) => a.player_id === user.id);
  const goals = db.prepare('SELECT id, team, scorer_id, assist_id, own_goal, created_by, created_at FROM goals WHERE match_id=? ORDER BY created_at, id').all(id)
    .map((g) => ({ ...g, own_goal: !!g.own_goal, minute: goalMinute(m, g.created_at) }));
  return { ...m, lineup_published: !!m.lineup_published, capacity: cap, attendance, lineup, goals, played_ids: [...playedIds(id)], can_edit_goals: canEditGoals(m, user),
    motm: motmInfo(m, user), points: matchPoints(m), predictions: predInfo(m, user), ratings: picks ? null : ratingInfo(m, user), picks, live_open: liveOpen(m), live_opens_at: new Date(Date.parse(m.starts_at) - LIVE_OPENS_MIN * 60e3).toISOString(), my_status: mine ? mine.status : null,
    ...(user.is_admin ? { late_drops: db.prepare('SELECT player_id, at FROM late_drops WHERE match_id=? ORDER BY at').all(id) } : {}) };
};

const requireAdmin = (u) => { if (!u.is_admin) throw new HttpError(403, 'Admins only'); };
const int = (v, name, min, max) => {
  const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) bad(`${name} must be ${min}–${max}`); return n;
};
// v33: ability is a real number now (moved by the ability engine); admins may type one decimal
const r1 = (x) => Math.round(x * 10) / 10;
const ablVal = (v) => {
  const n = Number(v); if (v === '' || v == null || !Number.isFinite(n) || n < 0 || n > 10) bad('Ability must be 0–10'); return r1(n);
};
// an admin form sends the shown (1-decimal) value back: treat that as "unchanged" so the hidden decimals stay
const keepAbl = (ex, v) => (Math.abs(v - ex) < 0.05 ? ex : v);
const POSITIONS = ['GK', 'DEF', 'MID', 'FWD'];

// ---------- routes: auth ----------
route('POST', '/api/login', async (req, res, { body }) => {
  // the proxy (Railway) appends the real client address as the LAST hop; earlier hops can be faked by the client
  const ip = 'ip:' + (req.headers['x-forwarded-for']?.split(',').pop().trim() || req.socket.remoteAddress);
  const key = phoneKey(body.phone);
  const pk = key.length >= 8 ? 'ph:' + key : null;
  if (limited(ip) || (pk && limited(pk))) throw new HttpError(429, 'Too many attempts. Try again in 10 minutes.');
  const pwOk = checkPw(String(body.password || '').trim(), getSetting('group_password'));
  const player = pk ? db.prepare('SELECT * FROM players WHERE active=1 AND is_guest=0').all().find((p) => phoneKey(p.phone) === key) : null;
  if (!pwOk || !player) {
    failed(ip, pk);
    throw new HttpError(401, !pwOk ? 'Wrong group password.' : 'This number is not on the squad list. Ask an admin to add you.');
  }
  const pin = String(body.pin || '').trim();
  let elevated = 0;
  if (pin) {
    if (!player.is_admin || !player.pin_hash || !checkPw(pin, player.pin_hash)) {
      failed(ip, pk);
      throw new HttpError(401, 'Wrong admin PIN.');
    }
    elevated = 1;
  }
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token, player_id, elevated, user_agent, last_seen_at) VALUES(?,?,?,?,?)')
    .run(token, player.id, elevated, String(req.headers['user-agent'] || '').slice(0, 200), new Date().toISOString());
  db.prepare('UPDATE players SET last_login_at=?, last_seen_at=? WHERE id=?').run(new Date().toISOString(), new Date().toISOString(), player.id);
  const u = currentUserByToken(token);
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  send(res, 200, { user: meJson(u) }, {
    'Set-Cookie': `fm_session=${token}; HttpOnly; Path=/; Max-Age=${60 * 60 * 24 * 365}; SameSite=Lax${secure}`,
  });
}, { public: true });

route('POST', '/api/logout', (req, res) => {
  const token = parseCookies(req.headers.cookie).fm_session;
  if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(token);
  send(res, 200, { ok: true }, { 'Set-Cookie': 'fm_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax' });
});

route('GET', '/api/me', (req, res, { user }) => send(res, 200, { user: meJson(user) }));

// Each member adds their own email (Google account) so the match videos can be shared with them
route('POST', '/api/me/email', (req, res, { user, body }) => {
  const email = String(body.email || '').trim().toLowerCase();
  if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) bad('That doesn\'t look like an email address');
  db.prepare('UPDATE players SET email=? WHERE id=?').run(email || null, user.id);
  send(res, 200, { email: email || null });
});

// ---------- routes: players ----------
route('GET', '/api/players', (req, res, { user }) => {
  const rows = db.prepare(`SELECT * FROM players ${user.is_admin ? '' : 'WHERE active=1'} ORDER BY is_guest, name COLLATE NOCASE`).all();
  // form = average team-mate rating over the last 5 rated games (used by Auto-balance)
  const hist = ratingHistory();
  send(res, 200, { players: rows.map((p) => { const last = (hist[p.id] || []).slice(0, 5);
    return { ...pubPlayer(p, user.is_admin), form: avgOf(last), form_n: last.length, trend: abilityTrend(p.id) }; }) });
});

const playerFields = (b, existing = {}) => {
  const name = String(b.name ?? existing.name ?? '').trim();
  if (!name) bad('Name is required');
  const phone = normPhone(b.phone ?? existing.phone);
  if (phone.length < 8) bad('Phone number looks too short');
  const position = String(b.position ?? existing.position ?? 'MID').toUpperCase();
  if (!POSITIONS.includes(position)) bad('Position must be GK, DEF, MID or FWD');
  const rating = existing.rating != null ? keepAbl(existing.rating, ablVal(b.rating ?? existing.rating)) : ablVal(b.rating ?? 5);
  const is_admin = (b.is_admin ?? !!existing.is_admin) ? 1 : 0;
  const active = (b.active ?? (existing.active ?? 1)) ? 1 : 0;
  const is_spectator = (b.is_spectator ?? !!existing.is_spectator) ? 1 : 0;
  const pin = b.pin == null ? '' : String(b.pin).trim();
  if (pin && !/^\d{4,8}$/.test(pin)) bad('Admin PIN must be 4–8 digits');
  return { name, phone, position, rating, is_admin, active, pin, is_spectator };
};
const phoneTaken = (phone, exceptId = 0) =>
  db.prepare('SELECT id, phone FROM players WHERE id<>?').all(exceptId).some((p) => phoneKey(p.phone) === phoneKey(phone));

route('POST', '/api/players', (req, res, { user, body }) => {
  requireAdmin(user);
  const f = playerFields(body);
  if (phoneTaken(f.phone)) bad('A player with this phone number already exists');
  const r = db.prepare('INSERT INTO players(name,phone,position,rating,is_admin,active,pin_hash,is_spectator) VALUES(?,?,?,?,?,?,?,?)')
    .run(f.name, f.phone, f.position, f.rating, f.is_admin, f.active, f.pin ? hashPw(f.pin) : null, f.is_spectator);
  if (body.ability_locked) db.prepare('UPDATE players SET ability_locked=1 WHERE id=?').run(Number(r.lastInsertRowid));
  db.prepare('UPDATE players SET ability_base=rating WHERE id=?').run(Number(r.lastInsertRowid)); // starting value for the ability engine
  send(res, 201, { id: Number(r.lastInsertRowid) });
});

route('PUT', '/api/players/:id', (req, res, { user, body, params }) => {
  requireAdmin(user);
  const ex = db.prepare('SELECT * FROM players WHERE id=?').get(params.id);
  if (!ex) throw new HttpError(404, 'Player not found');
  const wasGuest = !!ex.is_guest;
  if (wasGuest && !body.phone) {
    // editing a guest without giving a number: keep them a guest
    const name = String(body.name ?? ex.name).trim() || ex.name;
    const position = POSITIONS.includes(String(body.position || '').toUpperCase()) ? String(body.position).toUpperCase() : ex.position;
    const rating = body.rating != null ? keepAbl(ex.rating, ablVal(body.rating)) : ex.rating;
    db.prepare('UPDATE players SET name=?, position=?, rating=? WHERE id=?').run(name, position, rating, ex.id);
  if (ex.rating !== rating) logManualAbility(ex.id, ex.rating, rating);
  if (ex.rating !== rating && body.announce) {
    const up = rating > ex.rating;
    db.prepare('INSERT INTO news(kind, title, body, player_id, old_val, new_val, created_by) VALUES(?,?,?,?,?,?,?)')
      .run('ability', `${up ? 'ABILITY UP' : 'ABILITY DOWN'}: ${name.toUpperCase()}`, String(body.note || '').trim().slice(0, 300), ex.id, r1(ex.rating), rating, user.id);
  }
    return send(res, 200, { ok: true });
  }
  const f = playerFields(body, wasGuest ? { ...ex, phone: '' } : ex);
  if (phoneTaken(f.phone, ex.id)) bad('A player with this phone number already exists');
  if (ex.id === user.id && (!f.is_admin || !f.active)) bad("You can't remove your own admin rights or deactivate yourself");
  db.prepare('UPDATE players SET name=?, phone=?, position=?, rating=?, is_admin=?, active=?, is_guest=0, is_spectator=? WHERE id=?')
    .run(f.name, f.phone, f.position, f.rating, f.is_admin, f.active, f.is_spectator, ex.id);
  // a spectator never plays: take them off any upcoming sign-up lists
  if (f.is_spectator && !ex.is_spectator) {
    db.prepare(`DELETE FROM attendance WHERE player_id=? AND match_id IN (SELECT id FROM matches WHERE status='upcoming')`).run(ex.id);
    db.prepare(`DELETE FROM lineups WHERE player_id=? AND match_id IN (SELECT id FROM matches WHERE status='upcoming')`).run(ex.id);
  }
  if (f.pin) {
    db.prepare('UPDATE players SET pin_hash=? WHERE id=?').run(hashPw(f.pin), ex.id);
    if (ex.id !== user.id) db.prepare('DELETE FROM sessions WHERE player_id=?').run(ex.id);
  }
  if (!f.active) db.prepare('DELETE FROM sessions WHERE player_id=?').run(ex.id);
  if (ex.rating !== f.rating) logManualAbility(ex.id, ex.rating, f.rating);
  if (body.ability_locked !== undefined) db.prepare('UPDATE players SET ability_locked=? WHERE id=?').run(body.ability_locked ? 1 : 0, ex.id);
  if (ex.rating !== f.rating && body.announce) {
    const up = f.rating > ex.rating;
    db.prepare('INSERT INTO news(kind, title, body, player_id, old_val, new_val, created_by) VALUES(?,?,?,?,?,?,?)')
      .run('ability', `${up ? 'ABILITY UP' : 'ABILITY DOWN'}: ${f.name.toUpperCase()}`, String(body.note || '').trim().slice(0, 300), ex.id, r1(ex.rating), f.rating, user.id);
  }
  send(res, 200, { ok: true });
});

route('DELETE', '/api/players/:id', (req, res, { user, params }) => {
  requireAdmin(user);
  if (Number(params.id) === user.id) bad("You can't delete yourself");
  db.prepare('DELETE FROM players WHERE id=?').run(params.id);
  send(res, 200, { ok: true });
});

// ---------- routes: matches ----------
route('GET', '/api/matches', (req, res, { user }) => {
  const rows = db.prepare(`SELECT m.*,
      (SELECT COUNT(*) FROM attendance a JOIN players p ON p.id=a.player_id WHERE a.match_id=m.id AND a.status='in' AND p.active=1) AS in_count
    FROM matches m ORDER BY m.starts_at DESC LIMIT 100`).all();
  const d = new Date(), pad = (x) => String(x).padStart(2, '0');
  const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; // local date, like starts_at
  const upcoming = rows.filter((m) => m.status === 'upcoming').sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const next = upcoming.find((m) => m.starts_at >= today) || upcoming[upcoming.length - 1] || null;
  // the last result stays on the home page while ratings are open (RATE_HOURS after full time)
  const last = rows.filter((m) => m.status === 'played' && m.ended_at && Date.now() - Date.parse(m.ended_at) < RATE_HOURS * 3600e3)
    .sort((a, b) => Date.parse(b.ended_at) - Date.parse(a.ended_at))[0];
  // in_count = players with a place (capacity 2 × team size); the rest are on the waiting list
  send(res, 200, { matches: rows.map((m) => ({ ...m, in_count: Math.min(m.in_count, m.team_size * 2), waiting_count: Math.max(0, m.in_count - m.team_size * 2), lineup_published: !!m.lineup_published })), next_id: next ? next.id : null, last_id: last ? last.id : null });
});

route('GET', '/api/matches/:id', (req, res, { user, params }) => send(res, 200, { match: matchDetail(Number(params.id), user) }));

const matchFields = (b, ex = {}) => {
  const starts_at = String(b.starts_at ?? ex.starts_at ?? '');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(starts_at)) bad('Pick a date and time');
  return {
    starts_at,
    location: String(b.location ?? ex.location ?? '').trim().slice(0, 120),
    team_size: int(b.team_size ?? ex.team_size ?? 6, 'Team size', 3, 11),
    team_a_name: String(b.team_a_name ?? ex.team_a_name ?? 'Whites').trim().slice(0, 30) || 'Whites',
    team_b_name: String(b.team_b_name ?? ex.team_b_name ?? 'Colours').trim().slice(0, 30) || 'Colours',
    notes: String(b.notes ?? ex.notes ?? '').trim().slice(0, 500),
    status: ['upcoming', 'played', 'cancelled'].includes(b.status ?? ex.status) ? (b.status ?? ex.status) : 'upcoming',
    score_a: b.score_a === '' || b.score_a == null ? (b.score_a === undefined ? ex.score_a ?? null : null) : int(b.score_a, 'Score', 0, 99),
    score_b: b.score_b === '' || b.score_b == null ? (b.score_b === undefined ? ex.score_b ?? null : null) : int(b.score_b, 'Score', 0, 99),
  };
};

route('POST', '/api/matches', (req, res, { user, body }) => {
  requireAdmin(user);
  const f = matchFields(body);
  const r = db.prepare('INSERT INTO matches(starts_at,location,team_size,team_a_name,team_b_name,notes) VALUES(?,?,?,?,?,?)')
    .run(f.starts_at, f.location, f.team_size, f.team_a_name, f.team_b_name, f.notes);
  send(res, 201, { id: Number(r.lastInsertRowid) });
});

route('PUT', '/api/matches/:id', (req, res, { user, body, params }) => {
  requireAdmin(user);
  const ex = db.prepare('SELECT * FROM matches WHERE id=?').get(params.id);
  if (!ex) throw new HttpError(404, 'Match not found');
  const f = matchFields(body, ex);
  const ended_at = f.status === 'played' ? (ex.ended_at || new Date().toISOString()) : null;
  db.prepare(`UPDATE matches SET starts_at=?, location=?, team_size=?, team_a_name=?, team_b_name=?, notes=?, status=?, score_a=?, score_b=?, ended_at=? WHERE id=?`)
    .run(f.starts_at, f.location, f.team_size, f.team_a_name, f.team_b_name, f.notes, f.status, f.score_a, f.score_b, ended_at, ex.id);
  if (f.status === 'played') { try { announceMilestones(); } catch (e) { console.error(e); } }
  send(res, 200, { ok: true });
});

route('DELETE', '/api/matches/:id', (req, res, { user, params }) => {
  requireAdmin(user);
  const photo = db.prepare('SELECT photo FROM matches WHERE id=?').get(Number(params.id))?.photo;
  db.prepare('DELETE FROM matches WHERE id=?').run(Number(params.id));
  if (photo) fs.rm(path.join(PHOTO_DIR, photo), () => {});
  db.prepare('DELETE FROM news WHERE ukey IN (?,?)').run(`photo:${Number(params.id)}`, `video:${Number(params.id)}`);
  send(res, 200, { ok: true });
});

route('POST', '/api/matches/:id/attendance', (req, res, { user, body, params }) => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(params.id);
  if (!m) throw new HttpError(404, 'Match not found');
  let pid = user.id;
  if (body.player_id != null && Number(body.player_id) !== user.id) { requireAdmin(user); pid = Number(body.player_id); }
  if (m.status !== 'upcoming' && !user.is_admin) bad('This match is closed');
  const spec = !!db.prepare('SELECT is_spectator FROM players WHERE id=?').get(pid)?.is_spectator;
  if (spec && ['in', 'out'].includes(body.status)) bad("Spectators don't sign up to play — ask an admin to make you a player");
  if (body.status === 'watch' && db.prepare('SELECT is_guest FROM players WHERE id=?').get(pid)?.is_guest) bad("Guests can't sign up to watch");
  const status = body.status;
  if (!(status === null || ['none', 'in', 'out', 'watch'].includes(status))) bad('Status must be in or out');
  // Dropping out less than 24h before kick-off is remembered (for the "Late dropper" badge). Re-joining clears it.
  const prev = db.prepare('SELECT status FROM attendance WHERE match_id=? AND player_id=?').get(m.id, pid);
  const untilKo = Date.parse(m.starts_at) - Date.now();
  if (prev?.status === 'in' && status !== 'in' && untilKo < 24 * 3600e3 && untilKo > -3 * 3600e3 && pid === user.id)
    db.prepare('INSERT OR IGNORE INTO late_drops(match_id, player_id) VALUES(?,?)').run(m.id, pid);
  if (status === 'in') db.prepare('DELETE FROM late_drops WHERE match_id=? AND player_id=?').run(m.id, pid);
  if (status === null || status === 'none') {
    db.prepare('DELETE FROM attendance WHERE match_id=? AND player_id=?').run(m.id, pid);
  } else if (['in', 'out', 'watch'].includes(status)) {
    const ex = db.prepare('SELECT status FROM attendance WHERE match_id=? AND player_id=?').get(m.id, pid);
    if (!ex || ex.status !== status) {
      db.prepare(`INSERT INTO attendance(match_id,player_id,status,updated_at) VALUES(?,?,?,strftime('%Y-%m-%d %H:%M:%f','now'))
        ON CONFLICT(match_id,player_id) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at`).run(m.id, pid, status);
    }
  } else bad('Status must be in or out');
  if (status !== 'in') {
    db.prepare('DELETE FROM lineups WHERE match_id=? AND player_id=?').run(m.id, pid);
    db.prepare('UPDATE attendance SET role=NULL WHERE match_id=? AND player_id=?').run(m.id, pid);
  }
  send(res, 200, { match: matchDetail(m.id, user) });
});

route('PUT', '/api/matches/:id/lineup', (req, res, { user, body, params }) => {
  requireAdmin(user);
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(params.id);
  if (!m) throw new HttpError(404, 'Match not found');
  const entries = Array.isArray(body.lineup) ? body.lineup : bad('lineup must be a list');
  const seen = new Set(); const slots = new Set();
  // who may be placed: anyone IN for this match (guests too), or any active squad player (admins fix line-ups afterwards)
  const allowed = new Set(db.prepare(`SELECT p.id FROM players p LEFT JOIN attendance a ON a.player_id=p.id AND a.match_id=?
    WHERE a.status='in' OR (p.active=1 AND p.is_guest=0 AND p.is_spectator=0)`).all(m.id).map((r) => r.id));
  for (const e of entries) {
    if (!e || typeof e !== 'object') bad('Bad line-up');
    if (!['A', 'B'].includes(e.team)) bad('Bad team');
    const slot = int(e.slot, 'slot', 0, 199);
    const pid = Number(e.player_id);
    if (!Number.isInteger(pid) || !allowed.has(pid)) bad('Unknown player in the line-up');
    if (seen.has(pid)) bad('Player listed twice');
    if (slots.has(e.team + slot)) bad('Two players in one slot');
    seen.add(pid); slots.add(e.team + slot);
  }
  // players who saw their team and then got moved: flip their guess so "my team wins 4-2" still means that
  const before = m.lineup_published && !predLocked(m)
    ? Object.fromEntries(db.prepare('SELECT player_id, team FROM lineups WHERE match_id=?').all(m.id).map((l) => [l.player_id, l.team])) : {};
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM lineups WHERE match_id=?').run(m.id);
    const ins = db.prepare('INSERT INTO lineups(match_id,player_id,team,slot) VALUES(?,?,?,?)');
    const flip = db.prepare('UPDATE predictions SET a=b, b=a, flipped=1-flipped WHERE match_id=? AND player_id=?');
    for (const e of entries) {
      ins.run(m.id, Number(e.player_id), e.team, Number(e.slot));
      const was = before[Number(e.player_id)];
      if (body.publish && was && was !== e.team) flip.run(m.id, Number(e.player_id));
    }
    db.prepare('UPDATE matches SET formation_a=?, formation_b=?, lineup_published=? WHERE id=?')
      .run(String(body.formation_a || ''), String(body.formation_b || ''), body.publish ? 1 : 0, m.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  // v33: the expected result is fixed when the teams are published (before kick-off), so later edits don't rewrite history
  if (body.publish && m.status === 'upcoming' && !m.kicked_off_at) db.prepare('UPDATE matches SET expected_a=? WHERE id=?').run(expectedA(m.id), m.id);
  if (m.status === 'played') reapplyAbility(m.id);
  send(res, 200, { match: matchDetail(m.id, user) });
});

// ---------- routes: paid checkbox ----------
route('POST', '/api/matches/:id/paid', (req, res, { user, body, params }) => {
  requireAdmin(user);
  const r = db.prepare('UPDATE attendance SET paid=? WHERE match_id=? AND player_id=?').run(body.paid ? 1 : 0, Number(params.id), Number(body.player_id));
  if (!r.changes) bad('That player has not signed up for this match');
  send(res, 200, { match: matchDetail(Number(params.id), user) });
});

// In goal or outfield for this match only. Keepers choose for themselves; admins can set it for anyone
// (e.g. an outfield player volunteering in goal).
route('POST', '/api/matches/:id/role', (req, res, { user, body, params }) => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(Number(params.id));
  if (!m) throw new HttpError(404, 'Match not found');
  const pid = body.player_id != null ? Number(body.player_id) : user.id;
  const p = db.prepare('SELECT * FROM players WHERE id=?').get(pid);
  if (!p) throw new HttpError(404, 'Player not found');
  if (!user.is_admin) {
    if (pid !== user.id) throw new HttpError(403, 'Admins only');
    if (p.position !== 'GK') bad('Only goalkeepers can choose this — ask an admin');
    if (m.status !== 'upcoming') bad('This match is closed');
  }
  if (!['gk', 'out', null].includes(body.role ?? null)) bad('Role must be gk or out');
  const role = (body.role ?? null) === (p.position === 'GK' ? 'gk' : 'out') ? null : body.role ?? null; // same as usual = no override
  const r = db.prepare(`UPDATE attendance SET role=? WHERE match_id=? AND player_id=? AND status='in'`).run(role, m.id, pid);
  if (!r.changes) bad('Only players who are IN can choose this');
  send(res, 200, { match: matchDetail(m.id, user) });
});

// ---------- routes: live goals (any logged-in player) ----------
const syncScore = (matchId) => {
  const c = db.prepare(`SELECT SUM(team='A') AS a, SUM(team='B') AS b, COUNT(*) AS n FROM goals WHERE match_id=?`).get(matchId);
  db.prepare('UPDATE matches SET score_a=?, score_b=? WHERE id=?').run(c.a || 0, c.b || 0, matchId);
};
const LIVE_OPENS_MIN = 30; // live scoring / kick-off only from 30 min before the scheduled start
const liveOpen = (m) => m.status !== 'upcoming' || Date.now() >= Date.parse(m.starts_at) - LIVE_OPENS_MIN * 60e3;
const liveMatch = (id, user) => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(id);
  if (!m) throw new HttpError(404, 'Match not found');
  if (m.status === 'cancelled') bad('This match was cancelled');
  if (user && !liveOpen(m)) {
    const t = new Date(Date.parse(m.starts_at) - LIVE_OPENS_MIN * 60e3);
    bad(`Live score opens ${LIVE_OPENS_MIN} min before kick-off (${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')})`);
  }
  return m;
};
// Goals: anyone while the match is live (upcoming + live open); once it's played only admins (PIN) may change them.
const canEditGoals = (m, user) => (m.status === 'played' ? !!user.is_admin : m.status === 'upcoming' && liveOpen(m));
const goalMatch = (id, user) => {
  const m = liveMatch(id, user);
  if (m.status === 'played' && !user.is_admin) throw new HttpError(403, 'Only an admin can change the goals of a finished match');
  return m;
};
// ONE minute rule (same as the frontend's matchMinute): 0:00–0:59 after kick-off is minute 1.
// The match length is the minute of the final whistle, so no goal can show a minute beyond it.
const matchMinute = (ms) => Math.max(1, Math.floor(ms / 60e3) + 1);
// match length = minutes rounded up (63:00 -> 63); same as the frontend's matchLength
const maxMinute = (m) => (m.ended_at && m.kicked_off_at ? Math.max(1, Math.ceil((Date.parse(m.ended_at) - Date.parse(m.kicked_off_at)) / 60e3)) : null);
const goalMinute = (m, at) => (m.kicked_off_at ? Math.min(maxMinute(m) || 200, 200, matchMinute(Date.parse(at) - Date.parse(m.kicked_off_at))) : null);
const minuteTime = (m, v) => {
  const minute = int(v, 'Minute', 1, 200);
  if (!m.kicked_off_at) bad(m.status === 'played' ? 'Set the kick-off time first' : 'Press Kick off first');
  const max = maxMinute(m);
  if (max && minute > max) bad(`Max ${max}' — the match ended then`);
  const t = Date.parse(m.kicked_off_at) + (minute - 1) * 60e3 + 30e3; // middle of that minute
  return m.ended_at ? Math.min(t, Date.parse(m.ended_at)) : t;         // last minute: not after the final whistle
};
// a goal time must be inside the match (after kick-off, not after full time, not in the future)
const checkGoalTime = (m, t) => {
  if (m.kicked_off_at && t < Date.parse(m.kicked_off_at)) bad('That is before kick-off');
  if (m.ended_at && t > Date.parse(m.ended_at)) bad(`That is after full time (the match lasted ${maxMinute(m) ?? '?'} min)`);
  if (t > Date.now() + 60e3) bad('That minute hasn\'t been played yet');
};
// two goals never share a timestamp, so the order (created_at, id) stays stable
const freeGoalTime = (mid, t, exceptId = 0) => {
  const taken = db.prepare('SELECT 1 FROM goals WHERE match_id=? AND created_at=? AND id<>?');
  while (taken.get(mid, new Date(t).toISOString(), exceptId)) t++;
  return new Date(t).toISOString();
};

// Self-heal: an upcoming match whose clock was started more than 30 min before its scheduled time was started by mistake.
// Only reset when no goals were recorded; otherwise leave it alone (an admin can fix it) and just warn.
{
  const early = db.prepare(`SELECT * FROM matches WHERE status='upcoming' AND (clock_started=1 OR kicked_off_at IS NOT NULL)`).all()
    .filter((m) => Date.parse(m.kicked_off_at || 0) < Date.parse(m.starts_at) - LIVE_OPENS_MIN * 60e3);
  for (const m of early) {
    const goals = db.prepare('SELECT COUNT(*) AS n FROM goals WHERE match_id=?').get(m.id).n;
    if (goals) { console.log(`[warn] Match ${m.id} (${m.starts_at}) kicked off early (${m.kicked_off_at}) and has ${goals} goal(s) — left as it is`); continue; }
    db.prepare('UPDATE matches SET clock_started=0, kicked_off_at=NULL, score_a=NULL, score_b=NULL WHERE id=?').run(m.id);
    console.log(`[fix] Match ${m.id} (${m.starts_at}) was started early by mistake — kick-off reset`);
  }
}

// Kick off = the official start of the clock (keepers' clean minutes count from here).
// body: {} = now, { minutes_ago: n } or { at: ISO } when someone forgot to press it.
route('POST', '/api/matches/:id/kickoff', (req, res, { user, body, params }) => {
  const m = liveMatch(Number(params.id), user);
  if (!m.lineup_published) bad('Teams are not published yet');
  if (m.status === 'played' && !user.is_admin) bad('Only an admin can change the kick-off of a finished match');
  if (m.clock_started && !user.is_admin && !body.fix) bad('The clock is already running');
  let t = Date.now();
  if (body.minutes_ago != null) t -= int(body.minutes_ago, 'Minutes', 0, 180) * 60e3;
  else if (body.at) { t = Date.parse(body.at); if (!Number.isFinite(t)) bad('Bad time'); }
  if (t > Date.now() + 60e3) bad('Kick-off can\'t be in the future');
  const earliest = Date.parse(m.starts_at) - LIVE_OPENS_MIN * 60e3;
  if (t < earliest) bad(`Kick-off can't be more than ${LIVE_OPENS_MIN} min before the scheduled start (earliest ${String(new Date(earliest).getHours()).padStart(2, '0')}:${String(new Date(earliest).getMinutes()).padStart(2, '0')})`);
  const first = db.prepare('SELECT MIN(created_at) AS t FROM goals WHERE match_id=?').get(m.id).t;
  if (first && t > Date.parse(first)) bad('Kick-off must be before the first goal — pick an earlier time');
  if (m.ended_at && t > Date.parse(m.ended_at)) bad('Kick-off must be before full time');
  db.prepare('UPDATE matches SET kicked_off_at=?, clock_started=1 WHERE id=?').run(new Date(t).toISOString(), m.id);
  if (m.score_a == null) db.prepare('UPDATE matches SET score_a=0, score_b=0 WHERE id=?').run(m.id);
  if (m.status === 'played') refreshMilestones(m.id);
  send(res, 200, { match: matchDetail(m.id, user) });
});

const lineupTeams = (mid) => Object.fromEntries(db.prepare('SELECT player_id, team FROM lineups WHERE match_id=?').all(mid).map((l) => [l.player_id, l.team]));
const optId = (v) => (v == null || v === '' ? null : Number(v));
// body: { scorer_id, assist_id?, own_goal?, minute? | minutes_ago? } — without a time the goal is "now"
// (on a finished match: just before full time)
route('POST', '/api/matches/:id/goals', (req, res, { user, body, params }) => {
  const m = goalMatch(Number(params.id), user);
  const lineup = lineupTeams(m.id);
  const scorer = Number(body.scorer_id);
  const sTeam = lineup[scorer];
  if (!sTeam) bad('Scorer is not in the line-up');
  const own = !!body.own_goal;
  const team = own ? (sTeam === 'A' ? 'B' : 'A') : sTeam;
  let assist = optId(body.assist_id);
  if (own) assist = null;
  if (assist != null && (lineup[assist] !== sTeam || assist === scorer)) bad('Assist must be a team-mate');
  const timed = (body.minute != null && body.minute !== '') || (body.minutes_ago != null && body.minutes_ago !== '');
  let t = Date.now();
  if (body.minute != null && body.minute !== '') t = minuteTime(m, body.minute);
  else if (body.minutes_ago != null && body.minutes_ago !== '') t -= int(body.minutes_ago, 'Minutes', 0, 180) * 60e3;
  else if (m.status === 'played' && m.ended_at) t = Date.parse(m.ended_at) - 1000;
  if (timed) checkGoalTime(m, t);
  else {
    // the same goal tapped twice (two phones, double tap): within 20 s of this goal's time
    // (now while live; just before full time on a finished match)
    const recent = db.prepare('SELECT id FROM goals WHERE match_id=? AND scorer_id=? AND own_goal=? AND created_at >= ? AND created_at <= ?')
      .get(m.id, scorer, own ? 1 : 0, new Date(t - 20e3).toISOString(), new Date(t + 20e3).toISOString());
    if (recent) throw new HttpError(409, 'Someone just recorded that goal');
  }
  if (!m.kicked_off_at) db.prepare('UPDATE matches SET kicked_off_at=? WHERE id=?').run(new Date(t).toISOString(), m.id);
  db.prepare('INSERT INTO goals(match_id, team, scorer_id, assist_id, own_goal, created_by, created_at) VALUES(?,?,?,?,?,?,?)')
    .run(m.id, team, scorer, assist, own ? 1 : 0, user.id, freeGoalTime(m.id, t));
  syncScore(m.id);
  if (m.status === 'played') refreshMilestones(m.id);
  send(res, 201, { match: matchDetail(m.id, user) });
});

// body: any of { scorer_id, assist_id, own_goal, minute }; the credited team follows the scorer (flipped for an own goal)
route('PUT', '/api/matches/:id/goals/:gid', (req, res, { user, body, params }) => {
  const m = goalMatch(Number(params.id), user);
  const g = db.prepare('SELECT * FROM goals WHERE id=? AND match_id=?').get(Number(params.gid), m.id);
  if (!g) throw new HttpError(404, 'Goal not found');
  const lineup = lineupTeams(m.id);
  const scorer = body.scorer_id !== undefined ? Number(body.scorer_id) : g.scorer_id;
  const own = body.own_goal !== undefined ? !!body.own_goal : !!g.own_goal;
  const sTeam = scorer != null ? lineup[scorer] : null;
  if (!sTeam && (body.scorer_id !== undefined || body.own_goal !== undefined)) bad('Scorer is not in the line-up');
  const team = sTeam ? (own ? (sTeam === 'A' ? 'B' : 'A') : sTeam) : g.team;
  let assist = body.assist_id !== undefined ? optId(body.assist_id) : g.assist_id;
  if (own) assist = null;
  if (assist != null && (!sTeam || lineup[assist] !== sTeam || assist === scorer)) {
    if (body.assist_id !== undefined) bad('Assist must be a team-mate');
    assist = null; // the old assist no longer fits the new scorer
  }
  let at = g.created_at;
  if (body.minute != null && body.minute !== '') {
    const t = minuteTime(m, body.minute);
    checkGoalTime(m, t);
    at = freeGoalTime(m.id, t, g.id);
  }
  db.prepare('UPDATE goals SET scorer_id=?, assist_id=?, own_goal=?, team=?, created_at=? WHERE id=?').run(scorer, assist, own ? 1 : 0, team, at, g.id);
  syncScore(m.id);
  if (m.status === 'played') refreshMilestones(m.id);
  send(res, 200, { match: matchDetail(m.id, user) });
});

route('DELETE', '/api/matches/:id/goals/:gid', (req, res, { user, params }) => {
  const m = goalMatch(Number(params.id), user);
  const r = db.prepare('DELETE FROM goals WHERE id=? AND match_id=?').run(Number(params.gid), m.id);
  if (!r.changes) throw new HttpError(404, 'Goal not found');
  syncScore(m.id);
  if (m.status === 'played') refreshMilestones(m.id);
  send(res, 200, { match: matchDetail(m.id, user) });
});

// Admin: put a finished match back to live (e.g. to fix goals on the live page), then press Full time again.
// Goals, kick-off, votes and ratings are kept.
route('POST', '/api/matches/:id/reopen', (req, res, { user, params }) => {
  requireAdmin(user);
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(Number(params.id));
  if (!m) throw new HttpError(404, 'Match not found');
  if (m.status !== 'played') bad('Only a finished match can be reopened');
  db.prepare(`UPDATE matches SET status='upcoming', ended_at=NULL WHERE id=?`).run(m.id);
  send(res, 200, { match: matchDetail(m.id, user) });
});

route('POST', '/api/matches/:id/reset-live', (req, res, { user, params }) => {
  requireAdmin(user);
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(Number(params.id));
  if (!m) throw new HttpError(404, 'Match not found');
  if (m.status !== 'upcoming') bad('Only a match that hasn\'t finished can be reset');
  db.prepare('DELETE FROM goals WHERE match_id=?').run(m.id);
  db.prepare('UPDATE matches SET clock_started=0, kicked_off_at=NULL, score_a=NULL, score_b=NULL WHERE id=?').run(m.id);
  send(res, 200, { match: matchDetail(m.id, user) });
});

// Full time. body: {} = now, { minutes_ago: n } or { at: ISO } when someone forgot to press it.
// Admins can also move the full-time of a finished match.
const moveGoals = (late, t) => late.forEach((g, i) =>
  db.prepare('UPDATE goals SET created_at=? WHERE id=?').run(new Date(t - (late.length - 1 - i)).toISOString(), g.id));
route('POST', '/api/matches/:id/fulltime', (req, res, { user, body, params }) => {
  const m = liveMatch(Number(params.id));
  let t = Date.now();
  if (body.minutes_ago != null) t -= int(body.minutes_ago, 'Minutes', 0, 180) * 60e3;
  else if (body.at) { t = Date.parse(body.at); if (!Number.isFinite(t)) bad('Bad time'); }
  if (t > Date.now() + 60e3) bad('Full time can\'t be in the future');
  const started = m.kicked_off_at ? Date.parse(m.kicked_off_at) : null;
  if (started && t <= started) bad('Full time must be after kick-off');
  // goals tapped in after the real final whistle (forgotten, entered late): with move_late_goals they're kept
  // and moved to the final whistle, in the same order
  const late = db.prepare('SELECT id FROM goals WHERE match_id=? AND created_at > ? ORDER BY created_at, id').all(m.id, new Date(t).toISOString());
  if (late.length && !body.move_late_goals) bad(`${late.length} goal${late.length > 1 ? 's were' : ' was'} recorded after that time — pick a later time or move ${late.length > 1 ? 'them' : 'it'} to full time`);
  if (m.status === 'played') {
    if (body.minutes_ago == null && !body.at) return send(res, 200, { match: matchDetail(m.id, user) });
    requireAdmin(user);
    moveGoals(late, t);
    db.prepare('UPDATE matches SET ended_at=? WHERE id=?').run(new Date(t).toISOString(), m.id);
    refreshMilestones(m.id);
    return send(res, 200, { match: matchDetail(m.id, user) });
  }
  if (!user.is_admin && (!started || t - started < 30 * 60e3)) throw new HttpError(403, 'Only an admin can end the match this early');
  moveGoals(late, t);
  // score from the goals only when the live page was used (otherwise keep a score an admin typed in)
  if (m.clock_started || db.prepare('SELECT 1 FROM goals WHERE match_id=?').get(m.id)) syncScore(m.id);
  db.prepare(`UPDATE matches SET status='played', ended_at=? WHERE id=?`).run(new Date(t).toISOString(), m.id);
  refreshMilestones(m.id); // also clears stale posts when the match was reopened and changed
  try { announceMotm(); } catch (e) { console.error(e); }
  send(res, 200, { match: matchDetail(m.id, user) });
});

// Match video: admin pastes the YouTube link; a news item tells everyone (one per match, updated if the link changes)
const ytUrl = (s) => {
  let u;
  try { u = new URL(String(s).trim()); } catch { return null; }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (host === 'youtu.be' && u.pathname.length > 1) return u.href;
  if (host === 'youtube.com' && (u.searchParams.get('v') || /^\/(live|shorts|embed)\/[\w-]+/.test(u.pathname))) return u.href;
  return null;
};
route('POST', '/api/matches/:id/video', (req, res, { user, body, params }) => {
  requireAdmin(user);
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(Number(params.id));
  if (!m) throw new HttpError(404, 'Match not found');
  const raw = String(body.url || '').trim();
  const url = raw ? ytUrl(raw) : null;
  if (raw && !url) bad('That doesn\'t look like a YouTube link (youtube.com/watch?v=… or youtu.be/…)');
  db.prepare('UPDATE matches SET video_url=? WHERE id=?').run(url, m.id);
  const ukey = `video:${m.id}`;
  if (!url) db.prepare('DELETE FROM news WHERE ukey=?').run(ukey);
  else if (db.prepare('SELECT id FROM news WHERE ukey=?').get(ukey)) db.prepare('UPDATE news SET body=? WHERE ukey=?').run(url, ukey);
  else {
    const line = m.score_a != null ? scoreLine(m) : `${m.team_a_name} vs ${m.team_b_name}`;
    db.prepare(`INSERT INTO news(kind, title, body, match_id, ukey, created_by) VALUES('video',?,?,?,?,?)`)
      .run(`🎥 MATCH VIDEO: ${line}`, url, m.id, ukey, user.id);
  }
  send(res, 200, { match: matchDetail(m.id, user) });
});

// Team photo: one per match. Any member can add it when there is none; the one who added it or an admin can change/remove it.
// The browser shrinks it to <= 1920 px JPEG before upload (~300-600 KB), stored in DATA_DIR/photos.
const PHOTO_DIR = path.join(DATA_DIR, 'photos');
fs.mkdirSync(PHOTO_DIR, { recursive: true });
route('POST', '/api/matches/:id/photo', (req, res, { user, body, params }) => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(Number(params.id));
  if (!m) throw new HttpError(404, 'Match not found');
  if (m.photo && !user.is_admin && m.photo_by !== user.id) throw new HttpError(403, 'Only an admin or the person who added it can change the photo');
  const old = m.photo;
  if (body.remove) {
    db.prepare('UPDATE matches SET photo=NULL, photo_by=NULL WHERE id=?').run(m.id);
    db.prepare('DELETE FROM news WHERE ukey=?').run(`photo:${m.id}`);
  } else {
    const mt = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.data || ''));
    if (!mt) bad('Send the photo as a JPEG');
    const buf = Buffer.from(mt[1], 'base64');
    if (buf.length < 1000 || buf[0] !== 0xff || buf[1] !== 0xd8) bad('That is not a JPEG photo');
    const name = `${m.id}-${crypto.randomBytes(8).toString('hex')}.jpg`;
    fs.writeFileSync(path.join(PHOTO_DIR, name), buf);
    db.prepare('UPDATE matches SET photo=?, photo_by=? WHERE id=?').run(name, old ? m.photo_by : user.id, m.id);
    const ukey = `photo:${m.id}`;
    if (db.prepare('SELECT id FROM news WHERE ukey=?').get(ukey)) db.prepare('UPDATE news SET body=? WHERE ukey=?').run(name, ukey);
    else {
      const line = m.score_a != null ? scoreLine(m) : `${m.team_a_name} vs ${m.team_b_name}`;
      db.prepare(`INSERT INTO news(kind, title, body, match_id, ukey, created_by) VALUES('photo',?,?,?,?,?)`)
        .run(`📸 TEAM PHOTO: ${line}`, name, m.id, ukey, user.id);
    }
  }
  if (old) fs.rm(path.join(PHOTO_DIR, old), () => {});
  send(res, 200, { match: matchDetail(m.id, user) });
}, { maxBody: 4e6 });
route('GET', '/api/photos/:file', (req, res, { params }) => {
  if (!/^\d+-[0-9a-f]{16}\.jpg$/.test(params.file)) throw new HttpError(404, 'Not found');
  fs.readFile(path.join(PHOTO_DIR, params.file), (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=31536000, immutable' });
    res.end(buf);
  });
});

route('POST', '/api/matches/:id/prediction', (req, res, { user, body, params }) => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(Number(params.id));
  if (!m) throw new HttpError(404, 'Match not found');
  if (predLocked(m)) bad('Predictions are locked — the match has started');
  if (body.clear) db.prepare('DELETE FROM predictions WHERE match_id=? AND player_id=?').run(m.id, user.id);
  else {
    const a = int(body.a, 'Score', 0, 30), b = int(body.b, 'Score', 0, 30);
    db.prepare(`INSERT INTO predictions(match_id, player_id, a, b) VALUES(?,?,?,?)
      ON CONFLICT(match_id, player_id) DO UPDATE SET a=excluded.a, b=excluded.b, flipped=0, created_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(m.id, user.id, a, b);
  }
  send(res, 200, { match: matchDetail(m.id, user) });
});

// v33 picks: body {attack, defence, keeper}; a missing key = unchanged, null/'' = clear, an id = pick
route('POST', '/api/matches/:id/picks', (req, res, { user, body, params }) => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(Number(params.id));
  if (!m) throw new HttpError(404, 'Match not found');
  if (m.status !== 'played') bad('Picks open after full time');
  const info = picksInfo(m, user);
  if (!info) bad('This match uses ratings, not picks');
  if (!info.open) bad('Picks are closed for this match');
  if (!info.can_pick) bad('Only players who played (or watched) can pick');
  const todo = [];
  for (const kind of PICK_KINDS) {
    if (!(kind in body)) continue;
    const v = body[kind];
    if (v == null || v === '') { todo.push([kind, null]); continue; }
    // a player id: a whole number (or its digits as text); arrays, booleans, decimals are refused
    const pid = typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)) ? Number(v) : NaN;
    if (!Number.isInteger(pid)) bad('Unknown player');
    if (pid === user.id) bad("You can't pick yourself");
    if (kind === 'keeper' ? !info.keepers.includes(pid) : !info.outfield.includes(pid))
      bad(kind === 'keeper' ? 'Pick a player who was in goal' : 'Pick an outfield player from this match');
    todo.push([kind, pid]);
  }
  if (!todo.length) bad('Nothing to save');
  for (const [kind, pid] of todo) {
    if (pid == null) db.prepare('DELETE FROM picks WHERE match_id=? AND voter_id=? AND kind=?').run(m.id, user.id, kind);
    else db.prepare(`INSERT INTO picks(match_id, voter_id, kind, player_id) VALUES(?,?,?,?)
      ON CONFLICT(match_id, voter_id, kind) DO UPDATE SET player_id=excluded.player_id, created_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(m.id, user.id, kind, pid);
  }
  send(res, 200, { match: matchDetail(m.id, user) });
});

route('POST', '/api/matches/:id/ratings', (req, res, { user, body, params }) => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(Number(params.id));
  if (!m) throw new HttpError(404, 'Match not found');
  if (m.ended_at && m.ended_at >= PICKS_FROM) bad('Ratings were replaced by picks');
  const info = ratingInfo(m, user);
  if (!info || !info.open) bad('Ratings are closed for this match');
  if (!info.can_rate) bad('Only players who played (or watched) can rate');
  const played = playedIds(m.id);
  const scores = body.scores && typeof body.scores === 'object' ? body.scores : bad('Nothing to save');
  for (const [pidS, sc] of Object.entries(scores)) {
    const pid = Number(pidS);
    if (pid === user.id) bad("You can't rate yourself");
    if (!played.has(pid)) bad('That player did not play');
    if (sc == null || sc === '') db.prepare('DELETE FROM ratings WHERE match_id=? AND rater_id=? AND player_id=?').run(m.id, user.id, pid);
    else db.prepare(`INSERT INTO ratings(match_id, rater_id, player_id, score) VALUES(?,?,?,?)
      ON CONFLICT(match_id, rater_id, player_id) DO UPDATE SET score=excluded.score, created_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(m.id, user.id, pid, int(sc, 'Rating', 1, 10));
  }
  send(res, 200, { match: matchDetail(m.id, user) });
});

// Rating averages per player over closed matches (newest first), used by the table, profiles and ability suggestions
const ratingHistory = () => {
  const out = {};
  for (const m of db.prepare(`SELECT * FROM matches WHERE status='played' ORDER BY starts_at DESC, id DESC`).all()) {
    const c = rateClosesAt(m);
    if (!c || Date.now() < Date.parse(c)) continue;
    for (const r of matchRatings(m.id)) (out[r.player_id] ||= []).push({ match_id: m.id, starts_at: m.starts_at, avg: r.avg, n: r.n });
  }
  return out;
};
const avgOf = (list) => (list.length ? Math.round((list.reduce((x, y) => x + y.avg, 0) / list.length) * 10) / 10 : null);

route('GET', '/api/admin/ability-suggestions', (req, res, { user }) => {
  requireAdmin(user);
  const hist = ratingHistory();
  const out = [];
  for (const p of db.prepare('SELECT * FROM players WHERE active=1 AND is_spectator=0').all()) {
    const recent = (hist[p.id] || []).slice(0, 10);
    if (recent.length < 3) continue;           // need at least 3 rated games
    const avg = avgOf(recent), suggest = Math.max(0, Math.min(10, Math.round(avg)));
    if (Math.abs(suggest - p.rating) >= 1) out.push({ id: p.id, name: p.name, rating: r1(p.rating), avg, games: recent.length, suggest });
  }
  send(res, 200, { suggestions: out.sort((a, b) => Math.abs(b.suggest - b.rating) - Math.abs(a.suggest - a.rating)) });
});

// Personal to-do list for the main page: things waiting for this player
route('GET', '/api/todo', (req, res, { user }) => {
  const items = [];
  // first: the next match and you haven't said IN / OUT / watching yet
  if (!user.is_spectator && !user.is_guest) {
    const d = new Date(), pad = (x) => String(x).padStart(2, '0');
    const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const ups = db.prepare(`SELECT * FROM matches WHERE status='upcoming' ORDER BY starts_at`).all();
    const nm = ups.find((m) => m.starts_at >= today) || ups[ups.length - 1];
    if (nm && !db.prepare('SELECT 1 FROM attendance WHERE match_id=? AND player_id=?').get(nm.id, user.id)) {
      const n = db.prepare(`SELECT COUNT(*) AS n FROM attendance a JOIN players p ON p.id=a.player_id WHERE a.match_id=? AND a.status='in' AND p.active=1`).get(nm.id).n;
      items.push({ type: 'reply', match_id: nm.id, starts_at: nm.starts_at, count_in: n, capacity: nm.team_size * 2 });
    }
  }
  if (!user.email) items.push({ type: 'email' });
  const since = new Date(Date.now() - (RATE_HOURS + 24) * 3600e3).toISOString();
  for (const m of db.prepare(`SELECT * FROM matches WHERE status='played' AND COALESCE(ended_at, starts_at) >= ? ORDER BY starts_at DESC`).all(since)) {
    const label = `${m.team_a_name} ${m.score_a ?? 0}-${m.score_b ?? 0} ${m.team_b_name}`;
    const mo = motmInfo(m, user);
    if (mo && mo.open && mo.can_vote && !mo.my_vote) items.push({ type: 'motm', match_id: m.id, starts_at: m.starts_at, label, closes_at: mo.closes_at });
    const pk = picksInfo(m, user);
    if (pk) {                                   // v33: picks replace ratings for matches ended from PICKS_FROM on
      const done = PICK_KINDS.filter((k) => pk.mine[k] != null).length;
      const need = (pk.outfield.some((id) => id !== user.id) ? 2 : 0) + (pk.keepers.some((id) => id !== user.id) ? 1 : 0);
      if (pk.open && pk.can_pick && done < Math.min(3, need)) items.push({ type: 'picks', match_id: m.id, label, starts_at: m.starts_at, closes_at: pk.closes_at, done });
      continue;
    }
    const r = ratingInfo(m, user);
    if (r && r.open && r.can_rate) {
      const done = Object.keys(r.mine).length;
      if (done < r.to_rate) items.push({ type: 'rate', match_id: m.id, starts_at: m.starts_at, label, closes_at: r.closes_at, done, total: r.to_rate });
    }
  }
  closeDuePolls();
  const poll = db.prepare(`SELECT * FROM polls WHERE status='open' ORDER BY id DESC LIMIT 1`).get();
  if (poll && !db.prepare('SELECT 1 FROM poll_votes WHERE poll_id=? AND player_id=?').get(poll.id, user.id)) {
    const n = db.prepare('SELECT COUNT(*) AS n FROM poll_votes WHERE poll_id=?').get(poll.id).n;
    items.push({ type: 'poll', poll_id: poll.id, title: poll.title, closes_at: poll.closes_at, count: n });
  }
  for (const m of db.prepare(`SELECT * FROM matches WHERE status='upcoming' ORDER BY starts_at LIMIT 2`).all()) {
    const p = predInfo(m, user);
    if (p && !p.locked && !p.mine) items.push({ type: 'predict', match_id: m.id, starts_at: m.starts_at, closes_at: new Date(Date.parse(m.starts_at)).toISOString(), count: p.count });
  }
  send(res, 200, { items });
});

route('POST', '/api/matches/:id/motm', (req, res, { user, body, params }) => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(Number(params.id));
  if (!m) throw new HttpError(404, 'Match not found');
  const info = motmInfo(m, user);
  if (!info || !info.open) bad('Voting is closed');
  if (!info.can_vote) bad('Only players who played (or watched) can vote');
  const pid = Number(body.player_id);
  if (pid === user.id) bad("You can't vote for yourself");
  if (!playedIds(m.id).has(pid)) bad('That player did not play');
  db.prepare(`INSERT INTO motm_votes(match_id, voter_id, player_id) VALUES(?,?,?)
    ON CONFLICT(match_id, voter_id) DO UPDATE SET player_id=excluded.player_id`).run(m.id, user.id, pid);
  send(res, 200, { match: matchDetail(m.id, user) });
});

// ---------- routes: guests (one-off players, no login) ----------
const guestPhone = () => 'guest:' + [...crypto.randomBytes(12)].map((b) => String.fromCharCode(97 + (b % 26))).join('');
route('GET', '/api/guests', (req, res) => {
  const rows = db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM attendance a WHERE a.player_id=p.id) AS games FROM players p
    WHERE p.is_guest=1 AND p.active=1 ORDER BY p.name COLLATE NOCASE`).all();
  send(res, 200, { guests: rows.map((g) => ({ ...pubPlayer(g, false), games: g.games })) });
});
route('POST', '/api/matches/:id/guests', (req, res, { user, body, params }) => {
  if (user.is_spectator && !user.is_admin) bad('Only players can bring guests');
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(Number(params.id));
  if (!m) throw new HttpError(404, 'Match not found');
  if (m.status !== 'upcoming' && !user.is_admin) bad('This match is closed');
  let gid = body.guest_id != null ? Number(body.guest_id) : null;
  if (gid) {
    const g = db.prepare('SELECT * FROM players WHERE id=? AND is_guest=1').get(gid);
    if (!g) bad('Guest not found');
  } else {
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) bad('Give the guest a name');
    const position = POSITIONS.includes(String(body.position || '').toUpperCase()) ? String(body.position).toUpperCase() : 'MID';
    const rating = body.rating != null && body.rating !== '' ? int(body.rating, 'Ability', 0, 10) : 5;
    const existing = db.prepare('SELECT id FROM players WHERE is_guest=1 AND name=? COLLATE NOCASE').get(name);
    gid = existing ? existing.id : Number(db.prepare('INSERT INTO players(name, phone, position, rating, is_guest) VALUES(?,?,?,?,1)')
      .run(name, guestPhone(), position, rating).lastInsertRowid);
    if (existing) db.prepare('UPDATE players SET active=1 WHERE id=?').run(gid);
  }
  if (db.prepare('SELECT 1 FROM attendance WHERE match_id=? AND player_id=?').get(m.id, gid)) bad('That guest is already on the list');
  db.prepare(`INSERT INTO attendance(match_id, player_id, status, invited_by, updated_at) VALUES(?,?,'in',?,strftime('%Y-%m-%d %H:%M:%f','now'))`)
    .run(m.id, gid, user.id);
  send(res, 201, { match: matchDetail(m.id, user) });
});
route('DELETE', '/api/matches/:id/guests/:pid', (req, res, { user, params }) => {
  const a = db.prepare(`SELECT a.* FROM attendance a JOIN players p ON p.id=a.player_id WHERE a.match_id=? AND a.player_id=? AND p.is_guest=1`)
    .get(Number(params.id), Number(params.pid));
  if (!a) throw new HttpError(404, 'Guest not on this match');
  if (!user.is_admin && a.invited_by !== user.id) throw new HttpError(403, 'Only the player who invited them or an admin can remove a guest');
  db.prepare('DELETE FROM attendance WHERE match_id=? AND player_id=?').run(a.match_id, a.player_id);
  db.prepare('DELETE FROM lineups WHERE match_id=? AND player_id=?').run(a.match_id, a.player_id);
  send(res, 200, { match: matchDetail(a.match_id, user) });
});

// ---------- routes: player profile ----------
route('GET', '/api/players/:id/profile', (req, res, { user, params }) => {
  const p = db.prepare('SELECT * FROM players WHERE id=?').get(Number(params.id));
  if (!p) throw new HttpError(404, 'Player not found');
  const games = db.prepare(`SELECT m.*, l.team, l.slot
    FROM lineups l JOIN matches m ON m.id=l.match_id
    WHERE l.player_id=? AND m.status='played' AND m.score_a IS NOT NULL AND m.score_b IS NOT NULL
    ORDER BY m.starts_at DESC`).all(p.id);
  const goalsBy = Object.fromEntries(db.prepare(`SELECT match_id, COUNT(*) AS n FROM goals WHERE scorer_id=? AND own_goal=0 GROUP BY match_id`).all(p.id).map((r) => [r.match_id, r.n]));
  const assistsBy = Object.fromEntries(db.prepare(`SELECT match_id, COUNT(*) AS n FROM goals WHERE assist_id=? GROUP BY match_id`).all(p.id).map((r) => [r.match_id, r.n]));
  const ogBy = Object.fromEntries(db.prepare(`SELECT match_id, COUNT(*) AS n FROM goals WHERE scorer_id=? AND own_goal=1 GROUP BY match_id`).all(p.id).map((r) => [r.match_id, r.n]));
  const R = pointRules();
  const list = games.map((g) => {
    const mp = matchPoints(g, R)[p.id] || { pts: 0 };
    const mine = g.team === 'A' ? g.score_a : g.score_b, theirs = g.team === 'A' ? g.score_b : g.score_a;
    const c = voteClosesAt(g);
    const motm = c && new Date() >= new Date(c) && motmWinners(g.id).includes(p.id);
    return { match_id: g.id, starts_at: g.starts_at, team: g.team, team_name: g.team === 'A' ? g.team_a_name : g.team_b_name,
      opp_name: g.team === 'A' ? g.team_b_name : g.team_a_name, for: mine, against: theirs,
      result: mine > theirs ? 'W' : mine < theirs ? 'L' : 'D', sub: g.slot >= 100,
      goals: goalsBy[g.id] || 0, assists: assistsBy[g.id] || 0, own_goals: ogBy[g.id] || 0, motm, pts: mp.pts, gk: !!mp.gk, blocks: mp.blocks || 0, def: !!mp.def, def_pts: mp.def_pts || 0 };
  });
  const sum = (k) => list.reduce((a, g) => a + (typeof g[k] === 'boolean' ? (g[k] ? 1 : 0) : g[k]), 0);
  const count = (r) => list.filter((g) => g.result === r).length;
  // most common team-mate and win rate together
  const mates = {};
  for (const g of games) {
    for (const t of db.prepare('SELECT player_id FROM lineups WHERE match_id=? AND team=? AND player_id<>?').all(g.id, g.team, p.id)) {
      const x = mates[t.player_id] || (mates[t.player_id] = { games: 0, wins: 0 });
      x.games++; const mine = g.team === 'A' ? g.score_a : g.score_b, theirs = g.team === 'A' ? g.score_b : g.score_a;
      if (mine > theirs) x.wins++;
    }
  }
  const best = Object.entries(mates).filter(([, x]) => x.games >= 3).map(([id, x]) => ({ id: Number(id), ...x, pct: Math.round(x.wins / x.games * 100) }))
    .sort((a, b) => b.pct - a.pct || b.games - a.games)[0] || null;
  const signups = db.prepare(`SELECT SUM(a.status='in') AS ins, SUM(a.status='out') AS outs FROM attendance a JOIN matches m ON m.id=a.match_id
    WHERE a.player_id=? AND m.status<>'cancelled'`).get(p.id);
  const hist = buildHistory();
  const badges = p.is_guest || p.is_spectator ? [] : playerBadges(p.id, hist);
  const rel = relations(p.id, hist);
  const ability_history = db.prepare(`SELECT old_val, new_val, body, created_at FROM news WHERE kind='ability' AND player_id=? ORDER BY id DESC LIMIT 10`).all(p.id);
  const myRatings = ratingHistory()[p.id] || [];
  send(res, 200, { ability_history, ability: abilityWhy(p.id), badges, ...rel, ratings: { avg: avgOf(myRatings), games: myRatings.length, last: myRatings.slice(0, 10) }, player: pubPlayer(p, false), totals: {
    def_pts: r2(list.reduce((x, g) => x + g.def_pts, 0)), def_games: list.filter((g) => g.def).length,
    played: list.length, won: count('W'), drawn: count('D'), lost: count('L'), goals: sum('goals'), assists: sum('assists'),
    motm: sum('motm'), own_goals: sum('own_goals'), win_pct: list.length ? Math.round(count('W') / list.length * 100) : 0,
    signed_in: signups.ins || 0, signed_out: signups.outs || 0,
    points: r2(list.reduce((x, g) => x + g.pts, 0)), ppg: list.length ? r2(list.reduce((x, g) => x + g.pts, 0) / list.length) : 0,
  }, games: list.slice(0, 30), best_mate: best });
});

// ---------- routes: backup ----------
route('GET', '/api/backup', (req, res, { user }) => {
  requireAdmin(user);
  const tmp = path.join(DATA_DIR, `backup-${process.pid}-${Date.now()}.db`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const buf = fs.readFileSync(tmp);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length,
      'Content-Disposition': `attachment; filename="fudbal-backup-${stamp}.db"`, 'Cache-Control': 'no-store' });
    res.end(buf);
  } finally { fs.rmSync(tmp, { force: true }); }
});

// ---------- points system ----------
const POINT_DEFAULTS = {
  win: 2, draw: 1, loss: 0, goal: 0.5, assist: 0.25, own_goal: -0.25, motm: 1,
  gk_clean_block: 0.25, gk_block_minutes: 5, gk_conceded: -0.25, match_minutes: 60,
  def_block: 0.125, def_conceded: -0.125, // v33: defenders (DEF that night, not in goal), same blocks as keepers
};
const POINT_LIMITS = { gk_block_minutes: [1, 30], match_minutes: [10, 180] };
const pointRules = () => {
  let saved = {};
  try { saved = JSON.parse(getSetting('point_rules') || '{}'); } catch {}
  return { ...POINT_DEFAULTS, ...saved };
};
const r2 = (x) => Math.round(x * 100) / 100;

// match length used for keeper / defender blocks and goals-per-hour: kick-off → full time (sane), else the rule's minutes
const matchSpan = (m, R = pointRules()) => {
  const start = Date.parse(m.kicked_off_at);
  const endRaw = m.ended_at ? Date.parse(m.ended_at) : NaN;
  return { start, end: endRaw > start && endRaw - start <= 150 * 60e3 ? endRaw : start + R.match_minutes * 60e3 };
};
// full clean blocks of gk_block_minutes between the goals against (times = when they were tapped / given)
const cleanBlocks = (m, against, R) => {
  const { start, end } = matchSpan(m, R);
  const block = R.gk_block_minutes * 60e3;
  let prev = start, blocks = 0;
  for (const t of against.map((g) => Date.parse(g.created_at)).sort((x, y) => x - y)) {
    const tt = Math.min(Math.max(t, start), end);
    blocks += Math.floor((tt - prev) / block); prev = tt;
  }
  return blocks + Math.floor((end - prev) / block);
};
// Points every player earned in one played match: { pid: { pts, gk, blocks, conceded, gk_pts, def, def_pts } }
const matchPoints =(m, R = pointRules()) => {
  const out = {};
  if (m.status !== 'played' || m.score_a == null || m.score_b == null) return out;
  const lineup = db.prepare(`SELECT l.player_id, l.team, l.slot, a.role, p.position FROM lineups l JOIN players p ON p.id=l.player_id
    LEFT JOIN attendance a ON a.match_id=l.match_id AND a.player_id=l.player_id WHERE l.match_id=?`).all(m.id);
  const goals = db.prepare('SELECT team, scorer_id, assist_id, own_goal, created_at FROM goals WHERE match_id=?').all(m.id);
  const closes = voteClosesAt(m);
  const motm = closes && new Date() >= new Date(closes) ? motmWinners(m.id) : [];
  const timed = !!(m.clock_started && m.kicked_off_at);
  for (const l of lineup) {
    const f = l.team === 'A' ? m.score_a : m.score_b, a = l.team === 'A' ? m.score_b : m.score_a;
    let pts = f > a ? R.win : f < a ? R.loss : R.draw;
    for (const g of goals) {
      if (g.scorer_id === l.player_id) pts += g.own_goal ? R.own_goal : R.goal;
      if (g.assist_id === l.player_id) pts += R.assist;
    }
    if (motm.includes(l.player_id)) pts += R.motm;
    const row = { pts, gk: false, blocks: 0, conceded: 0, timed: false, live_goals: true, gk_pts: 0, def: false, def_pts: 0 };
    const against = goals.filter((g) => g.team !== l.team);
    if (l.slot === 0) {
      // goalkeeper: penalty per goal conceded, bonus for every full clean block of minutes.
      // Only counted when the clock was used and goals were recorded live, and never below 0:
      // being in goal can't cost a keeper points compared with his team-mates.
      row.gk = true; row.conceded = a;
      row.timed = timed;
      row.live_goals = against.length === a;
      if (row.timed && against.length === a) {          // only when ▶ Kick off was used and goals were recorded live
        const blocks = cleanBlocks(m, against, R);
        row.blocks = blocks;
        row.gk_pts = r2(Math.max(0, blocks * R.gk_clean_block + a * R.gk_conceded));
        pts += row.gk_pts;
      }
    } else if (l.position === 'DEF' && l.role !== 'gk') {
      // v33 defence points: a DEF that night (not in goal) gets the keeper formula at its own (half) rates, same live-goals rule
      row.def = true; row.conceded = a; row.timed = timed; row.live_goals = against.length === a;
      if (timed && against.length === a) {
        const blocks = cleanBlocks(m, against, R);
        row.blocks = blocks;
        row.def_pts = r2(Math.max(0, blocks * R.def_block + a * R.def_conceded));
        pts += row.def_pts;
      }
    }
    row.pts = r2(pts);
    out[l.player_id] = row;
  }
  return out;
};

route('GET', '/api/settings/points', (req, res) => send(res, 200, { rules: pointRules(), defaults: POINT_DEFAULTS }));
route('PUT', '/api/settings/points', (req, res, { user, body }) => {
  requireAdmin(user);
  const rules = {};
  for (const k of Object.keys(POINT_DEFAULTS)) {
    const v = body[k] === '' || body[k] == null ? POINT_DEFAULTS[k] : Number(body[k]);
    const [lo, hi] = POINT_LIMITS[k] || [-10, 10];
    if (!Number.isFinite(v) || v < lo || v > hi) bad(`${k.replace(/_/g, ' ')} must be between ${lo} and ${hi}`);
    rules[k] = POINT_LIMITS[k] ? Math.round(v) : Math.round(v * 1000) / 1000; // 3 decimals: defender rules are 0.125
  }
  setSetting('point_rules', JSON.stringify(rules));
  send(res, 200, { rules });
});

// ---------- ability engine ----------
// v33 (ABILITY_SPEC.md §3): after each played match ability (players.rating, a real number) moves by
//   delta = K × weighted average of three terms in −1..+1: picks (best attacker/defender/keeper share), result vs the
//   expected result (Elo-style, from the strength totals at publish) and stats by position that night.
// A term that can't be computed is skipped and its weight shared by the others. Only with settings.ability_auto='1',
// for players with 3+ played matches who aren't locked. Every move is logged in ability_log (raw delta + the before/after
// actually applied). A player's number is always rebuilt as ability_base + the logged deltas in match order (rebuildAbility),
// so undoing a match never drifts at the 0/10 clamp.
const ABILITY_DEFAULTS = { pick: 0.5, result: 0.3, stat: 0.2, k: 0.25 };
const ABL_MIN_GAMES = 3, ABL_GROUP_MATCHES = 10, ABL_MIN_VOTERS = 4, ABL_ELO_SCALE = 12;
const abilityAuto = () => getSetting('ability_auto') === '1';
const abilityWeights = () => {
  let saved = {};
  try { saved = JSON.parse(getSetting('ability_weights') || '{}'); } catch {}
  return { ...ABILITY_DEFAULTS, ...saved };
};
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const playedMatchList = () => db.prepare(`SELECT * FROM matches WHERE status='played' AND score_a IS NOT NULL AND score_b IS NOT NULL ORDER BY starts_at, id`).all();
const pickWindowClosed = (m) => m.status === 'played' && Date.now() >= Date.parse(rateClosesAt(m));

// team A's chance before kick-off from the line-up strength totals (strength = ability; rmap = simulated abilities)
const expectedA = (mid, rmap = null) => {
  const s = { A: 0, B: 0 };
  for (const l of db.prepare('SELECT l.player_id, l.team, p.rating FROM lineups l JOIN players p ON p.id=l.player_id WHERE l.match_id=?').all(mid))
    if (s[l.team] != null) s[l.team] += rmap && rmap[l.player_id] != null ? rmap[l.player_id] : l.rating;
  return r4(1 / (1 + 10 ** ((s.B - s.A) / ABL_ELO_SCALE)));
};

// line-up with the position that night: in goal (slot 0 or role gk) = GK; a keeper playing outfield counts as MID
const ablLineup = (mid) => db.prepare(`SELECT l.player_id, l.team, l.slot, a.role, p.position, p.is_guest, p.ability_locked FROM lineups l
  JOIN players p ON p.id=l.player_id LEFT JOIN attendance a ON a.match_id=l.match_id AND a.player_id=l.player_id WHERE l.match_id=?`).all(mid)
  .map((l) => ({ ...l, pos: l.slot === 0 || l.role === 'gk' ? 'GK' : l.position === 'GK' ? 'MID' : l.position }));

// per-match facts the stats term needs (cached per run in ctx.facts)
const abilityFacts = (ctx, m) => {
  if (ctx.facts.has(m.id)) return ctx.facts.get(m.id);
  const goals = db.prepare('SELECT team, scorer_id, assist_id, own_goal FROM goals WHERE match_id=?').all(m.id);
  const live = goals.filter((g) => g.team === 'A').length === m.score_a && goals.filter((g) => g.team === 'B').length === m.score_b;
  const timed = !!(m.clock_started && m.kicked_off_at);
  let hours = null;
  if (timed) { const { start, end } = matchSpan(m, ctx.R); hours = (end - start) / 3600e3; }
  const players = ablLineup(m.id).map((l) => ({ ...l,
    x: goals.filter((g) => g.scorer_id === l.player_id && !g.own_goal).length + 0.5 * goals.filter((g) => g.assist_id === l.player_id).length
      - goals.filter((g) => g.scorer_id === l.player_id && g.own_goal).length,
    ga: l.team === 'A' ? m.score_b : m.score_a }));
  const f = { m, live, timed, players, gaRate: timed && live && hours > 0 ? { A: m.score_b / hours, B: m.score_a / hours } : null };
  ctx.facts.set(m.id, f);
  return f;
};
// group averages over the last ABL_GROUP_MATCHES played matches up to and including m
const abilityGroup = (ctx, m) => {
  const i = ctx.played.findIndex((x) => x.id === m.id);
  const list = ctx.played.slice(Math.max(0, i - ABL_GROUP_MATCHES + 1), i + 1).map((x) => abilityFacts(ctx, x));
  const xs = { FWD: [], MID: [] }, gas = [];
  for (const f of list) {
    if (f.live) for (const p of f.players) if (xs[p.pos]) xs[p.pos].push(p.x);
    if (f.gaRate) gas.push(f.gaRate.A, f.gaRate.B);
  }
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  return { x: { FWD: mean(xs.FWD), MID: mean(xs.MID) }, ga: mean(gas) };
};
// picks: share per player = best of (votes for them ÷ votes cast) over the three kinds; null = fewer than 4 voters
const pickShares = (mid, standIn) => {
  const rows = validPicks(mid);
  const voters = new Set(rows.map((r) => r.voter_id)).size;
  if (rows.length || !standIn) {
    if (voters < ABL_MIN_VOTERS) return null;
    const tot = {}, by = {};
    for (const r of rows) { tot[r.kind] = (tot[r.kind] || 0) + 1; const k = r.kind + ':' + r.player_id; by[k] = (by[k] || 0) + 1; }
    return { source: 'picks', voters, share: (pid) => Math.max(0, ...Object.keys(tot).map((k) => (by[k + ':' + pid] || 0) / tot[k])) };
  }
  // dry-run stand-in before real picks exist: MOTM vote share, or the team-mate rating vs the match average
  // (1 point above the average ≈ a 30 % pick share)
  const mv = db.prepare('SELECT voter_id, player_id FROM motm_votes WHERE match_id=?').all(mid);
  const rt = matchRatings(mid);
  const raters = db.prepare('SELECT COUNT(DISTINCT rater_id) AS n FROM ratings WHERE match_id=?').get(mid).n;
  const n = Math.max(mv.length, raters);
  if (n < ABL_MIN_VOTERS) return null;
  const avgAll = rt.length ? rt.reduce((x, r) => x + r.avg, 0) / rt.length : null;
  return { source: 'stand-in', voters: n, share: (pid) => {
    const motm = mv.length ? mv.filter((v) => v.player_id === pid).length / mv.length : 0;
    const r = rt.find((x) => x.player_id === pid);
    return Math.max(motm, r && avgAll != null ? clamp(0.15 + (r.avg - avgAll) * 0.15, 0, 1) : 0);
  } };
};
const pickTerm = (shares, pid) => (shares ? clamp(shares.share(pid) * 2 - 0.3, -0.3, 1) : null);
const resultTerm = (m, team, ea) => {
  const f = team === 'A' ? m.score_a : m.score_b, a = team === 'A' ? m.score_b : m.score_a;
  const actual = f > a ? 1 : f < a ? 0 : 0.5;
  return clamp((actual - (team === 'A' ? ea : 1 - ea)) * 2, -1, 1);
};
const statTerm = (facts, group, p) => {
  if (!facts.live) return null; // no live goals: skipped
  if (p.pos === 'FWD' || p.pos === 'MID') return clamp((p.x - group.x[p.pos]) / 1.5, -1, 1);
  const def = facts.gaRate && group.ga > 0 ? clamp((group.ga - facts.gaRate[p.team]) / group.ga, -1, 1) : 0;
  if (p.pos === 'DEF') return def;
  // GK: −0.2 when he conceded 2+ more than the other keeper
  const other = facts.players.find((q) => q.pos === 'GK' && q.team !== p.team);
  return clamp(def + (other && p.ga >= other.ga + 2 ? -0.2 : 0), -1, 1);
};
const abilityDelta = (terms, W = abilityWeights()) => {
  let sw = 0, s = 0;
  for (const k of ['pick', 'result', 'stat']) if (terms[k] != null) { sw += W[k]; s += W[k] * terms[k]; }
  return sw > 0 ? r4(W.k * s / sw) : 0;
};
const abilityCtx = () => ({ R: pointRules(), W: abilityWeights(), played: playedMatchList(), facts: new Map() });
// played matches per player up to and including m (min 3 before ability moves)
const gamesUpTo = (ctx, m) => {
  const i = ctx.played.findIndex((x) => x.id === m.id), n = {};
  for (const x of ctx.played.slice(0, i + 1)) for (const p of abilityFacts(ctx, x).players) n[p.player_id] = (n[p.player_id] || 0) + 1;
  return n;
};
// every line-up player's terms and delta for one match
const computeAbility = (ctx, m, ea, standIn = false) => {
  const facts = abilityFacts(ctx, m), group = abilityGroup(ctx, m), shares = pickShares(m.id, standIn), games = gamesUpTo(ctx, m);
  return { shares, rows: facts.players.map((p) => {
    const terms = { pick: pickTerm(shares, p.player_id), result: resultTerm(m, p.team, ea), stat: statTerm(facts, group, p) };
    return { player_id: p.player_id, team: p.team, pos: p.pos, locked: !!p.ability_locked, guest: !!p.is_guest,
      games: games[p.player_id] || 0, ...terms, delta: abilityDelta(terms, ctx.W) };
  }) };
};
const abilityMoves = (r) => !r.guest && r.games >= ABL_MIN_GAMES;

// news when a whole number is crossed (once per player and number and direction), only for recent matches
const abilityNews = (pid, before, after, m) => {
  // up: reached a whole number n (before < n <= after); down: went below one (after < n < before). Leaving the admin's
  // starting number (7 → 6.9) isn't a crossing.
  const upN = Math.floor(after + 1e-9), downN = Math.ceil(before - 1e-9) - 1;
  const up = upN > before + 1e-9, down = downN > after + 1e-9 && downN < before - 1e-9;
  if (!up && !down) return;
  const fa = upN, fb = downN;
  const end = m.ended_at ? Date.parse(m.ended_at) : Date.parse(m.starts_at);
  if (Date.now() - end > 7 * 864e5 + RATE_HOURS * 3600e3) return;
  const name = pnameOf(pid);
  // shown values are cut (not rounded) to 1 decimal so each stays on its side of the crossed number: 6.04 → 5.97 reads
  // "6.0 → 5.9", never "6 → 6"; if they'd still look equal the new value gets 2 decimals
  const cut = (x, d) => Math.floor(x * 10 ** d + 1e-9) / 10 ** d;
  const ov = cut(before, 1);
  let nv = cut(after, 1);
  if (nv === ov) nv = cut(after, 2);
  db.prepare(`INSERT OR IGNORE INTO news(kind, title, body, player_id, old_val, new_val, match_id, ukey) VALUES('ability',?,?,?,?,?,?,?)`)
    .run(up ? `ABILITY UP: ${name.toUpperCase()} REACHES ${fa}` : `ABILITY DOWN: ${name.toUpperCase()} BELOW ${fb}`,
      'Moved by itself: picks, results and stats of the last games.', pid, ov, nv, m.id, `abl:${pid}:${up ? fa : '-' + fb}`);
};
// match order key (same order as playedMatchList) and the player's starting value
const matchKey = (m) => `${m.starts_at}#${String(m.id).padStart(10, '0')}`;
const lastLoggedKey = (pid) => {
  const m = db.prepare(`SELECT m.starts_at, m.id FROM ability_log l JOIN matches m ON m.id=l.match_id WHERE l.player_id=?
    ORDER BY m.starts_at DESC, m.id DESC LIMIT 1`).get(pid);
  return m ? matchKey(m) : null;
};
const ablAbsorbed = (p, m) => p.ability_base_key != null && matchKey(m) <= p.ability_base_key;
const ensureAbilityBase = (p) => {
  if (p.ability_base != null) return p;
  const key = lastLoggedKey(p.id);
  db.prepare('UPDATE players SET ability_base=?, ability_base_key=? WHERE id=?').run(p.rating, key, p.id);
  return { ...p, ability_base: p.rating, ability_base_key: key };
};
// rating = base, then each logged match delta after the base key in match order, clamped 0–10 as it goes
const rebuildAbility = (pid) => {
  let p = db.prepare('SELECT * FROM players WHERE id=?').get(pid);
  if (!p || p.ability_locked) return;
  p = ensureAbilityBase(p);
  let v = p.ability_base;
  for (const l of db.prepare(`SELECT l.id, l.delta, l.before, l.after, m.starts_at, m.id AS mid FROM ability_log l
    JOIN matches m ON m.id=l.match_id WHERE l.player_id=? ORDER BY m.starts_at, m.id`).all(pid)) {
    if (ablAbsorbed(p, { id: l.mid, starts_at: l.starts_at })) continue;
    const after = r4(clamp(v + (l.delta ?? l.after - l.before), 0, 10));
    db.prepare('UPDATE ability_log SET before=?, after=? WHERE id=?').run(v, after, l.id);
    v = after;
  }
  db.prepare('UPDATE players SET rating=? WHERE id=?').run(v, pid);
};
const markApplied = (mid) => db.prepare(`UPDATE matches SET ability_applied_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`).run(mid);
const applyAbility = (mid, ctx = abilityCtx()) => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(mid);
  if (!m || m.status !== 'played' || m.score_a == null || m.score_b == null) return 0;
  if (!abilityAuto()) { markApplied(mid); return 0; } // OFF: the match is handled, nothing moves
  let ea = m.expected_a;
  if (ea == null) { ea = expectedA(mid); db.prepare('UPDATE matches SET expected_a=? WHERE id=?').run(ea, mid); }
  let n = 0;
  const get = db.prepare('SELECT * FROM players WHERE id=?');
  for (const r of computeAbility(ctx, m, ea).rows) {
    if (!abilityMoves(r)) continue;
    const p = get.get(r.player_id);
    if (!p || p.ability_locked || ablAbsorbed(p, m)) continue;
    db.prepare('DELETE FROM ability_log WHERE player_id=? AND match_id=?').run(r.player_id, mid);
    db.prepare('INSERT INTO ability_log(player_id, match_id, before, after, delta, pick_term, result_term, stat_term) VALUES(?,?,?,?,?,?,?,?)')
      .run(r.player_id, mid, p.rating, p.rating, r.delta, r.pick == null ? null : r4(r.pick), r4(r.result), r.stat == null ? null : r4(r.stat));
    rebuildAbility(r.player_id); // fills before/after of this (and any later) match and sets players.rating
    const l = db.prepare('SELECT before, after FROM ability_log WHERE player_id=? AND match_id=?').get(r.player_id, mid);
    abilityNews(r.player_id, l.before, l.after, m);
    n++;
  }
  markApplied(mid);
  return n;
};
// undo one match's moves (locked players keep theirs: a lock freezes the number; matches already inside the admin's
// starting number are left alone)
const revertAbility = (mid) => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(mid);
  for (const l of db.prepare('SELECT id, player_id FROM ability_log WHERE match_id=?').all(mid)) {
    const p = db.prepare('SELECT * FROM players WHERE id=?').get(l.player_id);
    if (!p || p.ability_locked || (m && ablAbsorbed(p, m))) continue;
    db.prepare('DELETE FROM ability_log WHERE id=?').run(l.id);
    rebuildAbility(l.player_id);
  }
};
// goals / full time / line-up of a handled match changed: undo and redo its move (only while auto is ON)
const reapplyAbility = (mid) => {
  if (!abilityAuto()) return;
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(mid);
  if (!m || !m.ability_applied_at) return;
  revertAbility(mid);
  db.prepare('UPDATE matches SET ability_applied_at=NULL WHERE id=?').run(mid);
  if (pickWindowClosed(m)) applyAbility(mid);
};
// every 5 min + after full time: handle played matches whose pick window has closed
const abilityTick = () => {
  for (const m of db.prepare(`SELECT * FROM matches WHERE status='played' AND score_a IS NOT NULL AND score_b IS NOT NULL
    AND ability_applied_at IS NULL ORDER BY starts_at, id`).all()) if (pickWindowClosed(m)) applyAbility(m.id);
};
// admin "Recompute season": undo every logged match move, then replay all finished matches in order (OFF: just undo)
// Every unlocked player goes back to ability_base; locked players and matches inside the base keep their log rows.
const recomputeAbility = () => {
  db.exec('BEGIN');
  try {
    for (let p of db.prepare('SELECT * FROM players WHERE ability_locked=0').all()) {
      p = ensureAbilityBase(p);
      for (const l of db.prepare(`SELECT l.id, m.starts_at, m.id AS mid FROM ability_log l JOIN matches m ON m.id=l.match_id
        WHERE l.player_id=?`).all(p.id))
        if (!ablAbsorbed(p, { id: l.mid, starts_at: l.starts_at })) db.prepare('DELETE FROM ability_log WHERE id=?').run(l.id);
      db.prepare('UPDATE players SET rating=? WHERE id=?').run(p.ability_base, p.id);
    }
    db.prepare('UPDATE matches SET ability_applied_at=NULL').run();
    const ctx = abilityCtx();
    let moves = 0;
    for (const m of ctx.played) if (pickWindowClosed(m)) moves += applyAbility(m.id, ctx);
    db.exec('COMMIT');
    return moves;
  } catch (e) { db.exec('ROLLBACK'); throw e; }
};
// an admin typed a number: it becomes the new starting value (base); matches already moved for this player stay inside it
const logManualAbility = (pid, before, after) => {
  db.prepare('INSERT INTO ability_log(player_id, match_id, before, after) VALUES(?,NULL,?,?)').run(pid, before, after);
  db.prepare('UPDATE players SET rating=?, ability_base=?, ability_base_key=? WHERE id=?').run(after, after, lastLoggedKey(pid), pid);
};
// sum of the moves over the player's last 5 matches (for ▲ / ▼)
const abilityTrend = (pid) => r2(db.prepare(`SELECT COALESCE(SUM(after - before), 0) AS s FROM (SELECT l.after, l.before FROM ability_log l
  JOIN matches m ON m.id=l.match_id WHERE l.player_id=? ORDER BY m.starts_at DESC, m.id DESC LIMIT 5)`).get(pid).s);
// profile: "picked best defender in 4 of the last 6 · teams won 60 % · 4 goals against per hour vs group 6"
const abilityWhy = (pid) => {
  const p = db.prepare('SELECT rating, position, ability_locked FROM players WHERE id=?').get(pid);
  const logs = db.prepare(`SELECT l.*, m.score_a, m.score_b FROM ability_log l JOIN matches m ON m.id=l.match_id
    WHERE l.player_id=? ORDER BY m.starts_at DESC, m.id DESC LIMIT 5`).all(pid);
  const out = { rating: r1(p.rating), locked: !!p.ability_locked, trend: r2(logs.reduce((x, l) => x + l.after - l.before, 0)), n: logs.length, why: '' };
  if (!logs.length) return out;
  const parts = [], N = logs.length;
  // picks: the kind they got most votes in, and in how many of these matches they were the top pick
  const votes = { attack: 0, defence: 0, keeper: 0 }, tops = { attack: 0, defence: 0, keeper: 0 };
  for (const l of logs) {
    const valid = validPicks(l.match_id);
    for (const kind of Object.keys(votes)) {
      const n = {};
      for (const r of valid) if (r.kind === kind) n[r.player_id] = (n[r.player_id] || 0) + 1;
      const mine = n[pid] || 0;
      votes[kind] += mine;
      if (mine && mine === Math.max(...Object.values(n))) tops[kind]++;
    }
  }
  // the kind they were top pick in most often ("picked best defender in 2 of the last 5"); never "in 0 of": with
  // votes but no top spot it says "got votes for best defender"
  const label = { attack: 'attacker', defence: 'defender', keeper: 'keeper' };
  const kinds = Object.keys(votes);
  const topKind = kinds.filter((k) => tops[k] > 0).sort((a, b) => tops[b] - tops[a] || votes[b] - votes[a])[0];
  const voteKind = kinds.filter((k) => votes[k] > 0).sort((a, b) => votes[b] - votes[a])[0];
  if (topKind) parts.push(`picked best ${label[topKind]} in ${tops[topKind]} of the last ${N}`);
  else if (voteKind) parts.push(`got votes for best ${label[voteKind]}`);
  const lineup = Object.fromEntries(db.prepare(`SELECT match_id, team FROM lineups WHERE player_id=? AND match_id IN (${logs.map(() => '?').join(',')})`)
    .all(pid, ...logs.map((l) => l.match_id)).map((r) => [r.match_id, r.team]));
  const won = logs.filter((l) => { const t = lineup[l.match_id]; return t && (t === 'A' ? l.score_a > l.score_b : l.score_b > l.score_a); }).length;
  parts.push(`teams won ${Math.round(won / N * 100)} %`);
  if (p.position === 'DEF' || p.position === 'GK') {
    const ctx = abilityCtx(), mine = [], grp = [];
    for (const l of logs) {
      const m = ctx.played.find((x) => x.id === l.match_id); if (!m) continue;
      const f = abilityFacts(ctx, m); if (!f.gaRate || !lineup[m.id]) continue;
      mine.push(f.gaRate[lineup[m.id]]); grp.push(abilityGroup(ctx, m).ga);
    }
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    if (mine.length) parts.push(`${r1(avg(mine))} goals against per hour vs group ${r1(avg(grp))}`);
  }
  out.why = parts.join(' · ');
  return out;
};
// admin dry run: the last 6 played matches as if auto ability had been ON (no locks, nothing written).
// Starts from today's numbers minus any logged moves of those matches; picks, or MOTM + old ratings as a stand-in.
const abilityDryRun = () => {
  const ctx = abilityCtx(), last = ctx.played.slice(-6);
  const rmap = Object.fromEntries(db.prepare('SELECT id, rating FROM players').all().map((p) => [p.id, p.rating]));
  const now = { ...rmap };
  // walk the logged moves of those matches newest first, so each player ends at the value before the earliest one
  if (last.length) for (const l of db.prepare(`SELECT l.player_id, l.before FROM ability_log l JOIN matches m ON m.id=l.match_id
    WHERE l.match_id IN (${last.map(() => '?').join(',')}) ORDER BY m.starts_at DESC, m.id DESC`).all(...last.map((m) => m.id)))
    rmap[l.player_id] = l.before;
  const start = { ...rmap }, sum = {};
  const matches = last.map((m) => {
    const ea = m.expected_a ?? expectedA(m.id, rmap);
    const { shares, rows } = computeAbility(ctx, m, ea, true);
    const out = rows.map((r) => {
      const moves = abilityMoves(r), before = rmap[r.player_id], after = moves ? r4(clamp(before + r.delta, 0, 10)) : before;
      rmap[r.player_id] = after;
      if (!r.guest) {
        const s = sum[r.player_id] ||= { player_id: r.player_id, games: 0, pick: [], result: [], stat: [] };
        s.games++; for (const k of ['pick', 'result', 'stat']) if (r[k] != null) s[k].push(r[k]);
      }
      return { player_id: r.player_id, name: pnameOf(r.player_id), team: r.team, pos: r.pos, moves, before: r4(before), after,
        delta: r4(after - before), pick: r.pick == null ? null : r4(r.pick), result: r4(r.result), stat: r.stat == null ? null : r4(r.stat) };
    });
    return { id: m.id, starts_at: m.starts_at, score: scoreLine(m), expected_a: r4(ea), expected_stored: m.expected_a != null,
      picks: shares ? shares.source : 'skipped', voters: shares ? shares.voters : 0, rows: out };
  });
  const avg = (a) => (a.length ? r4(a.reduce((x, y) => x + y, 0) / a.length) : null);
  const players = Object.values(sum).map((s) => ({ player_id: s.player_id, name: pnameOf(s.player_id), now: r4(now[s.player_id]),
    start: r4(start[s.player_id]), would_be: rmap[s.player_id], delta: r4(rmap[s.player_id] - start[s.player_id]), games: s.games,
    pick: avg(s.pick), result: avg(s.result), stat: avg(s.stat) })).sort((a, b) => b.delta - a.delta || a.name.localeCompare(b.name));
  return { weights: ctx.W, auto: abilityAuto(), matches, players };
};

route('GET', '/api/settings/ability', (req, res, { user }) => {
  requireAdmin(user);
  send(res, 200, { auto: abilityAuto(), weights: abilityWeights(), defaults: ABILITY_DEFAULTS });
});
route('PUT', '/api/settings/ability', (req, res, { user, body }) => {
  requireAdmin(user);
  if (body.auto !== undefined) setSetting('ability_auto', body.auto ? '1' : '0');
  if (body.weights !== undefined) {
    const w = {}, src = body.weights || {};
    for (const k of Object.keys(ABILITY_DEFAULTS)) {
      const v = src[k] === '' || src[k] == null ? ABILITY_DEFAULTS[k] : Number(src[k]);
      if (!Number.isFinite(v) || v < 0 || v > 1) bad(`${k === 'k' ? 'K' : k + ' weight'} must be between 0 and 1`);
      w[k] = Math.round(v * 1000) / 1000;
    }
    if (w.pick + w.result + w.stat <= 0) bad('At least one weight must be above 0');
    setSetting('ability_weights', JSON.stringify(w));
  }
  try { abilityTick(); } catch (e) { console.error(e); }
  send(res, 200, { auto: abilityAuto(), weights: abilityWeights(), defaults: ABILITY_DEFAULTS });
});
route('GET', '/api/admin/ability/dryrun', (req, res, { user }) => { requireAdmin(user); send(res, 200, abilityDryRun()); });
route('POST', '/api/admin/ability/recompute', (req, res, { user }) => {
  requireAdmin(user);
  const moves = recomputeAbility();
  send(res, 200, { ok: true, auto: abilityAuto(), moves });
});
// admin: set a player's ability by hand (logged as a manual entry) and/or lock it (auto moves skipped)
route('POST', '/api/players/:id/ability', (req, res, { user, body, params }) => {
  requireAdmin(user);
  const p = db.prepare('SELECT * FROM players WHERE id=?').get(Number(params.id));
  if (!p) throw new HttpError(404, 'Player not found');
  if (body.rating != null && body.rating !== '') {
    const v = ablVal(body.rating);
    if (v !== p.rating) { db.prepare('UPDATE players SET rating=? WHERE id=?').run(v, p.id); logManualAbility(p.id, p.rating, v); }
  }
  if (body.locked !== undefined) db.prepare('UPDATE players SET ability_locked=? WHERE id=?').run(body.locked ? 1 : 0, p.id);
  send(res, 200, { player: pubPlayer(db.prepare('SELECT * FROM players WHERE id=?').get(p.id), true), ability: abilityWhy(p.id) });
});

// ---------- match history (used by milestones, badges, rivalries) ----------
// One entry per played match (oldest first) with every line-up player's result, goals, assists, keeper data.
const buildHistory = () => {
  const ms = db.prepare(`SELECT * FROM matches WHERE status='played' AND score_a IS NOT NULL AND score_b IS NOT NULL ORDER BY starts_at, id`).all();
  const lineups = {}, goals = {};
  for (const l of db.prepare('SELECT match_id, player_id, team, slot FROM lineups').all()) (lineups[l.match_id] ||= []).push(l);
  for (const g of db.prepare('SELECT match_id, team, scorer_id, assist_id, own_goal FROM goals').all()) (goals[g.match_id] ||= []).push(g);
  return ms.map((m) => {
    const gs = goals[m.id] || [];
    const players = (lineups[m.id] || []).map((l) => {
      const f = l.team === 'A' ? m.score_a : m.score_b, a = l.team === 'A' ? m.score_b : m.score_a;
      return { pid: l.player_id, team: l.team, gk: l.slot === 0, sub: l.slot >= 100, for: f, against: a,
        res: f > a ? 'W' : f < a ? 'L' : 'D',
        goals: gs.filter((g) => g.scorer_id === l.player_id && !g.own_goal).length,
        assists: gs.filter((g) => g.assist_id === l.player_id).length };
    });
    return { m, players };
  });
};
const guestIds = () => new Set(db.prepare('SELECT id FROM players WHERE is_guest=1').all().map((r) => r.id));
const pnameOf = (id) => db.prepare('SELECT name FROM players WHERE id=?').get(id)?.name || '?';
const scoreLine = (m) => `${m.team_a_name} ${m.score_a}-${m.score_b} ${m.team_b_name}`;
let msRefresh = null; // { mid, keys } while refreshMilestones() re-checks one edited match
const postNews = (ukey, title, body, player_id, match_id, at) => {
  if (msRefresh && match_id === msRefresh.mid) {
    msRefresh.keys.add(ukey); // still valid: update the text in place (keeps its id, so it doesn't pop up as unread)
    return db.prepare(`INSERT INTO news(kind, title, body, player_id, match_id, ukey, created_at) VALUES('milestone',?,?,?,?,?,?)
      ON CONFLICT(ukey) WHERE ukey IS NOT NULL DO UPDATE SET title=excluded.title, body=excluded.body, player_id=excluded.player_id, match_id=excluded.match_id`)
      .run(title, body, player_id, match_id, ukey, at);
  }
  db.prepare(`INSERT OR IGNORE INTO news(kind, title, body, player_id, match_id, ukey, created_at) VALUES('milestone',?,?,?,?,?,?)`)
    .run(title, body, player_id, match_id, ukey, at);
};
// After goals / kick-off / full time of a played match change: recompute its automatic posts (hat-tricks, clean sheets,
// called-it…). Posts that no longer hold are removed. Only for matches within the 7-day announcement window,
// so old news is never lost. MOTM posts are left alone.
const refreshMilestones = (mid) => {
  try {
    const m = db.prepare('SELECT * FROM matches WHERE id=?').get(mid);
    const end = m && (m.ended_at ? Date.parse(m.ended_at) : Date.parse(m.starts_at));
    if (m && m.status === 'played' && Date.now() - end < 7 * 864e5) {
      msRefresh = { mid, keys: new Set() };
      try { announceMilestones(); } finally {
        const keys = msRefresh.keys; msRefresh = null;
        for (const n of db.prepare(`SELECT id, ukey FROM news WHERE kind='milestone' AND match_id=?`).all(mid))
          if (!keys.has(n.ukey)) db.prepare('DELETE FROM news WHERE id=?').run(n.id);
      }
    }
    announceMilestones(); // posts that moved to another match
  } catch (e) { console.error(e); }
  try { reapplyAbility(mid); abilityTick(); } catch (e) { console.error(e); } // v33: goals / full time changed → redo this match's ability move
};

// ---------- automatic milestone announcements ----------
// Runs after full time and every few minutes; each milestone is posted once (unique ukey).
// Only matches that ended in the last 7 days are announced, so deploying this doesn't flood the news with old records.
const MS_GOALS = [10, 25, 50, 75, 100, 150, 200, 250, 300], MS_APPS = [10, 25, 50, 75, 100, 150, 200], MS_ASSISTS = [10, 25, 50, 75, 100];
const announceMilestones = () => {
  const hist = buildHistory(), guests = guestIds(), now = Date.now();
  const tot = {}; // running totals per player
  for (const { m, players } of hist) {
    const endIso = m.ended_at || new Date(Date.parse(m.starts_at)).toISOString();
    const recent = now - Date.parse(endIso) < 7 * 864e5 && Date.parse(endIso) <= now;
    for (const p of players) {
      const t = tot[p.pid] ||= { apps: 0, goals: 0, assists: 0, streak: 0 };
      const before = { ...t };
      t.apps++; t.goals += p.goals; t.assists += p.assists; t.streak = p.res === 'W' ? t.streak + 1 : 0;
      if (!recent || guests.has(p.pid)) continue;
      const name = pnameOf(p.pid).toUpperCase(), sl = scoreLine(m);
      if (p.goals >= 3) postNews(`hat:${m.id}:${p.pid}`, `⚽ ${p.goals === 3 ? 'HAT-TRICK' : p.goals + ' GOALS'}: ${name}`, `${p.goals} goals · ${sl}`, p.pid, m.id, endIso);
      if (p.assists >= 3) postNews(`ast:${m.id}:${p.pid}`, `🎯 ${p.assists} ASSISTS: ${name}`, `Playmaker of the day · ${sl}`, p.pid, m.id, endIso);
      for (const th of MS_GOALS) if (before.goals < th && t.goals >= th) postNews(`goals:${p.pid}:${th}`, `⚽ ${th} GOALS: ${name}`, `Reached ${th} goals in ${t.apps} games`, p.pid, m.id, endIso);
      for (const th of MS_ASSISTS) if (before.assists < th && t.assists >= th) postNews(`assists:${p.pid}:${th}`, `🎯 ${th} ASSISTS: ${name}`, `Reached ${th} assists in ${t.apps} games`, p.pid, m.id, endIso);
      for (const th of MS_APPS) if (before.apps < th && t.apps >= th) postNews(`apps:${p.pid}:${th}`, `🏟 ${th} GAMES: ${name}`, `${t.goals} goal${t.goals === 1 ? '' : 's'} and ${t.assists} assist${t.assists === 1 ? '' : 's'} so far`, p.pid, m.id, endIso);
      if (t.streak > 0 && t.streak % 5 === 0) postNews(`streak:${p.pid}:${m.id}`, `🔥 ${t.streak} WINS IN A ROW: ${name}`, `Latest: ${sl}`, p.pid, m.id, endIso);
      if (p.gk && !p.sub && p.against === 0) postNews(`cs:${m.id}:${p.pid}`, `🧤 CLEAN SHEET: ${name}`, `Kept a clean sheet · ${sl}`, p.pid, m.id, endIso);
    }
    if (recent) {
      const exact = db.prepare('SELECT player_id FROM predictions WHERE match_id=? AND a=? AND b=?').all(m.id, m.score_a, m.score_b).map((r) => r.player_id);
      const rc = rateClosesAt(m);
      if (rc && now >= Date.parse(rc) && now - Date.parse(rc) < 7 * 864e5) {
        const top = matchRatings(m.id).filter((r) => r.n >= 3);
        if (top.length) postNews(`rate:${m.id}`, `⭐ TOP RATED: ${pnameOf(top[0].player_id).toUpperCase()}`,
          `${top[0].avg} average from ${top[0].n} team-mates · ${scoreLine(m)}`, top[0].player_id, m.id, rc);
      }
      if (exact.length) postNews(`pred:${m.id}`, `🔮 CALLED IT: ${exact.map((id) => pnameOf(id).toUpperCase()).join(' & ')}`,
        `Predicted ${m.score_a}-${m.score_b} exactly · +${PRED_EXACT} in the predictor league`, exact[0], m.id, endIso);
    }
  }
};

// ---------- badges ----------
const BADGES = [
  { key: 'iron', icon: '🏋', name: 'Iron Man', desc: 'Played 10 matches in a row', tone: 'good' },
  { key: 'sniper', icon: '⚽', name: 'Sniper', desc: 'Scored a hat-trick', tone: 'good' },
  { key: 'playmaker', icon: '🎯', name: 'Playmaker', desc: '3 assists in one match', tone: 'good' },
  { key: 'wall', icon: '🧤', name: 'The Wall', desc: 'Clean sheet in goal', tone: 'good' },
  { key: 'streak', icon: '🔥', name: 'Hot Streak', desc: '5 wins in a row', tone: 'good' },
  { key: 'veteran', icon: '🏟', name: 'Veteran', desc: '25 matches played', tone: 'good' },
  { key: 'motm', icon: '★', name: 'MOTM King', desc: 'Man of the match 3 times', tone: 'good' },
  { key: 'oracle', icon: '🔮', name: 'Oracle', desc: 'Predicted an exact score', tone: 'good' },
  { key: 'reliable', icon: '✅', name: 'Mr Reliable', desc: '10 sign-ups, never dropped out late', tone: 'good' },
  { key: 'late', icon: '🙈', name: 'Late Dropper', desc: 'Dropped out less than 24h before kick-off', tone: 'shame' },
];
const playerBadges = (pid, hist) => {
  let run = 0, bestRun = 0, streak = 0, bestStreak = 0, sniper = 0, playmaker = 0, wall = 0, apps = 0;
  for (const { players } of hist) {
    const p = players.find((x) => x.pid === pid);
    if (!p) { run = 0; continue; }
    apps++; run++; bestRun = Math.max(bestRun, run);
    streak = p.res === 'W' ? streak + 1 : 0; bestStreak = Math.max(bestStreak, streak);
    if (p.goals >= 3) sniper++;
    if (p.assists >= 3) playmaker++;
    if (p.gk && !p.sub && p.against === 0) wall++;
  }
  let motm = 0;
  for (const { m } of hist) { const c = voteClosesAt(m); if (c && Date.now() >= Date.parse(c) && motmWinners(m.id).includes(pid)) motm++; }
  let oracle = 0;
  for (const pr of db.prepare(`SELECT p.a, p.b, m.* FROM predictions p JOIN matches m ON m.id=p.match_id WHERE p.player_id=? AND m.status='played'`).all(pid))
    if (pr.a === pr.score_a && pr.b === pr.score_b) oracle++;
  const late = db.prepare('SELECT COUNT(*) AS n FROM late_drops WHERE player_id=?').get(pid).n;
  const signups = db.prepare(`SELECT COUNT(*) AS n FROM attendance a JOIN matches m ON m.id=a.match_id WHERE a.player_id=? AND a.status='in' AND m.status<>'cancelled'`).get(pid).n;
  const v = {
    iron: [bestRun >= 10 ? 1 : 0, `best run ${bestRun}/10`], sniper: [sniper, ''], playmaker: [playmaker, ''], wall: [wall, ''],
    streak: [bestStreak >= 5 ? Math.floor(bestStreak / 5) : 0, `best ${bestStreak}/5`], veteran: [apps >= 25 ? 1 : 0, `${apps}/25`],
    motm: [motm >= 3 ? 1 : 0, `${motm}/3`], oracle: [oracle, ''], reliable: [signups >= 10 && !late ? 1 : 0, late ? 'dropped late' : `${signups}/10`], late: [late, ''],
  };
  return BADGES.map((b) => ({ ...b, count: v[b.key][0], earned: v[b.key][0] > 0, progress: v[b.key][1] }));
};

// ---------- partnerships & rivalries ----------
const relations = (pid, hist) => {
  const w = {}, o = {};
  for (const { players } of hist) {
    const me = players.find((x) => x.pid === pid);
    if (!me) continue;
    for (const x of players) {
      if (x.pid === pid) continue;
      const bucket = x.team === me.team ? w : o;
      const r = bucket[x.pid] ||= { games: 0, W: 0, D: 0, L: 0 };
      r.games++; r[me.res]++;
    }
  }
  const list = (b) => Object.entries(b).filter(([id, r]) => r.games >= 3).map(([id, r]) => ({ id: Number(id), ...r, pct: Math.round((r.W / r.games) * 100) }));
  const wl = list(w).sort((a, b) => b.pct - a.pct || b.games - a.games);
  const ol = list(o).sort((a, b) => a.pct - b.pct || b.games - a.games);
  return {
    best_mates: wl.slice(0, 3),
    worst_mate: wl.length > 3 ? wl[wl.length - 1] : null,
    nemesis: ol[0] && ol[0].pct < 50 ? ol[0] : null,
    victim: ol.length > 1 && ol[ol.length - 1].pct > 50 ? ol[ol.length - 1] : null,
  };
};

route('GET', '/api/h2h/:a/:b', (req, res, { params }) => {
  const a = Number(params.a), b = Number(params.b);
  const r = { together: { games: 0, W: 0, D: 0, L: 0 }, against: { games: 0, a: 0, b: 0, draws: 0, a_goals: 0, b_goals: 0 } };
  for (const { players } of buildHistory()) {
    const pa = players.find((x) => x.pid === a), pb = players.find((x) => x.pid === b);
    if (!pa || !pb) continue;
    if (pa.team === pb.team) { r.together.games++; r.together[pa.res]++; }
    else {
      r.against.games++; r.against.a_goals += pa.goals; r.against.b_goals += pb.goals;
      if (pa.res === 'W') r.against.a++; else if (pa.res === 'L') r.against.b++; else r.against.draws++;
    }
  }
  send(res, 200, r);
});

// ---------- automatic man-of-the-match announcements ----------
// Voting closes by time, so check regularly and post once per match (only votes that closed in the last 7 days).
const announceMotm = () => {
  const now = Date.now();
  for (const m of db.prepare(`SELECT * FROM matches WHERE status='played'`).all()) {
    const c = voteClosesAt(m);
    if (!c) continue;
    const closed = Date.parse(c);
    if (closed > now || now - closed > 7 * 864e5) continue;
    if (db.prepare(`SELECT 1 FROM news WHERE kind='motm' AND match_id=?`).get(m.id)) continue;
    const winners = motmWinners(m.id);
    if (!winners.length) continue;
    const names = winners.map((id) => db.prepare('SELECT name FROM players WHERE id=?').get(id)?.name || '?');
    const top = db.prepare('SELECT COUNT(*) AS n FROM motm_votes WHERE match_id=? AND player_id=?').get(m.id, winners[0]).n;
    const total = db.prepare('SELECT COUNT(*) AS n FROM motm_votes WHERE match_id=?').get(m.id).n;
    const body = `${m.team_a_name} ${m.score_a}-${m.score_b} ${m.team_b_name} · ${top} of ${total} vote${total === 1 ? '' : 's'}${winners.length > 1 ? ' each (shared)' : ''}`;
    db.prepare(`INSERT INTO news(kind, title, body, player_id, match_id, created_at) VALUES('motm', ?, ?, ?, ?, ?)`)
      .run(`MAN OF THE MATCH: ${names.join(' & ').toUpperCase()}`, body, winners[0], m.id, new Date(closed).toISOString());
    console.log(`[news] MOTM announced for match ${m.id}: ${names.join(' & ')}`);
  }
};
try { announceMotm(); announceMilestones(); } catch (e) { console.error(e); }
try { abilityTick(); } catch (e) { console.error(e); } // v33: ability moves for matches whose pick window closed
setInterval(() => { try { announceMotm(); announceMilestones(); } catch (e) { console.error(e); } try { abilityTick(); } catch (e) { console.error(e); } }, 5 * 60e3);

// ---------- routes: news ----------
const newsRow = (n) => ({ ...n, pinned: !!n.pinned });
route('GET', '/api/news', (req, res, { query }) => {
  const limit = Math.min(Number(query.get('limit')) || 50, 200);
  const rows = db.prepare('SELECT * FROM news ORDER BY pinned DESC, id DESC LIMIT ?').all(limit).map(newsRow);
  const latest = db.prepare('SELECT MAX(id) AS id FROM news').get().id || 0;
  send(res, 200, { news: rows, latest_id: latest });
});
route('POST', '/api/news', (req, res, { user, body }) => {
  requireAdmin(user);
  const title = String(body.title || '').trim().slice(0, 80);
  if (!title) bad('Give the announcement a headline');
  const r = db.prepare('INSERT INTO news(kind, title, body, pinned, created_by) VALUES(?,?,?,?,?)')
    .run('post', title, String(body.body || '').trim().slice(0, 1000), body.pinned ? 1 : 0, user.id);
  send(res, 201, { id: Number(r.lastInsertRowid) });
});
route('PUT', '/api/news/:id', (req, res, { user, body, params }) => {
  requireAdmin(user);
  const n = db.prepare('SELECT * FROM news WHERE id=?').get(Number(params.id));
  if (!n) throw new HttpError(404, 'Not found');
  const title = body.title != null ? String(body.title).trim().slice(0, 80) || n.title : n.title;
  const text = body.body != null ? String(body.body).trim().slice(0, 1000) : n.body;
  const pinned = body.pinned != null ? (body.pinned ? 1 : 0) : n.pinned;
  db.prepare('UPDATE news SET title=?, body=?, pinned=? WHERE id=?').run(title, text, pinned, n.id);
  send(res, 200, { ok: true });
});
route('DELETE', '/api/news/:id', (req, res, { user, params }) => {
  requireAdmin(user);
  db.prepare('DELETE FROM news WHERE id=?').run(Number(params.id));
  send(res, 200, { ok: true });
});

// ---------- polls (P320) ----------
const LOCAL_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const pollOptions = (pid) => db.prepare(`SELECT o.*, COUNT(v.player_id) AS votes FROM poll_options o
  LEFT JOIN poll_votes v ON v.option_id=o.id WHERE o.poll_id=? GROUP BY o.id ORDER BY votes DESC, o.id`).all(pid);
const pollLeaders = (pid) => {
  const opts = pollOptions(pid);
  return opts.length && opts[0].votes > 0 ? opts.filter((o) => o.votes === opts[0].votes) : [];
};
const announcePollWinner = (p) => {
  const w = db.prepare('SELECT * FROM poll_options WHERE id=?').get(p.winner_id);
  if (!w) return;
  const n = db.prepare('SELECT COUNT(*) AS n FROM poll_votes WHERE poll_id=? AND option_id=?').get(p.id, w.id).n;
  const total = db.prepare('SELECT COUNT(*) AS n FROM poll_votes WHERE poll_id=?').get(p.id).n;
  db.prepare(`INSERT OR IGNORE INTO news(kind, title, body, ukey) VALUES('poll',?,?,?)`)
    .run(`WE'RE GOING TO: ${w.name.toUpperCase()}`, `${p.title}${w.place ? ` · ${w.place}` : ''} · ${n} of ${total} vote${total === 1 ? '' : 's'}`, `pollres:${p.id}`);
};
const closePoll = (p) => {
  const lead = pollLeaders(p.id);
  const winner = lead.length === 1 ? lead[0].id : null;
  db.prepare(`UPDATE polls SET status='closed', winner_id=? WHERE id=?`).run(winner, p.id);
  if (winner) announcePollWinner({ ...p, winner_id: winner });
};
// open polls close by themselves at their closing time
const closeDuePolls = () => {
  for (const p of db.prepare(`SELECT * FROM polls WHERE status='open'`).all()) if (Date.parse(p.closes_at) <= Date.now()) closePoll(p);
};
try { closeDuePolls(); } catch (e) { console.error(e); }
setInterval(() => { try { closeDuePolls(); } catch (e) { console.error(e); } }, 60e3);
const pollDetail = (p, user) => {
  const names = Object.fromEntries(db.prepare('SELECT id, name FROM players').all().map((r) => [r.id, r.name]));
  const votes = db.prepare('SELECT player_id, option_id FROM poll_votes WHERE poll_id=? ORDER BY at').all(p.id);
  const options = pollOptions(p.id).map((o) => ({
    id: o.id, name: o.name, place: o.place, link: o.link, note: o.note, votes: o.votes,
    added_by: o.added_by, added_by_name: names[o.added_by] || '',
    voters: votes.filter((v) => v.option_id === o.id).map((v) => names[v.player_id] || '?'),
  }));
  const eligible = db.prepare('SELECT COUNT(*) AS n FROM players WHERE active=1 AND is_guest=0').get().n;
  return {
    id: p.id, title: p.title, closes_at: p.closes_at, status: p.status, winner_id: p.winner_id, created_at: p.created_at,
    options, total_votes: votes.length, eligible,
    my_vote: votes.find((v) => v.player_id === user.id)?.option_id || null,
    tie: p.status === 'closed' && !p.winner_id ? pollLeaders(p.id).map((o) => o.id) : [],
  };
};
const getPoll = (id) => {
  closeDuePolls();
  const p = db.prepare('SELECT * FROM polls WHERE id=?').get(Number(id));
  if (!p) throw new HttpError(404, 'Poll not found');
  return p;
};
const openPoll = (id) => { const p = getPoll(id); if (p.status !== 'open') bad('This poll is closed'); return p; };
const pollTime = (v) => {
  const s = String(v || '');
  if (!LOCAL_DT.test(s) || Number.isNaN(Date.parse(s))) bad('Pick a closing date and time');
  if (Date.parse(s) <= Date.now()) bad('The closing time must be in the future');
  return s;
};
// the open poll, or else the latest one
route('GET', '/api/polls/current', (req, res, { user }) => {
  closeDuePolls();
  const p = db.prepare(`SELECT * FROM polls ORDER BY status='open' DESC, id DESC LIMIT 1`).get();
  send(res, 200, { poll: p ? pollDetail(p, user) : null });
});
route('POST', '/api/polls', (req, res, { user, body }) => {
  requireAdmin(user);
  closeDuePolls();
  if (db.prepare(`SELECT 1 FROM polls WHERE status='open'`).get()) bad('Close the current poll first');
  const title = String(body.title || '').trim().slice(0, 60);
  if (!title) bad('Give the poll a title');
  const r = db.prepare('INSERT INTO polls(title, closes_at, created_by) VALUES(?,?,?)').run(title, pollTime(body.closes_at), user.id);
  const id = Number(r.lastInsertRowid);
  db.prepare(`INSERT OR IGNORE INTO news(kind, title, body, ukey, created_by) VALUES('poll',?,?,?,?)`)
    .run(`🍽 POLL: ${title.toUpperCase()}`, 'Suggest a place and vote where we go.', `poll:${id}`, user.id);
  send(res, 201, { poll: pollDetail(getPoll(id), user) });
});
// admin: change title / closing time; on a closed poll a new closing time reopens it
route('PUT', '/api/polls/:id', (req, res, { user, body, params }) => {
  requireAdmin(user);
  const p = getPoll(params.id);
  const title = body.title != null ? String(body.title).trim().slice(0, 60) || p.title : p.title;
  const reopen = body.closes_at != null; // only a new closing time reopens a closed poll
  const closes = reopen ? pollTime(body.closes_at) : p.closes_at;
  if (reopen && p.status === 'closed' && db.prepare(`SELECT 1 FROM polls WHERE status='open' AND id<>?`).get(p.id)) bad('Another poll is open');
  if (reopen) {
    db.prepare(`UPDATE polls SET title=?, closes_at=?, status='open', winner_id=NULL WHERE id=?`).run(title, closes, p.id);
    db.prepare('DELETE FROM news WHERE ukey=?').run(`pollres:${p.id}`);
  } else db.prepare('UPDATE polls SET title=? WHERE id=?').run(title, p.id);
  send(res, 200, { poll: pollDetail(getPoll(p.id), user) });
});
route('POST', '/api/polls/:id/close', (req, res, { user, params }) => {
  requireAdmin(user);
  closePoll(openPoll(params.id));
  send(res, 200, { poll: pollDetail(getPoll(params.id), user) });
});
// admin settles a tie
route('POST', '/api/polls/:id/winner', (req, res, { user, body, params }) => {
  requireAdmin(user);
  const p = getPoll(params.id);
  if (p.status !== 'closed') bad('Close the poll first');
  const o = db.prepare('SELECT id FROM poll_options WHERE id=? AND poll_id=?').get(Number(body.option_id), p.id);
  if (!o) bad('Pick one of the places');
  db.prepare('UPDATE polls SET winner_id=? WHERE id=?').run(o.id, p.id);
  db.prepare('DELETE FROM news WHERE ukey=?').run(`pollres:${p.id}`);
  announcePollWinner({ ...p, winner_id: o.id });
  send(res, 200, { poll: pollDetail(getPoll(p.id), user) });
});
route('POST', '/api/polls/:id/options', (req, res, { user, body, params }) => {
  const p = openPoll(params.id);
  const name = String(body.name || '').trim().slice(0, 50);
  if (!name) bad('Give the place a name');
  const dup = db.prepare('SELECT name FROM poll_options WHERE poll_id=? AND lower(name)=lower(?)').get(p.id, name);
  if (dup) bad(`${dup.name} is already on the list`);
  let link = String(body.link || '').trim().slice(0, 300);
  if (link && !/^https?:\/\//i.test(link)) link = 'https://' + link;
  const r = db.prepare('INSERT INTO poll_options(poll_id, name, place, link, note, added_by) VALUES(?,?,?,?,?,?)')
    .run(p.id, name, String(body.place || '').trim().slice(0, 60), link, String(body.note || '').trim().slice(0, 120), user.id);
  if (body.vote) db.prepare(`INSERT INTO poll_votes(poll_id, player_id, option_id) VALUES(?,?,?)
    ON CONFLICT(poll_id, player_id) DO UPDATE SET option_id=excluded.option_id, at=excluded.at`).run(p.id, user.id, Number(r.lastInsertRowid));
  send(res, 201, { poll: pollDetail(getPoll(p.id), user) });
});
// the person who added a place, or an admin, can remove it (its votes go with it)
route('DELETE', '/api/polls/:id/options/:oid', (req, res, { user, params }) => {
  const p = getPoll(params.id);
  const o = db.prepare('SELECT * FROM poll_options WHERE id=? AND poll_id=?').get(Number(params.oid), p.id);
  if (!o) throw new HttpError(404, 'Not found');
  if (!user.is_admin && (o.added_by !== user.id || p.status !== 'open')) throw new HttpError(403, 'Only the person who added it or an admin can remove it');
  db.prepare('DELETE FROM poll_votes WHERE option_id=?').run(o.id);
  db.prepare('DELETE FROM poll_options WHERE id=?').run(o.id);
  if (p.winner_id === o.id) { db.prepare('UPDATE polls SET winner_id=NULL WHERE id=?').run(p.id); db.prepare('DELETE FROM news WHERE ukey=?').run(`pollres:${p.id}`); }
  send(res, 200, { poll: pollDetail(getPoll(p.id), user) });
});
// one vote each; option_id null takes the vote back
route('POST', '/api/polls/:id/vote', (req, res, { user, body, params }) => {
  const p = openPoll(params.id);
  if (body.option_id == null) db.prepare('DELETE FROM poll_votes WHERE poll_id=? AND player_id=?').run(p.id, user.id);
  else {
    const o = db.prepare('SELECT id FROM poll_options WHERE id=? AND poll_id=?').get(Number(body.option_id), p.id);
    if (!o) bad('That place is no longer on the list');
    db.prepare(`INSERT INTO poll_votes(poll_id, player_id, option_id) VALUES(?,?,?)
      ON CONFLICT(poll_id, player_id) DO UPDATE SET option_id=excluded.option_id, at=excluded.at`).run(p.id, user.id, o.id);
  }
  send(res, 200, { poll: pollDetail(getPoll(p.id), user) });
});

const predictorTable = () => {
  const rows = {};
  for (const x of db.prepare(`SELECT p.player_id, p.a, p.b, m.* FROM predictions p JOIN matches m ON m.id=p.match_id
      JOIN players pl ON pl.id=p.player_id WHERE m.status='played' AND pl.active=1`).all()) {
    const s = predScore(x, x);
    const r = rows[x.player_id] ||= { id: x.player_id, n: 0, exact: 0, result: 0, pts: 0 };
    r.n++; r.pts += s; if (s === PRED_EXACT) r.exact++; else if (s === PRED_RESULT) r.result++;
  }
  return Object.values(rows).sort((a, b) => b.pts - a.pts || b.exact - a.exact || a.n - b.n);
};

// ---------- routes: admin activity ----------
const deviceOf = (ua = '') => /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /mac os/i.test(ua) ? 'Mac' : /windows/i.test(ua) ? 'Windows' : /linux/i.test(ua) ? 'Linux' : '';
route('GET', '/api/admin/activity', (req, res, { user }) => {
  requireAdmin(user);
  const sess = {};
  for (const x of db.prepare('SELECT player_id, user_agent, last_seen_at, created_at FROM sessions').all()) (sess[x.player_id] ||= []).push(x);
  const rows = db.prepare('SELECT id, name, active, is_admin, is_spectator, last_login_at, last_seen_at FROM players WHERE is_guest=0').all().map((p) => {
    const ss = sess[p.id] || [];
    const logins = ss.map((x) => x.created_at && x.created_at.replace(' ', 'T') + (x.created_at.endsWith('Z') ? '' : 'Z')).filter(Boolean).sort();
    return { ...p, active: !!p.active, is_admin: !!p.is_admin, is_spectator: !!p.is_spectator,
      // players logged in before tracking existed: fall back to their newest session
      last_login_at: p.last_login_at || logins[logins.length - 1] || null,
      devices: [...new Set(ss.map((x) => deviceOf(x.user_agent)).filter(Boolean))], sessions: ss.length };
  });
  send(res, 200, { players: rows });
});
route('GET', '/api/settings/app', (req, res) => send(res, 200, { country_code: getSetting('country_code') || '381' }));
route('PUT', '/api/settings/app', (req, res, { user, body }) => {
  requireAdmin(user);
  const cc = String(body.country_code || '').replace(/\D/g, '');
  if (!/^\d{1,4}$/.test(cc)) bad('Country code must be 1–4 digits, e.g. 381');
  setSetting('country_code', cc);
  send(res, 200, { country_code: cc });
});

// ---------- routes: stats ----------
route('GET', '/api/stats', (req, res) => {
  const rows = db.prepare(`
    SELECT p.id, p.name, p.position, p.rating,
      COUNT(x.mid) AS played,
      SUM(CASE WHEN (x.team='A' AND x.sa>x.sb) OR (x.team='B' AND x.sb>x.sa) THEN 1 ELSE 0 END) AS won,
      SUM(CASE WHEN x.sa=x.sb THEN 1 ELSE 0 END) AS drawn,
      SUM(CASE WHEN (x.team='A' AND x.sa<x.sb) OR (x.team='B' AND x.sb<x.sa) THEN 1 ELSE 0 END) AS lost,
      SUM(CASE WHEN x.team='A' THEN x.sa ELSE x.sb END) AS gf,
      SUM(CASE WHEN x.team='A' THEN x.sb ELSE x.sa END) AS ga
    FROM players p
    LEFT JOIN (SELECT l.player_id, l.team, m.id AS mid, m.score_a AS sa, m.score_b AS sb FROM lineups l JOIN matches m ON m.id=l.match_id
      WHERE m.status='played' AND m.score_a IS NOT NULL AND m.score_b IS NOT NULL) x ON x.player_id=p.id
    WHERE p.active=1 AND p.is_guest=0 AND p.is_spectator=0
    GROUP BY p.id`).all();
  const signups = db.prepare(`SELECT a.player_id, SUM(a.status='in') AS ins, SUM(a.status='out') AS outs FROM attendance a
    JOIN matches m ON m.id=a.match_id WHERE m.status<>'cancelled' GROUP BY a.player_id`).all();
  const sMap = Object.fromEntries(signups.map((s) => [s.player_id, s]));
  const total = db.prepare(`SELECT COUNT(*) AS n FROM matches WHERE status='played'`).get().n;
  const gMap = Object.fromEntries(db.prepare(`SELECT g.scorer_id AS id, COUNT(*) AS n FROM goals g JOIN matches m ON m.id=g.match_id
    WHERE g.own_goal=0 AND m.status='played' AND m.score_a IS NOT NULL AND m.score_b IS NOT NULL GROUP BY g.scorer_id`).all().map((r) => [r.id, r.n]));
  const aMap = Object.fromEntries(db.prepare(`SELECT g.assist_id AS id, COUNT(*) AS n FROM goals g JOIN matches m ON m.id=g.match_id
    WHERE g.assist_id IS NOT NULL AND m.status='played' AND m.score_a IS NOT NULL AND m.score_b IS NOT NULL GROUP BY g.assist_id`).all().map((r) => [r.id, r.n]));
  const mMap = {}, pMap = {};
  const rHist = ratingHistory();
  const R = pointRules();
  for (const m of db.prepare(`SELECT * FROM matches WHERE status='played'`).all()) {
    const c = voteClosesAt(m);
    if (c && new Date() >= new Date(c)) for (const pid of motmWinners(m.id)) mMap[pid] = (mMap[pid] || 0) + 1;
    for (const [pid, x] of Object.entries(matchPoints(m, R))) {
      const t = pMap[pid] || (pMap[pid] = { pts: 0, gk_games: 0, conceded: 0, blocks: 0, def_pts: 0 });
      t.pts += x.pts; t.def_pts += x.def_pts || 0; if (x.gk) { t.gk_games++; t.conceded += x.conceded; t.blocks += x.blocks; }
    }
  }
  send(res, 200, {
    total_played: total,
    players: rows.map((r) => ({ ...r, won: r.won || 0, drawn: r.drawn || 0, lost: r.lost || 0, gf: r.gf || 0, ga: r.ga || 0,
      signed_in: sMap[r.id]?.ins || 0, signed_out: sMap[r.id]?.outs || 0, goals: gMap[r.id] || 0, assists: aMap[r.id] || 0, motm: mMap[r.id] || 0,
      rating: r1(r.rating), trend: abilityTrend(r.id), def_pts: r2(pMap[r.id]?.def_pts || 0),
      points: r2(pMap[r.id]?.pts || 0), ppg: r.played ? r2((pMap[r.id]?.pts || 0) / r.played) : 0,
      gk_games: pMap[r.id]?.gk_games || 0, conceded: pMap[r.id]?.conceded || 0, clean_blocks: pMap[r.id]?.blocks || 0,
      rtg: avgOf(rHist[r.id] || []), rated: (rHist[r.id] || []).length })),
    rules: R,
    predictors: predictorTable(),
  });
});

// ---------- routes: settings ----------
route('PUT', '/api/settings/password', (req, res, { user, body }) => {
  requireAdmin(user);
  const pw = String(body.password || '');
  if (pw.length < 4) bad('Password must be at least 4 characters');
  setSetting('group_password', hashPw(pw.trim()));
  send(res, 200, { ok: true });
});

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  let url, staticPath;
  try {
    url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith('/api/')) staticPath = decodeURIComponent(url.pathname);
  } catch { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('Bad URL'); }
  if (staticPath != null) return serveStatic(req, res, staticPath);
  try {
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const mt = url.pathname.match(r.re);
      if (!mt) continue;
      let params;
      try { params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(mt[i + 1])])); } catch { bad('Bad URL'); }
      const user = currentUser(req);
      if (!r.public && !user) throw new HttpError(401, 'Please log in');
      const body = ['POST', 'PUT'].includes(req.method) ? await readBody(req, r.maxBody) : {};
      return await r.handler(req, res, { user, body, params, query: url.searchParams });
    }
    throw new HttpError(404, 'Not found');
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: status === 500 ? 'Server error' : e.message });
  }
});
server.listen(PORT, () => console.log(`Fudbal Manager running on http://localhost:${PORT}`));