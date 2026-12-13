// Which of the list's titles My List shows (view.ts): a tab, Saved or Want to try, and Favorites
// only, read from the page's address and written back to it (the plan's D9), and the titles each
// holds, in the list's own order; and those AniList's answer left out.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { List } from './store.ts'
import { countsIn, inView, missing, pageSlice, viewOf, viewPath, type View } from './view.ts'

const T = Date.UTC(2026, 9, 22, 12)

test('the address’s query says the view, and anything else reads as Saved, all of it, page 1', () => {
  const cases: [string, View][] = [
    ['', { status: 'SAVED', favorites: false, page: 1 }],
    ['?tab=want', { status: 'WANT', favorites: false, page: 1 }],
    ['?fav=1', { status: 'SAVED', favorites: true, page: 1 }],
    ['?tab=want&fav=1', { status: 'WANT', favorites: true, page: 1 }],
    ['?fav=1&tab=want&page=3', { status: 'WANT', favorites: true, page: 3 }],
    ['?page=2', { status: 'SAVED', favorites: false, page: 2 }],
    ['?page=0', { status: 'SAVED', favorites: false, page: 1 }],
    ['?page=02', { status: 'SAVED', favorites: false, page: 1 }],
    ['?page=-1', { status: 'SAVED', favorites: false, page: 1 }],
    ['?tab=saved', { status: 'SAVED', favorites: false, page: 1 }],
    ['?tab=WANT&fav=true', { status: 'SAVED', favorites: false, page: 1 }],
    ['?ep=2', { status: 'SAVED', favorites: false, page: 1 }],
  ]
  for (const [search, view] of cases) assert.deepEqual(viewOf(search), view, search)
})

test('each view has one address, which reads back as that view', () => {
  const paths = [
    [{ status: 'SAVED', favorites: false, page: 1 }, '/list'],
    [{ status: 'WANT', favorites: false, page: 1 }, '/list?tab=want'],
    [{ status: 'SAVED', favorites: true, page: 1 }, '/list?fav=1'],
    [{ status: 'WANT', favorites: true, page: 1 }, '/list?tab=want&fav=1'],
    [{ status: 'SAVED', favorites: false, page: 2 }, '/list?page=2'],
    [{ status: 'WANT', favorites: true, page: 3 }, '/list?tab=want&fav=1&page=3'],
  ] as const
  for (const [view, path] of paths) {
    assert.equal(viewPath(view), path)
    assert.deepEqual(viewOf(path.slice('/list'.length)), view, path)
  }
})

test('pageSlice paginates lists past 50 items and clamps out-of-range page numbers', () => {
  const ids = Array.from({ length: 125 }, (_, i) => i + 1)
  assert.deepEqual(pageSlice(ids, 1, 50), {
    pageIds: ids.slice(0, 50),
    currentPage: 1,
    totalPages: 3,
    start: 0,
    end: 50,
    total: 125,
  })
  assert.deepEqual(pageSlice(ids, 3, 50), {
    pageIds: ids.slice(100, 125),
    currentPage: 3,
    totalPages: 3,
    start: 100,
    end: 125,
    total: 125,
  })
  assert.equal(pageSlice(ids, 99, 50).currentPage, 3)
  assert.equal(pageSlice([], 2, 50).currentPage, 1)
  assert.equal(pageSlice([], 2, 50).totalPages, 1)
})

const list: List = {
  '1': { status: 'SAVED', favorite: true, updatedAt: T },
  '21': { status: 'WANT', favorite: false, updatedAt: T + 1 },
  '30': { status: 'SAVED', favorite: false, updatedAt: T + 2 },
  '47': { status: 'WANT', favorite: true, updatedAt: T + 3 },
  '164': { status: 'SAVED', favorite: true, updatedAt: T + 4 },
  '339': { status: 'SAVED', favorite: true, updatedAt: T + 5, deleted: true },
}

test('a view holds the titles of its tab, only the favorites with the filter, in the order given', () => {
  // As the page took them, which needn't be the list's order now.
  const ids = [30, 1, 339, 47, 164, 21, 572]
  assert.deepEqual(inView(list, ids, { status: 'SAVED', favorites: false }), [30, 1, 164])
  assert.deepEqual(inView(list, ids, { status: 'SAVED', favorites: true }), [1, 164])
  assert.deepEqual(inView(list, ids, { status: 'WANT', favorites: false }), [47, 21])
  assert.deepEqual(inView(list, ids, { status: 'WANT', favorites: true }), [47])
  assert.deepEqual(inView({}, ids, { status: 'SAVED', favorites: false }), [])
})

test('each tab counts the titles on the list with its status, delete markers left out', () => {
  assert.deepEqual(countsIn(list), { SAVED: 3, WANT: 2 })
  assert.deepEqual(countsIn({}), { SAVED: 0, WANT: 0 })
})

test('the titles AniList’s answer leaves out are those of the ids it has no title for, in their order', () => {
  // AniList gives them in an order of its own.
  const answer = [{ id: 30 }, { id: 154587 }]
  assert.deepEqual(missing([154587, 1, 30], answer), [1])
  assert.deepEqual(missing([154587, 1, 30, 21], answer), [1, 21])
  assert.deepEqual(missing([154587, 30], answer), [])
  // A title in the answer that wasn't asked for leaves out nothing.
  assert.deepEqual(missing([30], [{ id: 30 }, { id: 1 }]), [])
  assert.deepEqual(missing([1, 21], []), [1, 21])
  assert.deepEqual(missing([], answer), [])
})
