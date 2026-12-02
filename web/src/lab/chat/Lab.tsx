import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { TitleCard } from '../../components/TitleCard.tsx'
import { titleOf } from '../../features/anime/format.ts'
import css from './lab.css?inline'
import { Panel } from './Panel.tsx'
import { useRequests } from './sandbox.ts'
import { read, write, type Options } from './switches.ts'
import { TITLES, type LabTitle } from './titles.ts'

/** What the lab marks its own history entries with: the open title, and how many entries deep. */
type Mark = { abLab: { card: number; depth: number } }
const markOf = (state: unknown) => (state as Partial<Mark> | null)?.abLab

/** The address's own pick of a title, as a shared link to the lab holds it (&title=154587). */
const titleIn = (search: string) =>
  TITLES.find((title) => String(title.id) === new URLSearchParams(search).get('title')) ?? null

/**
 * Draft PR 0's chat lab, at ?proto=chat: the Phase 7 plan's open choices (D6 to D12) and the chat
 * scene's words, tried in the real title card on the draft's Vercel preview. It never merges. It is
 * its own chunk, fetched only at its address, and asks AniList's API, Google and Firebase for
 * nothing: its titles are the browser checks' recordings (see titles.ts), and its rooms are made up
 * in the page. Its stylesheet comes inline with its code, so the site's own stylesheet is the same
 * without it.
 */
export function Lab() {
  const [options, setOptions] = useState(() => read(new URLSearchParams(location.search)))
  // The picks as they are now, for the handlers below that outlive a render.
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  }, [options])
  // The open title, where its card grows from, and what opened it, for focus as it closes.
  const [card, setCard] = useState<{ title: LabTitle; from: DOMRect } | null>(() => {
    const title = titleIn(location.search)
    return title && { title, from: new DOMRect(innerWidth / 2, innerHeight / 2, 0, 0) }
  })
  const opener = useRef<HTMLElement | null>(null)

  // Every pick goes in the address, on the entry the page is at, keeping its state: the first time
  // too, so the address shows the recommendations a bare ?proto=chat starts on.
  useLayoutEffect(() => {
    const title = new URLSearchParams(location.search).get('title')
    history.replaceState(history.state, '', write(options, { title: card ? title : null }))
  }, [options, card])

  // A title opened from a shared link has an entry of its own already, with nothing under it.
  useLayoutEffect(() => {
    if (card && !markOf(history.state))
      history.replaceState({ abLab: { card: card.title.id, depth: 0 } } satisfies Mark, '')
  }, [card])

  // Back or Forward: the card shows where the entry says one is open, and goes where it doesn't.
  // The entry keeps the picks it was left with, so the address takes the ones made since.
  useEffect(() => {
    const moved = () => {
      const mark = markOf(history.state)
      const title = mark ? (TITLES.find(({ id }) => id === mark.card) ?? null) : null
      setCard((open) =>
        open?.title === title
          ? open
          : title && { title, from: new DOMRect(innerWidth / 2, innerHeight / 2, 0, 0) },
      )
      history.replaceState(
        history.state,
        '',
        write(latest.current, { title: title && String(title.id) }),
      )
    }
    addEventListener('popstate', moved)
    return () => removeEventListener('popstate', moved)
  }, [])

  // However the card goes, focus returns to what opened it, as the site's own App does.
  useLayoutEffect(() => {
    if (card || !opener.current) return
    if (!document.activeElement || document.activeElement === document.body)
      opener.current.focus({ preventScroll: true })
  }, [card])

  const open = (title: LabTitle, from: HTMLElement) => {
    opener.current = from
    history.pushState(
      { abLab: { card: title.id, depth: 1 } } satisfies Mark,
      '',
      write(latest.current, { title: String(title.id) }),
    )
    setCard({ title, from: from.getBoundingClientRect() })
  }
  // Closed by itself (Close, Esc), the card goes Back past its own entries, or, opened from a
  // shared link, puts the lab's bare address in place.
  const closed = () => {
    const depth = markOf(history.state)?.depth ?? 0
    setCard(null)
    if (depth > 0) history.go(-depth)
    else history.replaceState(null, '', write(latest.current))
  }

  // Reduce motion is the site's own setting (data-motion on <html>), here not saved.
  const motionAtStart = useRef(document.documentElement.dataset.motion)
  useLayoutEffect(() => {
    const root = document.documentElement
    if (options.motion === 'reduce') root.dataset.motion = 'reduce'
    else if (motionAtStart.current) root.dataset.motion = motionAtStart.current
    else delete root.dataset.motion
  }, [options.motion])

  const panel = useRef<HTMLDialogElement>(null)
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
        <button type="button" className="ab-lab-button" onClick={() => panel.current?.showModal()}>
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
                onClick={(event) => open(title, event.currentTarget)}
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
      {card && (
        <TitleCard key={card.title.id} media={card.title} from={card.from} onClose={closed} />
      )}
    </div>
  )
}
