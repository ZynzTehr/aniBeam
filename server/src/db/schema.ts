// The tables as server/migrations makes them, for Drizzle's typed queries. The SQL files are what
// changes the tables; this file only describes them, and schema.test.ts checks that it still
// matches the real ones (each column, constraint and index, as Postgres writes them out).
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

export const users = pgTable(
  'users',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    authUid: text('auth_uid').notNull().unique('users_auth_uid_key'),
    handle: text('handle').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    bannedAt: timestamp('banned_at', { withTimezone: true }),
    role: text('role').notNull().default('user'),
    bannedReason: text('banned_reason'),
    bannedUntil: timestamp('banned_until', { withTimezone: true }),
  },
  (t) => [
    check('users_role_check', sql`${t.role} in ('user', 'admin')`),
    check(
      'users_banned_reason_check',
      sql`${t.bannedReason} is null or char_length(${t.bannedReason}) between 1 and 200`,
    ),
    uniqueIndex('users_handle_lower_key').on(sql`lower(${t.handle})`),
  ],
)

export const messages = pgTable(
  'messages',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    roomKey: text('room_key').notNull(),
    userId: bigint('user_id', { mode: 'number' }).notNull(),
    body: text('body').notNull(),
    spoiler: boolean('spoiler').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ name: 'messages_user_id_fkey', columns: [t.userId], foreignColumns: [users.id] }),
    check('messages_body_check', sql`char_length(${t.body}) between 1 and 500`),
    index('messages_room_key_id_idx').on(t.roomKey, t.id.desc()),
    index('messages_user_id_id_idx').on(t.userId, t.id.desc()),
    index('messages_hidden_at_id_idx')
      .on(t.id.desc())
      .where(sql`${t.hiddenAt} is not null`),
  ],
)

export const reports = pgTable(
  'reports',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    messageId: bigint('message_id', { mode: 'number' }).notNull(),
    reporterId: bigint('reporter_id', { mode: 'number' }).notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'reports_message_id_fkey',
      columns: [t.messageId],
      foreignColumns: [messages.id],
    }),
    foreignKey({
      name: 'reports_reporter_id_fkey',
      columns: [t.reporterId],
      foreignColumns: [users.id],
    }),
    check('reports_reason_check', sql`${t.reason} in ('spoiler', 'abuse', 'spam', 'other')`),
    unique('reports_message_id_reporter_id_key').on(t.messageId, t.reporterId),
    index('reports_reporter_id_idx').on(t.reporterId),
    index('reports_open_message_id_idx')
      .on(t.messageId, t.id)
      .where(sql`${t.dismissedAt} is null`),
  ],
)

export const adminActions = pgTable(
  'admin_actions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    actorUid: text('actor_uid').notNull(),
    actorHandle: text('actor_handle'),
    action: text('action').notNull(),
    targetUserId: bigint('target_user_id', { mode: 'number' }),
    targetHandle: text('target_handle'),
    targetMessageId: bigint('target_message_id', { mode: 'number' }),
    roomKey: text('room_key'),
    reason: text('reason'),
    meta: jsonb('meta'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'admin_actions_target_user_id_fkey',
      columns: [t.targetUserId],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'admin_actions_target_message_id_fkey',
      columns: [t.targetMessageId],
      foreignColumns: [messages.id],
    }).onDelete('set null'),
    check(
      'admin_actions_action_check',
      sql`${t.action} in ('hide_message', 'unhide_message', 'dismiss_reports', 'ban_user', 'unban_user', 'grant_admin', 'revoke_admin')`,
    ),
    check(
      'admin_actions_reason_check',
      sql`${t.reason} is null or char_length(${t.reason}) between 1 and 200`,
    ),
    index('admin_actions_target_user_id_idx')
      .on(t.targetUserId)
      .where(sql`${t.targetUserId} is not null`),
    index('admin_actions_target_message_id_idx')
      .on(t.targetMessageId)
      .where(sql`${t.targetMessageId} is not null`),
  ],
)

export const listItems = pgTable(
  'list_items',
  {
    authUid: text('auth_uid').notNull(),
    animeId: integer('anime_id').notNull(),
    status: text('status').notNull(),
    favorite: boolean('favorite').notNull().default(false),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
    deleted: boolean('deleted').notNull().default(false),
  },
  (t) => [
    primaryKey({ name: 'list_items_pkey', columns: [t.authUid, t.animeId] }),
    check('list_items_anime_id_check', sql`${t.animeId} between 1 and 999999999`),
    check('list_items_status_check', sql`${t.status} in ('SAVED', 'WANT')`),
    check('list_items_updated_at_check', sql`${t.updatedAt} between 0 and 9007199254740991`),
  ],
)
