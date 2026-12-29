-- Where answers to our emails arrive, so an appeal by email reaches Noah and the support page. Both keys are encrypted.
alter table app_private.noah_settings add column if not exists mail_address text check (char_length(mail_address) <= 320);
alter table app_private.noah_settings add column if not exists mail_secret_cipher text;
alter table app_private.noah_settings add column if not exists mail_key_cipher text;
alter table app_private.noah_settings add column if not exists mail_state jsonb not null default '{}'::jsonb;
