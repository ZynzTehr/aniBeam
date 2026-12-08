import { useEffect, useRef, type FocusEvent } from 'react'

// The iPhone fit (the plan's PR 4, item 5, from the lab): iOS never shrinks the page for the
// keyboard, only the visual viewport, the part of the page in view, so a composer at the foot of
// the card, which takes the window's height, would sit under the keyboard. So while the composer,
// or JUMP's number box, has focus (see useFit), the card takes the visual viewport's height and
// its offset from the page's top, on each of its resizes and scrolls, in a frame callback; once the
// box loses focus, the card takes the window's height again. The window's own resize is not
// enough: on an iPhone it never comes as the keyboard opens. (While the composer has focus,
// chat.css drops the foot's room for the home bar too, which the keyboard covers.)

/**
 * Has `card` take the visual viewport's height and offset, now and as they change, until the
 * function it returns is called. That gives the card the window's height again a frame later, so
 * that a press which took focus from the text box (✕, say) lands on what it was aimed at, not on
 * what the card's change of size brought under it. And it listens on for the visual viewport's
 * next resize, as the keyboard closes: if the part in view is still scrolled then (iOS 26 can
 * leave it so, WebKit bug 297779), the card takes its offset and height once more. It returns the
 * function that stops that wait.
 */
export function followKeyboard(card: HTMLElement) {
  const view = visualViewport
  let frame = 0
  const fit = () => {
    card.style.top = `${view!.offsetTop}px`
    card.style.height = `${view!.height}px`
  }
  const soon = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0
      fit()
    })
  }
  const listen = (how: 'addEventListener' | 'removeEventListener') => {
    view?.[how]('resize', soon)
    view?.[how]('scroll', soon)
  }
  listen('addEventListener')
  soon()
  return () => {
    listen('removeEventListener')
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => (card.style.top = card.style.height = ''))
    const settle = () => {
      view?.removeEventListener('resize', settle)
      if (!view?.offsetTop) return
      cancelAnimationFrame(frame)
      fit()
    }
    view?.addEventListener('resize', settle)
    return () => view?.removeEventListener('resize', settle)
  }
}

/**
 * The fit as a text box's own, for the composer's and JUMP's number box (see Composer and Picker):
 * handlers for its focus and blur, the card following the keyboard while it has focus, and its
 * wait for the keyboard to close (see followKeyboard) once it loses focus, ended as it takes focus
 * again. Gone with the box, the card takes the window's height again and nothing waits on. Only
 * gone: React's development mode runs a box's effects twice as it comes, after JUMP's box has
 * taken focus, the box still there.
 */
export function useFit() {
  const box = useRef<HTMLElement>(null)
  const following = useRef<(() => () => void) | null>(null)
  const waiting = useRef<(() => void) | null>(null)
  const unwait = () => {
    waiting.current?.()
    waiting.current = null
  }
  const unfollow = () => {
    if (!following.current) return
    unwait()
    waiting.current = following.current()
    following.current = null
  }
  useEffect(
    () => () => {
      if (box.current?.isConnected) return
      unfollow()
      unwait()
    },
    [],
  )
  return {
    onFocus: ({ currentTarget }: FocusEvent<HTMLElement>) => {
      unwait()
      box.current = currentTarget
      following.current ??= followKeyboard(currentTarget.closest('dialog')!)
    },
    onBlur: unfollow,
  }
}
