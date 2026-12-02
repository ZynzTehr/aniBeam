import { timeOf } from './rooms.ts'
import { ANNOUNCER, ERRORS, ERRORS_WHERE, LAB, WORDS } from './words.ts'

/** A string and where it shows; a refusal's or an error's, with the server's code it answers. */
type Row = { text: string; where: string; code?: string }

// A message's time two days ago, as shown and as screen readers hear it.
const DAYS_AGO = timeOf(2 * 24 * 60 + 75)

// Every string the chat scene shows or says, by where it is, for one-pass approval (D11).
const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: 'The card and the scene’s bar',
    rows: [
      { text: WORDS.chat, where: 'The card’s button, in place of “Chat about it Soon”' },
      { text: WORDS.chatFailed, where: 'Under it, if the chat’s file fails to load' },
      { text: `← ${WORDS.details}`, where: 'The scene’s way back to the details' },
      { text: `${WORDS.sceneLabel} Cowboy Bebop`, where: 'The scene’s heading: a small “Chat”' },
    ],
  },
  {
    title: 'The picker (D8, D9)',
    rows: [
      { text: `${WORDS.rooms}`, where: 'The picker’s name, for screen readers' },
      { text: 'General / All episodes', where: 'The title’s own room (Words 3)' },
      { text: `${WORDS.chip(5)}`, where: 'A chip, up to 26 aired episodes' },
      {
        text: `${WORDS.latest(28)} / ${WORDS.previous} / ${WORDS.next}`,
        where: 'The long-series picker’s buttons',
      },
      { text: `${WORDS.episode} / ${WORDS.pick}`, where: 'Its list, and the list’s first line' },
      {
        text: 'Pick the episode you just watched. Each room talks only up to its episode.',
        where: 'Before a room is picked (Words 1, recommended)',
      },
      {
        text: 'Which episode are you on? Each room stays spoiler-free past it.',
        where: 'Or Words 1’s other wording',
      },
    ],
  },
  {
    title: 'The room',
    rows: [
      { text: WORDS.messagesIn('Episode 5'), where: 'The list’s name, for screen readers' },
      {
        text: `aki · ${WORDS.now} / ${WORDS.minutes(9)} / ${WORDS.hours(2)} / ${DAYS_AGO.shown}`,
        where: 'A message’s handle and time (D18): a date from a day old, its year if not this one',
      },
      { text: DAYS_AGO.heard, where: 'What screen readers hear for that last time, in its place' },
      { text: WORDS.loading, where: 'Loading' },
      { text: WORDS.empty('Episode 5'), where: 'An empty room' },
      { text: WORDS.earlier, where: 'At the list’s top, past the 50 newest (D18)' },
      { text: WORDS.waking, where: 'While the server wakes (a free host sleeps)' },
      {
        text: `${WORDS.unreachable} ${WORDS.tryAgain}`,
        where: 'If it still hasn’t answered after 75 s, or failed',
      },
      { text: `${WORDS.offline} ${WORDS.tryAgain}`, where: 'Offline' },
      { text: WORDS.reconnecting, where: 'Over the list’s foot while reconnecting' },
      { text: WORDS.rateLimited(4), where: 'After 5 messages in 10 s; counts down' },
      { text: WORDS.blockedWord, where: 'A message the word filter refused' },
      { text: WORDS.noAnswer, where: 'No answer to a send within 10 s (D18)' },
    ],
  },
  {
    title: 'A message',
    rows: [
      { text: WORDS.spoilerCover, where: 'A spoiler’s screentone cover (D11 A)' },
      {
        text: `${WORDS.spoilerBar} ${WORDS.show}`,
        where: `Or the plain bar (D11 B), its button heard as “${WORDS.showSpoiler}”`,
      },
      {
        text: WORDS.spoilerPosted('aki', DAYS_AGO.heard),
        where: 'A covered spoiler’s message, as screen readers hear it (fixed choice 38)',
      },
      { text: WORDS.spoilerBar, where: 'The tag on a spoiler once shown' },
      { text: WORDS.report, where: 'On each message but your own' },
      {
        text: `${WORDS.reportFor} ${Object.values(WORDS.reasons).join(' / ')} / ${WORDS.cancel}`,
        where: 'Report’s reasons, under the message',
      },
      { text: WORDS.reported, where: 'Once reported' },
      { text: WORDS.reportLimited(30), where: 'After 10 reports in a minute; counts down' },
      { text: WORDS.hidden, where: 'Where a message was hidden after 3 reports' },
    ],
  },
  {
    title: 'The foot',
    rows: [
      { text: WORDS.signedIn('rei'), where: 'Above the composer, signed in' },
      { text: WORDS.guest, where: 'Above it, signed out' },
      { text: WORDS.signIn, where: 'In the composer’s place, signed out' },
      { text: `${WORDS.ended} / ${WORDS.signInAgain}`, where: 'Once a sign-in has ended' },
      { text: WORDS.banned, where: 'In the composer’s place, for a banned account' },
      {
        text: 'Say something about Episode 5 / Message',
        where: 'The text box’s hint (Words 2), and its name for screen readers',
      },
      { text: `${WORDS.count(480)} / ${WORDS.post}`, where: 'The count from 450, and Post' },
      { text: WORDS.sending, where: 'On Post, until the server answers (listed only)' },
      {
        text: WORDS.signedInAgain,
        where: 'Once chat renewed an expired sign-in, your text kept (listed only)',
      },
      { text: WORDS.signOut, where: 'At the composer’s foot, signed in (listed only)' },
    ],
  },
  {
    title: 'Signing in (D6, fixed choice 39)',
    rows: [
      { text: WORDS.sheetTitle, where: 'The sheet’s heading' },
      { text: WORDS.sheetLine, where: 'The sheet’s line: what AniBeam keeps' },
      { text: `${WORDS.google} / ${WORDS.cancel}`, where: 'The sheet’s buttons' },
      { text: WORDS.preparing, where: 'While Firebase loads' },
      { text: WORDS.signInFailed, where: 'If it fails to load' },
      { text: WORDS.inApp, where: 'Inside an app’s own browser, where Google refuses' },
      { text: WORDS.handleTitle, where: 'The handle picker’s heading' },
      { text: WORDS.handleLine, where: 'Its line' },
      {
        text: `${WORDS.handleLabel}: ${WORDS.handleHint}`,
        where: 'Its field, and the hint under it',
      },
      { text: WORDS.handleSave, where: 'Its button' },
      { text: WORDS.handleTaken, where: 'A handle someone has' },
      { text: WORDS.handleBlocked, where: 'A handle with a refused word' },
      { text: WORDS.handleChars, where: 'A handle with other characters' },
    ],
  },
  {
    title: 'Refusals and errors: one for each code the server answers (fixed choice 24)',
    rows: Object.entries(ERRORS).map(([code, text]) => ({
      text,
      where: `${ERRORS_WHERE[code as keyof typeof ERRORS]} (${code})`,
      code,
    })),
  },
  {
    title: 'What screen readers hear (fixed choice 19)',
    rows: [
      { text: ANNOUNCER.one('aki', 'and that ending!'), where: 'One new message' },
      { text: ANNOUNCER.several(3), where: 'Several within 3 s' },
      { text: ANNOUNCER.spoiler('aki'), where: 'A spoiler, never its words' },
    ],
  },
  {
    title: 'The lab’s own (never shipped)',
    rows: [
      { text: LAB.skip, where: 'Waking up' },
      { text: LAB.typeEmoji, where: '500 emoji' },
      { text: LAB.madeUp, where: 'The sheet' },
      { text: LAB.redirect, where: 'The sheet, D6 C' },
      { text: LAB.popupDone, where: 'The handle picker, D6 B' },
      { text: LAB.heard, where: 'The announcer’s line, on screen' },
      { text: LAB.tryGoogle, where: 'The sheet, with the real popup switched on (D2)' },
      { text: LAB.ready(0), where: 'There, once Firebase has started, on a computer' },
      {
        text: LAB.ready(1),
        where: 'There, on an iPhone, in Safari or on another phone, counted from the sheet',
      },
      { text: LAB.keptNothing, where: 'There, once Google said yes' },
      { text: LAB.popupFailed('auth/popup-closed-by-user'), where: 'There, if it did not' },
    ],
  },
]

/** The lab's foot: every string, where it shows, for one-pass approval. */
export function Words() {
  return (
    <section className="ab-lab-words" aria-labelledby="ab-lab-words-title">
      <h2 id="ab-lab-words-title">Every string, for one-pass approval</h2>
      <p className="ab-lab-note">
        Each in the scene, the sheet or a state, but those marked “listed only” and the refusals by
        code, which later PRs draw. Say “approved”, or name the ones to change.
      </p>
      {GROUPS.map(({ title, rows }) => (
        <section key={title} className="ab-lab-word-group">
          <h3>{title}</h3>
          <dl>
            {rows.map(({ text, where, code }) => (
              <div key={code ?? text} data-code={code}>
                <dt>{text}</dt>
                <dd>{where}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </section>
  )
}
