// The chat scene's words, in one place: those the user approved in the chat lab (draft #49, the
// plan's D11 A: the lab's wordings over the plan's). Each part of the scene says them from here.
import type { Room } from './rooms.ts'

export const WORDS = {
  /** The button that brings the title's details back in the scene's place. */
  details: 'Details',
  /** Over the title's name, in the scene's bar. */
  sceneLabel: 'Chat',
  // The episode picker (D8), and its line before a room is picked (D9).
  rooms: 'Rooms',
  general: 'General',
  latest: (episode: number) => `Latest (Ep ${episode})`,
  chip: (episode: number) => `Ep ${episode}`,
  previous: 'Previous',
  next: 'Next',
  episode: 'Episode',
  pick: 'Pick',
  pickFirst: 'Pick the episode you just watched. Each room talks only up to its episode.',
  /** The open room's messages, as a screen reader names them. */
  messagesIn: (room: string) => `Messages in ${room}`,
  // Where the composer will be (the plan's PR 4): who is posting, and the way to.
  guest: 'You’re reading as a guest.',
  signIn: 'Sign in to post',
}

/** A room's name, as the picker and the room say it: General, or Episode 5. */
export const roomName = (room: Room) => (room === 'all' ? WORDS.general : `Episode ${room}`)
