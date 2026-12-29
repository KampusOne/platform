-- Release 0.3.62 added these objects to production before they reached this repository.
-- Every statement is safe to repeat, so this file changes nothing on production.
begin;

-- One newsletter edition can reach several schools. A retry returns the first result.
create table if not exists app_private.newsletter_batches (
  actor_id uuid not null references public.users(id),
  request_id uuid not null,
  publisher_id uuid not null references public.users(id),
  payload_hash text not null,
  published_ids uuid[] not null,
  created_at timestamptz not null default now(),
  primary key (actor_id, request_id)
);
create or replace function app_private.publish_newsletter(actor uuid, publisher uuid, scope_id uuid, req uuid, digest text, items jsonb)
returns uuid[] language plpgsql set search_path to 'pg_catalog', 'public', 'app_private' as $function$
declare
  old_batch app_private.newsletter_batches%rowtype;
  entry jsonb;
  campus uuid;
  source_id_here uuid;
  posted uuid;
  result_ids uuid[] := '{}';
begin
  perform pg_advisory_xact_lock(hashtextextended(actor::text || req::text,0));
  select * into old_batch from app_private.newsletter_batches where actor_id=actor and request_id=req;
  if found then
    if old_batch.payload_hash<>digest or old_batch.publisher_id<>publisher then return null; end if;
    return old_batch.published_ids;
  end if;
  if jsonb_array_length(items) not between 1 and 20 then raise exception 'Invalid batch'; end if;
  for entry in select value from jsonb_array_elements(items) loop
    for campus in select distinct value::uuid from jsonb_array_elements_text(entry->'campuses') loop
      if (scope_id is not null and campus<>scope_id) or not exists (
        select 1 from app_private.managed_publishers m
        join public.users u on u.id=m.user_id and u.status='ACTIVE' and u.deleted_at is null
        join public.profiles p on p.user_id=u.id and p.deleted_at is null
        join public.universities i on i.id=campus and i.deleted_at is null
        where m.user_id=publisher and m.active and (m.all_universities or m.institution_id=campus)
      ) then raise exception 'Invalid newsletter scope'; end if;
      insert into public.content_sources(university_id,name,owner_user_id)
        values(campus,'student:'||publisher::text,publisher)
        on conflict(university_id,name) do update set owner_user_id=excluded.owner_user_id
        returning id into source_id_here;
      insert into public.feed_posts(university_id,source_id,author_user_id,category,title,summary,body,audience,status,published_at)
        values(campus,source_id_here,publisher,'UPDATE',left(entry->>'title',180),left(entry->>'body',500),
          entry->>'body','{"studentPost":true,"newsletter":true,"visibility":"CAMPUS"}','PUBLISHED',now())
        returning id into posted;
      result_ids:=array_append(result_ids,posted);
      insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,request_id,outcome,metadata)
        values(actor,campus,'newsletter.publish','feed_post',posted::text,req::text,'succeeded',jsonb_build_object('publisher',publisher));
    end loop;
  end loop;
  insert into app_private.newsletter_batches(actor_id,request_id,publisher_id,payload_hash,published_ids)
    values(actor,req,publisher,digest,result_ids);
  return result_ids;
end $function$;
alter table app_private.newsletter_batches enable row level security;
revoke all on app_private.newsletter_batches from public;
revoke all on function app_private.publish_newsletter(uuid, uuid, uuid, uuid, text, jsonb) from public;
commit;
