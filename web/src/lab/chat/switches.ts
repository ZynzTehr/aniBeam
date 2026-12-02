// The chat lab's switches: the state shown and the width it shows at first, then each open choice
// of the Phase 7 plan's Part 2 (D6 to D12), numbered by its decision, with the option the plan
// recommends first and picked from the start, then the wording, then the lab's own (not
// decisions). The lab keeps every pick in the address, so a link opens the same view and a reload
// keeps it.
import { SETTINGS } from './popup.ts'
import { STATES, type State } from './states.ts'

export type Options = {
  state: State
  width: 'fit' | '280' | '360' | '390' | '768' | '1440'
  d6: 'a' | 'b' | 'c'
  popup: 'made-up' | 'google'
  d7: 'a' | 'b' | 'c'
  d8: 'a' | 'b' | 'c'
  d9: 'a' | 'b' | 'c'
  d10: 'a' | 'b' | 'c'
  d11cover: 'cover' | 'bar'
  d11turn: 'episodes' | 'scenes'
  d11speed: '0.6' | '0.4' | '0.8'
  d11widget: 'chat' | 'always' | 'never'
  d12: 'a' | 'b'
  w1: 'a' | 'b'
  w2: 'a' | 'b'
  w3: 'a' | 'b'
  fit: 'on' | 'off'
  readout: 'on' | 'off'
  motion: 'device' | 'reduce'
  banner: 'on' | 'off'
  name: 'as' | 'long'
}

export type Switch = {
  key: keyof Options
  /** The plan's decision it answers, such as D8, or Words or Lab. */
  decision: string
  legend: string
  options: { value: string; label: string; recommended?: boolean; disabled?: boolean }[]
  /** What the choice weighs, in a sentence or two. */
  note: string
  /** Drawn as a list to pick from, for a switch with many options. */
  select?: boolean
}

export const SWITCHES: Switch[] = [
  {
    key: 'state',
    decision: 'Show',
    legend: 'State',
    options: [...STATES],
    note: 'Each state the plan lists, in the open title’s chat, or Cowboy Bebop’s. Four more are switches below, so they combine with every state: no banner, a very long title, Reduce motion, and a contrast theme (turn one on in the device: Windows, Settings, Accessibility, Contrast themes).',
    select: true,
  },
  {
    key: 'width',
    decision: 'Show',
    legend: 'Width',
    options: [
      { value: 'fit', label: 'The window’s' },
      { value: '280', label: '280 px' },
      { value: '360', label: '360 px' },
      { value: '390', label: '390 px' },
      { value: '768', label: '768 px' },
      { value: '1440', label: '1440 px' },
    ],
    note: 'The lab in a frame that wide, to see a phone’s width on a laptop. 360, 768 and 1440 are the widths the spec checks; 280 is the narrowest.',
    select: true,
  },
  {
    key: 'd6',
    decision: 'D6',
    legend: 'Sign-in on phones',
    options: [
      { value: 'a', label: 'A. Popup in two taps: a sheet, then Google', recommended: true },
      { value: 'b', label: 'B. Popup in one tap, Firebase loaded as chat opens' },
      { value: 'c', label: 'C. Redirect, served from ani-beam.vercel.app' },
    ],
    note: 'A loads Firebase only for people who press “Sign in to post”. B makes every reader download Firebase and contact Google. C leaves the page mid-chat, and preview links cannot sign in.',
  },
  {
    key: 'popup',
    decision: 'D2',
    legend: 'Google sign-in, for real',
    options: [
      { value: 'made-up', label: 'Made up: the lab contacts no one' },
      SETTINGS
        ? { value: 'google', label: 'The real Google popup, in the sign-in sheet' }
        : {
            value: 'google',
            label: 'The real Google popup: it isn’t set up on this build',
            disabled: true,
          },
    ],
    note: SETTINGS
      ? 'As D6 A has it: Firebase loads only as the sign-in sheet opens, and Google’s popup opens on your tap of “Try Google sign-in”. The lab shows only that Google said yes, never your name or email, signs out at once and keeps nothing.'
      : 'It isn’t set up on this build: the four VITE_FIREBASE_* settings were not set when this preview was built (the PR’s “Your part” says how to set them).',
  },
  {
    key: 'd7',
    decision: 'D7',
    legend: 'Where chat lives if the iPhone check fails',
    options: [
      {
        value: 'a',
        label: 'A. A normal page at the same address, on every screen',
        recommended: true,
      },
      { value: 'b', label: 'B. A normal page on phones, the scene on laptops' },
      { value: 'c', label: 'C. Keep the scene, and write the jitter down' },
    ],
    note: 'Answered by your iPhone check: if the composer and the picker stay in view with the keyboard up, the scene stays and this switch does not matter.',
  },
  {
    key: 'd8',
    decision: 'D8',
    legend: 'The episode picker',
    options: [
      {
        value: 'a',
        label: 'A. General only for movies; chips up to 26 episodes; a list above that',
        recommended: true,
      },
      { value: 'b', label: 'B. One chip per episode, always' },
      { value: 'c', label: 'C. A number box with Previous and Next, always' },
    ],
    note: 'Try One Piece (1,180 aired) with each: B draws 1,181 buttons. Frieren (28) gets the list under A, Cowboy Bebop (26) the chips.',
  },
  {
    key: 'd9',
    decision: 'D9',
    legend: 'The room “Chat about it” opens',
    options: [
      { value: 'a', label: 'A. The picker first, alone, with one line', recommended: true },
      { value: 'b', label: 'B. General at once' },
      { value: 'c', label: 'C. The room you were last in, remembered in this browser' },
    ],
    note: 'A shows no messages until you pick, so nobody behind sees a spoiler by accident. A title with only General opens it directly under every option.',
  },
  {
    key: 'd10',
    decision: 'D10',
    legend: 'Back and the address while chatting',
    options: [
      {
        value: 'a',
        label: 'A. Rooms replace the address; Back closes the card',
        recommended: true,
      },
      { value: 'b', label: 'B. Each room is a history entry' },
      { value: 'c', label: 'C. One history entry for the chat; Back returns to Details' },
    ],
    note: 'Try Back (and the iPhone’s swipe) from a room with each. With B, Back from episode 9 after many switches takes many presses.',
  },
  {
    key: 'd11cover',
    decision: 'D11',
    legend: 'A spoiler’s look',
    options: [
      { value: 'cover', label: 'A. A screentone cover, “Spoiler. Tap to show”', recommended: true },
      { value: 'bar', label: 'B. A plain “Spoiler” bar' },
    ],
    note: 'Either keeps the words off the page until shown.',
  },
  {
    key: 'd11turn',
    decision: 'D11',
    legend: 'When the page turn plays',
    options: [
      { value: 'episodes', label: 'A. Between rooms only', recommended: true },
      { value: 'scenes', label: 'C. Also between Details and Chat' },
    ],
    note: 'DESIGN.md asks for the turn between episodes. Reduce motion plays none.',
  },
  {
    key: 'd11speed',
    decision: 'D11',
    legend: 'The page turn’s length',
    options: [
      { value: '0.6', label: '0.6 s', recommended: true },
      { value: '0.4', label: '0.4 s' },
      { value: '0.8', label: '0.8 s' },
    ],
    note: 'The diagonal sweep in the title’s color, re-made from the home screen look the user picked.',
  },
  {
    key: 'd11widget',
    decision: 'D11',
    legend: 'Android’s keyboard fit (interactive-widget)',
    options: [
      { value: 'chat', label: 'A. resizes-content only while chat is open', recommended: true },
      { value: 'always', label: 'resizes-content on every page' },
      { value: 'never', label: 'The browser’s own (resizes-visual)' },
    ],
    note: 'iPhone ignores this setting; the card’s fit (Lab, below) is what iPhone needs. Always would change how search’s keyboard behaves on the rest of the site.',
  },
  {
    key: 'd12',
    decision: 'D12',
    legend: 'How the socket connects on strict networks',
    options: [
      { value: 'a', label: 'A. WebSocket first, then long-polling', recommended: true },
      { value: 'b', label: 'B. WebSocket only' },
    ],
    note: 'Shown, not tried: the lab has no server. B never connects on a network that blocks WebSockets.',
  },
  {
    key: 'w1',
    decision: 'Words',
    legend: 'The picker’s line',
    options: [
      {
        value: 'a',
        label: '“Pick the episode you just watched. Each room talks only up to its episode.”',
        recommended: true,
      },
      { value: 'b', label: '“Which episode are you on? Each room stays spoiler-free past it.”' },
    ],
    note: 'Shown above the picker until a room is picked (D9 A).',
  },
  {
    key: 'w2',
    decision: 'Words',
    legend: 'The text box’s hint',
    options: [
      { value: 'a', label: '“Say something about Episode 5”', recommended: true },
      { value: 'b', label: '“Message”' },
    ],
    note: 'The room’s name in the hint says where a message goes.',
  },
  {
    key: 'w3',
    decision: 'Words',
    legend: 'The room for the whole title',
    options: [
      { value: 'a', label: '“General”', recommended: true },
      { value: 'b', label: '“All episodes”' },
    ],
    note: 'Its address is ?ep=all either way.',
  },
  {
    key: 'fit',
    decision: 'Lab',
    legend: 'The card follows the iPhone’s keyboard',
    options: [
      { value: 'on', label: 'On', recommended: true },
      { value: 'off', label: 'Off, to compare' },
    ],
    note: 'While the text box has focus, the card takes the visual viewport’s height and offset.',
  },
  {
    key: 'readout',
    decision: 'Lab',
    legend: 'The corner readout',
    options: [
      { value: 'on', label: 'On', recommended: true },
      { value: 'off', label: 'Off' },
    ],
    note: 'The visual viewport’s height and offset, the card’s height, and whether the text box is fully in view.',
  },
  {
    key: 'motion',
    decision: 'Lab',
    legend: 'Motion',
    options: [
      { value: 'device', label: 'As the device asks', recommended: true },
      { value: 'reduce', label: 'Reduce motion' },
    ],
    note: 'Reduce motion here is the site’s own setting, for this page only: it is not saved.',
  },
  {
    key: 'banner',
    decision: 'Lab',
    legend: 'The title’s banner',
    options: [
      { value: 'on', label: 'As AniList has it', recommended: true },
      { value: 'off', label: 'None' },
    ],
    note: 'THE ONE PIECE has none of its own; this takes any title’s away.',
  },
  {
    key: 'name',
    decision: 'Lab',
    legend: 'The title’s name',
    options: [
      { value: 'as', label: 'As AniList has it', recommended: true },
      { value: 'long', label: 'A very long one' },
    ],
    note: 'The scene’s bar cuts a long name short; the details show it whole.',
  },
]

/**
 * The picks an address holds: each switch's own, where the address has one it offers, else the
 * plan's.
 */
export function read(params: URLSearchParams): Options {
  return Object.fromEntries(
    SWITCHES.map(({ key, options }) => {
      const value = params.get(key)
      return [
        key,
        options.some((option) => option.value === value && !option.disabled)
          ? value
          : options[0].value,
      ]
    }),
  ) as Options
}

/**
 * The lab's address for these picks, with `extra` (the open title and room) after them: ?proto=chat
 * first, so main.tsx finds the lab.
 */
export function write(options: Options, extra: Record<string, string | null> = {}) {
  const params = new URLSearchParams({ proto: 'chat', ...options })
  for (const [key, value] of Object.entries(extra)) if (value !== null) params.set(key, value)
  return `/?${params}`
}

/** Whether this lab is the one inside the width switch's frame (see Frame.tsx). */
export const framed = window.parent !== window
