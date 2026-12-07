import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Auth, User } from 'firebase/auth'
import { failureOf } from './failures.ts'
import { googleAccount, type Firebase } from './google.ts'

/**
 * A stand-in for a Firebase user: what Google says of them, their name and email among them,
 * throws if read, so a check fails should the sign-in ever read it.
 */
const user = new Proxy({ uid: 'google-uid' } as unknown as User, {
  get(target, key) {
    if (['email', 'displayName', 'photoURL', 'phoneNumber', 'providerData'].includes(String(key)))
      throw new Error(`the sign-in read the user's ${String(key)}`)
    return Reflect.get(target, key)
  },
})

/**
 * Stand-ins for the parts of Firebase a Google sign-in uses (google.ts's Firebase), which note
 * each call as it is made. The popup answers with `popup`'s result, signing the user in or not.
 */
function standIns(popup: () => Promise<unknown> = async () => {}) {
  const calls: string[] = []
  // Firebase's listeners for who is signed in, each told as it changes, here, in another tab, or
  // as Firebase drops the sign-in, with changed().
  const listeners = new Set<(user: User | null) => void>()
  const auth = {
    currentUser: null as User | null,
    authStateReady: async () => {
      calls.push('ready')
    },
    onAuthStateChanged: (listener: (user: User | null) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const changed = (to: User | null) => {
    auth.currentUser = to
    for (const listener of listeners) listener(to)
  }
  const firebase: Firebase = {
    start: () => {
      calls.push('start')
      return auth as unknown as Auth
    },
    signInWithPopup: (started) => {
      calls.push('popup')
      assert.equal(started, auth)
      return popup().then(() => {
        auth.currentUser = user
      })
    },
    getIdToken: async (signedIn, fresh) => {
      calls.push(`token ${fresh}`)
      assert.equal(signedIn, user)
      return fresh ? 'fresh-token' : 'token'
    },
    signOut: async () => {
      calls.push('sign out')
      auth.currentUser = null
    },
  }
  return { firebase, calls, changed }
}

test('Firebase starts and reads back any sign-in kept before the sheet offers Continue, and the popup opens within signIn() itself', async () => {
  const { firebase, calls } = standIns()
  const account = await googleAccount(firebase)
  assert.deepEqual(calls, ['start', 'ready'])
  assert.equal(account.signedIn, false)
  const signing = account.signIn()
  // No await between the tap and the popup: Safari would block it.
  assert.deepEqual(calls, ['start', 'ready', 'popup'], 'the popup didn’t open within signIn()')
  assert.equal(await signing, null)
  assert.equal(account.signedIn, true)
})

test('the token comes from Firebase, fresh when asked, and none signed out', async () => {
  const { firebase, calls } = standIns()
  const account = await googleAccount(firebase)
  assert.equal(await account.token(false), null)
  await account.signIn()
  assert.equal(await account.token(false), 'token')
  assert.equal(await account.token(true), 'fresh-token')
  await account.signOut()
  assert.equal(account.signedIn, false)
  assert.equal(await account.token(true), null)
  assert.deepEqual(calls.slice(-3), ['token false', 'token true', 'sign out'])
})

test('a popup that fails resolves with why, in place of rejecting', async () => {
  const { firebase } = standIns(() =>
    Promise.reject(Object.assign(new Error('blocked'), { code: 'auth/popup-blocked' })),
  )
  const account = await googleAccount(firebase)
  assert.equal(await account.signIn(), 'blocked')
  assert.equal(account.signedIn, false)
})

test('each of Firebase’s codes for a popup that didn’t finish has its own line', () => {
  const error = (code: unknown) => Object.assign(new Error('Firebase: Error'), { code })
  const table = {
    'auth/popup-blocked': 'blocked',
    'auth/popup-closed-by-user': 'closed',
    'auth/cancelled-popup-request': 'closed',
    'auth/user-cancelled': 'closed',
    'auth/network-request-failed': 'offline',
    'auth/operation-not-supported-in-this-environment': 'in-app',
    'auth/web-storage-unsupported': 'in-app',
    'auth/internal-error': 'other',
    'auth/unauthorized-domain': 'other',
    'auth/too-many-requests': 'other',
    // Not codes Firebase gives, nor errors at all: still a line.
    constructor: 'other',
    toString: 'other',
  }
  assert.deepEqual(
    Object.fromEntries(Object.keys(table).map((code) => [code, failureOf(error(code))])),
    table,
  )
  for (const odd of [null, undefined, 'auth/popup-blocked', 42, {}, error(42)])
    assert.equal(failureOf(odd), 'other', String(odd))
})

test('onChange tells whether someone is signed in each time Firebase says it changed, as when another tab signs out, until it is stopped', async () => {
  const { firebase, changed } = standIns()
  const account = await googleAccount(firebase)
  const heard: boolean[] = []
  const stop = account.onChange((signedIn) => heard.push(signedIn))
  changed(user)
  changed(null)
  assert.deepEqual(heard, [true, false])
  assert.equal(account.signedIn, false)
  stop()
  changed(user)
  assert.deepEqual(heard, [true, false], 'heard after it was stopped')
})
