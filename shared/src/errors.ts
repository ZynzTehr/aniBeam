// The one list of error codes the chat server answers with, over REST, in socket acks and as a
// socket's connect error, so that web/ can tell each refusal apart. REST and acks answer
// { error: code }; a refused socket's connect_error has the code as its message. Each code joins
// the list in the PR that first uses it.
export const ERROR_CODES = [
  // The request itself is wrong: a bad room key, cursor or payload. REST answers it with 400.
  'invalid',
  // Nothing is there: an address no REST route has, or a message:report of a message that
  // isn't, or is hidden already.
  'not-found',
  // A route for a signed-in user, asked with no token, or a message sent or reported from a
  // signed-out socket. REST answers it with 401.
  'sign-in-required',
  // A token that proves nothing: forged, expired, for another project, or not a Bearer token.
  // REST answers it with 401, and a socket that sent one gets it as its connect error.
  'bad-token',
  // Someone has this handle already, written in any case. REST answers it with 409.
  'handle-taken',
  // The user has picked a handle, and a handle is set once. REST answers it with 409.
  'handle-already-set',
  // A socket in the most rooms it may be in at once (5) asked to join another. Its ack says it.
  'too-many-rooms',
  // A signed-in user with no handle yet sent or reported a message: a message shows its handle,
  // so the user picks one first (POST /me/handle).
  'handle-required',
  // A message sent to a room the socket hasn't joined.
  'not-joined',
  // A user sent more than 5 messages in 10 s, or more than 10 reports in a minute, from all
  // their sockets together. The ack comes with retryAfterMs, the ms until the oldest of them
  // leaves the window and another may be sent. Over REST, a route asked more often than its
  // limit allows, per user or per IP address (server/src/moderation/rest-limits.ts): 429, with
  // retryAfterMs, and Retry-After in whole seconds.
  'rate-limited',
  // A socket from an IP address with 10 connections open already, or as many as the server's
  // MAX_CONNECTIONS_PER_IP says, gets it as its connect error. Each connection that closes frees
  // its place.
  'too-many-connections',
  // A message holding a word of the word filter's list, as a whole word, written plainly or
  // with the usual tricks (server/src/moderation/word-filter.ts). Nothing is posted.
  'message-blocked',
  // A handle holding a word of the same list, its parts between _ and digits each read as a
  // word. REST answers it with 400, and the handle is not set.
  'handle-blocked',
  // A banned user sent or reported a message. A ban is set by hand in the database (the README
  // says how), and counts from the user's very next message, on every socket they have open.
  'banned',
  // A message:report of the user's own message. A report is for someone else's.
  'cannot-report-own',
  // A message sent or reported from a socket whose sign-in has ended: its token's exp, plus the
  // 5 s allowed for clocks a little off, has passed. The server closes such a socket as its
  // sign-in ends, and this is for an event that comes before it does. The client connects again
  // with a new token. Nothing is saved.
  'token-expired',
  // A signed-in user tried an admin action without admin (or owner) permission. REST answers 403.
  'forbidden',
  // POST /me/list/sync exceeded the 4,000-row per-user storage cap even after pruning tombstones.
  'list-cap-exceeded',
  // A failure of the server's own, such as the database being down, and not the request's.
  // REST answers it with 500, an ack says it for any event whose handling failed (a message that
  // failed to save among them), and a socket gets it as its connect error when its token
  // couldn't be checked. It comes with no stack, SQL or message, which can hold a user's uid or
  // the SQL that failed.
  'server-error',
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]
