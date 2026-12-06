import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { titleOf } from '../anime/format.ts'
import type { Title } from '../anime/queries.ts'
import './chat.css'
import { WORDS } from './words.ts'

// Tailwind never reads this folder (see styles/index.css), so the name of a utility here, such as
// grayscale in this line, adds nothing to the site's stylesheet: privacy.test.ts keeps it as a
// canary, which would show in that stylesheet if Tailwind read this file.

/**
 * The chat scene, the title card's second face (DESIGN.md's "Chat home"), in a file of its own,
 * which the card loads as `button`, its "Chat about it", is pressed (see lib/chat.ts). It takes the
 * place of the details, which the card keeps, out of sight and out of reach (inert), so the dialog
 * keeps its name, the title heading among them (the plan's fixed choice 9). Its bar has Details,
 * which brings them back (`onDetails`), with focus on Chat about it, and the title's name, a
 * heading that takes focus as the scene opens (fixed choice 10): never the text box, which on an
 * iPhone would bring up the keyboard by surprise.
 */
export function ChatScene({
  media,
  button,
  onDetails,
}: {
  media: Title
  button: RefObject<HTMLButtonElement | null>
  onDetails: () => void
}) {
  const scene = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  // The details, Chat about it among them, hide as the scene shows, and come back as it goes. Gone
  // by Details, which had focus, it hands focus to Chat about it; gone as the card closes, it
  // leaves focus where the card's closing put it.
  useLayoutEffect(() => {
    const chat = button.current
    const shown = scene.current
    const details = chat?.closest<HTMLElement>('.ab-sheet-copy')
    if (!details) return
    details.hidden = details.inert = true
    return () => {
      details.hidden = details.inert = false
      if (shown?.contains(document.activeElement)) chat?.focus()
    }
  }, [button])
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  return (
    <section ref={scene} className="ab-chat-scene" aria-labelledby="ab-chat-title">
      <div className="ab-chat-bar">
        <button type="button" className="ab-chat-chip" onClick={onDetails}>
          <span aria-hidden="true">←</span>
          {WORDS.details}
        </button>
        <h2 ref={heading} id="ab-chat-title" className="ab-chat-title" tabIndex={-1}>
          <small>{WORDS.sceneLabel}</small> {titleOf(media)}
        </h2>
      </div>
    </section>
  )
}
