// The chat scene's states (PR 0 item 4): each one the plan lists, picked from the Switches panel,
// with what it changes. A state opens a room of the open title, or of Cowboy Bebop, where it
// needs one. Four of the plan's list are switches of their own instead, so they combine with every
// state: no banner, a very long title, Reduce motion, and a contrast theme (the device's).

export const STATES = [
  { value: 'ready', label: 'Signed in, as usual' },
  { value: 'loading', label: 'Loading' },
  { value: 'empty', label: 'An empty room' },
  { value: 'picker', label: 'The picker alone (D9 A)' },
  { value: 'signed-out', label: 'Signed out' },
  { value: 'sheet', label: 'The sign-in sheet' },
  { value: 'handle', label: 'The handle picker' },
  { value: 'handle-taken', label: 'The handle picker: taken' },
  { value: 'handle-blocked', label: 'The handle picker: a blocked word' },
  { value: 'handle-chars', label: 'The handle picker: wrong characters' },
  { value: 'waking', label: 'Waking up (a made-up minute you can skip)' },
  { value: 'unreachable', label: 'Can’t be reached, with Try again' },
  { value: 'offline', label: 'Offline, with Try again' },
  { value: 'reconnecting', label: 'Reconnecting' },
  { value: 'signin-again', label: '“Sign in again to post”' },
  { value: 'rate-limited', label: 'Rate limited, with its seconds' },
  { value: 'blocked-word', label: 'A blocked word' },
  { value: 'banned', label: 'Banned' },
  { value: 'no-answer', label: 'No answer' },
  { value: 'long', label: 'A long message' },
  { value: 'emoji', label: '500 emoji' },
  { value: 'rtl', label: 'Right-to-left text' },
  { value: 'spoiler', label: 'A spoiler, covered until shown' },
  { value: 'report', label: 'Report, with its reasons' },
  { value: 'hidden', label: 'A message hidden by reports' },
  { value: 'announcer', label: 'The announcer’s line, shown on screen' },
  { value: 'room-200', label: 'A room of 200' },
  { value: 'room-50', label: 'A keyboard walk: a room of 50' },
] as const

export type State = (typeof STATES)[number]['value']

/** The states that show the sign-in sheet, and the step it shows. */
export const SHEET: Partial<Record<State, 'start' | 'handle'>> = {
  sheet: 'start',
  handle: 'handle',
  'handle-taken': 'handle',
  'handle-blocked': 'handle',
  'handle-chars': 'handle',
}

/** What a state's handle picker starts with typed in it. */
export const TYPED: Partial<Record<State, string>> = {
  'handle-taken': 'aki',
  'handle-blocked': 'badword_fan',
  'handle-chars': 'rei chan!',
}

/** Who is posting in a state: signed in, signed out, or signed out by an ended sign-in. */
export const sessionOf = (state: State) =>
  state === 'signin-again'
    ? 'ended'
    : state === 'signed-out' || state in SHEET
      ? 'out'
      : state === 'banned'
        ? 'banned'
        : 'in'

/** The states whose room has no messages to show yet, only a line. */
export const UNLOADED: readonly State[] = ['loading', 'waking', 'unreachable', 'offline']

/** The states with the composer turned off: nothing can be sent until chat is connected. */
export const OFF: readonly State[] = ['loading', 'waking', 'unreachable', 'offline', 'reconnecting']
