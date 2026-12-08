import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Picker as Kind, Room, Run } from './rooms.ts'
import { roomName, STICKERS, WORDS } from './words.ts'

// A tile brought into view keeps this clear of the row's edge, where it fades (22px) under its
// arrow (chat.css), with room for its focus ring; and an arrow pages the row by a little less than
// its width, keeping this as overlap.
const EDGE = 30
const ARROW = 28

/** A tile's classes: its number smaller from four digits on, so the tile keeps its width. */
const long = (episode: number) => (episode < 1000 ? 'ab-chat-tile' : 'ab-chat-tile ab-chat-long')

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
  const episodes = Array.from({ length: aired }, (_, i) => i + 1)
  // The one tile Tab reaches: the room open, or General before one is.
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
    const tile = strip?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (tile) show(tile)
    else if (strip) strip.scrollLeft = strip.querySelector('.ab-chat-soon') ? strip.scrollWidth : 0
  }
  // The open room's tile, as the room opens, or the title's run is known.
  useLayoutEffect(showOpen, [room, aired, run])
  // And as the row's width changes, as a phone turned or a window resized does: a narrower row
  // would leave the tile past its end. A swipe changes no width, so it never moves the row back.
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
    const tiles = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        '.ab-chat-general, .ab-chat-tiles > button',
      ),
    ]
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
    if (to === null || at < 0) return
    event.preventDefault()
    const tile = tiles[Math.max(0, Math.min(tiles.length - 1, to))]
    tile.focus({ preventScroll: true })
    show(tile)
  }
  // A page of the row, back or on, its arrows' width kept as overlap.
  const page = (way: number) => {
    const strip = row.current
    if (strip) strip.scrollBy({ left: way * (strip.clientWidth - 2 * ARROW) })
  }
  const arrow = (way: 'back' | 'on') =>
    more[way] && (
      <button
        type="button"
        className="ab-chat-page"
        data-way={way}
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => page(way === 'on' ? 1 : -1)}
      >
        {way === 'on' ? '›' : '‹'}
      </button>
    )
  return (
    <div
      className="ab-chat-picker"
      role="group"
      aria-label={WORDS.rooms}
      data-long={kind === 'long' || undefined}
      onKeyDown={move}
    >
      <button
        type="button"
        className="ab-chat-tile ab-chat-general"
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
            {episodes.map((each) => {
              const mark = each === aired ? run : null
              return (
                <button
                  key={each}
                  type="button"
                  className={long(each)}
                  aria-pressed={each === room}
                  aria-label={mark ? WORDS.marked(each, mark) : roomName(each)}
                  tabIndex={each === current ? 0 : -1}
                  onClick={() => onPick(each)}
                >
                  <small>{WORDS.ep}</small>
                  <b>{each}</b>
                  {mark && <i>{STICKERS[mark]}</i>}
                </button>
              )
            })}
            {run === 'airing' && (
              <span className={`${long(aired + 1)} ab-chat-soon`}>
                <span className="sr-only">{WORDS.soon(aired + 1)}</span>
                <small aria-hidden="true">{WORDS.ep}</small>
                <b aria-hidden="true">{aired + 1}</b>
                <i aria-hidden="true">{STICKERS.soon}</i>
              </span>
            )}
          </div>
          {/* For a mouse, which has no swipe: the keyboard's arrow keys move among the tiles. */}
          {arrow('back')}
          {arrow('on')}
        </div>
      )}
    </div>
  )
}
