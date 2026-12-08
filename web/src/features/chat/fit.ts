// The iPhone fit (the plan's PR 4, item 5, from the lab): iOS never shrinks the page for the
// keyboard, only the visual viewport, the part of the page in view, so a composer at the foot of
// the card, which takes the window's height, would sit under the keyboard. So while the composer
// has focus (see Composer), the card takes the visual viewport's height and its offset from the
// page's top, on each of its resizes and scrolls, in a frame callback; once the composer loses
// focus, the card takes the window's height again. The window's own resize is not enough: on an
// iPhone it never comes as the keyboard opens. (While the composer has focus, chat.css drops the
// foot's room for the home bar too, which the keyboard covers.)

/**
 * Has `card` take the visual viewport's height and offset, now and as they change, until the
 * function it returns is called, which gives the card the window's height again.
 */
export function followKeyboard(card: HTMLElement) {
  const view = visualViewport
  let frame = 0
  const soon = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0
      card.style.top = `${view!.offsetTop}px`
      card.style.height = `${view!.height}px`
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
    card.style.top = card.style.height = ''
  }
}
