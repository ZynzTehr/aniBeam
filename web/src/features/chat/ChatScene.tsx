import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { io } from 'socket.io-client'
import { episodeFrom, isTrailer, replace, withoutEpisode } from '../../lib/route.ts'
import { notifySyncAuth, setChatOpen } from '../../lib/sync.ts'
import { titleOf } from '../anime/format.ts'
import { titleQuery, type Title } from '../anime/queries.ts'
import type { Account } from '../signin/account.ts'
import { loadAccount, meOf, remember, remembered } from './account.ts'
import { chatServer } from './address.ts'
import { Composer } from './Composer.tsx'
import { keepInView } from './fit.ts'
import type { Me } from './me.ts'
import { Picker } from './Picker.tsx'
import { RoomHistory } from './RoomHistory.tsx'
import { roomIn, roomKey, roomsOf, runOf, type Room } from './rooms.ts'
import { chatSession, type Auth, type Link } from './session.ts'
import { SignInSheet } from './SignInSheet.tsx'
import { REFUSALS, roomName, WORDS } from './words.ts'

// Tailwind never reads this folder (see styles/index.css), so the name of a utility here, such as
// grayscale in this line, adds nothing to the site's stylesheet: privacy.test.ts keeps it as a
// canary, which would show in that stylesheet if Tailwind read this file.

/**
 * Puts a room in the address, ?ep=all or ?ep=5, or with none takes ?ep out, in place of the
 * address there now, with no new history entry, and keeping the entry's state (lib/route.ts's
 * replace): the card's mark, which Close goes Back by, stays (the plan's fixed choice 11 and D10).
 */
function address(room: Room | undefined) {
  const rest = withoutEpisode(location.search)
  const ep = room === undefined ? rest : `${rest ? `${rest}&` : '?'}ep=${room}`
  replace(`${location.pathname}${ep}${location.hash}`)
}

/**
 * A socket to the chat server, for the scene's session (session.ts), which connects it. A socket of
 * its own each time (forceNew), never one socket.io-client keeps for the address, which a scene
 * gone could leave behind. Its auth, the session's, is asked for at each connect, a reconnect too,
 * so that from the plan's PR 4 each sends the sign-in's token of the moment; signed out, none.
 * Each connect tries a WebSocket first, and long-polling (plain HTTP requests) if that fails, as on
 * a school or office network that blocks WebSockets (the plan's D12 A, tryAllTransports).
 */
const openSocket = (auth: Auth) =>
  io(chatServer, {
    autoConnect: false,
    forceNew: true,
    transports: ['websocket', 'polling'],
    tryAllTransports: true,
    auth,
  })

/**
 * Who is signed in, held for the session (session.ts), which asks for their token at each connect:
 * fresh if `fresh`, or null signed out. `holds` says whether it is `account` still.
 */
function holding() {
  let held: Account | null = null
  return {
    hold: (account: Account | null) => {
      held = account
    },
    holds: (account: Account) => held === account,
    token: (fresh: boolean) => held?.token(fresh) ?? Promise.resolve(null),
  }
}

/** What the room's line says of the socket (session.ts's Link): a refusal's code in words. */
function linkLine(line: Link['line']) {
  if (line === null) return ''
  if (line.kind === 'reconnecting') return WORDS.reconnecting
  return line.code === 'too-many-connections'
    ? WORDS.tooManyConnections(line.seconds)
    : WORDS.serverError(line.seconds)
}

/**
 * The chat scene, the title card's second face (DESIGN.md's "Chat home"), in a file of its own,
 * which the card loads as `button`, its "Chat about it", is pressed (see lib/chat.ts). It takes the
 * place of the details, which the card keeps, out of sight and out of reach (inert), so the dialog
 * keeps its name, the title heading among them (the plan's fixed choice 9). Its bar has Details,
 * which brings them back (`onDetails`), with focus on Chat about it, and the title's name, a
 * heading that takes focus as the scene opens (fixed choice 10): never the text box, which on an
 * iPhone would bring up the keyboard by surprise. Then the episode picker (D8), and the room open,
 * the page turning over it as another is picked.
 *
 * The address says which room is open, as ?ep= (see address above): read as the scene opens, so a
 * shared link or a reload opens its room, and on Back or Forward. A title with General alone opens
 * straight into it (D9); any other opens the room its address names, if the title has it, else the
 * picker alone, with its line, and an ?ep that names no room of its comes out of the address.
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
  const signIn = useRef<HTMLButtonElement>(null)
  const who = useRef<HTMLParagraphElement>(null)
  // The details, Chat about it among them, hide as the scene shows, and come back as it goes. Gone
  // by Details, which had focus, it hands focus to Chat about it; gone as the card closes, it
  // leaves focus where the card's closing put it. The scene fits the card to the window, which
  // scrolls no more meanwhile (chat.css), so the card goes to its top, and back to where it was
  // scrolled to with the details.
  useLayoutEffect(() => {
    const chat = button.current
    const shown = scene.current
    const details = chat?.closest<HTMLElement>('.ab-sheet-copy')
    const card = details?.closest('dialog')
    if (!details || !card) return
    const scrolled = card.scrollTop
    details.hidden = details.inert = true
    card.scrollTop = 0
    return () => {
      details.hidden = details.inert = false
      card.scrollTop = scrolled
      if (shown?.contains(document.activeElement)) chat?.focus({ preventScroll: true })
    }
  }, [button])
  // The page behind holds still while the scene shows (the user's pick of 2026-12-08): an iPhone
  // scrolls the page as a text box takes focus, its overflow hidden and all, and left it scrolled
  // elsewhere. So the page is fixed where it shows, and put back there once: as the card closes
  // (its open attribute goes, by ✕ or Esc, before the browser draws again, rather than as the card
  // goes later), or as the scene goes (Details, Back). Put back, the page says it was resized,
  // which it was, in effect: a phone's header, which watches the page's scroll (lib/sectionNav),
  // takes the jump back for that, not for a scroll down, and stays as it was. In the chat's own
  // file, as the code every visit loads has no room.
  useLayoutEffect(() => {
    const { style } = document.body
    const y = scrollY
    const card = scene.current?.closest('dialog')
    Object.assign(style, { position: 'fixed', top: `${-y}px`, insetInline: 0 })
    let held = true
    const release = () => {
      if (!held) return
      held = false
      style.position = style.top = style.insetInline = ''
      scrollTo(0, y)
      dispatchEvent(new Event('resize'))
    }
    const closing = new MutationObserver(() => card?.open || release())
    if (card) closing.observe(card, { attributes: true, attributeFilter: ['open'] })
    return () => {
      closing.disconnect()
      release()
    }
  }, [])
  // The card at rest while the scene shows (fit.ts): the window's height, or the part of the page
  // in view while an iPhone leaves it scrolled once its keyboard has closed, whatever took focus
  // from the text box. Gone with the scene, as by Details, it leaves the card as chat.css sizes it.
  useLayoutEffect(() => {
    const card = scene.current?.closest('dialog')
    return card ? keepInView(card) : undefined
  }, [])
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  // Android's keyboard fit, which shrinks the page as the keyboard opens (interactive-widget, D11
  // A), only while chat is open, so search's keyboard on the rest of the site is as before. An
  // iPhone ignores it; the composer's fit is what it needs (fit.ts).
  useLayoutEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name=viewport]')!
    const was = meta.content
    meta.content += ', interactive-widget=resizes-content'
    return () => {
      meta.content = was
    }
  }, [])

  // The title's rooms (rooms.ts). A card opened from a list has no status, which they may need:
  // then the title is asked for on its own, as at its address (fixed choice 12), its answer kept
  // for hours or days, so it is most often there already. Until it comes, General is the one room.
  const waiting = roomsOf(media).picker === 'waiting'
  const asked = useQuery({ ...titleQuery(media.id), enabled: waiting })
  const title = waiting && asked.data ? asked.data : media
  const { picker, aired } = roomsOf(title)
  // Forward to the entry a closed trailer left ahead of the card (see TitleCard's pushTrailer) goes
  // Back again while the scene shows, as the trailer has no place over chat; the card, which hears
  // it first, opens no trailer then (see TitleCard). Listeners added after this one don't hear it.
  // The room stays as it is.
  const [episode, setEpisode] = useState(() => episodeFrom(location.search))
  useEffect(() => {
    const moved = (event: PopStateEvent) => {
      if (!isTrailer(history.state)) return setEpisode(episodeFrom(location.search))
      event.stopImmediatePropagation()
      history.back()
    }
    addEventListener('popstate', moved, true)
    return () => removeEventListener('popstate', moved, true)
  }, [])
  const room = picker === 'none' ? 'all' : roomIn({ aired }, episode)
  // The open room's tile in the composer's row (see the foot) looks as the strip's own: General's,
  // or with a number of four digits, smaller.
  const tileLook = room === 'all' ? ' ab-chat-general' : (room ?? 0) > 999 ? ' ab-chat-long' : ''
  // What the address says, before the browser draws: the room open, or nothing at the picker; an
  // episode named while the title's status is still to come stays, as it may be the title's.
  const named = picker === 'waiting' && typeof episode === 'number' ? episode : (room ?? undefined)
  useLayoutEffect(() => {
    if (episodeFrom(location.search) !== named) address(named)
  }, [named])
  // The page turn (D11 A, chat.css): each room picked in place of another plays one over the room,
  // on to a later episode, back to an earlier one or General, a new one in place of one still
  // playing. It goes as it ends. With reduced motion none plays, and it stays out of sight.
  const [turn, setTurn] = useState<{ count: number; back: boolean } | null>(null)
  const pick = (next: Room) => {
    if (room !== null && next !== room)
      setTurn((last) => ({
        count: (last?.count ?? 0) + 1,
        back: next === 'all' || (room !== 'all' && next < room),
      }))
    address(next)
    setEpisode(next)
  }

  // The scene's session: one socket while the scene shows, closed as it goes (back to the details,
  // or the card closing), and the open room joined, one join at a time (session.ts). The room
  // says, as data-live, when its join is answered, so that it gets the room's new messages. As
  // the tab comes back to the front, a socket that is out connects at once: a phone may have
  // dropped it while the tab was behind (fixed choice 16).
  const key = room === null ? null : roomKey(media.id, room)
  const [joined, setJoined] = useState<string | null>(null)
  const [link, setLink] = useState<Link>({ line: null, signedOut: false })
  // Who is signed in, if anyone (the plan's PR 4): the sign-in sheet's, or, for a browser chat
  // remembers was signed in, the sign-in's file loaded as the scene opens, to read it back from
  // where Firebase kept it. Its token is what each connect sends from then on (session.ts). And
  // their chat account (me.ts), with its handle, or none picked yet: the sheet's, or asked for as
  // the sign-in is read back. Not given, as when GET /me failed or the sheet closed before it
  // answered, the foot says they are signed in, and Sign in to post asks for it again.
  const [account, setAccount] = useState<Account | null>(null)
  const [me, setMe] = useState<Me | null>(null)
  const [holder] = useState(holding)
  useLayoutEffect(() => holder.hold(account), [holder, account])
  useEffect(() => {
    if (!remembered()) return
    let live = true
    loadAccount().then(
      (found) => {
        if (!live) return
        if (!found.signedIn) {
          remember(false)
          notifySyncAuth(false)
          return
        }
        setAccount(found)
        void meOf(found).then((given) => live && !('error' in given) && setMe(given))
      },
      // The file didn't load: Sign in to post asks for it again.
      () => {},
    )
    return () => {
      live = false
    }
  }, [])
  // The sign-in sheet, open or not, and how many times it closed signed in: each time, once drawn,
  // focus goes to the line that says who is signed in, as a finished sign-in removes the button
  // that opened it (fixed choice 39).
  const [sheet, setSheet] = useState(false)
  const sheetFrom = useRef<HTMLElement | null>(null)
  const openSheet = useCallback((from?: HTMLElement | null) => {
    const active = document.activeElement
    sheetFrom.current =
      from ?? (active instanceof HTMLElement && active !== document.body ? active : null)
    setSheet(true)
  }, [])
  const [toWho, setToWho] = useState(0)
  useEffect(() => {
    if (toWho) who.current?.focus({ preventScroll: true })
  }, [toWho])
  // And how many times Sign out was pressed: each time, focus goes to Sign in to post, which comes
  // back in its place.
  const [toSignIn, setToSignIn] = useState(0)
  useEffect(() => {
    if (toSignIn) signIn.current?.focus({ preventScroll: true })
  }, [toSignIn])
  const [session] = useState(() =>
    chatSession(openSocket, setJoined, {
      link: setLink,
      token: holder.token,
    }),
  )
  useEffect(() => {
    setChatOpen(true)
    session.start()
    const back = () => document.visibilityState === 'visible' && session.reconnect()
    document.addEventListener('visibilitychange', back)
    return () => {
      document.removeEventListener('visibilitychange', back)
      session.stop()
      setChatOpen(false)
    }
  }, [session])
  useEffect(() => session.room(key), [session, key])
  // Signed in, the socket connects again, as the server reads a token only as a socket connects:
  // so the composer's sends go as the user, not as the reader the socket opened as.
  useEffect(() => {
    if (account) session.renew()
  }, [session, account])
  // Signed out: the token goes at once, and the socket connects again with none, so nothing more
  // goes as the user; chat forgets there was a sign-in, and the composer goes.
  const signedOut = useCallback(() => {
    holder.hold(null)
    session.renew()
    remember(false)
    notifySyncAuth(false)
    setAccount(null)
    setMe(null)
  }, [holder, session])
  // Sign out: that, and the sign-in signs out (Firebase forgets it in this browser).
  const signOut = () => {
    if (!account) return
    signedOut()
    void account.signOut()
    setToSignIn((times) => times + 1)
  }
  // Signed out in another tab of this browser, or the sign-in dropped by Firebase: the same, with
  // focus going to Sign in to post if it was in the foot, as in the composer. Sign out's own, here,
  // is done already.
  useEffect(
    () =>
      account?.onChange((signedIn) => {
        if (signedIn || !holder.holds(account)) return
        if (who.current?.parentElement?.contains(document.activeElement))
          setToSignIn((times) => times + 1)
        signedOut()
      }),
    [account, holder, signedOut],
  )
  // What the announcer says (see RoomHistory), and how many times it has been told: each time is a
  // new item in it, so that words the same as the last are heard again, which a change to the
  // same words would not be (React would leave the page as it was).
  const [heard, setHeard] = useState({ words: '', times: 0 })
  const hear = useCallback(
    (words: string) => setHeard(({ times }) => ({ words, times: times + 1 })),
    [],
  )

  return (
    <section
      ref={scene}
      className="ab-chat-scene"
      aria-labelledby="ab-chat-title"
      data-room={key ?? undefined}
    >
      <div className="ab-chat-bar">
        <button
          type="button"
          className="ab-chat-chip"
          onClick={() => {
            address(undefined)
            onDetails()
          }}
        >
          <span aria-hidden="true">←</span>
          {/* Its word, out of sight on a short card (chat.css), its name still. */}
          <span>{WORDS.details}</span>
        </button>
        <h2 ref={heading} id="ab-chat-title" className="ab-chat-title" tabIndex={-1}>
          <small>{WORDS.sceneLabel}</small> {titleOf(media)}
        </h2>
      </div>
      {picker !== 'none' && (
        <Picker kind={picker} aired={aired} run={runOf(title)} room={room} onPick={pick} />
      )}
      <div className="ab-chat-room" data-live={(key !== null && joined === key) || undefined}>
        {/* While the socket is out: Reconnecting, or why the server refused it and when chat tries
            again, with Try again, which tries at once. Over the room's top, so nothing in the room
            moves as it comes and goes. Heard politely as it changes, from a status there all along.
            Try again pressed while it has focus hands focus to the room's list, or the heading,
            never to the page, as it goes. */}
        <div className="ab-chat-link">
          <p role="status">{linkLine(link.line)}</p>
          {link.line?.kind === 'refused' && (
            <button
              type="button"
              className="ab-chat-chip"
              onClick={(event) => {
                if (event.currentTarget === document.activeElement)
                  (
                    scene.current?.querySelector<HTMLElement>('ol.ab-chat-list[tabindex]') ??
                    heading.current
                  )?.focus({ preventScroll: true })
                session.reconnect()
              }}
            >
              {WORDS.tryAgain}
            </button>
          )}
        </div>
        {room === null ? (
          <p className="ab-chat-pick-first">{WORDS.pickFirst}</p>
        ) : (
          <RoomHistory
            key={room}
            roomKey={roomKey(media.id, room)}
            name={roomName(room)}
            session={session}
            own={me?.handle ?? null}
            canReport={Boolean(account && me?.handle && !me.banned)}
            banned={Boolean(me?.banned)}
            needsHandle={Boolean(account && me && !me.handle && !me.banned)}
            onFirst={() => signIn.current?.focus({ preventScroll: true })}
            onSignIn={openSheet}
            onReport={(id, reason) => session.report(id, reason)}
            onHeard={hear}
          />
        )}
        {turn && (
          <div
            key={turn.count}
            className="ab-chat-turn"
            data-back={turn.back || undefined}
            aria-hidden="true"
            onAnimationEnd={() => setTurn(null)}
          />
        )}
      </div>
      {/* Where the composer will be, once posting comes (the plan's PR 4): who is reading, and
          Sign in to post, which opens the sign-in sheet. It keeps the composer's height, so the
          room keeps its own as posting comes. Signed in, the line says so, with the handle once
          picked, and takes focus as the sheet closes; with none picked yet, Pick your handle
          opens the sheet at its handle; with the account not given yet, Sign in to post opens the
          sheet, which asks for it again. Signed in, Sign out shows at the line's end, after the
          composer in the Tab order. While the socket is out, the composer waits (spec section
          3I). An account GET /me says is banned has a line in the composer's place. */}
      {room !== null && (
        <div className="ab-chat-foot">
          <p ref={who} className="ab-chat-who" tabIndex={account ? -1 : undefined}>
            {!account
              ? link.signedOut
                ? REFUSALS['bad-token']
                : WORDS.guest
              : me?.handle
                ? WORDS.signedInAs(me.handle)
                : me
                  ? REFUSALS['handle-required']
                  : WORDS.signedIn}
          </p>
          {/* The open room's tile, which shows only at the start of the composer's row, while it
              has focus on a very short card, as sideways with the keyboard up, in the bar's and
              the strip's place (chat.css, idea C's row): a sign of the room, heard as its name, no
              button. To change room, the keyboard goes, and the strip comes back with it. */}
          <p className={`ab-chat-tile ab-chat-here${tileLook}`}>
            <span className="sr-only">{roomName(room)}</span>
            <small aria-hidden="true">{room === 'all' ? WORDS.anyEpisode : WORDS.ep}</small>
            <b aria-hidden="true">{room === 'all' ? WORDS.general : room}</b>
          </p>
          {me?.banned ? (
            // A banned account reads, and posts nothing: one line in the composer's place.
            <p className="ab-chat-banned">{REFUSALS.banned}</p>
          ) : me?.handle ? (
            // A composer of each room's own: text typed in one room never goes to another.
            <Composer
              key={room}
              name={roomName(room)}
              send={(body, spoiler) => session.send(roomKey(media.id, room), body, spoiler)}
              out={link.line !== null}
            />
          ) : (
            <button
              ref={signIn}
              type="button"
              className="ab-chat-sign-in"
              aria-haspopup="dialog"
              onClick={(event) => openSheet(event.currentTarget)}
            >
              {me ? WORDS.pickHandle : WORDS.signIn}
            </button>
          )}
          {account && (
            <button type="button" className="ab-chat-out" onClick={signOut}>
              {WORDS.signOut}
            </button>
          )}
        </div>
      )}
      {/* The sign-in sheet (fixed choice 39), over the card. Closed, focus goes back to Sign in to
          post, or, signed in, to the line that says so. */}
      {sheet && (
        <SignInSheet
          onClose={(found) => {
            setSheet(false)
            if (!found) {
              const back = sheetFrom.current
              sheetFrom.current = null
              return (
                back && back !== document.body && back.isConnected ? back : signIn.current
              )?.focus({ preventScroll: true })
            }
            sheetFrom.current = null
            remember(true)
            notifySyncAuth(true)
            setAccount(found.account)
            if (found.me) setMe(found.me)
            setToWho((times) => times + 1)
          }}
        />
      )}
      {/* What a screen reader hears as new messages come, politely, between what it is saying
          (fixed choice 19): no role="log" on the list, which would read every message out. */}
      <p className="sr-only" aria-live="polite">
        <span key={heard.times}>{heard.words}</span>
      </p>
    </section>
  )
}
