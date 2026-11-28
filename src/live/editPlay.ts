import type { GameEvent, Side } from '../db/types'
import { opposite } from '../stats/rules'

/**
 * Editing a play (an undo group) after it was entered. A play is several events that belong together
 * (a shot and its assist, a foul and its free throws), so an edit keeps them agreeing with each other,
 * and is checked against the whole game, since a substitution changes who is on the court from then on.
 */

/** A play that could never have been entered live; such an edit is not saved */
export type PlayProblem =
  | 'assistNoBasket'
  | 'assistOwnBasket'
  | 'blockOnMade'
  | 'reboundAfterMade'
  | 'offensiveFoulNoTurnover'

/** Who is on the court no longer adds up; an edit may need several steps to fix a substitution, so this only warns */
export type LineupProblem = 'subOutNotOn' | 'subInAlreadyOn' | 'overFive' | 'notOnCourt' | 'targetNotOnCourt'

export type ProblemCode = PlayProblem | LineupProblem

export interface Problem {
  code: ProblemCode
  /** The event it is about; for too many on the court, the first event of the substitution */
  event: GameEvent
  side?: Side
  /** Tells the same problem apart before and after an edit */
  key: string
}

const PLAY_PROBLEMS: ProblemCode[] = ['assistNoBasket', 'assistOwnBasket', 'blockOnMade', 'reboundAfterMade', 'offensiveFoulNoTurnover']

export function blocksSave(p: Problem): boolean {
  return PLAY_PROBLEMS.includes(p.code)
}

const SIDES: Side[] = ['home', 'away']
const isFieldGoal = (e: GameEvent) => e.type === 'FG2' || e.type === 'FG3'
const isShot = (e: GameEvent) => isFieldGoal(e) || e.type === 'FT'
export const isSub = (e: GameEvent) => e.type === 'SUB_IN' || e.type === 'SUB_OUT'

/** The game's events cut into plays, in order */
export function plays(events: GameEvent[]): GameEvent[][] {
  const out: GameEvent[][] = []
  for (const ev of events) {
    const last = out[out.length - 1]
    if (last && last[0].group === ev.group) last.push(ev)
    else out.push([ev])
  }
  return out
}

/** What within one play could never have been entered live */
export function playProblems(play: GameEvent[]): Problem[] {
  const problems: Problem[] = []
  const add = (code: ProblemCode, event: GameEvent) => problems.push({ code, event, key: `${code}:${event.id}` })
  let lastShot: GameEvent | undefined
  for (const ev of play) {
    switch (ev.type) {
      case 'FG2':
      case 'FG3':
      case 'FT':
        lastShot = ev
        break
      case 'AST': {
        const basket = play.find(e => isFieldGoal(e) && e.made && e.side === ev.side)
        if (!basket) add('assistNoBasket', ev)
        else if (basket.playerId === ev.playerId) add('assistOwnBasket', ev)
        break
      }
      case 'BLK':
        if (play.find(e => isFieldGoal(e) && e.side !== ev.side)?.made) add('blockOnMade', ev)
        break
      case 'OREB':
      case 'DREB':
        if (lastShot?.made) add('reboundAfterMade', ev)
        break
      case 'FOUL':
        if (ev.foulType === 'O' && !play.some(e => e.type === 'TOV' && e.side === ev.side && e.playerId === ev.playerId)) {
          add('offensiveFoulNoTurnover', ev)
        }
        break
    }
  }
  return problems
}

/** Everything in a game's events that doesn't add up: each play on its own, and who is on the court through the game */
export function gameProblems(events: GameEvent[]): Problem[] {
  const problems: Problem[] = []
  const add = (code: ProblemCode, event: GameEvent, side?: Side) =>
    problems.push({ code, event, side, key: `${code}:${event.id}${side ? `:${side}` : ''}` })
  // Players on the court; null for a team whose substitutions aren't tracked
  const on: Record<Side, Set<number> | null> = { home: null, away: null }
  for (const play of plays(events)) {
    for (const ev of play) {
      if (isSub(ev)) {
        if (ev.playerId == null) continue
        const court = (on[ev.side] ??= new Set())
        if (ev.type === 'SUB_OUT') {
          if (!court.has(ev.playerId)) add('subOutNotOn', ev)
          court.delete(ev.playerId)
        } else {
          if (court.has(ev.playerId)) add('subInAlreadyOn', ev)
          court.add(ev.playerId)
        }
        continue
      }
      const own = on[ev.side]
      const theirs = on[opposite(ev.side)]
      if (ev.playerId != null && own && !own.has(ev.playerId)) add('notOnCourt', ev)
      if (ev.targetPlayerId != null && theirs && !theirs.has(ev.targetPlayerId)) add('targetNotOnCourt', ev)
    }
    if (play.some(isSub)) for (const side of SIDES) if ((on[side]?.size ?? 0) > 5) add('overFive', play[0], side)
    problems.push(...playProblems(play))
  }
  return problems
}

/** The game's events with one play replaced by its edited events; events left out of the edit are gone */
export function withPlay(events: GameEvent[], group: number, play: GameEvent[]): GameEvent[] {
  const edited = new Map(play.map(e => [e.id, e]))
  return events.flatMap(e => (e.group !== group ? [e] : edited.has(e.id) ? [edited.get(e.id)!] : []))
}

/** The problems an edit of a play would bring, that the game didn't already have */
export function newProblems(events: GameEvent[], group: number, play: GameEvent[]): Problem[] {
  const before = new Set(gameProblems(events).map(p => p.key))
  return gameProblems(withPlay(events, group, play)).filter(p => !before.has(p.key))
}

/** Keep the events of a play agreeing: a block is on the shooter, and a rebound after a miss is offensive for the shooting team */
export function normalizePlay(play: GameEvent[]): GameEvent[] {
  const fieldGoal = play.find(isFieldGoal)
  let lastShot: GameEvent | undefined
  return play.map(ev => {
    if (isShot(ev)) {
      lastShot = ev
      return ev
    }
    if (ev.type === 'BLK' && fieldGoal && fieldGoal.side !== ev.side) return { ...ev, targetPlayerId: fieldGoal.playerId }
    if ((ev.type === 'OREB' || ev.type === 'DREB') && lastShot) return { ...ev, type: ev.side === lastShot.side ? 'OREB' : 'DREB' }
    return ev
  })
}

/** An event done by another player; the spot was on the old team's court, so it goes when the team changes */
function byPlayer(ev: GameEvent, side: Side, playerId: number): GameEvent {
  if (side === ev.side) return { ...ev, playerId }
  const { x: _x, y: _y, ...rest } = ev
  return { ...rest, side, playerId }
}

/** The play after one of its events is given to another player, with what goes with that player */
export function changePlayer(play: GameEvent[], eventId: number, side: Side, playerId: number): GameEvent[] {
  const changed = play.find(e => e.id === eventId)
  if (!changed) return play
  return normalizePlay(play.map(e => {
    if (e.id === eventId) return byPlayer(e, side, playerId)
    // The free throws of a play are all one shooter's
    if (changed.type === 'FT' && e.type === 'FT') return { ...e, playerId }
    // An offensive foul is also the fouler's turnover
    if (changed.type === 'FOUL' && changed.foulType === 'O' && e.type === 'TOV' && e.side === changed.side && e.playerId === changed.playerId) {
      return { ...e, playerId }
    }
    return e
  }))
}

/** Same event, whatever order its fields were stored in */
export function sameEvent(a: GameEvent, b: GameEvent): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof GameEvent>
  for (const k of keys) if (a[k] !== b[k]) return false
  return true
}

/** The players on the court for each team just before a play; null for a team whose substitutions aren't tracked */
export function onCourtBefore(events: GameEvent[], group: number): Record<Side, number[] | null> {
  const on: Record<Side, Set<number> | null> = { home: null, away: null }
  for (const ev of events) {
    if (ev.group === group) break
    if (!isSub(ev) || ev.playerId == null) continue
    const court = (on[ev.side] ??= new Set())
    if (ev.type === 'SUB_IN') court.add(ev.playerId)
    else court.delete(ev.playerId)
  }
  return { home: on.home && [...on.home], away: on.away && [...on.away] }
}
