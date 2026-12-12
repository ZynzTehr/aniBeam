-- Cross-device My List sync table (Phase 8).
-- Keyed by verified Firebase auth_uid (never email) and AniList anime_id so users can sync
-- their shortlist without picking a public chat handle or being blocked by chat bans.
create table list_items (
  auth_uid text not null,
  anime_id integer not null
    constraint list_items_anime_id_check check (anime_id between 1 and 999999999),
  status text not null
    constraint list_items_status_check check (status in ('SAVED', 'WANT')),
  favorite boolean not null default false,
  updated_at bigint not null
    constraint list_items_updated_at_check check (updated_at between 0 and 9007199254740991),
  deleted boolean not null default false,
  constraint list_items_pkey primary key (auth_uid, anime_id)
);
