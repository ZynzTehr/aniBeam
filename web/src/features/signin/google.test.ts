import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Auth, User } from 'firebase/auth'
import { failureOf } from './failures.ts'
import { googleAccount, isRealPopup, type Firebase, type PopupHost } from './google.ts'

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
    Object.fromEntries(Object.keys(table).map((code) => [code, failureOf(error(code), false)])),
    table,
  )
  // While online, a network failure reaching Google sign-in points at a blocker or network filter
  // instead of telling an online user they are offline.
  assert.equal(failureOf(error('auth/network-request-failed'), true), 'unreachable')
  assert.equal(failureOf(error('auth/network-request-failed'), false), 'offline')
  for (const odd of [null, undefined, 'auth/popup-blocked', 42, {}, error(42)])
    assert.equal(failureOf(odd), 'other', String(odd))
})

test('failureOf default online check reads navigator.onLine for auth/network-request-failed', (t) => {
  const err = Object.assign(new Error('net'), { code: 'auth/network-request-failed' })
  const origDesc = Object.getOwnPropertyDescriptor(navigator, 'onLine')
  t.after(() => {
    if (origDesc) Object.defineProperty(navigator, 'onLine', origDesc)
    else delete (navigator as { onLine?: boolean }).onLine
  })
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  assert.equal(failureOf(err), 'offline')
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  assert.equal(failureOf(err), 'unreachable')
})

test('isRealPopup distinguishes top-level WindowProxy-like popups from ad-blocker decoys', () => {
  const host = { open: () => null }
  class FakeWindow {
    window: unknown = this
    top: unknown = this
    parent: unknown = this
    postMessage() {}
  }
  const realSameOrigin = new FakeWindow()
  // Cross-origin WindowProxy has null prototype per WHATWG HTML spec.
  const realCrossOrigin = Object.create(null) as Record<string, unknown>
  realCrossOrigin.window = realCrossOrigin
  realCrossOrigin.top = realCrossOrigin
  realCrossOrigin.parent = realCrossOrigin
  realCrossOrigin.postMessage = () => {}
  // Engine where Object.getPrototypeOf throws on a cross-origin WindowProxy while cross-origin
  // properties remain valid must still pass (plain objects never throw on getPrototypeOf).
  const strictProxyTarget = Object.create(null) as Record<string, unknown>
  strictProxyTarget.postMessage = () => {}
  const strictCrossOrigin: Record<string, unknown> = new Proxy(strictProxyTarget, {
    getPrototypeOf() {
      throw new Error('SecurityError')
    },
    get(target, key) {
      if (key === 'window' || key === 'top' || key === 'parent') return strictCrossOrigin
      return target[key as string]
    },
  })

  assert.equal(isRealPopup(realSameOrigin, host), true)
  assert.equal(isRealPopup(realCrossOrigin, host), true)
  assert.equal(isRealPopup(strictCrossOrigin, host), true)

  // Plain stub returned by ad-blocker preventWindowOpen scriptlets (e.g. closed: false).
  assert.equal(isRealPopup({ close() {}, focus() {}, closed: false }, host), false)
  // Plain object literal even with self-references (prototype is Object.prototype).
  const plainSelf: Record<string, unknown> = { postMessage() {} }
  plainSelf.window = plainSelf
  plainSelf.top = plainSelf
  plainSelf.parent = plainSelf
  assert.equal(isRealPopup(plainSelf, host), false)
  // Hidden iframe decoy (top/parent point at host, not itself), plus single-property mutations so
  // every clause of isRealPopup is held individually.
  const iframeDecoy = new FakeWindow()
  iframeDecoy.top = host
  iframeDecoy.parent = host
  assert.equal(isRealPopup(iframeDecoy, host), false)
  const badWindow = new FakeWindow()
  badWindow.window = undefined
  assert.equal(isRealPopup(badWindow, host), false)
  const badTop = new FakeWindow()
  badTop.top = host
  assert.equal(isRealPopup(badTop, host), false)
  const badParent = new FakeWindow()
  badParent.parent = host
  assert.equal(isRealPopup(badParent, host), false)
  const noPostMessage = new FakeWindow()
  ;(noPostMessage as { postMessage: unknown }).postMessage = undefined
  assert.equal(isRealPopup(noPostMessage, host), false)
  // Proxy decoy over null prototype so the Proxy get trap itself is exercised (not short-circuited
  // by Object.prototype).
  const proxyDecoy = new Proxy(Object.create(null) as object, {
    get: (_, key) => (key === 'closed' ? false : () => {}),
  })
  assert.equal(isRealPopup(proxyDecoy, host), false)
  // Returning host itself (tested with a Window-like host so win === host alone rejects it),
  // nullish, primitives, or throwing getters.
  assert.equal(isRealPopup(realSameOrigin, realSameOrigin), false)
  assert.equal(isRealPopup(host, host), false)
  assert.equal(isRealPopup(null, host), false)
  assert.equal(isRealPopup(undefined, host), false)
  assert.equal(isRealPopup(true, host), false)
  const throwingWin = Object.create(null) as Record<string, unknown>
  Object.defineProperty(throwingWin, 'window', {
    get() {
      throw new Error('blocked')
    },
  })
  assert.equal(isRealPopup(throwingWin, host), false)
})

test('a spoofed window.open stub (or undefined noop) is turned into null for Firebase, forwards this/args, reports blocker, and restores host.open', async () => {
  let sawRightThis = false
  let receivedArgs: unknown[] = []
  function adBlockOpen(this: unknown, ...args: unknown[]) {
    sawRightThis = this === host
    receivedArgs = args
    return { close() {}, focus() {}, closed: false }
  }
  const host: PopupHost = { open: adBlockOpen }
  let seenByFirebase: unknown = 'unset'
  const { firebase } = standIns(async () => {
    seenByFirebase = host.open('https://example.test/__/auth/handler', 'popup', 'width=500')
    if (!seenByFirebase) {
      throw Object.assign(new Error('popup-blocked'), { code: 'auth/popup-blocked' })
    }
  })
  const account = await googleAccount(firebase, host)
  assert.equal(await account.signIn(), 'blocker')
  assert.equal(seenByFirebase, null, 'Firebase should receive null so it aborts instead of hanging')
  assert.equal(sawRightThis, true, 'wrapper must preserve `this` receiver for native window.open')
  assert.deepEqual(receivedArgs, ['https://example.test/__/auth/handler', 'popup', 'width=500'])
  assert.equal(host.open, adBlockOpen, 'host.open should be restored after interception')
  assert.equal(account.signedIn, false)

  // Noop scriptlets returning undefined (native window.open only returns WindowProxy | null).
  const noopOpen = () => undefined
  const noopHost: PopupHost = { open: noopOpen }
  const noopFb = standIns(async () => {
    const w = noopHost.open('https://example.test/__/auth/handler', 'p', 'width=500')
    if (!w) throw Object.assign(new Error('popup-blocked'), { code: 'auth/popup-blocked' })
  })
  const noopAcc = await googleAccount(noopFb.firebase, noopHost)
  assert.equal(await noopAcc.signIn(), 'blocker')
  assert.equal(noopHost.open, noopOpen)
})

test('read-only configurable, getter/setter, and non-configurable writable descriptors are intercepted and restored verbatim', async () => {
  const adBlockOpen = () => ({ close() {}, focus() {}, closed: false })

  // 1. Read-only configurable data descriptor.
  const roHost = {} as PopupHost
  Object.defineProperty(roHost, 'open', {
    value: adBlockOpen,
    writable: false,
    enumerable: true,
    configurable: true,
  })
  const roFb = standIns(async () => {
    const w = roHost.open('https://example.test/__/auth/handler')
    if (!w) throw Object.assign(new Error('popup-blocked'), { code: 'auth/popup-blocked' })
  })
  assert.equal(await (await googleAccount(roFb.firebase, roHost)).signIn(), 'blocker')
  assert.deepEqual(Object.getOwnPropertyDescriptor(roHost, 'open'), {
    value: adBlockOpen,
    writable: false,
    enumerable: true,
    configurable: true,
  })

  // 2. Accessor getter/setter descriptor with enumerable: false (common uBlock/AdGuard hook).
  const accHost = {} as PopupHost
  let getterReads = 0
  const get = () => {
    getterReads++
    return adBlockOpen
  }
  const set = () => {}
  Object.defineProperty(accHost, 'open', {
    get,
    set,
    enumerable: false,
    configurable: true,
  })
  const accFb = standIns(async () => {
    const w = accHost.open('https://example.test/__/auth/handler')
    if (!w) throw Object.assign(new Error('popup-blocked'), { code: 'auth/popup-blocked' })
  })
  assert.equal(await (await googleAccount(accFb.firebase, accHost)).signIn(), 'blocker')
  assert.equal(getterReads, 1, 'wrapper install must read host.open getter only once')
  assert.deepEqual(Object.getOwnPropertyDescriptor(accHost, 'open'), {
    get,
    set,
    enumerable: false,
    configurable: true,
  })

  // 3. Non-configurable writable data descriptor with enumerable: false.
  const ncWritableHost = {} as PopupHost
  Object.defineProperty(ncWritableHost, 'open', {
    value: adBlockOpen,
    writable: true,
    enumerable: false,
    configurable: false,
  })
  const ncwFb = standIns(async () => {
    const w = ncWritableHost.open('https://example.test/__/auth/handler')
    if (!w) throw Object.assign(new Error('popup-blocked'), { code: 'auth/popup-blocked' })
  })
  assert.equal(await (await googleAccount(ncwFb.firebase, ncWritableHost)).signIn(), 'blocker')
  assert.deepEqual(Object.getOwnPropertyDescriptor(ncWritableHost, 'open'), {
    value: adBlockOpen,
    writable: true,
    enumerable: false,
    configurable: false,
  })
})

test('a throwing window.open getter (abort-on-property-read) never throws synchronously and reports blocker', async () => {
  const host = {} as PopupHost
  Object.defineProperty(host, 'open', {
    get() {
      throw new ReferenceError('blocked by abort-on-property-read')
    },
    configurable: true,
  })
  const { firebase } = standIns(async () => {
    host.open('https://example.test/__/auth/handler')
  })
  const account = await googleAccount(firebase, host)
  const pending = account.signIn()
  assert.equal(await pending, 'blocker')
  assert.equal(account.signedIn, false)

  // A known Firebase code (e.g. network failure) before window.open is not misclassified as blocker.
  const netFb = standIns(async () => {
    throw Object.assign(new Error('net'), { code: 'auth/network-request-failed' })
  })
  assert.equal(await (await googleAccount(netFb.firebase, host)).signIn(), 'unreachable')
})

test('an inherited prototype open is restored without leaving an own property behind', async () => {
  const protoOpen = () => ({ close() {}, focus() {}, closed: false })
  const proto = { open: protoOpen }
  const host = Object.create(proto) as PopupHost
  const { firebase } = standIns(async () => {
    const w = host.open('https://example.test/__/auth/handler')
    if (!w) throw Object.assign(new Error('popup-blocked'), { code: 'auth/popup-blocked' })
  })
  const account = await googleAccount(firebase, host)
  assert.equal(await account.signIn(), 'blocker')
  assert.equal(Object.hasOwn(host, 'open'), false)
  assert.equal(host.open, protoOpen)
})

test('a non-configurable read-only or non-function window.open never crashes signIn and still surfaces Firebase errors', async () => {
  const lockedOpen = () => null
  const host = {} as PopupHost
  Object.defineProperty(host, 'open', {
    value: lockedOpen,
    writable: false,
    enumerable: true,
    configurable: false,
  })
  const { firebase } = standIns(async () => {
    const w = host.open('https://example.test/__/auth/handler')
    if (!w) throw Object.assign(new Error('popup-blocked'), { code: 'auth/popup-blocked' })
  })
  const account = await googleAccount(firebase, host)
  assert.equal(await account.signIn(), 'blocked')
  assert.equal(host.open, lockedOpen)

  const brokenHost = { open: null } as unknown as PopupHost
  const brokenFb = standIns(async () => {
    throw Object.assign(new Error('internal'), { code: 'auth/internal-error' })
  })
  assert.equal(await (await googleAccount(brokenFb.firebase, brokenHost)).signIn(), 'other')
})

test('a native null popup block stays blocked (not blocker), and a real popup preserves this/args and restores host.open immediately', async () => {
  const nullOpen = () => null
  const nullHost: PopupHost = { open: nullOpen }
  const blocked = standIns(async () => {
    const w = nullHost.open('https://example.test/__/auth/handler')
    if (!w) throw Object.assign(new Error('popup-blocked'), { code: 'auth/popup-blocked' })
  })
  const acc1 = await googleAccount(blocked.firebase, nullHost)
  assert.equal(await acc1.signIn(), 'blocked')
  assert.equal(nullHost.open, nullOpen)

  class FakeWindow {
    window: unknown = this
    top: unknown = this
    parent: unknown = this
    postMessage() {}
  }
  const realWin = new FakeWindow()
  let sawRightThis = false
  let receivedArgs: unknown[] = []
  function realOpen(this: unknown, ...args: unknown[]) {
    sawRightThis = this === realHost
    receivedArgs = args
    return realWin
  }
  const realHost: PopupHost = { open: realOpen }
  let openDuringWait: unknown = null
  let receivedWin: unknown = null
  const ok = standIns(async () => {
    receivedWin = realHost.open('https://example.test/__/auth/handler', 'auth-win', 'width=500')
    openDuringWait = realHost.open
  })
  const acc2 = await googleAccount(ok.firebase, realHost)
  assert.equal(await acc2.signIn(), null)
  assert.equal(receivedWin, realWin)
  assert.equal(sawRightThis, true)
  assert.deepEqual(receivedArgs, ['https://example.test/__/auth/handler', 'auth-win', 'width=500'])
  assert.equal(openDuringWait, realOpen, 'host.open should already be restored while popup is open')
  assert.equal(acc2.signedIn, true)
})

test('non-popup targets (_self, _parent, _top) pass through without disarming wrapper, _blank stays guarded, and intercepted only upgrades blocked errors', async () => {
  const adBlockOpen = function (this: unknown, _url?: unknown, target?: unknown) {
    if (typeof target === 'string' && /^_(self|parent|top)$/i.test(target)) return this
    return { close() {}, focus() {}, closed: false }
  }
  const host: PopupHost = { open: adBlockOpen }
  const nonPopupRets: unknown[] = []
  let popupRet: unknown = 'unset'
  const { firebase } = standIns(async () => {
    for (const target of ['_self', '_SELF', '_parent', '_top']) {
      nonPopupRets.push(host.open('https://example.test/other', target))
    }
    popupRet = host.open('https://example.test/__/auth/handler', '_blank')
    if (!popupRet) throw Object.assign(new Error('blocked'), { code: 'auth/popup-blocked' })
  })
  const acc1 = await googleAccount(firebase, host)
  assert.equal(await acc1.signIn(), 'blocker')
  assert.deepEqual(
    nonPopupRets,
    [host, host, host, host],
    '_self/_parent/_top calls should pass straight through untouched',
  )
  assert.equal(popupRet, null, 'subsequent _blank Firebase popup call should still be guarded')
  assert.equal(host.open, adBlockOpen)

  // If Firebase rejects with a non-popup-blocked code (e.g. popup-closed-by-user), preserve it.
  const closedFb = standIns(async () => {
    host.open('https://example.test/__/auth/handler', 'auth-win')
    throw Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' })
  })
  const acc2 = await googleAccount(closedFb.firebase, host)
  assert.equal(await acc2.signIn(), 'closed')
  assert.equal(host.open, adBlockOpen)
})

test('host.open is restored on network failure, synchronous throw (before and after interception), and never clobbers a mid-flight external wrapper', async () => {
  const origOpen = (..._args: unknown[]) => ({ close() {}, focus() {}, closed: false })
  const host: PopupHost = { open: origOpen }
  const netFail = standIns(() =>
    Promise.reject(Object.assign(new Error('net'), { code: 'auth/network-request-failed' })),
  )
  const acc1 = await googleAccount(netFail.firebase, host)
  assert.equal(await acc1.signIn(), 'unreachable')
  assert.equal(host.open, origOpen)

  const syncThrowBefore = standIns()
  syncThrowBefore.firebase.signInWithPopup = () => {
    throw Object.assign(new Error('boom'), { code: 'auth/internal-error' })
  }
  const acc2 = await googleAccount(syncThrowBefore.firebase, host)
  assert.equal(await acc2.signIn(), 'other')
  assert.equal(host.open, origOpen)

  const syncThrowAfter = standIns()
  syncThrowAfter.firebase.signInWithPopup = () => {
    const w = host.open('https://example.test/__/auth/handler', 'p')
    if (!w) throw Object.assign(new Error('blocked'), { code: 'auth/popup-blocked' })
    return Promise.resolve()
  }
  const acc3 = await googleAccount(syncThrowAfter.firebase, host)
  assert.equal(await acc3.signIn(), 'blocker')
  assert.equal(host.open, origOpen)

  // Mid-flight external wrap: restore() must NOT overwrite the external wrapper, and our wrapper
  // must deactivate so future calls through the chain pass straight through unfiltered.
  let externalWrapper!: (...args: unknown[]) => unknown
  const midFlightFb = standIns(async () => {
    const prev = host.open
    externalWrapper = function (this: unknown, ...args: unknown[]) {
      return prev.apply(this, args)
    }
    host.open = externalWrapper
    throw Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' })
  })
  const acc4 = await googleAccount(midFlightFb.firebase, host)
  assert.equal(await acc4.signIn(), 'closed')
  assert.equal(host.open, externalWrapper, 'restore must not clobber a mid-flight external wrapper')
  const postResult = host.open('https://example.test/later', 'later')
  assert.deepEqual(
    Object.keys(postResult as object),
    ['close', 'focus', 'closed'],
    'deactivated wrapper must pass future calls straight through unfiltered',
  )
})

test('overlapping signIn calls (2-call and 3-call races) never nest wrappers or evict a newer active restore', async () => {
  const adBlockOpen = () => ({ close() {}, focus() {}, closed: false })
  const host: PopupHost = { open: adBlockOpen }
  let reject1!: (err: unknown) => void
  let resolve2!: () => void
  let call = 0
  const { firebase } = standIns(() => {
    call++
    if (call === 1) {
      return new Promise((_, reject) => {
        reject1 = reject
      })
    }
    if (call === 2) {
      return new Promise<void>((resolve) => {
        resolve2 = resolve
      })
    }
    const w = host.open('https://example.test/__/auth/handler')
    if (!w)
      return Promise.reject(Object.assign(new Error('blocked'), { code: 'auth/popup-blocked' }))
    return Promise.resolve()
  })
  const account = await googleAccount(firebase, host)
  // Call 1 installs wrapper1; Call 2 replaces it with wrapper2; Call 1 settles BEFORE Call 2
  // opens a popup (must NOT evict wrapper2 from activeRestores); Call 3 then replaces wrapper2
  // cleanly without nesting, opens the stub, and restores adBlockOpen.
  const first = account.signIn()
  const second = account.signIn()
  reject1(Object.assign(new Error('cancelled'), { code: 'auth/cancelled-popup-request' }))
  assert.equal(await first, 'closed')
  const third = account.signIn()
  assert.equal(await third, 'blocker')
  resolve2()
  assert.equal(await second, null)
  assert.equal(host.open, adBlockOpen)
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
