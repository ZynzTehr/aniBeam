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
  offline: 'You’re offline. Chat needs a connection.',
  tryAgain: 'Try again',

  // The band over the room's foot, while its messages show.
  reconnecting: 'Reconnecting…',
  rateLimited: (seconds: number) => `Slow down: you can post again in ${seconds} s.`,
  blockedWord: 'That message has a word chat doesn’t allow. Nothing was posted.',
  noAnswer: 'This may not have posted. Check the list before you send it again.',

  // In a message.
  spoilerCover: 'Spoiler. Tap to show',
  spoilerBar: 'Spoiler',
  show: 'Show',
  report: 'Report',
  reportFor: 'Report for:',
  reasons: { spoiler: 'Spoiler', abuse: 'Abuse', spam: 'Spam', other: 'Other' },
  cancel: 'Cancel',
  reported: 'Reported. Thank you.',
  hidden: 'A message here was hidden after reports.',
  earlier: 'Show earlier messages',
  now: 'now',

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
