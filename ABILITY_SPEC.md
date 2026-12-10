# Ability 2.0: spec (2026-12-10, approved by the owner, being built as v33)

Goal: ability (0–10) moves by itself, slowly, from fair signals, so admins don't have to change numbers by hand, defenders and keepers get credit without scoring, and players have less work after a game.

Nothing here changes MOTM, points for goals/assists/wins, or the look of the app. Everything is additive (new tables and columns, old `ratings` table kept for history).

---

## 1. Picks replace the 0–10 ratings (P312)

- After full time, for 72 h (same window as ratings today), everyone who played or watched picks **three players**, each one tap, never themselves:
  - ⚔ **Best attacker** (any outfield player of either team)
  - 🛡 **Best defender** (any outfield player of either team; a MID can be picked here, it's about what they did that night)
  - 🧤 **Best keeper** (the players who were in goal, slot 0 or role `gk`; skipped if only one keeper played... no: still ask, one option)
- Picks are private until the window closes, changeable until then. Results then show on the match page: `Picks · Attack MITROVIC 5 · Defence NIKOLIC 4 · Keeper PETROVIC 7`.
- To-do row: "PICK THE BEST 3 · Whites 5-4 Colours · 71h left" replaces "Rate the players".
- Data: table `picks(match_id, voter_id, kind 'attack'|'defence'|'keeper', player_id)`, PK (match, voter, kind). Route `POST /api/matches/:id/picks {attack, defence, keeper}` (any may be null), `matchDetail.picks` = `{ mine, open, closes_at, results: {attack:[{player_id, n}], …} }` after close.
- **Pick share** for a player in a match, per kind = votes for them ÷ votes cast in that kind. `best_share` = their highest share across kinds.
- WhatsApp alert text (Serbian) for admins: "Glasanje za najbolje igrace je otvoreno: …".

## 2. Defence points in the league table

Keepers already earn +0.25 per clean 5-minute block and −0.25 per goal conceded (floored at 0, only when ▶ Kick off was used and goals were recorded live). Add the same for defenders at half weight:

- Who: players whose position that night is **DEF** (`effPos`: position DEF and not in goal).
- `def_block` +0.125 per clean 5-minute block, `def_conceded` −0.125 per goal against, floored at 0 per match. Same "live goals only" rule as keepers.
- Example: 60-minute game, 3 conceded, 9 of 12 blocks clean → 1.125 − 0.375 = **0.75 pts**. A striker with 2 goals gets 1.0. A defender in a 1-0 win gets ~1.25.
- Both numbers editable in Admin → Settings → point rules (`POINT_DEFAULTS`), shown in "How points work" on the Table page.
- Table gets a `DEF` column next to `GK` (or one `CS` column for both) and the profile a "defence points" line.

## 3. Three signals that move ability

Computed per played match for every player in the line-up. Each signal is a number from −1 (bad) to +1 (great).

### 3a. Picks signal (weight 50 %)
`pickTerm = clamp(best_share × 2 − 0.3, −0.3, +1)`
- no picks at all → −0.3 (mild), 15 % of the votes → 0, 50 % → +0.7, 65 %+ → +1.
- Skipped (weight redistributed) when fewer than 4 people voted.

### 3b. Results signal (weight 30 %), Elo-style
- Before kick-off (at publish), expected result from the two teams' strength totals (the same numbers auto-balance uses): `expected_A = 1 / (1 + 10^((S_B − S_A) / 12))`. A 2-point gap in totals ≈ 60/40; equal teams = 50/50.
- Actual: win 1, draw 0.5, loss 0 (goal difference ignored).
- `resultTerm = clamp((actual − expected) × 2, −1, +1)` for every player of that team. Winning as the underdog counts more than winning as the favourite; the favourite losing hurts.
- Stored on the match at publish: `matches.expected_a` (so later line-up edits don't rewrite history).

### 3c. Stats signal (weight 20 %), by position that night
- **FWD / MID:** `(goals + 0.5 × assists)` in the match minus the group average for that position over the last 10 matches, divided by 1.5, clamped. Own goals count −1.
- **DEF:** team goals-against rate vs the group: `defScore = (avgGA − teamGA) / avgGA`, clamped, where rates are goals per hour (needs kick-off + live goals; otherwise 0).
- **GK:** same `defScore` with full weight, plus −0.2 if they conceded 2+ more than the other keeper.
- Skipped (weight redistributed) when the match had no live goals.

### 3d. The move
```
delta = 0.25 × (0.5 × pickTerm + 0.3 × resultTerm + 0.2 × statTerm)
```
- Never more than ±0.25 per match, so about ±1 over 10 games if someone is consistently better or worse than their number.
- Only for players with **3+ played matches**; before that ability stays at the admin's starting number.
- Applied when the pick window closes (72 h after full time) and recomputed when goals, full time or the line-up of that match are edited later (same hook as `refreshMilestones`).
- Stored as a real number (`players.rating` keeps being the live value, 1 decimal shown: "7.2"). Auto-balance uses it directly; `FORM_WEIGHT` goes to 0 because form is now inside ability. The `Rtg` column becomes `Abl` with the 1-decimal value and a ▲/▼ trend for the last 5 games.
- History: table `ability_log(player_id, match_id, before, after, pick_term, result_term, stat_term, created_at)` so the profile can say why.
- News: "ABILITY UP / DOWN" when a whole number is crossed (existing `ability` news kind, ukey `abl:<player>:<n>`).

## 4. What players see

- Profile: `ABILITY 7.2 ▲ (+0.4 in the last 5)` and a plain "Why" line: *"Picked best defender in 4 of the last 6 · teams won 60 % · 4 goals against per hour vs group 6."*
- Match page after the window: the three pick results and, for each player, nothing else (no public deltas, to avoid arguments).
- Table: `Abl` column, `DEF` points column.

## 5. Admin controls (P399 → Settings → Ability)

- **Auto ability ON/OFF** (`settings.ability_auto`, default OFF).
- **Dry run** table before switching on: for the last 6 played matches, what each player's ability would have done (uses MOTM + old ratings as a stand-in for picks until real picks exist). Lets you sanity-check the numbers with real data.
- Per player: **lock** (`players.ability_locked`, auto moves skipped, shown as 🔒), manual set (still allowed; logs an `admin` entry in `ability_log`).
- Weights and K (0.25) editable, with "Reset to defaults".
- "Recompute season" button: replays all played matches from the stored starting values (for after a rule change).

## 6. Rollout

1. Build picks (§1) and defence points (§2) first: they're useful on their own and use existing data (role per match, live goals with minutes, the vote-page pattern from MOTM).
2. Then the ability engine (§3) with the dry run, OFF by default.
3. Turn it on after 2–3 weeks of real picks and a look at the dry run.
4. `UPDATES` entries + `APP_GUIDE.md` §7 rules + `CLAUDE.md` history line for each step.

## 7. Owner decisions (2026-12-10)

- Switch to picks straight away; the old 0–10 rating page stays only for matches that ended before 2026-12-10.
- Pick results are public as the top 3 per category, no zeros shown.
- Defence points for DEF only (not MID).
