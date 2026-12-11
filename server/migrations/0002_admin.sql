-- Admin roles, timed/reasoned bans, dismissed reports, and append-only audit log (Phase 7.5).

alter table users
  add column role text not null default 'user'
    constraint users_role_check check (role in ('user', 'admin')),
  add column banned_reason text
    constraint users_banned_reason_check check (banned_reason is null or char_length(banned_reason) between 1 and 200),
  add column banned_until timestamptz;

alter table reports
  add column dismissed_at timestamptz;

create table admin_actions (
  id bigint generated always as identity primary key,
  actor_uid text not null,
  actor_handle text,
  action text not null
    constraint admin_actions_action_check check (
      action in (
        'hide_message',
        'unhide_message',
        'dismiss_reports',
        'ban_user',
        'unban_user',
        'grant_admin',
        'revoke_admin'
      )
    ),
  target_user_id bigint
    constraint admin_actions_target_user_id_fkey references users (id) on delete set null,
  target_handle text,
  target_message_id bigint
    constraint admin_actions_target_message_id_fkey references messages (id) on delete set null,
  room_key text,
  reason text
    constraint admin_actions_reason_check check (reason is null or char_length(reason) between 1 and 200),
  meta jsonb,
  created_at timestamptz not null default now()
);

create index admin_actions_target_user_id_idx
  on admin_actions (target_user_id)
  where target_user_id is not null;

create index admin_actions_target_message_id_idx
  on admin_actions (target_message_id)
  where target_message_id is not null;
