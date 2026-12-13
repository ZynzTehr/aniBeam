-- Indexes eliminating full-table scans on admin moderation queries and user deletion.

create index messages_user_id_id_idx on messages (user_id, id desc);

create index messages_hidden_at_id_idx
  on messages (id desc)
  where hidden_at is not null;

create index reports_reporter_id_idx on reports (reporter_id);

create index reports_open_message_id_idx
  on reports (message_id, id)
  where dismissed_at is null;
