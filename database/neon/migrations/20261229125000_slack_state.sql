-- What Slack answered at the last check: the fault, the permissions the app has and lacks, and whether the last message arrived. Never a key.
alter table app_private.noah_settings add column if not exists slack_state jsonb not null default '{}'::jsonb;
