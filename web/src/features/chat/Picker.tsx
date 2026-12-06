import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Picker as Kind, Room } from './rooms.ts'
import { roomName, WORDS } from './words.ts'

/**
 * The episode picker (the plan's D8), its rooms as a group of buttons, the open one pressed:
 * General, then a chip for each aired episode (also while the title's status is still to come,
 * when General is the one chip); or, past 26 aired, the long-series picker, with General, Latest,
 * Previous and Next, and a native list of every aired episode, which an iPhone shows as its own
 * scroll wheel.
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

// An arrow's width, which pages the row by a little less than its own; and the room a chip brought
// into view keeps clear at the row's edge, where it fades under its arrow (chat.css).
const ARROW = 44
const EDGE = 56

/**
 * General, then one chip per aired episode (the user's pick after the lab, 2026-12-05). General is
 * pinned at the start, and never scrolls away. On a narrow card, as a phone's, the chips are one
 * row of their own beside it, which a finger swipes sideways: it fades at an edge with more beyond
 * it, where an arrow pages it on, ‹ back and › on, for a mouse alone (a touch screen draws none,
 * chat.css). The open room's chip is brought into view as the room opens, and again as the row's
 * width changes, as a phone turned does. On a wide card the chips wrap onto rows beside General
 * (chat.css), so 26 episodes show whole, with no scrolling. They are one Tab stop, the arrow keys,
 * Home and End moving among them, so 26 chips cost a keyboard one press, not 26; the arrows are
 * for pointers only, as the keys do what they do.
 */
function Chips({
  aired,
  room,
  onPick,
}: {
  aired: number
  room: Room | null
  onPick: (room: Room) => void
}) {
  const episodes = Array.from({ length: aired }, (_, i) => i + 1)
  // The one chip Tab reaches: the room open, or General before one is.
  const current = room ?? 'all'
  const row = useRef<HTMLDivElement>(null)
  // Whether the row has more beyond its start, and beyond its end, for its fades and its arrows.
  const [more, setMore] = useState({ back: false, on: false })
  const measure = () => {
    const strip = row.current
    if (!strip) return
    const back = strip.scrollLeft > 1
    const on = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1
    setMore((now) => (now.back === back && now.on === on ? now : { back, on }))
  }
  // A chip in view, by scrolling the row alone, never the card: clear of the fades at its edges.
  const show = (chip: HTMLElement) => {
    const strip = row.current
    if (!strip || !strip.contains(chip)) return
    const left = chip.offsetLeft
    if (left < strip.scrollLeft + EDGE) strip.scrollLeft = left - EDGE
    else if (left + chip.offsetWidth > strip.scrollLeft + strip.clientWidth - EDGE)
      strip.scrollLeft = left + chip.offsetWidth - strip.clientWidth + EDGE
  }
  const showOpen = () => {
    const chip = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (chip) show(chip)
  }
  // The open room's chip, as the room opens.
  useLayoutEffect(showOpen, [room, aired])
  // And as the row's width changes, as a phone turned or a window resized does: a narrower row
  // would leave the chip past its end. A swipe changes no width, so it never moves the row back.
  useLayoutEffect(() => {
    const strip = row.current
    if (!strip) return
    measure()
    const resized = new ResizeObserver(() => {
      showOpen()
      measure()
    })
    resized.observe(strip)
    return () => resized.disconnect()
  }, [aired])

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const chips = [...event.currentTarget.querySelectorAll<HTMLElement>('.ab-chat-chip')]
    const at = chips.indexOf(document.activeElement as HTMLElement)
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
    const chip = chips[Math.max(0, Math.min(chips.length - 1, to))]
    chip.focus({ preventScroll: true })
    show(chip)
  }
  // A page of the row, back or on, its arrows' width kept as overlap.
  const page = (way: number) => {
    const strip = row.current
    if (strip) strip.scrollBy({ left: way * (strip.clientWidth - 2 * ARROW) })
  }
  const chip = (each: Room) => (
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
  )
  return (
    <div className="ab-chat-picker" role="group" aria-label={WORDS.rooms} onKeyDown={move}>
      {chip('all')}
      {aired > 0 && (
        <div className="ab-chat-row">
          <div
            ref={row}
            className="ab-chat-chips"
            data-back={more.back || undefined}
            data-on={more.on || undefined}
            onScroll={measure}
          >
            {episodes.map(chip)}
          </div>
          {/* For a mouse, which has no swipe: the keyboard's arrow keys move among the chips. */}
          {more.back && (
            <button
              type="button"
              className="ab-chat-page"
              data-way="back"
              tabIndex={-1}
              aria-hidden="true"
              onClick={() => page(-1)}
            >
              ‹
            </button>
          )}
          {more.on && (
            <button
              type="button"
              className="ab-chat-page"
              data-way="on"
              tabIndex={-1}
              aria-hidden="true"
              onClick={() => page(1)}
            >
              ›
            </button>
          )}
        </div>
      )}
    </div>
  )
}
