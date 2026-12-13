// The chat scene's words, in one place: those the user approved in the chat lab (draft #49, the
// plan's D11 A: the lab's wordings over the plan's). Each part of the scene says them from here.
import type { Failure } from '../signin/account.ts'
import { HANDLE_RULE } from './handle.ts'
import type { Room } from './rooms.ts'

export const WORDS = {
  /** The button that brings the title's details back in the scene's place. */
  details: 'Details',
  /** Over the title's name, in the scene's bar. */
  sceneLabel: 'Chat',
  // The episode strip (D8, as the user picked it on 2026-12-07), and its line before a room is
  // picked (D9): General's tile, its small label over its name, and an episode's, EP over its
  // number, which a screen reader hears as the room's name (roomName).
  rooms: 'Rooms',
  general: 'General',
  anyEpisode: 'ANY EP',
  ep: 'EP',
  // Its marks (the user's OK, 2026-12-07), heard as part of the tile's name, never as the
  // sticker's own words: the newest episode of a title still airing, a finished one's last, and an
  // airing title's next, which isn't out yet.
  marked: (episode: number, run: 'airing' | 'finished') =>
    `Episode ${episode}, ${run === 'airing' ? 'newest' : 'last'}`,
  soon: (episode: number) => `Episode ${episode}, not out yet`,
  // Past 100 aired, the strip's BACK and MORE tiles, a hundred's episodes as each shows them, and
  // as a screen reader hears them, its name starting with the words shown (WCAG 2.5.3).
  back: '‹ BACK',
  more: 'MORE ›',
  span: (from: number, to: number) => `${from}-${to}`,
  step: (way: 'back' | 'more', from: number, to: number) =>
    `${way === 'more' ? 'More' : 'Back'}: episodes ${from} to ${to}`,
  // Past 26, JUMP (its tile's label and mark, and its name, its balloon's heading) and its
  // balloon: its box, Go, why it took nothing, First, Latest, and its hundreds.
  jump: 'Jump to an episode',
  jumpLabel: 'JUMP',
  jumpMark: '#',
  jumpKana: 'ジャンプ',
  jumpNumber: (aired: number) => `Episode number, 1 to ${aired}`,
  go: 'Go',
  jumpEmpty: 'Type an episode number first.',
  jumpOut: (aired: number) => `Type a number from 1 to ${aired}: those episodes are out.`,
  jumpFirst: 'First: Ep 1',
  jumpLatest: (aired: number) => `Latest: Ep ${aired}`,
  hundreds: 'Show a hundred',
  hundred: (from: number, to: number) => `${from}-${to}: episodes ${from} to ${to}`,
  pickFirst: 'Pick the episode you just watched. Each room talks only up to its episode.',
  /** The open room's messages, as a screen reader names them. */
  messagesIn: (room: string) => `Messages in ${room}`,
  // Where the composer will be (the plan's PR 4): who is posting, and the way to.
  guest: 'You’re reading as a guest.',
  signIn: 'Sign in to post',
  signedIn: 'You’re signed in.',
  signedInAs: (handle: string) => `Signed in as ${handle}`,
  // The composer (fixed choice 20, D18), in the lab's words: its box's name and hint, Post, its
  // count, and its line over the room's foot.
  message: 'Message',
  sayAbout: (room: string) => `Say something about ${room}`,
  spoilerAbout: (room: string) => `Spoiler about ${room}`,
  post: 'Post',
  count: (count: number) => `${count} / 500`,
  sending: 'Sending…',
  postWait: (seconds: number) => `Slow down: you can post again in ${seconds} s.`,
  reportWait: (seconds: number) => `Slow down: you can report again in ${seconds} s.`,
  noAnswer: 'This may not have posted. Check the list before you send it again.',
  /** Once chat renewed a sign-in that ended, and connected again, the text kept. */
  signedInAgain: 'Signed in again. Send it once more.',
  /** At the composer's foot, signed in. */
  signOut: 'Sign out',

  // The sign-in sheet (D6 A, fixed choice 39), in the lab's words: its title is signIn's.
  sheetLine: 'Sign in with Google to post. AniBeam keeps your handle, never your email.',
  google: 'Continue with Google',
  preparing: 'Getting sign-in ready…',
  signInFailed: 'Sign-in couldn’t load. Try again.',
  cancel: 'Cancel',
  // The sheet's second step, the handle picker (fixed choice 39), in the lab's words, with its rule
  // shown before anything is typed (handle.ts), and its own line for a limit's wait.
  pickHandle: 'Pick your handle',
  handleLine: 'Others see it beside your messages. You pick it once.',
  handleLabel: 'Handle',
  handleRule: HANDLE_RULE,
  handleChars: `Use ${HANDLE_RULE}, with no spaces.`,
  handleWait: (seconds: number) => `Slow down: you can try again in ${seconds} s.`,
  handleSave: 'Save handle',

  // The room's own line, where no messages show. The lab wrote the empty room's line as one
  // sentence, "Nothing in Episode 5 yet. Be the first to say something.", whose second half is
  // the button that takes you to post.
  loading: 'Loading messages…',
  waking: 'Waking up the chat. This can take up to a minute.',
  unreachable: 'Chat can’t be reached right now.',
  offline: 'You’re offline. Chat needs a connection.',
  tryAgain: 'Try again',
  empty: (room: string) => `Nothing in ${room} yet.`,
  first: 'Be the first to say something.',
  earlier: 'Show earlier messages',
  // Over the room while its socket is out (fixed choice 16): connecting again by itself, or refused
  // by the server, and trying again in so many seconds.
  reconnecting: 'Reconnecting…',
  serverError: (seconds: number) => `Chat hit a problem on its side. Trying again in ${seconds} s.`,
  tooManyConnections: (seconds: number) =>
    `Too many chats are open on this network. Trying again in ${seconds} s.`,
  /** Over the room's foot while scrolled up to read, as new messages come: it takes you down. */
  newMessages: (count: number) => (count === 1 ? '1 new message' : `${count} new messages`),

  // What a screen reader hears as a new message comes (fixed choice 19), politely: one, its sender
  // and its words, or a spoiler's sender alone (fixed choice 18); several within 3 s, how many.
  heard: (handle: string, body: string) => `${handle}: ${body}`,
  heardSpoiler: (handle: string) => `${handle} posted a spoiler`,

  // In a message: a spoiler, its words not on the page until Show (fixed choice 18); report
  // controls and status lines (D18, user sign-off 2026-12-10); and its time as history.ts writes.
  spoiler: 'Spoiler',
  spoilerCover: 'Spoiler. Tap to show',
  spoilerPosted: (handle: string, time: string) => `${handle} posted a spoiler, ${time}`,
  reportMessage: (handle: string) => `Report ${handle}’s message`,
  reportFor: 'Report for:',
  reasons: { spoiler: 'Spoiler', abuse: 'Abuse', spam: 'Spam', other: 'Other' },
  signInShort: 'Sign in',
  reported: 'Reported. Thank you.',
  reportAgain: 'Signed in again. Try your report once more.',
  hidden: 'A message here was hidden after reports.',
  now: 'now',
  minutes: (minutes: number) => `${minutes} min`,
  hours: (hours: number) => `${hours} h`,
}

/**
 * What chat says for each refusal the chat server answers with, by its code (shared/src/errors.ts,
 * the plan's fixed choice 24): the lab's words, each saying what happened and what to do, none
 * naming the code. shared/src/web-words.test.ts holds this list to that one, so a new code can't
 * come without words. token-expired came after the lab (Phase 7 PR 1): its words are bad-token's,
 * as both mean a sign-in that ended.
 */
export const REFUSALS = {
  invalid: 'Something went wrong with that. Reload the page and try again.',
  'not-found': 'That message isn’t there any more.',
  'sign-in-required': 'Sign in to post or report.',
  'bad-token': 'Your sign-in ended. Sign in again to post.',
  'handle-taken': 'Someone has that handle. Try another.',
  'handle-already-set': 'You’ve picked your handle already. It stays as it is.',
  'too-many-rooms': 'Chat is still switching rooms. Try again in a moment.',
  'handle-required': 'Pick your handle to post.',
  'not-joined': 'Chat lost this room. Pick it again to post.',
  'rate-limited': 'Slow down: you can post again in 4 s.',
  'too-many-connections': WORDS.tooManyConnections(8),
  'message-blocked': 'That message has a word chat doesn’t allow. Nothing was posted.',
  'handle-blocked': 'That handle has a word chat doesn’t allow. Try another.',
  banned: 'This account can’t post. You can still read.',
  'cannot-report-own': 'You can’t report your own message.',
  'token-expired': 'Your sign-in ended. Sign in again to post.',
  forbidden: 'Only chat admins can do that.',
  'list-cap-exceeded': 'Your synced list hit the 4,000-item limit. Remove older titles first.',
  'server-error': WORDS.serverError(8),
}

/**
 * Why the chat server said no, by its code (shared/src/errors.ts), with the ms to wait for a
 * limit's; or 'unreachable' when no answer came, and 'offline' when the browser is.
 */
export type Refusal = { error: string; retryAfterMs?: number }

/**
 * A refusal from the chat server in words: a limit's as `wait` says it, with its seconds rounded
 * up, no answer, the browser offline, a send to send once more as chat renewed an ended sign-in
 * (session.ts's 'renewed'), or the code's own words.
 */
export const refusalLine = ({ error, retryAfterMs }: Refusal, wait: (seconds: number) => string) =>
  error === 'rate-limited' && retryAfterMs !== undefined
    ? wait(Math.ceil(retryAfterMs / 1000))
    : error === 'offline'
      ? WORDS.offline
      : error === 'renewed'
        ? WORDS.signedInAgain
        : (REFUSALS[error as keyof typeof REFUSALS] ?? WORDS.unreachable)

/** The strip's stickers, as drawn (see WORDS.marked and WORDS.soon for what is heard). */
export const STICKERS = { airing: 'NEW!', finished: 'FIN', soon: 'SOON' }

/** A room's name, as the picker and the room say it: General, or Episode 5. */
export const roomName = (room: Room) => (room === 'all' ? WORDS.general : `Episode ${room}`)

/**
 * Why a sign-in didn't finish, in the sheet, each in a line of its own (the plan's PR 4, item 1):
 * the dev sign-in's own line is the sheet's, in development alone.
 */
export const SIGN_IN_FAILED: Record<Exclude<Failure, 'dev-name'>, string> = {
  blocked:
    'Your browser or an ad blocker stopped Google’s window. Allow pop-ups or pause your ad blocker for this site, then try again.',
  blocker:
    'An ad blocker or browser extension stopped Google’s sign-in window. Pause it for this site or try another browser, then try again.',
  closed: 'Google’s window closed before you signed in. Try again when you’re ready.',
  offline: 'Sign-in needs a connection. Check yours and try again.',
  unreachable:
    'Couldn’t reach Google sign-in. Check your connection or pause your ad blocker for this site, then try again.',
  'in-app': 'Google sign-in doesn’t work inside some apps. Open this page in Safari or Chrome.',
  other: 'Sign-in didn’t work. Try again.',
}
