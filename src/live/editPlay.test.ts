import { describe, expect, it } from 'vitest'
import type { GameEvent, Side } from '../db/types'
import { blocksSave, changePlayer, gameProblems, newProblems, normalizePlay, onCourtBefore, sameEvent, withPlay } from './editPlay'

let id = 0
function ev(group: number, side: Side, type: GameEvent['type'], playerId?: number, more: Partial<GameEvent> = {}): GameEvent {
  id++
  return { id, gameId: 1, seq: id, group, period: 1, side, type, createdAt: 0, ...(playerId != null ? { playerId } : {}), ...more }
}

/** Home 1–5 and away 11–15 start; 6 and 16 are on the bench */
function start(): GameEvent[] {
  return [
    ...[1, 2, 3, 4, 5].map(p => ev(1, 'home', 'SUB_IN', p)),
    ...[11, 12, 13, 14, 15].map(p => ev(2, 'away', 'SUB_IN', p)),
  ]
}

const codes = (ps: { code: string }[]) => ps.map(p => p.code)

describe('edit play', () => {
  it('finds nothing wrong in a game entered live', () => {
    const events = [
      ...start(),
      ev(3, 'home', 'FG2', 1, { made: true }), ev(3, 'home', 'AST', 2),
      ev(4, 'away', 'FG3', 11, { made: false }), ev(4, 'home', 'BLK', 3, { targetPlayerId: 11 }), ev(4, 'home', 'DREB', 4),
      ev(5, 'home', 'FOUL', 5, { foulType: 'S', targetPlayerId: 12 }), ev(5, 'away', 'FT', 12, { made: true }),
      ev(5, 'away', 'FT', 12, { made: false }), ev(5, 'away', 'OREB', 13),
      ev(6, 'away', 'FOUL', 14, { foulType: 'O', targetPlayerId: 1 }), ev(6, 'away', 'TOV', 14),
      ev(7, 'home', 'SUB_OUT', 5), ev(7, 'home', 'SUB_IN', 6),
      ev(8, 'home', 'TOV', 6), ev(8, 'away', 'STL', 15),
    ]
    expect(gameProblems(events)).toEqual([])
  })

  it('refuses a play that could not have been entered', () => {
    const made = ev(3, 'home', 'FG2', 1, { made: true })
    const ast = ev(3, 'home', 'AST', 2)
    const events = [...start(), made, ast]
    // The basket turned into a miss, so the assist has nothing to go with
    const problems = newProblems(events, 3, [{ ...made, made: false }, ast])
    expect(codes(problems)).toEqual(['assistNoBasket'])
    expect(problems.every(blocksSave)).toBe(true)
    expect(codes(gameProblems([ev(9, 'home', 'FG2', 1, { made: true }), ev(9, 'home', 'AST', 1)]))).toEqual(['assistOwnBasket'])
    expect(codes(gameProblems([ev(9, 'away', 'FG2', 11, { made: true }), ev(9, 'home', 'BLK', 3)]))).toEqual(['blockOnMade'])
    expect(codes(gameProblems([ev(9, 'away', 'FT', 11, { made: true }), ev(9, 'home', 'DREB', 3)]))).toEqual(['reboundAfterMade'])
    expect(codes(gameProblems([ev(9, 'away', 'FOUL', 11, { foulType: 'O' })]))).toEqual(['offensiveFoulNoTurnover'])
  })

  it('warns when a substitution no longer adds up for the rest of the game', () => {
    const subOut = ev(3, 'home', 'SUB_OUT', 5)
    const subIn = ev(3, 'home', 'SUB_IN', 6)
    const later = ev(4, 'home', 'FG2', 6, { made: true })
    const events = [...start(), subOut, subIn, later, ev(5, 'home', 'SUB_OUT', 6), ev(5, 'home', 'SUB_IN', 5)]
    // Player 4 went out instead of 5: then 6 comes in fine, but 5 comes back in while still on the court
    const edited = [{ ...subOut, playerId: 4 }, subIn]
    const problems = newProblems(events, 3, edited)
    expect(codes(problems)).toEqual(['subInAlreadyOn'])
    expect(problems.some(blocksSave)).toBe(false)
    // Someone came in who was on the court already: then 6 shoots and goes out without being on it
    expect(codes(newProblems(events, 3, [subOut, { ...subIn, playerId: 1 }]))).toEqual(['subInAlreadyOn', 'notOnCourt', 'subOutNotOn'])
    // Nobody went out: six are on the court, and 5 comes back in while still on it
    expect(codes(newProblems(events, 3, [subIn]))).toEqual(['overFive', 'subInAlreadyOn'])
  })

  it('keeps only the problems an edit brings', () => {
    // Away was never subbed in, so their plays can't be checked; home's six on the court was already there
    const events = [...start().slice(0, 5), ev(3, 'home', 'SUB_IN', 6), ev(4, 'away', 'FG2', 99, { made: true })]
    expect(codes(gameProblems(events))).toEqual(['overFive'])
    expect(newProblems(events, 4, [{ ...events[6], made: false }])).toEqual([])
  })

  it('gives an event to another player with what goes with them', () => {
    const shot = ev(3, 'away', 'FG2', 11, { made: false, x: 1, y: 2 })
    const blk = ev(3, 'home', 'BLK', 3, { targetPlayerId: 11 })
    const reb = ev(3, 'away', 'OREB', 12, { x: 3, y: 4 })
    // The block follows the shooter
    expect(changePlayer([shot, blk, reb], shot.id!, 'away', 13)[1].targetPlayerId).toBe(13)
    // A rebound taken by the other team is defensive, and loses the spot on the old team's court
    const taken = changePlayer([shot, blk, reb], reb.id!, 'home', 4)[2]
    expect(taken).toMatchObject({ side: 'home', playerId: 4, type: 'DREB' })
    expect(taken.x).toBeUndefined()

    const foul = ev(5, 'home', 'FOUL', 5, { foulType: 'S', targetPlayerId: 12 })
    const ft1 = ev(5, 'away', 'FT', 12, { made: true })
    const ft2 = ev(5, 'away', 'FT', 12, { made: true })
    expect(changePlayer([foul, ft1, ft2], ft2.id!, 'away', 14).map(e => e.playerId)).toEqual([5, 14, 14])

    const oFoul = ev(6, 'away', 'FOUL', 14, { foulType: 'O' })
    const tov = ev(6, 'away', 'TOV', 14)
    expect(changePlayer([oFoul, tov], oFoul.id!, 'away', 15).map(e => e.playerId)).toEqual([15, 15])
  })

  it('turns a rebound offensive or defensive by who missed', () => {
    const miss = ev(3, 'home', 'FT', 1, { made: false })
    expect(normalizePlay([miss, ev(3, 'home', 'DREB', 2)])[1].type).toBe('OREB')
    expect(normalizePlay([miss, ev(3, 'away', 'OREB', 12)])[1].type).toBe('DREB')
    // A rebound on its own keeps the type it was given
    expect(normalizePlay([ev(4, 'home', 'DREB', 2)])[0].type).toBe('DREB')
  })

  it('replaces a play within the game and finds who was on the court before it', () => {
    const events = [...start(), ev(3, 'home', 'SUB_OUT', 5), ev(3, 'home', 'SUB_IN', 6), ev(4, 'home', 'TOV', 6), ev(4, 'away', 'STL', 11)]
    const [tov] = events.filter(e => e.type === 'TOV')
    expect(withPlay(events, 4, [tov]).map(e => e.type).slice(-2)).toEqual(['SUB_IN', 'TOV'])
    const on = onCourtBefore(events, 4)
    expect(on.home?.sort()).toEqual([1, 2, 3, 4, 6])
    expect(onCourtBefore(events, 1)).toEqual({ home: null, away: null })
  })

  it('compares events whatever the order of their fields', () => {
    const a = ev(3, 'home', 'FG2', 1, { made: true })
    expect(sameEvent(a, { ...a })).toBe(true)
    expect(sameEvent(a, JSON.parse(JSON.stringify({ made: true, ...a })))).toBe(true)
    expect(sameEvent(a, { ...a, made: false })).toBe(false)
    const { x: _x, ...noSpot } = { ...a, x: 1 }
    expect(sameEvent(noSpot, { ...a, x: 1 })).toBe(false)
  })
})
