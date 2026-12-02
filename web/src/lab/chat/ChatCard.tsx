import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { TitleCard } from '../../components/TitleCard.tsx'
import { followKeyboard } from './fit.ts'
import type { LabTitle } from './titles.ts'

/** Where the lab draws into the real card: beside its Soon button, in its sheet, and over it. */
type Slots = { button: HTMLElement; scene: HTMLElement; corner: HTMLElement }

/** An element of the lab's, with its class, not yet on the page. */
function slot(tag: string, className: string) {
  const made = document.createElement(tag)
  made.className = className
  return made
}

/**
 * The real title card (TitleCard, as the site draws it), with the chat scene put in from outside,
 * so the lab changes nothing of the card's own code: "Chat about it" takes the Soon button's place
 * in its row of actions, and the scene goes in the sheet after the details. With the scene shown,
 * the details stay in the card, hidden and inert (fixed choice 9), so the dialog keeps its name,
 * the title heading inside them; the band and the cover hide too, and the scene fills the sheet.
 * "Details" brings them back, with focus on "Chat about it" (fixed choice 10). `corner` is drawn
 * over the card, in the dialog itself: the page behind is inert while the card is open.
 */
export function ChatCard({
  title,
  from,
  chatting,
  fit,
  scene,
  corner,
  onChat,
  onClose,
}: {
  title: LabTitle
  from: DOMRect
  chatting: boolean
  /** Whether the card follows the iPhone's keyboard while the composer has focus (see fit.ts). */
  fit: boolean
  scene: ReactNode
  corner: ReactNode
  onChat: () => void
  onClose: () => void
}) {
  const card = useRef<HTMLDialogElement | null>(null)
  const chatButton = useRef<HTMLButtonElement>(null)
  // The lab's places, made once, and put in the card once it is on the page.
  const [slots] = useState<Slots>(() => ({
    button: slot('span', 'ab-lab-slot'),
    scene: slot('div', 'ab-lab-scene-slot'),
    corner: slot('div', 'ab-lab-corner'),
  }))
  useLayoutEffect(() => {
    const dialog = document.querySelector<HTMLDialogElement>('dialog.ab-card')
    const soon = dialog?.querySelector('.ab-soon')
    const sheet = dialog?.querySelector('.ab-sheet')
    if (!dialog || !soon || !sheet) return
    card.current = dialog
    dialog.dataset.abLab = ''
    soon.before(slots.button)
    sheet.append(slots.scene)
    dialog.append(slots.corner)
    return () => {
      Object.values(slots).forEach((made) => made.remove())
      delete dialog.dataset.abLab
      delete dialog.dataset.abLabScene
    }
  }, [slots])

  // The scene in the details' place, or the details back, with focus on the button that opened the
  // scene, where the card was scrolled to. The card's own scroll goes to its top while the scene
  // shows, as the scene fills it.
  const scrolled = useRef(0)
  const wasChatting = useRef(false)
  useLayoutEffect(() => {
    const dialog = card.current
    const copy = dialog?.querySelector<HTMLElement>('.ab-sheet-copy')
    if (!dialog || !copy) return
    copy.hidden = chatting
    copy.inert = chatting
    dialog.dataset.abLabScene = chatting ? 'chat' : 'details'
    if (chatting && !wasChatting.current) {
      scrolled.current = dialog.scrollTop
      dialog.scrollTop = 0
    } else if (!chatting && wasChatting.current) {
      dialog.scrollTop = scrolled.current
      chatButton.current?.focus({ preventScroll: true })
    }
    wasChatting.current = chatting
  }, [chatting])

  // The iPhone fit, while the scene shows: its composer is the text box, #ab-lab-say.
  useEffect(() => {
    const dialog = card.current
    if (!dialog || !chatting || !fit) return
    return followKeyboard(
      dialog,
      (target) => target instanceof HTMLElement && target.id === 'ab-lab-say',
    )
  }, [chatting, fit])

  return (
    <>
      <TitleCard media={title} from={from} onClose={onClose} />
      {createPortal(
        <button ref={chatButton} type="button" className="ab-btn" onClick={onChat}>
          Chat about it
        </button>,
        slots.button,
      )}
      {chatting && createPortal(scene, slots.scene)}
      {createPortal(corner, slots.corner)}
    </>
  )
}
