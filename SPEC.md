# Statistika Agwnwn — Spec

Offline basketball statistics app for an Android tablet. One operator records full stats for both teams live during a game.

## Decisions (from Q&A, 2026-10-20)

| Topic | Decision |
|---|---|
| Device | Android tablet, landscape only (changed 2026-10-22; Android 16 ignores the manifest lock on large screens, so the tablet's rotation lock holds it) |
| Stack | PWA: Vite + React + TypeScript, IndexedDB via Dexie, vite-plugin-pwa |
| Hosting | GitHub Pages (HashRouter, base path); fully offline after first install |
| Entry | Live, single operator, both teams fully |
| Stat depth | Full box score + play-by-play + shot chart. Every box score has the same columns, in this order (changed 2026-10-23): player, PTS, FT, FT%, 2PT, 2P%, 3PT, 3P%, FG, FG%, then MIN and the rest |
| Game clock | Optional per game (start/stop; events get game time when on) |
| Substitutions | Tracked per team (changed 2026-10-22): the live screen shows only the five on the court. A new game starts by picking each team's starting five, which is always stored at the tip-off (1st quarter, full time, ahead of everything), even when picked after plays were entered; a Substitution button swaps players and stores a time, the game clock's by default and typed in (optional) without it. Minutes played (MIN) come from these times; a player's minutes are unknown ("–") when a stint has no time, and a team that never picked a five shows its whole roster with no minutes. No +/- |
| Rules | FIBA: 4×10, OT 5 min, foul-out at 5, team-foul penalty from the 5th foul in a quarter. The live scoreboard shows each team's fouls in the quarter as 5 lights in the team's color plus the number of fouls (which keeps counting past five); the 5th light, the first foul with free throws, is red |
| Shot entry | Court spot → player → action; each team has its own half court, always shown above its roster on the live screen with the team's shots so far (made/missed, like the game report); a Heatmap button next to each court switches that court to the zone heatmap; below it, quarter buttons (All, 1st–4th, and one button for all overtimes once there is one) show only that quarter's shots, on the heatmap too (added 2026-10-22); while a player is chosen for a play, their court shows only that player's shots, with their number and FG made/attempts beside it (changed 2026-10-22) |
| Chaining | Skippable follow-up prompts (see Input flow) |
| Opponents | Saved reusable teams, or create one at game time and keep it |
| Players | A player is one record (its id), whatever number they wear (added 2026-11-14). A different number in one game is stored on that game, set from "Players in this game" in the live substitution window or on the game page; that game's screens and PDF show it, and all stats stay together. Adding a player whose name the team already has (accents, case and word order ignored) asks first: in a live game it offers the existing player, in the number typed for this game. A team page flags players with the same name, and Merge makes two players one: the second's games and events go to the first, keeping the number worn in each game; refused when both played in the same game. "Players in this game" also leaves a player out of one game (added 2026-11-28): gone from that game's roster and screens, still in the team, and put back with one tap; a player with events in the game stays in it |
| Team colors | Each team has up to two optional colors, set on its page (added 2026-10-30). A swatch of them goes next to the team's name everywhere, and in a game each side is shown in its team's color instead of the fixed home blue / away orange: scores, rosters, team-foul lights, play-by-play, the PDF. Where a color doesn't read on the background (light, dark theme, navy scoreboard), the team's other color is used if the main one is white, gray or black, else the main one made darker or lighter. When both teams' colors look alike, my team (else the home team) keeps its own and the other team takes its other color, else a default. Team-foul lights never look like the red 5th light |
| Fouls | Type: personal / shooting / offensive / technical / unsportsmanlike + fouled player |
| Extras | Coach/bench technicals, FIBA PIR (exact, via prompts) |
| Not tracked | Timeouts, team rebounds/turnovers, possession arrow |
| Organization | Season → Competition → Game; a season has at most one competition of each kind: League, Cup, Friendlies, Other (new seasons start with the first three; names are editable and unique per season) |
| Role | Coach/staff of one team ("my team"), opponents secondary. Several teams of mine are possible (added 2026-11-09): they can be in unrelated leagues, so each lives in its own IndexedDB database (`statistika` for the first, `statistika-<time>` for the others) with its own seasons, opponents, games, settings and backups, and nothing is shared. Settings → "My teams" lists them (games, last backup), adds one, opens another (the app reloads on the games list) or deletes one that isn't open. With more than one, the header shows the open team's name |
| Views | Game box score + play-by-play, player profile, team season stats (shot chart with a 2PT/3PT filter and a zone heatmap: 11 court zones, each with made/attempts and FG%, colored hot/cold against 1 point per shot; below it the same chart for each quarter, each with its own filter and heatmap, and one for all overtimes once there are any, added 2026-10-30), head-to-head vs opponent. The game's play-by-play can be narrowed to one player of each team (added 2026-10-30) |
| Export | PDF box score, via a print stylesheet and Android's "Save as PDF" (handles Greek text with no embedded font). Before printing, a window picks which parts go in, listed as on the page; the game report and the team stats page (added 2026-11-14) share it, and each remembers its last choice. Besides the whole game's shot chart, the game report (on screen and in the PDF) has a small court per period for each team with that period's made/missed shots and its FG, 2PT and 3PT made/attempts; each overtime gets its own court (added 2026-10-23) |
| Backup | Export/import the open team's DB as .json (the file name has the team's name), plus a reminder when the last backup is older than N days. Restoring a backup of a different team of mine asks first |
| Language | Greek + English, switchable |

## Input flow

1. Tap the spot on a team's half court, then one of that team's players: home court and roster on the left, away on the right. Tapping the same court again moves the spot; tapping the other team's court starts the play over for that team.
   - A spot is for the player whose court it was tapped on: switching to a player of the other team drops it, and a field goal without a spot asks for one on the shooter's court only.
   - The action buttons are always shown until a play is under way, so the action can also come first: action, spot and player in any order (changed 2026-10-22). The chosen action is filled in; tapping another one replaces it.
   - Shortcut: tap a player first to skip the spot (e.g. free throws).
2. Tap an action: `2PT✓ 2PT✗ 3PT✓ 3PT✗ FT✓ FT✗ OREB DREB AST STL BLK TOV FOUL`
   - With a spot, the 2PT or 3PT buttons for that zone are outlined.
   - The spot is stored on the player's event (shot, rebound, steal, turnover, foul…), never on free throws.
3. Field goals without a spot: an optional court tap for the shot chart (Skip button).
   - A standalone block with a spot takes 2PT/3PT from the spot instead of asking.
4. Chained prompts, each with a "none/skip" option:
   - Made FG → *Assist by?* (teammates)
   - Missed FG → *Blocked by?* (opponents) → *Rebound by?* (both rosters; OREB/DREB inferred)
   - FOUL → *Type?* → *Fouled who?* (opponents) → shooting foul → *How many FTs?* → each FT made/missed → last FT missed → *Rebound by?*
   - STL → *Stolen from?* (creates that opponent's TOV)
   - Offensive foul also counts as a TOV
5. Team-level button: coach/bench technical.
   - Substitution (in place of a sixth player): tap who goes out and who comes in, with the time left in the period. Stored as SUB_OUT/SUB_IN events in one undo group; the starting five are SUB_IN events. The button turns red while a fouled-out player is still on the court.
6. Undo the last event; edit or delete any event from the play-by-play log.
   - In the live log (added 2026-11-28), ✎ edits a whole play (undo group): the player of each event, 2PT/3PT, made/missed,
     foul type, who was fouled, coach/bench, and a substitution's time; an event can be taken out of the play, a substitution
     only goes whole. The choices are the players on the court just before the play. Parts that belong together follow:
     a block is on the shooter, a play's free throws are one shooter's, a rebound after a miss is offensive for the shooting
     team and defensive for the other, an offensive foul's turnover is the fouler's (and an offensive foul stays one).
   - A play that could never have been entered live is not saved (an assist without a teammate's basket or on one's own,
     a block on a made shot, a rebound after a made shot, an offensive foul without the turnover).
   - What the edit changes for the rest of the game is listed before saving (someone going out who isn't on the court,
     coming in who is, more than five on it, plays by or on players not on it), and saving then needs "Save anyway":
     fixing a wrong substitution can take more than one edit. Only problems the edit brings count, not ones already there.
   - Not while a play is being entered. Saving is refused when the stored play changed since the edit began.

## FIBA foul logic

- Player disqualified at 5 fouls, or 2 T, or 2 U, or 1 T + 1 U.
- Coach disqualified at 2 C, or 3 total (B + C).
- Team fouls reset each quarter; overtime continues the Q4 count. Bonus indicator from the 5th team foul.

## PIR

`(PTS + REB + AST + STL + BLK + FoulsDrawn) − (FGmissed + FTmissed + TOV + ShotsBlocked + FoulsCommitted)`

## Data model (event-sourced; all stats are derived from events)

- `seasons` {id, name}
- `competitions` {id, seasonId, kind?: league|cup|friendly|other, name} (kind is missing on older records and inferred from the name)
- `teams` {id, name, isMine, colors?: up to two #rrggbb, main first}
- `players` {id, teamId, name, number, position?, active}
- `games` {id, competitionId, date, homeTeamId, awayTeamId, clockEnabled, status: draft|live|finished, roster: {home: playerId[], away: playerId[]}, numbers?: {playerId: number worn in this game, when not their own}}
- `events` {id, gameId, seq, period, clockMs?, teamId, playerId?, type, made?, points?, x?, y?, foulType?, parentEventId?}
- `meta` {lastBackupAt, language, ...}

Call `navigator.storage.persist()` on startup to reduce the chance of the browser evicting the data.
