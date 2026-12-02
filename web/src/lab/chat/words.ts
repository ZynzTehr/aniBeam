// The chat scene's strings, in one place: the scene draws them where they show, and the lab's foot
// lists every one of them for one-pass approval (the plan's D11). The lab's own words, which never
// ship, are in LAB.

/** What a screen reader hears as messages arrive (fixed choice 19); your own are not read back. */
export const ANNOUNCER = {
  one: (handle: string, text: string) => `${handle}: ${text}`,
  several: (count: number) => `${count} new messages`,
  spoiler: (handle: string) => `${handle} posted a spoiler`,
}

export const WORDS = {
  chat: 'Chat about it',
  details: 'Details',
  sceneLabel: 'Chat',
  rooms: 'Rooms',
  latest: (episode: number) => `Latest (Ep ${episode})`,
  chip: (episode: number) => `Ep ${episode}`,
  previous: 'Previous',
  next: 'Next',
  episode: 'Episode',
  pick: 'Pick',
  messagesIn: (room: string) => `Messages in ${room}`,
  message: 'Message',
  post: 'Post',
  sending: 'Sending…',
  signedInAgain: 'Signed in again. Send it once more.',
  signOut: 'Sign out',
  count: (count: number) => `${count} / 500`,

  // Who is posting, the line above the composer.
  signedIn: (handle: string) => `Signed in as ${handle}`,
  guest: 'You’re reading as a guest.',
  ended: 'Your sign-in ended.',
  signIn: 'Sign in to post',
  signInAgain: 'Sign in again to post',
  banned: 'This account can’t post. You can still read.',

  // The room's own line, where no messages show.
  loading: 'Loading messages…',
  empty: (room: string) => `Nothing in ${room} yet. Be the first to say something.`,
  waking: 'Waking up the chat. This can take up to a minute.',
  unreachable: 'Chat can’t be reached right now.',
  offline: 'You’re offline. Chat needs a connection.',
  tryAgain: 'Try again',

  // The band over the room's foot, while its messages show.
  reconnecting: 'Reconnecting…',
  rateLimited: (seconds: number) => `Slow down: you can post again in ${seconds} s.`,
  reportLimited: (seconds: number) => `Slow down: you can report again in ${seconds} s.`,
  blockedWord: 'That message has a word chat doesn’t allow. Nothing was posted.',
  noAnswer: 'This may not have posted. Check the list before you send it again.',

  // In a message.
  spoilerCover: 'Spoiler. Tap to show',
  spoilerBar: 'Spoiler',
  show: 'Show',
  showSpoiler: 'Show spoiler',
  // A covered spoiler's message, as screen readers hear it in place of its handle and time.
  spoilerPosted: (handle: string, time: string) => `${handle} posted a spoiler, ${time}`,
  report: 'Report',
  reportFor: 'Report for:',
  reasons: { spoiler: 'Spoiler', abuse: 'Abuse', spam: 'Spam', other: 'Other' },
  cancel: 'Cancel',
  reported: 'Reported. Thank you.',
  hidden: 'A message here was hidden after reports.',
  earlier: 'Show earlier messages',

  // A message's time (D18): now, minutes, hours, then a date; screen readers hear the full date
  // and time (see rooms.ts's timeOf).
  now: 'now',
  minutes: (minutes: number) => `${minutes} min`,
  hours: (hours: number) => `${hours} h`,

  // The sign-in sheet (D6 A, fixed choice 39) and its handle picker.
  sheetTitle: 'Sign in to post',
  sheetLine: 'Sign in with Google to post. AniBeam keeps your handle, never your email.',
  google: 'Continue with Google',
  preparing: 'Getting sign-in ready…',
  inApp: 'Google sign-in doesn’t work inside some apps. Open this page in Safari or Chrome.',
  signInFailed: 'Sign-in couldn’t load. Try again.',
  chatFailed: 'Chat couldn’t load. Try again.',
  handleTitle: 'Pick your handle',
  handleLine: 'Others see it beside your messages. You pick it once.',
  handleLabel: 'Handle',
  handleHint: '3 to 20 letters, numbers or _',
  handleSave: 'Save handle',
  handleTaken: 'Someone has that handle. Try another.',
  handleBlocked: 'That handle has a word chat doesn’t allow. Try another.',
  handleChars: 'Use 3 to 20 letters, numbers or _, with no spaces.',
}

/**
 * What chat says for each refusal and error the server can answer (shared/src/errors.ts, fixed
 * choice 24), by its code. Each says what happened and what to do; none names the code.
 */
export const ERRORS = {
  invalid: 'Something went wrong with that. Reload the page and try again.',
  'not-found': 'That message isn’t there any more.',
  'sign-in-required': 'Sign in to post or report.',
  'bad-token': `${WORDS.ended} ${WORDS.signInAgain}.`,
  'handle-taken': WORDS.handleTaken,
  'handle-already-set': 'You’ve picked your handle already. It stays as it is.',
  'too-many-rooms': 'Chat is still switching rooms. Try again in a moment.',
  'handle-required': 'Pick your handle to post.',
  'not-joined': 'Chat lost this room. Pick it again to post.',
  'rate-limited': WORDS.rateLimited(4),
  'too-many-connections': 'Too many chats are open on this network. Trying again in 8 s.',
  'message-blocked': WORDS.blockedWord,
  'handle-blocked': WORDS.handleBlocked,
  banned: WORDS.banned,
  'cannot-report-own': 'You can’t report your own message.',
  'server-error': 'Chat hit a problem on its side. Trying again in 8 s.',
}

/** Where each code's words show, and when, for the list at the lab's foot. */
export const ERRORS_WHERE: Record<keyof typeof ERRORS, string> = {
  invalid: 'A request chat couldn’t read: a bug of ours, so it asks for a reload',
  'not-found': 'Report on a message hidden or gone meanwhile',
  'sign-in-required': 'Posting or reporting once a sign-in is gone',
  'bad-token': 'A sign-in that expired, after one fresh try',
  'handle-taken': 'The handle picker',
  'handle-already-set': 'The handle picker, in a second tab',
  'too-many-rooms': 'Switching rooms faster than chat can follow',
  'handle-required': 'Posting before a handle is picked; the handle picker opens',
  'not-joined': 'Posting in a room chat has left',
  'rate-limited': 'More than 5 messages in 10 s; counts down (reports: see “A message”)',
  'too-many-connections':
    'Over the connections one network may hold; tries at 2, 4, 8 and up to 30 s, with Try again',
  'message-blocked': 'A message the word filter refused',
  'handle-blocked': 'The handle picker',
  banned: 'In the composer’s place',
  'cannot-report-own': 'Report on your own message, which is never offered',
  'server-error': 'A failure on the server’s side; tries at 2, 4, 8 and up to 30 s, with Try again',
}

/** The lab's own words: notes and buttons that never ship. */
export const LAB = {
  skip: 'Skip the wait',
  typeEmoji: 'Type 480 emoji in the text box',
  madeUp: 'Made up: the lab has no Google. Press Continue to go on as if it said yes.',
  redirect:
    'With a redirect (D6 C), the page would leave for Google now, and come back here signed in.',
  popupDone: 'Made up: Google’s popup said yes (D6 B), so the sheet starts at the handle.',
  heard: 'Screen readers hear:',
  tryGoogle: 'Try Google sign-in',
  // Counted from when the sheet opened: on an iPhone, in Safari and on other phones, Firebase loads
  // Google's sign-in script as it starts, before any tap; on a computer's other browsers it waits.
  ready: (requests: number) =>
    requests === 0
      ? 'Firebase is ready. Since this sheet opened, nothing has gone to Google or Firebase.'
      : `Firebase is ready. Since this sheet opened, it has made ${requests} ${requests === 1 ? 'request' : 'requests'} to Google or Firebase: on an iPhone, in Safari and on other phones, it loads Google’s sign-in script as it starts. You are not signed in.`,
  keptNothing: 'Signed in. The lab keeps nothing.',
  popupFailed: (code: string) => `Google sign-in didn’t finish (${code}). The lab keeps nothing.`,
}
