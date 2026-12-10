# Fudbal Text: app guide (for developers and AI models)

Read this first before changing the app. It explains what the app is for, how a week of football flows through it, and where everything lives in the code. `CLAUDE.md` (not in git, on the owner's Mac) holds the working rules and the full feature history; this file is the map.

---

## 1. What the app is

A small group of friends plays football (5–7 a side, indoor dome) once a week. They used to organise it with WhatsApp polls. **Fudbal Text** replaces that: one web page where everyone says **I'm in / I'm out**, an admin picks two teams, someone keeps the live score on their phone during the game, and afterwards everyone votes man of the match, rates team-mates and checks the league table.

- Users: ~20–25 players plus a few spectators, on phones. Serbian group; **UI is English**, every **WhatsApp text is Serbian latin without diacritics**.
- Look: **Teletext / Ceefax** (black screen, blocky colours, VT323 font, page numbers like `P302`, coloured Fastext menu at the bottom). Every new screen must keep that style.
- Live: `https://fuca-production.up.railway.app`, repo `flickooo/fuca`, branch `main`.

## 2. Ground rules (don't break these)

- **Stack:** Node 22.13+ (prod image `node:22-alpine`), built-in `node:sqlite`, plain `http` server, vanilla JS. **No npm dependencies, no build step, no framework.**
- **Three source files:** `server.js` (everything server-side), `public/app.js` (whole frontend), `public/style.css`. Plus `public/index.html` (shell) and `public/icon.svg`.
- **Data is live and precious.** Schema changes are additive only (`CREATE TABLE IF NOT EXISTS`, `addCol(...)`), run at startup. Never drop or wipe. No direct DB access in production: fixes ship as code (self-heal at startup) or as admin buttons.
- **Deploy = push to `main`.** Railway (project *zooming-vision*, service `fuca`) rebuilds in ~40 s. Never deploy to *meticulous-communication* (unused duplicate). Only push when the owner says so.
- **Product decisions:** login = phone + group password; admin rights need the admin PIN; no PWA / home-screen app; no automatic WhatsApp posting (only one-tap prepared `wa.me` messages); MOTM stays separate from ratings.
- **The owner is not a professional developer:** explain plainly, don't add unrequested features (see the parked-ideas list in `CLAUDE.md`), and list the changed files after every change.

## 3. People and roles

| Role | How | Can |
|---|---|---|
| **Player** | On the squad list (`players`), logs in with phone + group password | Sign IN/OUT/watch, live score, vote MOTM, rate, predict, suggest/vote in polls, add guests |
| **Admin** | `players.is_admin=1` **and** logged in with their PIN (`sessions.elevated=1`). Without the PIN they're a normal player. | Everything: schedule matches, line-ups, squad, paid, settings, news, polls, video links, backups |
| **Spectator** | `players.is_spectator=1` | Like a player but can't sign IN to play or add guests; can mark "watching"; left out of the table and nudges |
| **Guest** | `players.is_guest=1`, phone `guest:<random>`, added per match by a player | Takes a spot, can score and win MOTM; no login; not in the season table |

Login matches the **last 8 digits** of the phone, so `+381 64…`, `064…`, `0038164…` all work. Sessions last a year (`fm_session` cookie). Rate limit on failed logins per IP.

## 4. A week in the app (the core flow)

1. **Admin schedules a match** (`matches`, status `upcoming`, `starts_at`, `team_size`).
2. **Sign-up:** everyone taps IN / OUT or 👀 watch (`attendance.status` = `in|out|watch`). First come, first served: anyone past `2 × team_size` is on the **waiting list** and moves up when someone drops. Dropping out < 24 h before kick-off is logged in `late_drops` (badge). Admins can set anyone's status and the **PAID** flag.
3. **Line-up (P303 Teams):** admin picks formations and places players on a pitch (`lineups.team` A/B, `slot` 0 = goalkeeper, higher = outfield/bench). **Auto-balance** splits by strength (60% ability 0–10 + 40% recent rating form), keeps the two best keepers apart; 🔀 Shuffle gives another fair split. Per-match keeper role in `attendance.role` (`gk` / `out`). Save as draft or **Publish**, then share to WhatsApp.
4. **Predictions:** until kick-off, anyone guesses the score (`predictions`; exact = 3 pts, right result = 1). Locked at kick-off.
5. **Live score (P310):** opens 30 min before the start. **▶ Kick off** sets `kicked_off_at` + `clock_started`. Anyone taps scorer then assist (or the OWN GOAL button); goals land in `goals` with **`created_at` = the moment it was tapped** (that's the goal's time) unless a `minute` / `minutes_ago` was given. A 6-second UNDO bar follows every goal. **Tapping a goal row opens the edit sheet**: scorer, assist, own goal, minute, delete (server recomputes the team and the score). Everyone's screen refreshes every few seconds. Each goal comes back with a server-computed `minute`; `can_edit_goals` says whether the current user may change goals (anyone while live, admins only once the match is played).
6. **Full time:** sets `status='played'`, `ended_at`. Anyone may press it 30+ min after kick-off, admins any time. If it's pressed late, you pick when it really ended; goals that were tapped in after that moment can be **moved to the final whistle** (`move_late_goals`). Admins can change full time later, **reopen** a finished match (`POST /reopen`: back to upcoming, goals kept) to fix it on the live page and press Full time again, and add/edit goals of a played match with the right minute. Milestone news of that match is recomputed after every such edit.
7. **After the game:**
   - **MOTM vote** for 24 h (`motm_votes`): everyone who played (line-up ∪ IN) or watched votes, not for themselves. Winner is posted to the news automatically.
   - **Picks** for 72 h (matches ended from 2026-12-10; table `picks`): everyone who played or watched picks best attacker, best defender, best keeper (one tap each, not yourself); results public as top 3 per kind after close. Older matches keep the old **team-mate ratings** (`ratings`, trimmed mean) → "Rtg" column, form for auto-balance, ability suggestions for admins.
   - **Points and table (P305):** computed on the fly from played matches (see §7).
   - **News (P101):** automatic posts for MOTM, milestones (10/25/50… goals, hat-tricks, clean sheets, win streaks, top rated), ability changes, photo, video, polls; plus admin announcements. Unread count in the header `[NEWS n]`.
   - **Photo** of the team per match (stored in `DATA_DIR/photos`) and **YouTube video link** (the owner films with two phones and makes the video with AutoCam, a separate project in `../fudbal-autocam`).
8. **"Your to-do"** box on the Home page (P100, `GET /api/todo`) nags each person: **reply IN/OUT for the next match** (type `reply`, always first), add email, vote MOTM, rate players, predict, vote in an open poll.

Other pages: **P304 Results** (fixtures list, reached from the Table/Results switch, "Previous matches" on Home and the Match page; no tab of its own), **P306 Player profile** (form, goals, badges, best partner, rivals, head-to-head), **P312 Rate**, **P320 Poll** (e.g. where the half-season dinner is), **P190 What's new**, **P180 Your email**, **P399 Admin** (Squad, Matches, Emails, Activity, Settings).

## 5. Pages and routes (frontend)

Hash routes handled by `route()` in `app.js`:

| Hash | Page | Function |
|---|---|---|
| `#/home` (also empty hash, logo tap) | P100 Home: live strip, to-do, next-match teaser row (→ `#/match`), last result (while `last_id` is set, 72 h), "Previous matches" row (→ `#/fixtures`), admin WhatsApp alerts (folded), poll teaser, "This season" leaders (`/api/stats`), latest 5 news | `viewHome` (+ `teaserHtml`, `lastResultHtml`, `alertsHtml`, `pollTeaser`, `seasonHtml`, `newsItem`) |
| `#/match` | P302 Match: next-match card with IN/OUT/WATCH, collapsed admin strip, Teams link, prediction while open, compact squad with expandable groups | `viewNext` (+ `matchCardHtml`, `choiceHtml`, `bindMatch`, `admStrip`, `predHtml`, `squadBlock`) |
| `#/match/:id[/motm|predict]` | P302 Match detail (all panels) | `viewMatch` |
| `#/tactics[/:id]` | P303 Teams (line-up editor) | `viewTactics` / `renderTactics` |
| `#/live/:id` | P310 Live score | `viewLive` |
| `#/fixtures` | P304 Results (Table/Results switch at the top; admins get EDIT per row) | `viewFixtures` |
| `#/stats` | P305 Table (Table/Results switch at the top) | `viewStats` |
| `#/player/:id` | P306 Profile | `viewProfile` |
| `#/rate/:id` | P312 Picks (old matches: rate team-mates) | `viewRate` → `viewPicks` |
| `#/news` | P101 News | `viewNews` |
| `#/poll` | P320 Poll | `viewPoll` |
| `#/updates` | P190 What's new | `viewUpdates` |
| `#/email` | P180 Your email | `viewEmail` |
| `#/admin/:sub` | P399 Admin (`squad`, `matches`, `emails`, `activity`, `settings`) | `viewAdmin` |

The page number in the header comes from a chain of `location.hash.startsWith(...)` checks in `shell()`; add new pages there. Fastext tabs are the `TABS` array: Home (red) · Match (green) · Teams (yellow) · Table (cyan) · Admin (magenta). Pages without a tab light up their parent via `TAB_OF` (news/poll/updates/email → Home, live/rate → Match, player/fixtures → Table).

## 6. Data model (SQLite, `DATA_DIR/fudbal.db`)

| Table | What it holds | Key columns |
|---|---|---|
| `players` | Squad, spectators, guests | `name`, `phone` (unique), `position` GK/DEF/MID/FWD, `rating` (ability 0–10), `is_admin`, `pin_hash`, `active`, `is_guest`, `is_spectator`, `email`, `last_login_at`, `last_seen_at` |
| `sessions` | Login cookies | `token`, `player_id`, `elevated` (admin PIN used), `user_agent`, `last_seen_at` |
| `settings` | Key/value | `group_password`, `point_rules` (JSON), `country_code`, `rating_scale`, env-sync hashes |
| `matches` | One row per game | `starts_at` (**local time, no Z**), `location`, `team_size`, team names, formations, `lineup_published`, `status` upcoming/played/cancelled, `score_a/b`, `kicked_off_at`, `clock_started`, `ended_at`, `video_url`, `photo`, `photo_by`, `notes` |
| `attendance` | Who's in | PK (match, player); `status` in/out/watch, `updated_at` (order = waiting list), `paid`, `invited_by` (guests), `role` gk/out |
| `lineups` | Teams | PK (match, player); `team` A/B, `slot` (0 = GK) |
| `goals` | Live goals | `team` credited, `scorer_id`, `assist_id`, `own_goal`, `created_by`, `created_at` (= goal time, ISO Z) |
| `motm_votes` | MOTM | PK (match, voter) → `player_id` |
| `predictions` | Score guesses | PK (match, player); `a`, `b`, `flipped` |
| `ratings` | Team-mate ratings | PK (match, rater, player); `score` |
| `late_drops` | Late drop-outs | PK (match, player) |
| `picks` | Best attacker / defender / keeper picks | PK (match, voter, kind); `player_id` |
| `ability_log` | Ability engine history | `player_id`, `match_id` (NULL = manual), `delta` (raw move), `before`/`after` (as applied, clamped), `pick_term`, `result_term`, `stat_term` |
| `news` | News feed | `kind` (post, ability, motm, milestone, photo, video, poll), `title`, `body`, `player_id`, `match_id`, `pinned`, `ukey` (unique key so automatic posts happen once) |
| `polls`, `poll_options`, `poll_votes` | Polls (P320) | `closes_at` local time, `status` open/closed, `winner_id`; options with `name/place/link/note/added_by`; one vote per (poll, player) |

Times: `matches.starts_at` and `polls.closes_at` are local `YYYY-MM-DDTHH:MM` (server runs with `TZ=Europe/Belgrade`); everything else is ISO UTC with `Z`.

## 7. Rules and calculations

- **Points per played match** (`matchPoints`, defaults in `POINT_DEFAULTS`, editable in Admin → Settings): win 2, draw 1, loss 0, goal +0.5, assist +0.25, own goal −0.25, MOTM +1. **Keeper (slot 0):** +0.25 per clean 5-minute block, −0.25 per goal conceded, floored at 0, and only when ▶ Kick off was used and every goal against was recorded live. **Defenders** (position DEF that night, not in goal): the same at half rate (`def_block` +0.125, `def_conceded` −0.125 → `def_pts`).
- **Table** (`GET /api/stats`): apps, W/D/L, GF/GA, goals, assists, MOTM, points, PPG, rating average, sign-ups. Line-up only (players who were IN but not in a team don't get points). Guests and spectators excluded.
- **MOTM:** 24 h window after full time (`VOTE_HOURS`); ties = shared winners.
- **Ability engine** (`// ---------- ability engine ----------` in server.js, rules in `ABILITY_SPEC.md`): per played match and player, delta = K × (0.5 pick + 0.3 result + 0.2 stat), each term −1..+1, max ±0.25, only after 3 games; applied when the pick window closes (`abilityTick` every 5 min), re-applied after edits; OFF by default (`settings.ability_auto`); admin dry run / lock / recompute in Admin → Settings. `players.rating` is a real number shown with 1 decimal. The number is always `players.ability_base` (admin's starting value, set on manual edits) + the logged match deltas after `ability_base_key` in match order, clamped 0–10 as it goes (`rebuildAbility`); undo/redo/recompute rebuild from that, so nothing drifts at the clamp. Picks count only for players currently in that match's line-up (`validPicks`).
- **Ratings (old matches only):** 72 h window (`RATE_HOURS`), trimmed mean; feeds form (last 5 rated games, needs 2+) and admin ability suggestions.
- **Auto-balance** (frontend): strength = ability (`FORM_WEIGHT` is 0 since v33: form lives inside the ability engine); tries every split up to 20 players; best two GKs on opposite teams, GK always in goal; bench grows as needed.
- **Milestones / badges** (`announceMilestones`, `BADGES`): posted once per `ukey`, only for matches ended in the last 7 days.

## 8. How `server.js` is organised

Top to bottom: schema + migrations → helpers (phone normalising, password hashing, settings, env sync for `ADMIN_PHONE` / `ADMIN_NAME` / `GROUP_PASSWORD` / `ADMIN_PIN`) → tiny router → auth (`currentUser`, admin only counts when the PIN was used) → match logic (MOTM, predictions, ratings, `matchDetail`) → routes grouped by topic (login, players, matches, attendance, line-up, live score, full time, video, photo, predictions, ratings, to-do, guests, profile, backup, points, news, polls, activity, settings, stats) → HTTP server.

- `route(method, '/api/x/:id', (req, res, { user, body, params, query }) => …, { public, maxBody })`. Every route needs a logged-in user unless `public: true`.
- Errors: `bad('message')` → 400 with that text shown to the user as a toast; `new HttpError(403|404|409, msg)`; `requireAdmin(user)`.
- Replies: `send(res, status, json)`. Most match actions return `{ match: matchDetail(id, user) }` so the page redraws from one object.
- Background jobs: every 5 min `announceMotm()` + `announceMilestones()`; every 1 min `closeDuePolls()`. They also run at startup, after Full time and after goal edits on a played match (`refreshMilestones`), **not** on `GET /api/news`.
- `GET /api/backup` = whole DB via `VACUUM INTO` (photos are **not** included).

## 9. How `public/app.js` is organised

- Helpers at the top: `$`/`$$`, `esc()` (**always** escape user text in templates), `api(method, url, body)` (throws `Error(message)`), `toast()`, `fail()`, date formatters (`fmtDate`, `fmtShort`, `fmtTime`, `fmtStamp`).
- State `S` (`me`, `players`, `pmap`, `matches`, `nextId`, `news`…), loaders `loadPlayers()`, `loadMatches()`, `loadNews()`.
- `mount(tabId)` draws the shell (header, Fastext) and returns the `#view` element; each `viewX()` fills it with template strings and binds handlers with `$$(...).forEach(b => b.onclick = …)`.
- `modal(title, html, (root, close) => …)` for forms; `confirm()` for quick yes/no.
- `newsItem()` renders each news `kind`; `todoHtml()` renders to-do items by `type`.
- WhatsApp: build Serbian text (`videoText`, `photoText`, `pollText`, `newsShare`, `UPDATES[].sr`) and open `https://wa.me/?text=…`.
- **`UPDATES`** list (P190): add an entry (date, title, `en` lines, `sr` lines) whenever a feature ships.

## 10. Making a change: checklist

1. Read the relevant route(s) and view; reuse helpers and the existing CSS classes (`panel`, `panel-h`, `panel-b`, `btn`, `btn primary/ghost/danger/sm`, `tag`, `todo-item`, `news-item`, colour classes `y c g r m dim`).
2. New data: `CREATE TABLE IF NOT EXISTS` or `addCol(table, col, def)` near the other migrations. Never rename or drop.
3. Server route → frontend view → styles at the end of `style.css` → `UPDATES` entry → a line in the `CLAUDE.md` feature history.
4. Check syntax: `node --check server.js && node --check public/app.js`.
5. Test on a throwaway database, never the live one:
   ```bash
   DATA_DIR=/tmp/fudbal-test PORT=3917 ADMIN_PHONE=+381641111111 ADMIN_NAME=Test GROUP_PASSWORD=test node server.js
   ```
   Drive it with `curl -c/-b cookie.txt` against the API; for screens, headless Chrome at 390×844 (log in via `fetch('/api/login')`, then reload).
6. Tell the owner what changed and which files; push to `main` only when they say so, then confirm the deploy by fetching `/app.js` from the live URL and looking for the new code.

## 11. Gotchas

- A goal's time is when it was tapped unless a minute was given; `move_late_goals` at Full time still exists for goals tapped after the real end. Goal times must fall between kick-off and full time. **One minute rule** (`matchMinute` on both sides): 0:00–0:59 after kick-off is minute 1; match length = minutes rounded up (63:00 → 63'); a goal's minute never exceeds the length.
- `GET /api/matches` rows carry `in_count` (capped at capacity) and `waiting_count`; the response also has `next_id` and `last_id`.
- Goal routes: anyone while the match is upcoming and live is open; **admins only** once it is played (403 otherwise). `DELETE` of a missing goal is 404 and never touches the score; a hand-typed score is only overwritten when the match has live goals or the clock was started.
- A malformed URL (`/%E0%A4%A`) used to crash the process; the request handler now answers 400. Login attempts are rate-limited per IP **and** per phone.
- Tapping your current IN/OUT choice again does nothing; only the "clear my reply" link (with confirm) removes a reply.
- `starts_at` / `closes_at` are local strings; compare with `Date.parse()` on the server (Belgrade TZ) and in the browser (user's TZ, same city).
- Points and the table use the **line-up**; MOTM/rating eligibility uses line-up ∪ IN (`playedIds`) plus watchers.
- Guests can't log in; spectators can't play; both are left out of the table.
- Photos live on the Railway volume (500 MB) and are not in the backup file.
- `CLAUDE.md` is **not** committed to git; this guide is.
- The `mockups/` folder (design mockups) is not deployed and not committed.
