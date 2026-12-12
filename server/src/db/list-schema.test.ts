import assert from 'node:assert/strict'
import { asc, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { after, before, test } from 'node:test'
import { testDatabase, type TestDatabase } from '../testing/database.ts'
import { listItems } from './schema.ts'

// DB-level invariants for 0003_list_sync.sql (list_items table).
let db: TestDatabase
before(async () => {
  db = await testDatabase()
})
after(() => db?.close())

test('list_items enforces defaults, NOT NULL, anime_id bounds, status enum, updated_at bounds, and composite primary key', async () => {
  await db.pool.query(
    `insert into list_items (auth_uid, anime_id, status, updated_at)
     values ('uid-1', 1, 'SAVED', 0)`,
  )
  await db.pool.query(
    `insert into list_items (auth_uid, anime_id, status, favorite, updated_at, deleted)
     values ('uid-1', 999999999, 'WANT', true, 9007199254740991, true)`,
  )

  // Drizzle bigint({ mode: 'number' }) reads back exact 0, MAX_SAFE_INTEGER, and boolean defaults.
  const orm = drizzle({ client: db.pool })
  const rows = await orm
    .select()
    .from(listItems)
    .where(eq(listItems.authUid, 'uid-1'))
    .orderBy(asc(listItems.animeId))
  assert.deepEqual(rows, [
    {
      authUid: 'uid-1',
      animeId: 1,
      status: 'SAVED',
      favorite: false,
      updatedAt: 0,
      deleted: false,
    },
    {
      authUid: 'uid-1',
      animeId: 999999999,
      status: 'WANT',
      favorite: true,
      updatedAt: Number.MAX_SAFE_INTEGER,
      deleted: true,
    },
  ])
  assert.equal(typeof rows[1].updatedAt, 'number')

  // NOT NULL constraints fail with 23502.
  for (const sql of [
    `insert into list_items (auth_uid, anime_id, status, updated_at) values (null, 2, 'SAVED', 1)`,
    `insert into list_items (auth_uid, anime_id, status, updated_at) values ('uid-bad', 2, null, 1)`,
    `insert into list_items (auth_uid, anime_id, status, updated_at) values ('uid-bad', 2, 'SAVED', null)`,
    `insert into list_items (auth_uid, anime_id, status, favorite, updated_at) values ('uid-bad', 2, 'SAVED', null, 1)`,
    `insert into list_items (auth_uid, anime_id, status, deleted, updated_at) values ('uid-bad', 2, 'SAVED', null, 1)`,
  ]) {
    await assert.rejects(db.pool.query(sql), { code: '23502' })
  }

  // Duplicate (auth_uid, anime_id) hits composite PK.
  await assert.rejects(
    db.pool.query(
      `insert into list_items (auth_uid, anime_id, status, favorite, updated_at)
       values ('uid-1', 1, 'WANT', true, 5)`,
    ),
    { code: '23505', constraint: 'list_items_pkey' },
  )

  // Another user can hold the same anime_id.
  await db.pool.query(
    `insert into list_items (auth_uid, anime_id, status, favorite, updated_at)
     values ('uid-2', 1, 'WANT', true, 5)`,
  )

  // Invalid anime_id bounds.
  for (const badId of [0, -5, 1_000_000_000]) {
    await assert.rejects(
      db.pool.query(
        `insert into list_items (auth_uid, anime_id, status, favorite, updated_at)
         values ('uid-bad', $1, 'SAVED', false, 1)`,
        [badId],
      ),
      { code: '23514', constraint: 'list_items_anime_id_check' },
    )
  }

  // Invalid status.
  await assert.rejects(
    db.pool.query(
      `insert into list_items (auth_uid, anime_id, status, favorite, updated_at)
       values ('uid-bad', 10, 'COMPLETED', false, 1)`,
    ),
    { code: '23514', constraint: 'list_items_status_check' },
  )

  // Invalid updated_at bounds.
  for (const badTs of ['-1', '9007199254740992']) {
    await assert.rejects(
      db.pool.query(
        `insert into list_items (auth_uid, anime_id, status, favorite, updated_at)
         values ('uid-bad', 11, 'SAVED', false, $1::bigint)`,
        [badTs],
      ),
      { code: '23514', constraint: 'list_items_updated_at_check' },
    )
  }
})

test('list_items has only the expected privacy-minimal columns (no email or handle)', async () => {
  const { rows } = await db.pool.query<{ column_name: string }>(
    `select column_name from information_schema.columns
     where table_schema = 'public' and table_name = 'list_items' order by ordinal_position`,
  )
  assert.deepEqual(
    rows.map((r) => r.column_name),
    ['auth_uid', 'anime_id', 'status', 'favorite', 'updated_at', 'deleted'],
  )
})
