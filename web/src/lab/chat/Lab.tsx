import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { titleOf } from '../../features/anime/format.ts'
import { ChatCard } from './ChatCard.tsx'
import css from './lab.css?inline'
import { Panel } from './Panel.tsx'
import { Readout } from './Readout.tsx'
import { airedOf, messagesIn, pickerOf, replyTo, type Message, type Room } from './rooms.ts'
import { useRequests } from './sandbox.ts'
import { Scene, type Turn } from './Scene.tsx'
import { read, write, type Options } from './switches.ts'
import { TITLES, type LabTitle } from './titles.ts'

/**
 * What the page shows: the open title's card (where it grows from), whether its chat scene shows
 * in place of its details, and the room open there (null: none picked yet, D9 A).
 */
type View = {
  card: { title: LabTitle; from: DOMRect } | null
  chatting: boolean
  room: Room | null
}

/**
 * What the lab marks its own history entries with: the open title, how many entries of the lab's
 * are under it and this one (its depth, which Close goes Back past), and the scene and room.
 */
type Mark = { card: number; depth: number; chatting: boolean; room: Room | null }
const markOf = (state: unknown) => (state as { abLab?: Mark } | null)?.abLab
const marked = (mark: Mark) => ({ abLab: mark })

const middle = () => new DOMRect(innerWidth / 2, innerHeight / 2, 0, 0)

/** A room an address names (?ep=all or an aired episode's number), or null for any other. */
function roomIn(title: LabTitle, ep: string | null): Room | null {
  if (ep === 'all') return 'all'
  const episode = Number(ep)
  return /^[1-9]\d*$/.test(ep ?? '') && episode <= airedOf(title) ? episode : null
}

/** What a shared link to the lab opens: its title (&title=154587), and the room it names (&ep=5). */
function viewIn(search: string): View {
  const params = new URLSearchParams(search)
  const title = TITLES.find(({ id }) => String(id) === params.get('title'))
  if (!title) return { card: null, chatting: false, room: null }
  const room = roomIn(title, params.get('ep'))
  return { card: { title, from: middle() }, chatting: room !== null, room }
}

// The room last open for each title, for D9 C, kept in this browser under the lab's own key.
const LAST = 'anibeam:lab-chat-last'
const lastRoom = (title: LabTitle): Room | null => {
  try {
    const saved = (JSON.parse(localStorage.getItem(LAST) ?? '{}') as Record<string, string>)[
      title.id
    ]
    return roomIn(title, saved ?? null)
  } catch {
    return null
  }
}
const keepRoom = (title: LabTitle, room: Room) => {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST) ?? '{}') as Record<string, string>
    localStorage.setItem(LAST, JSON.stringify({ ...saved, [title.id]: String(room) }))
  } catch {
    // Storage blocked: D9 C remembers nothing, and the picker shows first.
  }
}

/**
 * Draft PR 0's chat lab, at ?proto=chat: the Phase 7 plan's open choices (D6 to D12) and the chat
 * scene's words, tried in the real title card on the draft's Vercel preview. It never merges. It is
 * its own chunk, fetched only at its address, and asks AniList's API, Google and Firebase for
 * nothing: its titles are the browser checks' recordings (see titles.ts), and its rooms are made up
 * in the page (rooms.ts), where a made-up reply comes 2 s after each message of yours. Its
 * stylesheet comes inline with its code, so the site's own stylesheet is the same without it.
 */
export function Lab() {
  const [options, setOptions] = useState(() => read(new URLSearchParams(location.search)))
  const [view, setView] = useState(() => viewIn(location.search))
  // The picks and the view as they are now, for the handlers below that outlive a render.
  const latest = useRef({ options, view })
  useLayoutEffect(() => {
    latest.current = { options, view }
  }, [options, view])
  const opener = useRef<HTMLElement | null>(null)

  // The address shows every pick, the open title and its room, on the entry the page is at, whose
  // mark takes the scene and room too: the first time also, so a bare ?proto=chat shows the
  // recommendations it starts on, and a title opened from a shared link gets its mark, with
  // nothing of the lab's under it.
  useLayoutEffect(() => {
    const { card, chatting, room } = view
    const mark = markOf(history.state)
    history.replaceState(
      card
        ? marked({ card: card.title.id, depth: mark?.depth ?? 0, chatting, room })
        : history.state,
      '',
      write(options, {
        title: card ? String(card.title.id) : null,
        ep: card && chatting && room !== null ? String(room) : null,
      }),
    )
  }, [options, view])

  // Back or Forward: the page shows what the entry's mark says, the card keeping where it grew from.
  useEffect(() => {
    const moved = () => {
      const mark = markOf(history.state)
      const title = mark && TITLES.find(({ id }) => id === mark.card)
      setView(({ card }) =>
        mark && title
          ? {
              card: card?.title === title ? card : { title, from: middle() },
              chatting: mark.chatting,
              room: mark.room,
            }
          : { card: null, chatting: false, room: null },
      )
    }
    addEventListener('popstate', moved)
    return () => removeEventListener('popstate', moved)
  }, [])

  // However the card goes, focus returns to what opened it, as the site's own App does.
  const open = view.card !== null
  useLayoutEffect(() => {
    if (open || !opener.current) return
    if (!document.activeElement || document.activeElement === document.body)
      opener.current.focus({ preventScroll: true })
  }, [open])

  // A new history entry over this one, with the mark one deeper.
  const pushView = (next: View) => {
    const { card } = next
    if (!card) return
    const depth = (markOf(history.state)?.depth ?? 0) + 1
    history.pushState(
      marked({ card: card.title.id, depth, chatting: next.chatting, room: next.room }),
      '',
      location.href,
    )
    setView(next)
  }

  const openTitle = (title: LabTitle, from: HTMLElement) => {
    opener.current = from
    setTurn(null)
    pushView({ card: { title, from: from.getBoundingClientRect() }, chatting: false, room: null })
  }
  // Closed by itself (Close, Esc), the card goes Back past the lab's entries for it, or, opened
  // from a shared link, puts the lab's bare address in place.
  const closed = () => {
    const depth = markOf(history.state)?.depth ?? 0
    setView({ card: null, chatting: false, room: null })
    if (depth > 0) history.go(-depth)
    else history.replaceState(null, '')
  }

  // "Chat about it": the room D9 asks for, or, for a title with General only, General (D8). With
  // D10 C the scene has a history entry of its own, so Back returns to the details.
  const [turn, setTurn] = useState<Turn | null>(null)
  const openChat = () => {
    const { card } = view
    if (!card) return
    const { title } = card
    const room: Room | null =
      pickerOf(title, options.d8) === 'none'
        ? 'all'
        : options.d9 === 'b'
          ? 'all'
          : options.d9 === 'c'
            ? lastRoom(title)
            : null
    const next = { card, chatting: true, room }
    // A turn left from before plays no more: the scene starts afresh, turning in only with D11 C.
    setTurn((last) =>
      options.d11turn === 'scenes'
        ? { count: (last?.count ?? 0) + 1, back: false, whole: true }
        : null,
    )
    if (options.d10 === 'c') pushView(next)
    else setView(next)
  }
  // "Details": the details back. With D10 C, the scene's own entry goes Back.
  const openDetails = () => {
    if (
      options.d10 === 'c' &&
      markOf(history.state)?.chatting &&
      (markOf(history.state)?.depth ?? 0) > 1
    )
      return history.back()
    setView((now) => ({ ...now, chatting: false }))
  }
  // A room picked: the page turns, forward to a later episode, back to an earlier one or to
  // General. With D10 B, each room is a history entry; otherwise the address changes in place.
  const pick = (room: Room) => {
    const { card, room: from } = view
    if (!card || room === from) return
    keepRoom(card.title, room)
    if (from !== null)
      setTurn((last) => ({
        count: (last?.count ?? 0) + 1,
        back: room === 'all' || (typeof from === 'number' && room < from),
      }))
    const next = { ...view, room }
    if (options.d10 === 'b' && from !== null) pushView(next)
    else setView(next)
  }

  // Your messages and the lab's replies, by title and room, kept while the page is open.
  const [posted, setPosted] = useState<Record<string, Message[]>>({})
  const sent = useRef(0)
  const post = (text: string) => {
    const { card, room } = view
    if (!card || room === null) return
    const key = `${card.title.id}:${room}`
    const id = `you-${++sent.current}`
    const add = (message: Message) =>
      setPosted((all) => ({ ...all, [key]: [...(all[key] ?? []), message] }))
    add({ id, handle: 'you', text, ago: 'now', own: true })
    window.setTimeout(() => add(replyTo(id)), 2000)
  }
  const messages =
    view.card && view.room !== null
      ? [
          ...messagesIn(view.card.title.id, view.room),
          ...(posted[`${view.card.title.id}:${view.room}`] ?? []),
        ]
      : []

  // Reduce motion is the site's own setting (data-motion on <html>), here not saved.
  const motionAtStart = useRef(document.documentElement.dataset.motion)
  useLayoutEffect(() => {
    const root = document.documentElement
    if (options.motion === 'reduce') root.dataset.motion = 'reduce'
    else if (motionAtStart.current) root.dataset.motion = motionAtStart.current
    else delete root.dataset.motion
  }, [options.motion])

  // The page's viewport setting: the card reaches under an iPhone's home bar (viewport-fit), so the
  // composer's safe-area padding has something to drop; and Android's keyboard fit, by D11.
  const chatting = view.chatting
  useLayoutEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
    if (!meta) return
    const resizes = options.d11widget === 'always' || (options.d11widget === 'chat' && chatting)
    meta.content = [
      'width=device-width, initial-scale=1.0, viewport-fit=cover',
      resizes && 'interactive-widget=resizes-content',
    ]
      .filter(Boolean)
      .join(', ')
  }, [options.d11widget, chatting])

  const panel = useRef<HTMLDialogElement>(null)
  const showSwitches = () => panel.current?.showModal()
  const choose = (key: keyof Options, value: string) =>
    setOptions((picks) => ({ ...picks, [key]: value }))
  const requests = useRequests()

  return (
    <div className="ab-lab">
      <style>{css}</style>
      <title>Chat lab · AniBeam</title>
      <header className="ab-lab-bar">
        <h1 className="ab-lab-name">
          <span>AniBeam</span> Chat lab <small>Draft, never merged</small>
        </h1>
        <p className={requests ? 'ab-lab-counter ab-lab-bad' : 'ab-lab-counter'}>
          Requests to AniList’s API, Google or Firebase: <b data-lab="requests">{requests}</b>
        </p>
        <button type="button" className="ab-lab-button" onClick={showSwitches}>
          Switches
        </button>
      </header>
      <main id="main" className="ab-lab-main">
        <p className="ab-lab-lede">
          Open a title, then press “Chat about it”. The rooms are made up and live in this page:
          nothing you type leaves it. The titles are the browser checks’ recorded answers.
        </p>
        <ul className="ab-lab-titles">
          {TITLES.map((title) => (
            <li key={title.id}>
              <button
                type="button"
                className="ab-lab-title"
                onClick={(event) => openTitle(title, event.currentTarget)}
              >
                <img src={title.coverImage.large} alt="" />
                <span className="ab-lab-title-name">{titleOf(title)}</span>
                <small>{title.why}</small>
              </button>
            </li>
          ))}
        </ul>
      </main>
      <Panel options={options} onChoose={choose} dialog={panel} />
      {view.card && (
        <ChatCard
          key={view.card.title.id}
          title={view.card.title}
          from={view.card.from}
          chatting={view.chatting}
          fit={options.fit === 'on'}
          onChat={openChat}
          onClose={closed}
          scene={
            <Scene
              title={view.card.title}
              options={options}
              room={view.room}
              messages={messages}
              turn={turn}
              onPick={pick}
              onPost={post}
              onDetails={openDetails}
            />
          }
          corner={
            <>
              <button
                type="button"
                className="ab-lab-button ab-lab-corner-button"
                onClick={showSwitches}
              >
                Switches
              </button>
              {options.readout === 'on' && <Readout />}
            </>
          }
        />
      )}
    </div>
  )
}
