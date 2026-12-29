-- Who watched, liked and commented on a lesson. One view for each person.
create table if not exists app_private.tutorial_resource_views (
 resource_id uuid not null references public.tutorial_resources(id) on delete cascade,
 user_id uuid not null references public.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 primary key(resource_id,user_id)
);
create table if not exists app_private.tutorial_resource_likes (
 resource_id uuid not null references public.tutorial_resources(id) on delete cascade,
 user_id uuid not null references public.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 primary key(resource_id,user_id)
);
create table if not exists app_private.tutorial_resource_comments (
 id uuid primary key default gen_random_uuid(),
 resource_id uuid not null references public.tutorial_resources(id) on delete cascade,
 user_id uuid not null references public.users(id) on delete cascade,
 request_id uuid not null,
 body text not null check(char_length(btrim(body)) between 1 and 500),
 created_at timestamptz not null default now(),
 deleted_at timestamptz,
 unique(resource_id,user_id,request_id)
);
create index if not exists tutorial_resource_comments_recent on app_private.tutorial_resource_comments(resource_id,created_at desc,id) where deleted_at is null;
revoke all on app_private.tutorial_resource_views,app_private.tutorial_resource_likes,app_private.tutorial_resource_comments from public;
