-- What search engines and shared links show for a story, and how stories are grouped.
alter table public.website_articles
  add column if not exists seo_title text not null default '' check (char_length(seo_title) <= 70),
  add column if not exists seo_description text not null default '' check (char_length(seo_description) <= 200),
  add column if not exists category text not null default 'Campus life' check (char_length(category) between 2 and 40),
  add column if not exists tags text[] not null default '{}' check (cardinality(tags) <= 10),
  add column if not exists cover_alt text not null default '' check (char_length(cover_alt) <= 200),
  add column if not exists video_url text not null default '' check (char_length(video_url) <= 1500),
  add column if not exists hide_from_search boolean not null default false;
