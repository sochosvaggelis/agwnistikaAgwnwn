import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useI18n } from '../i18n'
import { db } from '../db/db'
import type { Game, GameEvent, Player, Side, Team } from '../db/types'
import { playerLabel, sortPlayers } from '../db/repo'
import { hasGameEvents, numberInGame } from '../db/players'
import { Modal } from './Modal'
import { TeamName } from './TeamSwatch'

/**
 * Who is in a game and the numbers they wear in it. A different number, or leaving a player out, changes only this game:
 * the player stays one, in the team, with all their stats together.
 */
export function GamePlayersModal({ game, events, sides, teams, onSave, onLeaveOut, onPutBack, onClose }: {
  game: Game
  events: GameEvent[]
  sides: Side[]
  /** Home and away */
  teams: (Team | undefined)[]
  onSave: (player: Player, number: string) => void
  onLeaveOut: (player: Player) => void
  onPutBack: (side: Side, player: Player) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  // The game's players with their own numbers, and both teams' players; a player of another team in the roster shows too, to be left out
  const found = useLiveQuery(async () => {
    const [inGame, ofTeams] = await Promise.all([
      db.players.bulkGet([...game.roster.home, ...game.roster.away]),
      db.players.where('teamId').anyOf(game.homeTeamId, game.awayTeamId).toArray(),
    ])
    return { inGame: inGame.filter((p): p is Player => !!p), ofTeams }
  }, [game.roster, game.homeTeamId, game.awayTeamId])
  const byId = useMemo(() => new Map((found?.inGame ?? []).map(p => [p.id!, p])), [found])
  if (!found) return null

  return (
    <Modal title={t('game.players')} onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>{t('common.close')}</button>}>
      <p className="hint">{t('game.playersHint')}</p>
      {sides.map(side => {
        const teamId = side === 'home' ? game.homeTeamId : game.awayTeamId
        const out = sortPlayers(found.ofTeams.filter(p =>
          p.teamId === teamId && p.active && !game.roster.home.includes(p.id!) && !game.roster.away.includes(p.id!)))
        return (
          <section key={side}>
            {sides.length > 1 && <h3><TeamName team={teams[side === 'home' ? 0 : 1]} /></h3>}
            <table className="simple-table numbers-table">
              <tbody>
                {sortPlayers(game.roster[side].map(id => byId.get(id)).filter((p): p is Player => !!p)).map(p => (
                  <NumberRow
                    key={p.id}
                    player={p}
                    worn={numberInGame(p, game)}
                    played={hasGameEvents(events, p.id!)}
                    onSave={n => onSave(p, n)}
                    onLeaveOut={() => onLeaveOut(p)}
                  />
                ))}
              </tbody>
            </table>
            {out.length > 0 && (
              <>
                <h4 className="left-out-head">{t('game.leftOut')}</h4>
                <div className="left-out">
                  {out.map(p => (
                    <button key={p.id} className="btn btn-sm" onClick={() => onPutBack(side, p)}>＋ {playerLabel(p)}</button>
                  ))}
                </div>
              </>
            )}
          </section>
        )
      })}
    </Modal>
  )
}

function NumberRow({ player, worn, played, onSave, onLeaveOut }: {
  player: Player
  worn: string
  /** Has events in the game, so can't be left out of it */
  played: boolean
  onSave: (number: string) => void
  onLeaveOut: () => void
}) {
  const { t } = useI18n()
  const [number, setNumber] = useState(worn)
  const changed = number.trim() !== '' && number.trim() !== player.number
  return (
    <tr>
      <td className="numbers-input">
        <input
          inputMode="numeric"
          value={number}
          placeholder={player.number}
          aria-label={t('common.number')}
          onChange={e => setNumber(e.target.value)}
          onBlur={() => number.trim() !== worn && onSave(number)}
        />
      </td>
      <td>
        {player.name || '–'}
        {changed && <span className="muted"> · {t('game.ownNumber', { n: player.number || '–' })}</span>}
      </td>
      <td className="num">
        {played
          ? <span className="muted" title={t('game.cantLeaveOut')}>{t('game.hasPlays')}</span>
          : <button className="btn btn-sm" onClick={onLeaveOut}>✕ {t('game.leaveOut')}</button>}
      </td>
    </tr>
  )
}
