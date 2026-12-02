import { useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { cssVars } from '../../components/cssVars.ts'
import { titleOf } from '../../features/anime/format.ts'
import { MessageList } from './MessageList.tsx'
import { Picker } from './Picker.tsx'
import { airedOf, pickerOf, roomName, type Message, type Room } from './rooms.ts'
import type { Options } from './switches.ts'
import type { LabTitle } from './titles.ts'

/**
 * A page turn to play: its count, which restarts it, which way it turns, and whether it sweeps the
 * whole scene (from the details, D11 C) or the room alone (between rooms).
 */
export type Turn = { count: number; back: boolean; whole?: boolean }

// The text box's lines at most, before it scrolls.
const LINES = 4

/**
 * The chat scene, the card's second face (DESIGN.md's "Chat home"): a bar with Details and the
 * title, the episode picker (D8), the room's messages as their own scroller, and the composer at
 * the foot. It takes the details' place in the real card (see ChatCard), and takes focus on its
 * heading as it opens (fixed choice 10), never in the text box, which on an iPhone would bring up
 * the keyboard by surprise. Between rooms the page turns: the diagonal sweep in the title's color
 * (ab-lab-turn), none under reduced motion.
 */
export function Scene({
  title,
  options,
  room,
  messages,
  turn,
  composer,
  onPick,
  onPost,
  onDetails,
}: {
  title: LabTitle
  options: Options
  room: Room | null
  messages: Message[]
  turn: Turn | null
  composer?: Ref<HTMLFormElement>
  onPick: (room: Room) => void
  onPost: (text: string) => void
  onDetails: () => void
}) {
  // Once the scene is in the card (ChatCard puts its place there as the card opens).
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const kind = pickerOf(title, options.d8)
  const aired = airedOf(title)
  const name = room === null ? null : roomName(room, options)

  return (
    <section className="ab-lab-scene" aria-labelledby="ab-lab-scene-title">
      <div className="ab-lab-scene-bar">
        <button type="button" className="ab-lab-chip" onClick={onDetails}>
          <span aria-hidden="true">←</span>Details
        </button>
        <h2 ref={heading} id="ab-lab-scene-title" className="ab-lab-scene-title" tabIndex={-1}>
          <small>Chat</small> {titleOf(title)}
        </h2>
      </div>
      {kind !== 'none' && (
        <Picker kind={kind} aired={aired} room={room} options={options} onPick={onPick} />
      )}
      <div className="ab-lab-room">
        {name === null ? (
          <p className="ab-lab-pick-first">
            {options.w1 === 'b'
              ? 'Which episode are you on? Each room stays spoiler-free past it.'
              : 'Pick the episode you just watched. Each room talks only up to its episode.'}
          </p>
        ) : (
          <MessageList key={String(room)} messages={messages} label={`Messages in ${name}`} />
        )}
        {turn && !turn.whole && <PageTurn turn={turn} options={options} />}
      </div>
      {turn?.whole && <PageTurn turn={turn} options={options} />}
      {name !== null && (
        <Composer
          key={String(room)}
          form={composer}
          hint={options.w2 === 'b' ? 'Message' : `Say something about ${name}`}
          onPost={onPost}
        />
      )}
    </section>
  )
}

/** The page turn: look B's diagonal sweep from the Phase 2 home screens, made again (lab.css). */
function PageTurn({ turn, options }: { turn: Turn; options: Options }) {
  return (
    <div
      key={turn.count}
      className="ab-lab-turn"
      data-back={turn.back ? '' : undefined}
      style={cssVars({ '--ab-lab-turn-s': `${options.d11speed}s` })}
      aria-hidden="true"
    />
  )
}

/**
 * The composer at the scene's foot: a text box that grows to a few lines as the text does (the
 * browser floor has no field-sizing), in 16px text so an iPhone doesn't zoom, and Post. Enter
 * posts; Shift and Enter starts a new line.
 */
function Composer({
  form,
  hint,
  onPost,
}: {
  form?: Ref<HTMLFormElement>
  hint: string
  onPost: (text: string) => void
}) {
  const [text, setText] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const field = box.current
    if (!field) return
    field.style.height = ''
    // Empty, it keeps its one line, however long the hint.
    if (!text) return
    const line = parseFloat(getComputedStyle(field).lineHeight)
    const extra = field.offsetHeight - field.clientHeight
    field.style.height = `${Math.min(field.scrollHeight, line * LINES) + extra}px`
  }, [text])
  const post = () => {
    if (!text.trim()) return
    onPost(text.trim())
    setText('')
  }
  return (
    <form
      ref={form}
      className="ab-lab-composer"
      onSubmit={(event) => {
        event.preventDefault()
        post()
      }}
    >
      <label className="sr-only" htmlFor="ab-lab-say">
        Message
      </label>
      <textarea
        ref={box}
        id="ab-lab-say"
        rows={1}
        value={text}
        placeholder={hint}
        enterKeyHint="send"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          post()
        }}
      />
      <button type="submit" className="ab-btn ab-btn-ink">
        Post
      </button>
    </form>
  )
}
