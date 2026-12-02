import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Message } from './rooms.ts'

// The keys that move focus inside the list (fixed choice 38).
const KEYS = ['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']

/**
 * A room's messages, oldest first, in a list that is its own scroller (the plan's fixed choice
 * 38): one Tab stop, whatever the room holds. Up and Down move focus from message to message, Home
 * and End to the oldest and the newest shown, Page Up and Page Down by a screen. Only the focused
 * message is a Tab stop (and, from PR 5, its own buttons, after it): the list itself is the stop
 * until one is focused. New messages add no stop and move no focus; the list follows them down only
 * while it is at its foot. A message is one item, heard as its handle, its time and its words.
 */
export function MessageList({ messages, label }: { messages: Message[]; label: string }) {
  const list = useRef<HTMLOListElement>(null)
  // The message the keyboard is on: the list's one Tab stop once there is one.
  const [active, setActive] = useState<string | null>(null)
  const shown = active !== null && messages.some(({ id }) => id === active) ? active : null

  // At the foot as it opens, and kept there as messages come, unless scrolled up to read.
  const atFoot = useRef(true)
  useLayoutEffect(() => {
    const scroller = list.current
    if (scroller && atFoot.current) scroller.scrollTop = scroller.scrollHeight
  }, [messages.length])

  // And at the foot as the list grows shorter, as when an iPhone's keyboard comes up.
  useLayoutEffect(() => {
    const scroller = list.current
    if (!scroller) return
    const resized = new ResizeObserver(() => {
      if (atFoot.current) scroller.scrollTop = scroller.scrollHeight
    })
    resized.observe(scroller)
    return () => resized.disconnect()
  }, [])

  const move = (event: KeyboardEvent<HTMLOListElement>) => {
    const scroller = list.current
    if (!scroller || !KEYS.includes(event.key)) return
    const items = [...scroller.querySelectorAll<HTMLElement>(':scope > li')]
    if (items.length === 0) return
    const at = items.findIndex((item) => item.contains(document.activeElement))
    const last = items.length - 1
    let to: number
    if (event.key === 'Home') to = 0
    else if (event.key === 'End') to = last
    else if (at < 0) to = last
    else if (event.key === 'ArrowDown') to = at + 1
    else if (event.key === 'ArrowUp') to = at - 1
    else {
      // A screen's worth of messages, at least one.
      const down = event.key === 'PageDown'
      const from = items[at].offsetTop
      const reach = down ? from + scroller.clientHeight : from - scroller.clientHeight
      to = down
        ? items.findIndex((item) => item.offsetTop >= reach)
        : items.findLastIndex((item) => item.offsetTop <= reach)
      if (to < 0) to = down ? last : 0
      if (to === at) to = down ? at + 1 : at - 1
    }
    event.preventDefault()
    const item = items[Math.max(0, Math.min(last, to))]
    item.focus({ preventScroll: true })
    // Into view inside the list alone, which holds its messages' offsets (it is positioned): the
    // card around it never scrolls.
    const top = item.offsetTop
    if (top < scroller.scrollTop) scroller.scrollTop = top
    else if (top + item.offsetHeight > scroller.scrollTop + scroller.clientHeight)
      scroller.scrollTop = top + item.offsetHeight - scroller.clientHeight
  }

  return (
    <ol
      ref={list}
      className="ab-lab-list"
      aria-label={label}
      tabIndex={shown === null ? 0 : -1}
      onKeyDown={move}
      onScroll={(event) => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
        atFoot.current = scrollHeight - scrollTop - clientHeight < 24
      }}
    >
      {messages.map(({ id, handle, text, ago, own }) => (
        <li
          key={id}
          className="ab-lab-msg"
          data-own={own ? '' : undefined}
          tabIndex={shown === id ? 0 : -1}
          onFocus={() => setActive(id)}
        >
          <p className="ab-lab-msg-head">
            <b>{handle}</b> <span>{ago}</span>
          </p>
          <p className="ab-lab-msg-text">{text}</p>
        </li>
      ))}
    </ol>
  )
}
