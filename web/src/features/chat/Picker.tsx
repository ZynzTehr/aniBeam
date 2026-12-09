import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  hundredOf,
  hundredsIn,
  jumpTo,
  spanOf,
  type Picker as Kind,
  type Room,
  type Run,
} from './rooms.ts'
import { useFit } from './fit.ts'
import { roomName, STICKERS, WORDS } from './words.ts'

// A tile brought into view keeps this clear of the row's edge, where it fades (22px) under its
// arrow, which reaches 32px in with its shadow (chat.css), with room for its focus ring (6px) and
// the open room's tilt (2px); and an arrow pages the row by a little less than its width, keeping
// this as overlap.
const EDGE = 40
const ARROW = 28

/** A tile's classes: its number smaller from four digits on, so the tile keeps its width. */
const long = (episode: number) => (episode < 1000 ? 'ab-chat-tile' : 'ab-chat-tile ab-chat-long')

/** The arrow keys, Home and End among `tiles`, from the one with focus: the one they move to. */
function roving(event: KeyboardEvent, tiles: HTMLElement[]) {
  const at = tiles.indexOf(document.activeElement as HTMLElement)
  const to =
    event.key === 'ArrowRight'
      ? at + 1
      : event.key === 'ArrowLeft'
        ? at - 1
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? tiles.length - 1
            : null
  if (to === null || at < 0) return null
  event.preventDefault()
  const tile = tiles[Math.max(0, Math.min(tiles.length - 1, to))]
  tile.focus({ preventScroll: true })
  return tile
}

/**
 * The episode strip (the plan's D8, as the user picked it on 2026-12-07, design-research's
 * episode-picker mockup, idea A): the title's rooms as a group of tiles, the open one pressed,
 * inked and tilted. General is pinned at its start, and never scrolls away; then a tile for each
 * aired episode, while the title's status is still to come none, General the one tile. The tiles
 * are one row of their own beside General, which a finger swipes sideways: it fades at an edge with
 * more beyond it, where a small arrow pages it on, ‹ back and › on, for a mouse alone (a touch
 * screen draws none, chat.css). The open room's tile is brought into view as the room opens, and
 * again as the row's width changes, as a phone turned does. On a wide card a short strip's tiles
 * wrap onto rows beside General (chat.css), so 26 episodes show whole, with no scrolling (the
 * user's pick, 2026-12-05). They are one Tab stop, the arrow keys, Home and End moving among them,
 * so 26 tiles cost a keyboard one press, not 26; the arrows are for pointers only, as the keys do
 * what they do.
 *
 * Stickers mark the run's end (the user's OK, 2026-12-07): NEW! on the newest episode of a title
 * still airing, FIN on a finished one's last, each heard as part of the tile's name, never as its
 * own words. After an airing title's newest, its next waits greyed, SOON: no button and no room,
 * out of the Tab and arrow keys' way, heard as not out yet. Such a title's strip opens at its
 * newest end, unless the room open is an episode, whose tile it shows.
 *
 * Past 26 aired, a long strip, with JUMP at its end, a Tab stop of its own, which opens a speech
 * balloon (see Jump). Past 100, the strip holds one hundred at a time (rooms.ts's hundredOf), with
 * BACK and MORE tiles at its ends for the hundreds either side, and the balloon a button for each.
 */
export function Picker({
  kind,
  aired,
  run,
  room,
  onPick,
}: {
  kind: Exclude<Kind, 'none'>
  aired: number
  run: Run
  room: Room | null
  onPick: (room: Room) => void
}) {
  // Where the keyboard has been in this room: the hundred shown, as BACK, MORE or the balloon
  // picked it, and the tile last focused, the strip's one Tab stop (a roving tabindex). It belongs
  // to the room open, and goes as another opens, or one is picked in the balloon.
  const [held, setHeld] = useState<{ room: Room | null; hundred: number; stop: string }>()
  const mine = held?.room === room ? held : undefined
  if (held && !mine) setHeld(undefined)
  const hundred = mine ? mine.hundred : hundredOf(aired, room, run)
  const { from, to } = spanOf(aired, hundred)
  const episodes = Array.from({ length: to - from + 1 }, (_, i) => from + i)
  // The one tile Tab reaches: the last focused (always in the hundred shown, which was shown as it
  // took focus); else the open room's, in the hundred shown; else General, or with an episode open
  // in another hundred, the first shown.
  // A tile's stop is its data-at: all (General), back, more, or an episode's number.
  const current = mine
    ? mine.stop
    : String(typeof room !== 'number' ? 'all' : room >= from && room <= to ? room : from)
  const group = useRef<HTMLDivElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const jump = useRef<HTMLButtonElement>(null)
  // The balloon, open or not; and the tile to take focus once drawn, by its data-at.
  const [open, setOpen] = useState(false)
  const toFocus = useRef<Room | null>(null)
  // Whether the row has more beyond its start, and beyond its end, for its fades and its arrows.
  const [more, setMore] = useState({ back: false, on: false })
  const measure = () => {
    const strip = row.current
    if (!strip) return
    const back = strip.scrollLeft > 1
    const on = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1
    setMore((now) => (now.back === back && now.on === on ? now : { back, on }))
  }
  // A tile in view, by scrolling the row alone, never the card: clear of the fades at its edges.
  const show = (tile: HTMLElement) => {
    const strip = row.current
    if (!strip || !strip.contains(tile)) return
    const left = tile.offsetLeft
    if (left < strip.scrollLeft + EDGE) strip.scrollLeft = left - EDGE
    else if (left + tile.offsetWidth > strip.scrollLeft + strip.clientWidth - EDGE)
      strip.scrollLeft = left + tile.offsetWidth - strip.clientWidth + EDGE
  }
  // The open room's tile; with none in the row, an airing title's newest end, where SOON shows,
  // or its start.
  const showOpen = () => {
    const strip = row.current
    const tile = strip?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (tile) show(tile)
    else if (strip) strip.scrollLeft = strip.querySelector('.ab-chat-soon') ? strip.scrollWidth : 0
  }
  // The open room's tile, as the room opens, the title's run is known, or the hundred changes.
  useLayoutEffect(() => {
    showOpen()
    measure()
  }, [room, aired, run, hundred])
  // And as the row's width changes, as a phone turned or a window resized does: a narrower row
  // would leave the tile past its end. A swipe changes no width, so it never moves the row back,
  // and nor does another hundred, drawn in the same row.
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
  // The tile asked for, once drawn, takes focus, in view.
  useLayoutEffect(() => {
    if (toFocus.current === null) return
    const tile = group.current?.querySelector<HTMLElement>(`[data-at="${toFocus.current}"]`)
    toFocus.current = null
    if (tile) {
      tile.focus({ preventScroll: true })
      show(tile)
    }
  })

  // Another hundred, from BACK, MORE or the balloon, its tile `stop` taking focus.
  const toHundred = (next: number, stop: number) => {
    setHeld({ room, hundred: next, stop: String(stop) })
    setOpen(false)
    toFocus.current = stop
  }
  // A room picked in the balloon, its tile taking focus, in its own hundred.
  const pickFrom = (next: Room) => {
    setHeld(undefined)
    setOpen(false)
    toFocus.current = next
    onPick(next)
  }
  // The balloon closed by Esc or JUMP: focus goes back to JUMP.
  const close = () => {
    setOpen(false)
    jump.current?.focus({ preventScroll: true })
  }
  // Closed by a press outside it and JUMP, or focus gone elsewhere: focus stays where it went. A
  // press on the balloon's own words moves focus to the card around it, which keeps it open.
  useEffect(() => {
    if (!open) return
    const away = (event: Event) => {
      const at = event.target as Node
      const balloon = document.getElementById('ab-chat-jump')
      if (balloon?.contains(at) || jump.current?.contains(at)) return
      if (event.type === 'pointerdown' || !at.contains(balloon)) setOpen(false)
    }
    addEventListener('pointerdown', away)
    addEventListener('focusin', away)
    return () => {
      removeEventListener('pointerdown', away)
      removeEventListener('focusin', away)
    }
  }, [open])

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      return close()
    }
    const tile = roving(event, [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        '.ab-chat-general,.ab-chat-tiles>button',
      ),
    ])
    if (tile) show(tile)
  }
  // A page of the row, back or on, its arrows' width kept as overlap.
  const page = (way: number) => {
    const strip = row.current
    if (strip) strip.scrollBy({ left: way * (strip.clientWidth - 2 * ARROW) })
  }
  // An arrow, for a mouse alone, and so no button, whose press leaves focus where it was: taken,
  // it would fall to the page as the row reaches its end and the arrow goes.
  const arrow = (way: 'back' | 'on') =>
    more[way] && (
      <span
        className="ab-chat-page"
        data-way={way}
        aria-hidden="true"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => page(way === 'on' ? 1 : -1)}
      >
        {way === 'on' ? '›' : '‹'}
      </span>
    )
  // BACK or MORE, to the hundred before or after, whose last or first tile takes focus.
  const step = (way: 'back' | 'more') => {
    const next = hundred + (way === 'more' ? 1 : -1)
    const span = spanOf(aired, next)
    return (
      <button
        type="button"
        className="ab-chat-tile ab-chat-step"
        data-at={way}
        aria-label={WORDS.step(way, span.from, span.to)}
        tabIndex={current === way ? 0 : -1}
        onClick={() => toHundred(next, way === 'more' ? span.from : span.to)}
      >
        <small>{way === 'more' ? WORDS.more : WORDS.back}</small>
        <b>{WORDS.span(span.from, span.to)}</b>
      </button>
    )
  }
  return (
    <div
      ref={group}
      className="ab-chat-picker"
      role="group"
      aria-label={WORDS.rooms}
      data-long={kind === 'long' || undefined}
      onKeyDown={move}
      onFocus={({ target }) => {
        // A tile focused, by the keyboard or a press, is the strip's Tab stop from then on.
        const stop = (target as HTMLElement).dataset.at
        if (stop && stop !== mine?.stop) setHeld({ room, hundred, stop })
      }}
    >
      <button
        type="button"
        className="ab-chat-tile ab-chat-general"
        data-at="all"
        aria-pressed={room === 'all'}
        tabIndex={current === 'all' ? 0 : -1}
        onClick={() => onPick('all')}
      >
        <small aria-hidden="true">{WORDS.anyEpisode}</small>
        <b>{WORDS.general}</b>
      </button>
      {aired > 0 && (
        <div className="ab-chat-row">
          {/* Out of the Tab order: Chrome makes a scroller a stop of its own while none of its
              tiles is one, as before a room is picked. */}
          <div
            ref={row}
            className="ab-chat-tiles"
            tabIndex={-1}
            data-back={more.back || undefined}
            data-on={more.on || undefined}
            onScroll={measure}
          >
            {hundred > 0 && step('back')}
            {episodes.map((each) => {
              const mark = each === aired ? run : null
              return (
                <button
                  key={each}
                  type="button"
                  className={long(each)}
                  data-at={each}
                  aria-pressed={each === room}
                  aria-label={mark ? WORDS.marked(each, mark) : roomName(each)}
                  tabIndex={String(each) === current ? 0 : -1}
                  onClick={() => onPick(each)}
                >
                  <small>{WORDS.ep}</small>
                  <b>{each}</b>
                  {mark && <i>{STICKERS[mark]}</i>}
                </button>
              )
            })}
            {run === 'airing' && to === aired && (
              <span className={`${long(aired + 1)} ab-chat-soon`}>
                <span className="sr-only">{WORDS.soon(aired + 1)}</span>
                <small aria-hidden="true">{WORDS.ep}</small>
                <b aria-hidden="true">{aired + 1}</b>
                <i aria-hidden="true">{STICKERS.soon}</i>
              </span>
            )}
            {to < aired && step('more')}
          </div>
          {/* For a mouse, which has no swipe: the keyboard's arrow keys move among the tiles. */}
          {arrow('back')}
          {arrow('on')}
        </div>
      )}
      {kind === 'long' && (
        <button
          ref={jump}
          type="button"
          className="ab-chat-tile ab-chat-jump"
          aria-label={WORDS.jump}
          aria-expanded={open}
          aria-controls={open ? 'ab-chat-jump' : undefined}
          onClick={() => (open ? close() : setOpen(true))}
        >
          <small>{WORDS.jumpLabel}</small>
          <b>{WORDS.jumpMark}</b>
        </button>
      )}
      {open && <Jump aired={aired} hundred={hundred} onPick={pickFrom} onHundred={toHundred} />}
    </div>
  )
}

/**
 * JUMP's speech balloon, off its tile (the mockup's idea A): a box for an episode's number, said
 * why it takes nothing else (rooms.ts's jumpTo) with the balloon kept open; First and Latest; and
 * past 100 aired, a button for each hundred, which the strip shows in its place. Its box takes
 * focus as it opens; Esc closes it, focus going back to JUMP (see Picker's move), and so do a
 * press outside it and focus gone elsewhere.
 */
function Jump({
  aired,
  hundred,
  onPick,
  onHundred,
}: {
  aired: number
  hundred: number
  onPick: (room: Room) => void
  onHundred: (hundred: number, stop: number) => void
}) {
  const box = useRef<HTMLInputElement>(null)
  const [why, setWhy] = useState('')
  // The iPhone fit, as the composer's (fit.ts): the card above the number pad while the box has
  // focus.
  const fit = useFit()
  // The box takes focus, and the hundred shown is in view among the hundreds, which scroll past
  // three rows (chat.css): as near as will do, so the card, which shows them already, never moves.
  useEffect(() => {
    box.current?.focus({ preventScroll: true })
    document
      .querySelector('.ab-chat-hundreds [aria-pressed=true]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <div
      className="ab-chat-balloon"
      id="ab-chat-jump"
      role="dialog"
      aria-labelledby="ab-chat-jumping"
    >
      <h3 id="ab-chat-jumping">
        {WORDS.jump}
        <span aria-hidden="true">{WORDS.jumpKana}</span>
      </h3>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          const to = jumpTo(aired, box.current!.value)
          if (typeof to === 'number') return onPick(to)
          setWhy(to === 'empty' ? WORDS.jumpEmpty : WORDS.jumpOut(aired))
          box.current!.focus({ preventScroll: true })
        }}
      >
        <label htmlFor="ab-chat-number">{WORDS.jumpNumber(aired)}</label>
        <div>
          <input
            ref={box}
            id="ab-chat-number"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-invalid={Boolean(why) || undefined}
            aria-describedby="ab-chat-why"
            onChange={() => setWhy('')}
            {...fit}
          />
          <button type="submit" className="ab-chat-chip ab-chat-go">
            {WORDS.go}
          </button>
        </div>
      </form>
      <p id="ab-chat-why" role="status">
        {why}
      </p>
      <div>
        <button type="button" className="ab-chat-chip" onClick={() => onPick(1)}>
          {WORDS.jumpFirst}
        </button>
        <button type="button" className="ab-chat-chip" onClick={() => onPick(aired)}>
          {WORDS.jumpLatest(aired)}
        </button>
      </div>
      {aired > 100 && (
        <div
          className="ab-chat-hundreds"
          role="group"
          aria-label={WORDS.hundreds}
          onKeyDown={(event) =>
            roving(event, [
              ...event.currentTarget.querySelectorAll<HTMLElement>('button'),
            ])?.scrollIntoView({ block: 'nearest' })
          }
        >
          {Array.from({ length: hundredsIn(aired) }, (_, each) => {
            const { from, to } = spanOf(aired, each)
            return (
              <button
                key={each}
                type="button"
                className="ab-chat-chip"
                aria-pressed={each === hundred}
                aria-label={WORDS.hundred(from, to)}
                tabIndex={each === hundred ? 0 : -1}
                onClick={() => onHundred(each, from)}
              >
                {WORDS.span(from, to)}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
