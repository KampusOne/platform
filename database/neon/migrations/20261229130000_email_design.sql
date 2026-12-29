-- A campaign can carry a look, a banner and a button. An empty design keeps the first template.
alter table app_private.email_campaigns add column if not exists design jsonb not null default '{}'::jsonb;

-- A mailing to ten thousand people at a hundred a minute takes almost three hours. The owner may now set up to a thousand.
alter table app_private.email_delivery_controls drop constraint if exists email_delivery_controls_max_per_minute_check;
alter table app_private.email_delivery_controls add constraint email_delivery_controls_max_per_minute_check check (max_per_minute between 1 and 1000);
alter table app_private.email_delivery_controls drop constraint if exists email_delivery_controls_max_per_day_check;
alter table app_private.email_delivery_controls add constraint email_delivery_controls_max_per_day_check check (max_per_day between 1 and 100000);
