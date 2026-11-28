import { useMemo, useState } from 'react'
import type { FoulType, Game, GameEvent, Player, Side, Team } from '../db/types'
import { playerLabel } from '../db/repo'
import { useI18n } from '../i18n'
import { Modal } from '../components/Modal'
import { FOUL_TYPES, formatClock, opposite, parseClock, periodLabel, periodLengthMs } from '../stats/rules'
import { describeEvent, describeShort } from './describe'
import { blocksSave, changePlayer, isSub, newProblems, normalizePlay, onCourtBefore, sameEvent, type Problem } from './editPlay'

const SIDES: Side[] = ['home', 'away']
const SHOWN_WARNINGS = 5
const isFieldGoal = (e: GameEvent) => e.type === 'FG2' || e.type === 'FG3'

/**
 * Change a play from the log: who did each part of it and how it went. Only what could have been entered live is saved;
 * what it changes for the rest of the game (who is on the court) is shown before saving.
 */
export function EditPlayModal({ game, events, group, players, roster, teams, onSave, onClose }: {
  game: Game
  /** The whole game, in order */
  events: GameEvent[]
  group: number
  /** Everyone in the game, with the number worn in it */
  players: Map<number, Player>
  roster: Record<Side, Player[]>
  /** Home and away */
  teams: (Team | undefined)[]
  onSave: (original: GameEvent[], edited: GameEvent[]) => void
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  // The play as it was when the edit began: saving checks the stored one still is, so nothing stored meanwhile is lost
  const [original] = useState(() => events.filter(e => e.group === group))
  const [draft, setDraft] = useState<GameEvent[]>(original)
  const [removed, setRemoved] = useState<Set<number>>(new Set())
  const before = useMemo(() => onCourtBefore(events, group), [events, group])

  // A substitution takes a time, except a starting five, which always goes in at the tip-off
  const subPlay = original.some(isSub)
  const starting = subPlay && !original.some(e => e.type === 'SUB_OUT') && before[original[0].side] == null
  const period = original[0]?.period ?? game.period
  const periodMs = periodLengthMs(game, period)
  const startTime = original[0]?.clockMs != null ? formatClock(original[0].clockMs) : ''
  const [time, setTime] = useState(startTime)
  const timeMs = time.trim() ? parseClock(time) : undefined
  const badTime = subPlay && !starting && (timeMs === null || (timeMs != null && timeMs > periodMs))

  const edited = useMemo(() => {
    const kept = normalizePlay(draft.filter(e => !removed.has(e.id!)))
    if (!subPlay || starting || time === startTime || badTime) return kept
    return kept.map(e => ({ ...e, clockMs: timeMs ?? undefined }))
  }, [draft, removed, subPlay, starting, time, startTime, badTime, timeMs])
  const byId = useMemo(() => new Map(edited.map(e => [e.id!, e])), [edited])
  const originalById = useMemo(() => new Map(original.map(e => [e.id!, e])), [original])
  const changed = edited.length !== original.length || edited.some(e => !sameEvent(e, originalById.get(e.id!)!))
  const problems = useMemo(() => (changed ? newProblems(events, group, edited) : []), [changed, events, group, edited])
  const errors = problems.filter(blocksSave)
  const warnings = problems.filter(p => !blocksSave(p))

  if (!original.length) return null

  const teamOf = (side: Side) => teams[side === 'home' ? 0 : 1]
  const where = (ev: GameEvent) => `${periodLabel(ev.period, lang)}${ev.clockMs != null ? ` ${formatClock(ev.clockMs)}` : ''}`
  const problemText = (p: Problem) => {
    const what = p.code === 'overFive' ? (teamOf(p.side!)?.name ?? '') : describeEvent(p.event, players, t)
    return `${where(p.event)} · ${what}: ${t(`problem.${p.code}`)}`
  }

  // Those on the court just before the play; everyone in the game for a team whose substitutions aren't tracked
  const onCourt = (side: Side) => {
    const on = before[side]
    return on ? roster[side].filter(p => on.includes(p.id!)) : roster[side]
  }
  const bench = (side: Side) => {
    const on = before[side]
    return on ? roster[side].filter(p => !on.includes(p.id!)) : roster[side]
  }
  /** The miss or free throw before a rebound in this play, which decides the rebound's type */
  const shotBefore = (ev: GameEvent) => {
    const i = edited.indexOf(ev)
    return edited.slice(0, Math.max(0, i)).reverse().find(e => isFieldGoal(e) || e.type === 'FT')
  }
  const playerChoices = (ev: GameEvent): { side: Side; players: Player[] }[] => {
    if (ev.type === 'SUB_OUT') return [{ side: ev.side, players: onCourt(ev.side) }]
    if (ev.type === 'SUB_IN') return [{ side: ev.side, players: bench(ev.side) }]
    if ((ev.type === 'OREB' || ev.type === 'DREB') && shotBefore(ev)) return SIDES.map(side => ({ side, players: onCourt(side) }))
    if (ev.type === 'AST') {
      const scorer = edited.find(e => isFieldGoal(e) && e.made && e.side === ev.side)?.playerId
      return [{ side: ev.side, players: onCourt(ev.side).filter(p => p.id !== scorer) }]
    }
    return [{ side: ev.side, players: onCourt(ev.side) }]
  }

  const patch = (id: number, changes: Partial<GameEvent>) => setDraft(d => d.map(e => (e.id === id ? { ...e, ...changes } : e)))
  const toggleRemoved = (id: number) => setRemoved(r => {
    const next = new Set(r)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const row = (shown: GameEvent) => {
    const id = shown.id!
    const gone = removed.has(id)
    const ev = gone ? draft.find(e => e.id === id)! : byId.get(id)!
    const label = describeShort(ev, players, t).what
    const otherShot = ev.type === 'BLK' ? edited.find(e => isFieldGoal(e) && e.side !== ev.side) : undefined
    return (
      <div key={id} className={`play-edit-row side-${ev.side}${gone ? ' removed' : ''}`}>
        <div className="play-edit-what">
          <b>{label}</b>
          <span className="muted">{teamOf(ev.side)?.name}</span>
        </div>
        {gone ? (
          <div className="play-edit-fields muted">{describeEvent(ev, players, t)} · {t('editPlay.removed')}</div>
        ) : (
          <div className="play-edit-fields">
            {ev.playerId != null && (
              <PlayerSelect
                value={ev}
                choices={playerChoices(ev)}
                players={players}
                teams={teams}
                onChange={(side, playerId) => setDraft(d => changePlayer(d, id, side, playerId))}
              />
            )}
            {isFieldGoal(ev) && (
              <span className="segmented">
                <button className={ev.type === 'FG2' ? 'on' : ''} onClick={() => patch(id, { type: 'FG2' })}>{t('stat.2PT')}</button>
                <button className={ev.type === 'FG3' ? 'on' : ''} onClick={() => patch(id, { type: 'FG3' })}>{t('stat.3PT')}</button>
              </span>
            )}
            {(isFieldGoal(ev) || ev.type === 'FT') && (
              <span className="segmented">
                <button className={ev.made ? 'on' : ''} onClick={() => patch(id, { made: true })}>✓ {t('live.made')}</button>
                <button className={!ev.made ? 'on' : ''} onClick={() => patch(id, { made: false })}>✗ {t('live.missed')}</button>
              </span>
            )}
            {(ev.type === 'OREB' || ev.type === 'DREB') && !shotBefore(ev) && (
              <span className="segmented">
                <button className={ev.type === 'OREB' ? 'on' : ''} onClick={() => patch(id, { type: 'OREB' })}>{t('act.OREB')}</button>
                <button className={ev.type === 'DREB' ? 'on' : ''} onClick={() => patch(id, { type: 'DREB' })}>{t('act.DREB')}</button>
              </span>
            )}
            {ev.type === 'FOUL' && (
              <label>
                {t('live.foulType')}
                {/* An offensive foul comes with the fouler's turnover, so it stays one, and no other foul becomes one */}
                <select
                  value={ev.foulType}
                  disabled={originalById.get(id)?.foulType === 'O'}
                  title={originalById.get(id)?.foulType === 'O' ? t('editPlay.offensiveStays') : undefined}
                  onChange={e => patch(id, { foulType: e.target.value as FoulType })}
                >
                  {FOUL_TYPES.filter(f => f !== 'O' || originalById.get(id)?.foulType === 'O').map(f => (
                    <option key={f} value={f}>{f} — {t(`foul.${f}`)}</option>
                  ))}
                </select>
              </label>
            )}
            {(ev.type === 'FOUL' || (ev.type === 'BLK' && !otherShot)) && (
              <label>
                {ev.type === 'FOUL' ? t('live.fouledWho') : t('live.blockedShooter')}
                <select
                  value={ev.targetPlayerId ?? ''}
                  onChange={e => patch(id, { targetPlayerId: e.target.value ? Number(e.target.value) : undefined })}
                >
                  <option value="">—</option>
                  {withCurrent(onCourt(opposite(ev.side)), ev.targetPlayerId, players).map(p => (
                    <option key={p.id} value={p.id}>{playerLabel(p)}</option>
                  ))}
                </select>
              </label>
            )}
            {otherShot && <span className="muted">{t('ev.on')} {playerLabel(players.get(otherShot.playerId!))}</span>}
            {ev.type === 'COACH_FOUL' && (
              <span className="segmented">
                <button className={ev.coachFoulType === 'C' ? 'on' : ''} onClick={() => patch(id, { coachFoulType: 'C' })}>{t('live.coach')}</button>
                <button className={ev.coachFoulType === 'B' ? 'on' : ''} onClick={() => patch(id, { coachFoulType: 'B' })}>{t('live.bench')}</button>
              </span>
            )}
          </div>
        )}
        {/* A substitution goes or stays whole, from the log */}
        {!isSub(ev) && (
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => toggleRemoved(id)}
            aria-label={gone ? t('editPlay.restore') : t('editPlay.remove')}
            title={gone ? t('editPlay.restore') : t('editPlay.remove')}
          >
            {gone ? '↺' : '🗑'}
          </button>
        )}
      </div>
    )
  }

  return (
    <Modal
      title={<>{t('live.editPlay')} <span className="muted">· {where(original[0])}</span></>}
      onClose={onClose}
      wide
      footer={
        <>
          <span style={{ flex: 1 }} />
          <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button
            className={`btn ${warnings.length ? 'btn-danger' : 'btn-primary'}`}
            disabled={!changed || errors.length > 0 || badTime}
            onClick={() => onSave(original, edited)}
          >
            {warnings.length ? t('editPlay.saveAnyway') : t('common.save')}
          </button>
        </>
      }
    >
      <div className="play-edit">{original.map(row)}</div>
      {subPlay && !starting && (
        <div className="form-row sub-time">
          <label>
            {t('live.subTime', { period: periodLabel(period, lang) })}
            <input inputMode="numeric" value={time} onChange={e => setTime(e.target.value)} placeholder="5:32" />
          </label>
          <p className={badTime ? 'error' : 'hint'}>
            {badTime ? t('live.badTime', { max: formatClock(periodMs) }) : <>{timeMs != null && <b>= {formatClock(timeMs)}</b>}</>}
          </p>
        </div>
      )}
      {errors.length > 0 && (
        <div className="play-edit-problems error">
          <b>{t('editPlay.errors')}</b>
          <ul>{errors.map(p => <li key={p.key}>{t(`problem.${p.code}`)} ({describeEvent(p.event, players, t)})</li>)}</ul>
        </div>
      )}
      {errors.length === 0 && warnings.length > 0 && (
        <div className="play-edit-problems warning">
          <b>{t('editPlay.warnings')}</b>
          <ul>
            {warnings.slice(0, SHOWN_WARNINGS).map(p => <li key={p.key}>{problemText(p)}</li>)}
            {warnings.length > SHOWN_WARNINGS && <li>{t('editPlay.more', { n: warnings.length - SHOWN_WARNINGS })}</li>}
          </ul>
        </div>
      )}
    </Modal>
  )
}

/** The choices, with the current player first when they aren't among them, so an edit never drops them unseen */
function withCurrent(choices: Player[], current: number | undefined, players: Map<number, Player>): Player[] {
  if (current == null || choices.some(p => p.id === current)) return choices
  const p = players.get(current)
  return p ? [p, ...choices] : choices
}

function PlayerSelect({ value, choices, players, teams, onChange }: {
  value: GameEvent
  choices: { side: Side; players: Player[] }[]
  players: Map<number, Player>
  teams: (Team | undefined)[]
  onChange: (side: Side, playerId: number) => void
}) {
  const { t } = useI18n()
  const options = (side: Side, list: Player[]) =>
    withCurrent(list, side === value.side ? value.playerId : undefined, players).map(p => (
      <option key={`${side}:${p.id}`} value={`${side}:${p.id}`}>{playerLabel(p)}</option>
    ))
  return (
    <label className="grow">
      {t('common.player')}
      <select
        value={`${value.side}:${value.playerId}`}
        onChange={e => {
          const [side, pid] = e.target.value.split(':')
          onChange(side as Side, Number(pid))
        }}
      >
        {choices.length === 1
          ? options(choices[0].side, choices[0].players)
          : choices.map(c => (
            <optgroup key={c.side} label={teams[c.side === 'home' ? 0 : 1]?.name ?? c.side}>{options(c.side, c.players)}</optgroup>
          ))}
      </select>
    </label>
  )
}
