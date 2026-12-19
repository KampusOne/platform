begin;
set local lock_timeout='5s';

-- Values describe the author's canvas. No user-supplied image, font or audio URL.
alter table app_private.stories
  add column if not exists presentation jsonb
  constraint stories_presentation_shape check (
    presentation is null or (
      jsonb_typeof(presentation) = 'object' and
      octet_length(presentation::text) <= 400 and
      presentation ?& array['background','face','ink','size','position','plate'] and
      (presentation - array['background','face','ink','size','position','plate']) = '{}'::jsonb
    )
  );

commit;
