import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { roomName, type Picker as Kind, type Room } from './rooms.ts'
import type { Options } from './switches.ts'

/**
 * The episode picker (the plan's D8): a chip for each aired episode in one row that scrolls
 * sideways, the current one in view; the long-series picker, with General, Latest, Previous and
 * Next, and a native list of every aired episode, which an iPhone shows as its own scroll wheel;
 * or a number box with Previous and Next. The chips are one Tab stop, the arrow keys moving among
 * them, so 27 chips cost a keyboard one press, not 27.
 */
export function Picker({
  kind,
  aired,
  room,
  options,
  onPick,
}: {
  kind: Kind
  aired: number
  room: Room | null
  options: Options
  onPick: (room: Room) => void
}) {
  const general = roomName('all', options)
  if (kind === 'chips') return <Chips aired={aired} room={room} general={general} onPick={onPick} />
  const episode = typeof room === 'number' ? room : null
  const step = (by: number) => episode !== null && onPick(episode + by)
  return (
    <div className="ab-lab-picker" role="group" aria-label="Rooms">
      <button
        type="button"
        className="ab-lab-chip"
        aria-pressed={room === 'all'}
        onClick={() => onPick('all')}
      >
        {general}
      </button>
      {kind === 'long' && (
        <button
          type="button"
          className="ab-lab-chip"
          aria-pressed={room === aired}
          onClick={() => onPick(aired)}
        >
          Latest (Ep {aired})
        </button>
      )}
      <button
        type="button"
        className="ab-lab-chip"
        disabled={episode === null || episode <= 1}
        onClick={() => step(-1)}
      >
        Previous
      </button>
      <button
        type="button"
        className="ab-lab-chip"
        disabled={episode === null || episode >= aired}
        onClick={() => step(1)}
      >
        Next
      </button>
      {kind === 'long' ? (
        <label className="ab-lab-episode">
          <span>Episode</span>
          <select
            value={episode ?? ''}
            onChange={(event) => event.target.value && onPick(Number(event.target.value))}
          >
            {episode === null && <option value="">Pick</option>}
            {Array.from({ length: aired }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <NumberBox aired={aired} episode={episode} onPick={onPick} />
      )}
    </div>
  )
}

/** D8 C's number box: a typed episode opens on Enter, or as the box loses focus. */
function NumberBox({
  aired,
  episode,
  onPick,
}: {
  aired: number
  episode: number | null
  onPick: (room: Room) => void
}) {
  const [typed, setTyped] = useState(episode === null ? '' : String(episode))
  const [shown, setShown] = useState(episode)
  if (shown !== episode) {
    setShown(episode)
    setTyped(episode === null ? '' : String(episode))
  }
  const go = () => {
    const n = Number(typed)
    if (Number.isInteger(n) && n >= 1 && n <= aired && n !== episode) onPick(n)
  }
  return (
    <label className="ab-lab-episode">
      <span>Episode</span>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={aired}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={go}
        onKeyDown={(event) => event.key === 'Enter' && go()}
      />
    </label>
  )
}

/** One chip per aired episode, after General, in a row of their own. */
function Chips({
  aired,
  room,
  general,
  onPick,
}: {
  aired: number
  room: Room | null
  general: string
  onPick: (room: Room) => void
}) {
  const rooms: Room[] = ['all', ...Array.from({ length: aired }, (_, i) => i + 1)]
  // The one chip Tab reaches: the room open, or General before one is.
  const current = room === null ? 'all' : room
  const row = useRef<HTMLDivElement>(null)
  // The open room's chip in view, by scrolling the row alone, never the card: once the scene is in
  // the card, where the row has its width (see ChatCard).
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
      className="ab-lab-picker ab-lab-chips"
      role="group"
      aria-label="Rooms"
      onKeyDown={move}
    >
      {rooms.map((each) => (
        <button
          key={each}
          type="button"
          className="ab-lab-chip"
          aria-pressed={each === room}
          tabIndex={each === current ? 0 : -1}
          onClick={() => onPick(each)}
        >
          {each === 'all' ? general : `Ep ${each}`}
        </button>
      ))}
    </div>
  )
}
