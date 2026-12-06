import { useEffect, useRef, type KeyboardEvent } from 'react'
import type { Picker as Kind, Room } from './rooms.ts'
import { roomName, WORDS } from './words.ts'

/**
 * The episode picker (the plan's D8), its rooms as a group of buttons, the open one pressed:
 * General, then a chip for each aired episode (also while the title's status is still to come,
 * when General is the one chip); or, past 26 aired, the long-series picker, with General, Latest,
 * Previous and Next, and a native list of every aired episode, which an iPhone shows as its own
 * scroll wheel. The chips are one Tab stop, the arrow keys, Home and End moving among them, so 26
 * chips cost a keyboard one press, not 26.
 */
export function Picker({
  kind,
  aired,
  room,
  onPick,
}: {
  kind: Exclude<Kind, 'none'>
  aired: number
  room: Room | null
  onPick: (room: Room) => void
}) {
  if (kind !== 'long') return <Chips aired={aired} room={room} onPick={onPick} />
  const episode = typeof room === 'number' ? room : null
  return (
    <div className="ab-chat-picker" role="group" aria-label={WORDS.rooms}>
      <button
        type="button"
        className="ab-chat-chip"
        aria-pressed={room === 'all'}
        onClick={() => onPick('all')}
      >
        {roomName('all')}
      </button>
      <button
        type="button"
        className="ab-chat-chip"
        aria-pressed={room === aired}
        onClick={() => onPick(aired)}
      >
        {WORDS.latest(aired)}
      </button>
      <button
        type="button"
        className="ab-chat-chip"
        disabled={episode === null || episode <= 1}
        onClick={() => episode !== null && onPick(episode - 1)}
      >
        {WORDS.previous}
      </button>
      <button
        type="button"
        className="ab-chat-chip"
        disabled={episode === null || episode >= aired}
        onClick={() => episode !== null && onPick(episode + 1)}
      >
        {WORDS.next}
      </button>
      <label className="ab-chat-episode">
        <span>{WORDS.episode}</span>
        <select
          value={episode ?? ''}
          onChange={(event) => event.target.value && onPick(Number(event.target.value))}
        >
          {episode === null && <option value="">{WORDS.pick}</option>}
          {Array.from({ length: aired }, (_, i) => (
            <option key={i} value={i + 1}>
              {i + 1}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}

/** General, then one chip per aired episode, in a row of their own. */
function Chips({
  aired,
  room,
  onPick,
}: {
  aired: number
  room: Room | null
  onPick: (room: Room) => void
}) {
  const rooms: Room[] = ['all', ...Array.from({ length: aired }, (_, i) => i + 1)]
  // The one chip Tab reaches: the room open, or General before one is.
  const current = room ?? 'all'
  const row = useRef<HTMLDivElement>(null)
  // The open room's chip in view, by scrolling the row alone, never the card.
  useEffect(() => {
    const strip = row.current
    const chip = strip?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!strip || !chip) return
    const left = chip.offsetLeft - strip.offsetLeft
    if (left < strip.scrollLeft) strip.scrollLeft = left - 8
    else if (left + chip.offsetWidth > strip.scrollLeft + strip.clientWidth)
      strip.scrollLeft = left + chip.offsetWidth - strip.clientWidth + 8
  }, [room])
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const chips = [...event.currentTarget.querySelectorAll('button')]
    const at = chips.indexOf(document.activeElement as HTMLButtonElement)
    const to =
      event.key === 'ArrowRight'
        ? at + 1
        : event.key === 'ArrowLeft'
          ? at - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? chips.length - 1
              : null
    if (to === null || at < 0) return
    event.preventDefault()
    chips[Math.max(0, Math.min(chips.length - 1, to))].focus()
  }
  return (
    <div
      ref={row}
      className="ab-chat-picker"
      role="group"
      aria-label={WORDS.rooms}
      onKeyDown={move}
    >
      {rooms.map((each) => (
        <button
          key={each}
          type="button"
          className="ab-chat-chip"
          aria-pressed={each === room}
          tabIndex={each === current ? 0 : -1}
          onClick={() => onPick(each)}
        >
          {each === 'all' ? roomName('all') : WORDS.chip(each)}
        </button>
      ))}
    </div>
  )
}
