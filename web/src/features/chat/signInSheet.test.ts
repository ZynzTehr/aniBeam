import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Account, Failure } from '../signin/account.ts'
import { inAppBrowser, signInSheet, type Sheet } from './signInSheet.ts'

/**
 * A stand-in sign-in: signIn() notes each call as it is made, and answers with the next of
 * `answers` (null, signed in, or why not) once the check lets it, with answer().
 */
function standIn(answers: (Failure | null)[] = [null]) {
  const calls: (string | undefined)[] = []
  const waiting: (() => void)[] = []
  let signedIn = false
  const account: Account = {
    kind: 'google',
    get signedIn() {
      return signedIn
    },
    signIn(name) {
      calls.push(name)
      const failure = answers.shift() ?? null
      return new Promise((resolve) =>
        waiting.push(() => {
          signedIn = failure === null
          resolve(failure)
        }),
      )
    },
    token: async () => (signedIn ? 'token' : null),
    signOut: async () => {
      signedIn = false
    },
  }
  return { account, calls, answer: () => waiting.shift()?.() }
}

/** Waits for the promises already settled to be heard. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A sheet whose load is held until `loaded` or `fails` is called, and what it said, in order. */
function sheetWith(account: Account) {
  const said: Sheet['step'][] = []
  const last: { sheet: Sheet | null } = { sheet: null }
  let loads = 0
  const held: { resolve: (account: Account) => void; reject: (error: Error) => void }[] = []
  const sheet = signInSheet(
    () => {
      loads++
      return new Promise((resolve, reject) => held.push({ resolve, reject }))
    },
    (next) => {
      said.push(next.step)
      last.sheet = next
    },
  )
  return {
    sheet,
    said,
    last,
    loads: () => loads,
    loaded: () => held.shift()?.resolve(account),
    fails: () => held.shift()?.reject(new Error('the file didn’t load')),
  }
}

test('Continue signs in within its own call, the sign-in’s file already loaded, never after a wait for it', async () => {
  const { account, calls } = standIn()
  const { sheet, loaded, said } = sheetWith(account)
  sheet.open()
  // Pressed while the file is on its way: nothing, and nothing later either.
  sheet.signIn()
  assert.deepEqual(calls, [])
  loaded()
  await settled()
  assert.deepEqual(calls, [], 'a press while the file loaded signed in once it had loaded')
  assert.deepEqual(said, ['loading', 'ready'])
  // Pressed once ready: Google's window opens in this very call, before any await.
  sheet.signIn()
  assert.equal(calls.length, 1, 'Continue didn’t sign in within its own call')
})

test('a finished sign-in closes the sheet with the account; one that didn’t finish says why and can be tried again', async () => {
  const { account, calls, answer } = standIn(['blocked', 'closed', null])
  const { sheet, loaded, last, said } = sheetWith(account)
  sheet.open()
  loaded()
  await settled()
  for (const failure of ['blocked', 'closed'] as const) {
    sheet.signIn()
    assert.deepEqual(last.sheet, { step: 'ready', failure: null, busy: true })
    // A second press while Google's window is open does nothing.
    sheet.signIn()
    answer()
    await settled()
    assert.deepEqual(last.sheet, { step: 'ready', failure, busy: false })
  }
  sheet.signIn()
  answer()
  await settled()
  assert.deepEqual(last.sheet, { step: 'done', account })
  assert.equal(calls.length, 3)
  assert.equal(said.at(-1), 'done')
})

test('the dev sign-in’s name goes to its sign-in', async () => {
  const { account, calls } = standIn()
  const { sheet, loaded } = sheetWith(account)
  sheet.open()
  loaded()
  await settled()
  sheet.signIn('rei')
  assert.deepEqual(calls, ['rei'])
})

test('a sign-in file that fails to load says so, and Try again asks for it again', async () => {
  const { account, calls } = standIn()
  const { sheet, loaded, fails, said, loads } = sheetWith(account)
  sheet.open()
  fails()
  await settled()
  assert.deepEqual(said, ['loading', 'failed'])
  sheet.signIn()
  assert.deepEqual(calls, [], 'Continue signed in with no file loaded')
  sheet.open()
  assert.equal(loads(), 2)
  loaded()
  await settled()
  assert.deepEqual(said, ['loading', 'failed', 'loading', 'ready'])
})

test('someone signed in already, from an earlier visit, is signed in as the file loads', async () => {
  const { account } = standIn()
  const signedIn = { ...account, signedIn: true }
  const { sheet, loaded, said, last } = sheetWith(signedIn)
  sheet.open()
  loaded()
  await settled()
  assert.deepEqual(said, ['loading', 'done'])
  assert.deepEqual(last.sheet, { step: 'done', account: signedIn })
})

test('a stopped sheet tells nothing more, and tells again once opened again', async () => {
  const { account } = standIn()
  const { sheet, loaded, said } = sheetWith(account)
  sheet.open()
  sheet.stop()
  loaded()
  await settled()
  assert.deepEqual(said, ['loading'])
  sheet.open()
  loaded()
  await settled()
  assert.deepEqual(said, ['loading', 'loading', 'ready'])
})

test('an app’s built-in browser is told from Safari, Chrome and the other browsers', () => {
  const inApp = [
    // Instagram, Facebook, Messenger, TikTok, LINE, WeChat, Snapchat, LinkedIn, and an Android
    // app's web view.
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,2; iOS 18_1; en_US)',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/489.0.0.40.108;FBBV/680000000]',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/MESSENGER;FBAV/480.0.0.0]',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_37.5.0 BytedanceWebview/d8a21c6',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Snapchat/13.20.0.39',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 LinkedInApp/9.30',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36',
  ]
  const browsers = [
    // Safari on an iPhone and a Mac, Chrome on an iPhone, Android and a Mac, Firefox, Edge.
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:133.0) Gecko/20100101 Firefox/133.0',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  ]
  assert.deepEqual(
    inApp.filter((agent) => !inAppBrowser(agent)),
    [],
    'these apps’ browsers went unseen',
  )
  assert.deepEqual(
    browsers.filter((agent) => inAppBrowser(agent)),
    [],
    'these browsers were taken for apps’',
  )
})
