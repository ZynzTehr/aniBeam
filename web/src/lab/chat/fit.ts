// The iPhone fit (chat-probe/findings.md): iOS never shrinks the page for the keyboard, only the
// visual viewport, so a composer at the foot of a fixed card would sit under the keyboard. While
// the composer has focus, the card takes the visual viewport's height and its offset from the
// page's top, on each resize and scroll, in a frame callback; the page's scroll lock stays as it
// is (body:has(.ab-card[open]) in the site's stylesheet), and the card's data-ab-lab-keyboard
// drops the composer's bottom safe-area padding (WebKit 217754), as the keyboard covers that edge.
// Once the composer loses focus, the card is the screen's size again. The sign-in sheet's handle
// field does the same for the sheet, which sits at the screen's foot.

/**
 * Has `card` follow the visual viewport while an element `isComposer` takes has focus in it, until
 * the function it returns is called.
 */
export function followKeyboard(
  card: HTMLElement,
  isComposer: (target: EventTarget | null) => boolean,
) {
  return follow(
    card,
    isComposer,
    (viewport) => {
      card.dataset.abLabKeyboard = ''
      card.style.top = `${viewport.offsetTop}px`
      card.style.height = `${viewport.height}px`
    },
    () => {
      delete card.dataset.abLabKeyboard
      card.style.removeProperty('top')
      card.style.removeProperty('height')
    },
  )
}

/**
 * Has the sign-in sheet, a modal <dialog> at the screen's foot, keep to the foot of the visual
 * viewport while its field (`isField`) has focus, so the keyboard covers none of it: its handle
 * field, the hint under it and Save. Its top and bottom bound the part of the screen the keyboard
 * leaves, and its own margins place it there as before.
 */
export function followKeyboardAtFoot(
  sheet: HTMLElement,
  isField: (target: EventTarget | null) => boolean,
) {
  return follow(
    sheet,
    isField,
    (viewport) => {
      sheet.style.top = `${viewport.offsetTop}px`
      sheet.style.bottom = `${Math.max(0, innerHeight - viewport.offsetTop - viewport.height)}px`
      sheet.style.maxHeight = `${Math.max(0, viewport.height - 16)}px`
    },
    () => {
      sheet.style.removeProperty('top')
      sheet.style.removeProperty('bottom')
      sheet.style.removeProperty('max-height')
    },
  )
}

/**
 * While an element `isField` takes has focus in `box`, places it by the visual viewport (`place`),
 * on each resize and scroll, in a frame callback; once it loses focus, `clear` puts it back.
 */
function follow(
  box: HTMLElement,
  isField: (target: EventTarget | null) => boolean,
  place: (viewport: VisualViewport) => void,
  clear: () => void,
) {
  let viewport: VisualViewport | null = null
  let frame = 0
  const placed = () => {
    frame = 0
    if (viewport) place(viewport)
  }
  const soon = () => {
    if (!frame) frame = requestAnimationFrame(placed)
  }
  const start = () => {
    if (viewport || !window.visualViewport) return
    viewport = window.visualViewport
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
    clear()
  }
  const focused = (event: FocusEvent) => {
    if (isField(event.target)) start()
  }
  const left = (event: FocusEvent) => {
    if (isField(event.target) && !isField(event.relatedTarget)) stop()
  }
  box.addEventListener('focusin', focused)
  box.addEventListener('focusout', left)
  if (isField(document.activeElement)) start()
  return () => {
    box.removeEventListener('focusin', focused)
    box.removeEventListener('focusout', left)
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
