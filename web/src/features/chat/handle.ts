// The handle rule, web's own copy (the Phase 7 plan's PR 4, item 2, and fixed choice 23): web never
// imports the server's code, so it keeps this, and server/src/routes/handle-parity.test.ts reads
// this file as text and fails if the rule, or its words, differ from the server's
// (server/src/routes/me.ts's HANDLE). It imports nothing, so words.ts can use it anywhere.

/** A handle (D12): 3 to 20 of A to Z, a to z, 0 to 9 and _. */
export const HANDLE = /^[A-Za-z0-9_]{3,20}$/

/** The rule in words, shown under the handle's box before anything is typed. */
export const HANDLE_RULE = '3 to 20 letters, numbers or _'
