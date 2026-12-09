import { useEffect, useRef, type FocusEvent } from 'react'

// The iPhone fit (the plan's PR 4, item 5, from the lab): iOS never shrinks the page for the
// keyboard, only the visual viewport, the part of the page in view, so a composer at the foot of
// the card, which takes the window's height, would sit under the keyboard. So while the composer,
// or JUMP's number box, has focus (see useFit), the card takes the visual viewport's height and
// its offset from the page's top, on each of its resizes and scrolls, in a frame callback; once the
// box loses focus, the card is at rest again (see keepInView). The window's own resize is not
// enough: on an iPhone it never comes as the keyboard opens. (While the composer has focus,
// chat.css drops the foot's room for the home bar too, which the keyboard covers.)

// How many text boxes the card follows the keyboard for now (one at most, in practice), and what
// sets the card at rest, while the scene shows (see keepInView), or else nothing.
let typing = 0
let atRest: ((blurred: boolean) => void) | null = null

/** The card where the part of the page in view is. */
function fitTo(card: HTMLElement, view: VisualViewport) {
  card.style.top = `${view.offsetTop}px`
  card.style.height = `${view.height}px`
}

/** The card at the window's height, as chat.css sizes it. */
const clear = (card: HTMLElement) => (card.style.top = card.style.height = '')

/**
 * Has `card` take the visual viewport's height and offset, now and as they change, until the
 * function it returns is called. Then, a frame later, the card is put at rest (see keepInView), or
 * with no scene showing given the window's height: a frame later, so that a press which took focus
 * from the text box (✕, say) lands on what it was aimed at, not on what the card's change of size
 * brought under it.
 */
export function followKeyboard(card: HTMLElement) {
  const view = visualViewport
  let frame = 0
  typing++
  const soon = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0
      fitTo(card, view!)
    })
  }
  const listen = (how: 'addEventListener' | 'removeEventListener') => {
    view?.[how]('resize', soon)
    view?.[how]('scroll', soon)
  }
  listen('addEventListener')
  soon()
  return () => {
    typing--
    listen('removeEventListener')
    cancelAnimationFrame(frame)
    requestAnimationFrame(() => (atRest ? atRest(true) : clear(card)))
  }
}

/**
 * The card at rest while the chat scene shows (see ChatScene), with no text box followed: the
 * window's height, or, while the part of the page in view stays scrolled down at the page's own
 * scale, as iOS 26 can leave it once the keyboard has closed (WebKit bug 297779), that part's
 * offset and height, until it scrolls back. Checked now, and on each of the visual viewport's
 * resizes and scrolls, in a frame callback. A pinch-zoom (scale not 1) is left alone; a text box
 * that loses focus while zoomed gives the window's height back all the same. Until the function it
 * returns is called, which gives the card the window's height and listens no more.
 */
export function keepInView(card: HTMLElement) {
  const view = visualViewport
  let frame = 0
  const settle = (blurred = false) => {
    if (typing || !view) return
    const plain = Math.abs(view.scale - 1) < 0.01
    if (plain && view.offsetTop > 0) fitTo(card, view)
    else if (plain || blurred) clear(card)
  }
  // The frame is forgotten in its own callback alone: the hand-over calls settle directly, and a
  // frame still waiting then must stay cancellable as the scene goes.
  const soon = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0
      settle()
    })
  }
  view?.addEventListener('resize', soon)
  view?.addEventListener('scroll', soon)
  atRest = settle
  soon()
  return () => {
    view?.removeEventListener('resize', soon)
    view?.removeEventListener('scroll', soon)
    cancelAnimationFrame(frame)
    if (atRest === settle) atRest = null
    clear(card)
  }
}

/**
 * The fit as a text box's own, for the composer's and JUMP's number box (see Composer and Picker):
 * handlers for its focus and blur, the card following the keyboard while it has focus. Gone with
 * the box, the follow ends. Only gone: React's development mode runs a box's effects twice as it
 * comes, after JUMP's box has taken focus, the box still there.
 */
export function useFit() {
  const box = useRef<HTMLElement>(null)
  const following = useRef<(() => void) | null>(null)
  const unfollow = () => {
    following.current?.()
    following.current = null
  }
  useEffect(
    () => () => {
      if (!box.current?.isConnected) unfollow()
    },
    [],
  )
  return {
    onFocus: ({ currentTarget }: FocusEvent<HTMLElement>) => {
      box.current = currentTarget
      following.current ??= followKeyboard(currentTarget.closest('dialog')!)
    },
    onBlur: unfollow,
  }
}
