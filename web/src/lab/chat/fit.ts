// The iPhone fit (chat-probe/findings.md): iOS never shrinks the page for the keyboard, only the
// visual viewport, so a composer at the foot of a fixed card would sit under the keyboard. While
// the composer has focus, the card takes the visual viewport's height and its offset from the
// page's top, on each resize and scroll, in a frame callback; the page's scroll lock stays as it
// is (body:has(.ab-card[open]) in the site's stylesheet), and the card's data-ab-lab-keyboard
// drops the composer's bottom safe-area padding (WebKit 217754), as the keyboard covers that edge.
// Once the composer loses focus, the card is the screen's size again.

/**
 * Has `card` follow the visual viewport while an element `isComposer` takes has focus in it, until
 * the function it returns is called.
 */
export function followKeyboard(
  card: HTMLElement,
  isComposer: (target: EventTarget | null) => boolean,
) {
  let viewport: VisualViewport | null = null
  let frame = 0
  const place = () => {
    frame = 0
    if (!viewport) return
    card.style.top = `${viewport.offsetTop}px`
    card.style.height = `${viewport.height}px`
  }
  const soon = () => {
    if (!frame) frame = requestAnimationFrame(place)
  }
  const start = () => {
    if (viewport || !window.visualViewport) return
    viewport = window.visualViewport
    card.dataset.abLabKeyboard = ''
    viewport.addEventListener('resize', soon)
    viewport.addEventListener('scroll', soon)
    soon()
  }
  const stop = () => {
    if (!viewport) return
    viewport.removeEventListener('resize', soon)
    viewport.removeEventListener('scroll', soon)
    viewport = null
    cancelAnimationFrame(frame)
    frame = 0
    delete card.dataset.abLabKeyboard
    card.style.removeProperty('top')
    card.style.removeProperty('height')
  }
  const focused = (event: FocusEvent) => {
    if (isComposer(event.target)) start()
  }
  const left = (event: FocusEvent) => {
    if (isComposer(event.target) && !isComposer(event.relatedTarget)) stop()
  }
  card.addEventListener('focusin', focused)
  card.addEventListener('focusout', left)
  if (isComposer(document.activeElement)) start()
  return () => {
    card.removeEventListener('focusin', focused)
    card.removeEventListener('focusout', left)
    stop()
  }
}

/** What the corner readout shows (see Readout): the visual viewport, the card, the composer. */
export function measure() {
  const viewport = window.visualViewport
  const card = document.querySelector('dialog.ab-card')
  const composer = document.querySelector('.ab-lab-composer')
  const top = viewport?.offsetTop ?? 0
  const bottom = top + (viewport?.height ?? innerHeight)
  const box = composer?.getBoundingClientRect()
  return [
    viewport
      ? `VV ${Math.round(viewport.height)} @ ${Math.round(viewport.offsetTop)}`
      : 'No visual viewport',
    card && `card ${Math.round(card.getBoundingClientRect().height)}`,
    box
      ? box.top >= top - 0.5 && box.bottom <= bottom + 0.5
        ? 'composer in view'
        : 'composer NOT in view'
      : 'no composer',
  ]
    .filter(Boolean)
    .join(' · ')
}
