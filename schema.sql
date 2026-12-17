-- ============================================================
--  Sláinte – Guinness Tracker · Supabase Schema
--  Komplett im Supabase SQL Editor ausführen (mehrfach ausführbar).
-- ============================================================

-- ---------- Gruppen-Code (nur serverseitig lesbar) ----------
create table if not exists public.app_config (
  key   text primary key,
  value text not null
);
alter table public.app_config enable row level security;
-- Absichtlich KEINE Policies: Clients können den Code weder lesen noch ändern.

-- >>> HIER euren Gruppen-Code festlegen <<<
insert into public.app_config (key, value) values ('invite_code', 'SLAINTE-2027')
on conflict (key) do update set value = excluded.value;


-- ---------- Tabellen ----------
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  username   text not null unique check (char_length(trim(username)) between 2 and 24),
  color      text not null default '#caa553' check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.pints (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  drunk_at   timestamptz not null default now(),
  photo_path text,
  caption    text check (caption is null or char_length(caption) <= 280),
  price      numeric(6,2) not null default 6.30 check (price >= 0 and price <= 100),
  created_at timestamptz not null default now()
);
-- für bestehende Installationen
alter table public.pints add column if not exists price numeric(6,2) not null default 6.30 check (price >= 0 and price <= 100);
create index if not exists pints_drunk_at_idx      on public.pints (drunk_at desc);
create index if not exists pints_user_drunk_at_idx on public.pints (user_id, drunk_at desc);
create index if not exists pints_photo_idx         on public.pints (drunk_at desc) where photo_path is not null;

create table if not exists public.cheers (
  pint_id    bigint not null references public.pints (id) on delete cascade,
  user_id    uuid   not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (pint_id, user_id)
);


-- ---------- Hilfsfunktionen ----------
create or replace function public.is_member()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid());
$$;

revoke all on function public.is_member() from public, anon;
grant execute on function public.is_member() to authenticated;

-- Beitreten: prüft den Gruppen-Code und legt das Profil an
create or replace function public.join_group(p_code text, p_username text, p_color text default '#caa553')
returns public.profiles
language plpgsql security definer set search_path = public
as $$
declare
  v_profile public.profiles;
begin
  if auth.uid() is null then
    raise exception 'Nicht angemeldet';
  end if;
  if not exists (select 1 from public.app_config where key = 'invite_code' and value = trim(p_code)) then
    raise exception 'Falscher Gruppen-Code';
  end if;

  insert into public.profiles (id, username, color)
  values (auth.uid(), trim(p_username), coalesce(p_color, '#caa553'))
  on conflict (id) do update set username = excluded.username, color = excluded.color
  returning * into v_profile;

  return v_profile;
end;
$$;

revoke all on function public.join_group(text, text, text) from public, anon;
grant execute on function public.join_group(text, text, text) to authenticated;


-- ---------- Row Level Security ----------
alter table public.profiles enable row level security;
alter table public.pints    enable row level security;
alter table public.cheers   enable row level security;

drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles for select to authenticated
  using (public.is_member() or id = auth.uid());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "pints_select" on public.pints;
create policy "pints_select" on public.pints for select to authenticated
  using (public.is_member());

drop policy if exists "pints_insert_own" on public.pints;
create policy "pints_insert_own" on public.pints for insert to authenticated
  with check (user_id = auth.uid() and public.is_member() and drunk_at <= now() + interval '5 minutes');

drop policy if exists "pints_update_own" on public.pints;
create policy "pints_update_own" on public.pints for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "pints_delete_own" on public.pints;
create policy "pints_delete_own" on public.pints for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "cheers_select" on public.cheers;
create policy "cheers_select" on public.cheers for select to authenticated
  using (public.is_member());

drop policy if exists "cheers_insert_own" on public.cheers;
create policy "cheers_insert_own" on public.cheers for insert to authenticated
  with check (user_id = auth.uid() and public.is_member());

drop policy if exists "cheers_delete_own" on public.cheers;
create policy "cheers_delete_own" on public.cheers for delete to authenticated
  using (user_id = auth.uid());


-- ---------- Foto-Speicher ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Hochladen nur Mitglieder, nur in den eigenen Ordner <user-id>/...
drop policy if exists "photos_insert_members" on storage.objects;
create policy "photos_insert_members" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_member()
  );

-- (zum Löschen braucht Supabase zusätzlich select auf die eigenen Dateien)
drop policy if exists "photos_select_own" on storage.objects;
create policy "photos_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "photos_delete_own" on storage.objects;
create policy "photos_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);


-- ---------- Pubs, Offline-Sync, Live-Updates ----------
create table if not exists public.pubs (
  id         bigint generated always as identity primary key,
  name       text not null check (char_length(trim(name)) between 2 and 60),
  created_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
create unique index if not exists pubs_name_unique on public.pubs (lower(trim(name)));
alter table public.pubs enable row level security;

drop policy if exists "pubs_select" on public.pubs;
create policy "pubs_select" on public.pubs for select to authenticated
  using (public.is_member());

drop policy if exists "pubs_insert" on public.pubs;
create policy "pubs_insert" on public.pubs for insert to authenticated
  with check (created_by = auth.uid() and public.is_member());

drop policy if exists "pubs_update_own" on public.pubs;
create policy "pubs_update_own" on public.pubs for update to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid());

alter table public.pints add column if not exists pub_id bigint references public.pubs (id) on delete set null;
create index if not exists pints_pub_idx on public.pints (pub_id) where pub_id is not null;

-- vom Gerät vergebene ID: verhindert Doppel-Einträge beim Offline-Sync
alter table public.pints add column if not exists client_id uuid;
create unique index if not exists pints_client_id_unique on public.pints (client_id);

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'pints') then
    alter publication supabase_realtime add table public.pints;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'cheers') then
    alter publication supabase_realtime add table public.cheers;
  end if;
end $$;


-- ---------- Split the G: Bewertung der Fotos (1–5) ----------
create table if not exists public.g_ratings (
  pint_id    bigint not null references public.pints (id) on delete cascade,
  user_id    uuid   not null default auth.uid() references public.profiles (id) on delete cascade,
  score      smallint not null check (score between 1 and 5),
  created_at timestamptz not null default now(),
  primary key (pint_id, user_id)
);
alter table public.g_ratings enable row level security;

drop policy if exists "g_ratings_select" on public.g_ratings;
create policy "g_ratings_select" on public.g_ratings for select to authenticated
  using (public.is_member());

-- eigene Fotos kann man nicht bewerten
drop policy if exists "g_ratings_insert_own" on public.g_ratings;
create policy "g_ratings_insert_own" on public.g_ratings for insert to authenticated
  with check (
    user_id = auth.uid() and public.is_member()
    and exists (select 1 from public.pints p where p.id = pint_id and p.photo_path is not null and p.user_id <> auth.uid())
  );

drop policy if exists "g_ratings_update_own" on public.g_ratings;
create policy "g_ratings_update_own" on public.g_ratings for update to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.pints p where p.id = pint_id and p.user_id <> auth.uid())
  );

drop policy if exists "g_ratings_delete_own" on public.g_ratings;
create policy "g_ratings_delete_own" on public.g_ratings for delete to authenticated
  using (user_id = auth.uid());

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'g_ratings') then
    alter publication supabase_realtime add table public.g_ratings;
  end if;
end $$;


-- ---------- Pub-Standorte ----------
alter table public.pubs add column if not exists lat double precision check (lat between -90 and 90);
alter table public.pubs add column if not exists lng double precision check (lng between -180 and 180);

-- Pubs gehören der Runde: alle Mitglieder dürfen Name/Standort pflegen
drop policy if exists "pubs_update_own" on public.pubs;
drop policy if exists "pubs_update_members" on public.pubs;
create policy "pubs_update_members" on public.pubs for update to authenticated
  using (public.is_member()) with check (public.is_member());


-- ---------- Terminabstimmung ----------
create table if not exists public.meetups (
  id              bigint generated always as identity primary key,
  title           text not null default 'Guinness-Abend' check (char_length(trim(title)) between 1 and 80),
  note            text check (note is null or char_length(note) <= 500),
  pub_id          bigint references public.pubs (id) on delete set null,
  status          text not null default 'open' check (status in ('open', 'fixed', 'cancelled')),
  fixed_option_id bigint,
  created_by      uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at      timestamptz not null default now()
);
create index if not exists meetups_created_idx on public.meetups (created_at desc);

create table if not exists public.meetup_options (
  id         bigint generated always as identity primary key,
  meetup_id  bigint not null references public.meetups (id) on delete cascade,
  starts_at  timestamptz not null,
  created_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (meetup_id, starts_at)
);
create index if not exists meetup_options_meetup_idx on public.meetup_options (meetup_id);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'meetups_fixed_option_fk') then
    alter table public.meetups add constraint meetups_fixed_option_fk
      foreign key (fixed_option_id) references public.meetup_options (id) on delete set null;
  end if;
end $$;

create table if not exists public.meetup_votes (
  option_id  bigint not null references public.meetup_options (id) on delete cascade,
  user_id    uuid   not null default auth.uid() references public.profiles (id) on delete cascade,
  vote       smallint not null check (vote in (0, 1, 2)),  -- 2 = dabei, 1 = vielleicht, 0 = nein
  updated_at timestamptz not null default now(),
  primary key (option_id, user_id)
);

alter table public.meetups        enable row level security;
alter table public.meetup_options enable row level security;
alter table public.meetup_votes   enable row level security;

drop policy if exists "meetups_select" on public.meetups;
create policy "meetups_select" on public.meetups for select to authenticated using (public.is_member());
drop policy if exists "meetups_insert" on public.meetups;
create policy "meetups_insert" on public.meetups for insert to authenticated
  with check (created_by = auth.uid() and public.is_member());
drop policy if exists "meetups_update_own" on public.meetups;
create policy "meetups_update_own" on public.meetups for update to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid());
drop policy if exists "meetups_delete_own" on public.meetups;
create policy "meetups_delete_own" on public.meetups for delete to authenticated using (created_by = auth.uid());

drop policy if exists "meetup_options_select" on public.meetup_options;
create policy "meetup_options_select" on public.meetup_options for select to authenticated using (public.is_member());
drop policy if exists "meetup_options_insert" on public.meetup_options;
create policy "meetup_options_insert" on public.meetup_options for insert to authenticated
  with check (
    created_by = auth.uid() and public.is_member()
    and exists (select 1 from public.meetups m where m.id = meetup_id and m.status = 'open')
  );
drop policy if exists "meetup_options_delete" on public.meetup_options;
create policy "meetup_options_delete" on public.meetup_options for delete to authenticated
  using (
    created_by = auth.uid()
    or exists (select 1 from public.meetups m where m.id = meetup_id and m.created_by = auth.uid())
  );

drop policy if exists "meetup_votes_select" on public.meetup_votes;
create policy "meetup_votes_select" on public.meetup_votes for select to authenticated using (public.is_member());
drop policy if exists "meetup_votes_insert_own" on public.meetup_votes;
create policy "meetup_votes_insert_own" on public.meetup_votes for insert to authenticated
  with check (user_id = auth.uid() and public.is_member());
drop policy if exists "meetup_votes_update_own" on public.meetup_votes;
create policy "meetup_votes_update_own" on public.meetup_votes for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "meetup_votes_delete_own" on public.meetup_votes;
create policy "meetup_votes_delete_own" on public.meetup_votes for delete to authenticated using (user_id = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['meetups', 'meetup_options', 'meetup_votes'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;


-- ---------- Kommentare bei Fotos ----------
create table if not exists public.photo_comments (
  id         bigint generated always as identity primary key,
  pint_id    bigint not null references public.pints (id) on delete cascade,
  user_id    uuid   not null default auth.uid() references public.profiles (id) on delete cascade,
  body       text   not null check (char_length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists photo_comments_pint_idx on public.photo_comments (pint_id, created_at);
alter table public.photo_comments enable row level security;

drop policy if exists "comments_select" on public.photo_comments;
create policy "comments_select" on public.photo_comments for select to authenticated using (public.is_member());

drop policy if exists "comments_insert_own" on public.photo_comments;
create policy "comments_insert_own" on public.photo_comments for insert to authenticated
  with check (
    user_id = auth.uid() and public.is_member()
    and exists (select 1 from public.pints p where p.id = pint_id and p.photo_path is not null)
  );

-- löschen: wer kommentiert hat, oder wem das Foto gehört
drop policy if exists "comments_delete" on public.photo_comments;
create policy "comments_delete" on public.photo_comments for delete to authenticated
  using (
    user_id = auth.uid()
    or exists (select 1 from public.pints p where p.id = pint_id and p.user_id = auth.uid())
  );


create or replace function public.trg_comments_push()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.push_notify(jsonb_build_object('type', 'comment', 'id', new.id));
  return new;
end;
$$;
revoke all on function public.trg_comments_push() from public, anon, authenticated;
drop trigger if exists comments_push on public.photo_comments;
create trigger comments_push after insert on public.photo_comments
  for each row execute function public.trg_comments_push();

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'photo_comments') then
    alter publication supabase_realtime add table public.photo_comments;
  end if;
end $$;


-- ---------- Super-Downvote: einer pro Person und Tag, nicht für eigene Fotos ----------
create table if not exists public.super_downvotes (
  pint_id    bigint not null references public.pints (id) on delete cascade,
  user_id    uuid   not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (pint_id, user_id)
);
create index if not exists super_downvotes_user_idx on public.super_downvotes (user_id, created_at desc);
alter table public.super_downvotes enable row level security;

drop policy if exists "downvotes_select" on public.super_downvotes;
create policy "downvotes_select" on public.super_downvotes for select to authenticated using (public.is_member());

drop policy if exists "downvotes_insert_own" on public.super_downvotes;
create policy "downvotes_insert_own" on public.super_downvotes for insert to authenticated
  with check (
    user_id = auth.uid() and public.is_member()
    and exists (select 1 from public.pints p where p.id = pint_id and p.photo_path is not null and p.user_id <> auth.uid())
    and not exists (
      select 1 from public.super_downvotes s
      where s.user_id = auth.uid()
        and s.created_at >= (date_trunc('day', now() at time zone 'Europe/Vienna') at time zone 'Europe/Vienna')
    )
  );

drop policy if exists "downvotes_delete_own" on public.super_downvotes;
create policy "downvotes_delete_own" on public.super_downvotes for delete to authenticated using (user_id = auth.uid());

create or replace function public.trg_downvotes_push()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.push_notify(jsonb_build_object('type', 'downvote', 'pint_id', new.pint_id, 'user_id', new.user_id));
  return new;
end;
$$;
revoke all on function public.trg_downvotes_push() from public, anon, authenticated;
drop trigger if exists downvotes_push on public.super_downvotes;
create trigger downvotes_push after insert on public.super_downvotes
  for each row execute function public.trg_downvotes_push();

alter table public.profiles alter column notify set default
  '{"meetup_new": true, "meetup_fixed": true, "meetup_reminder": true, "meetup_nag": true, "pub_live": true, "photo": false, "comment": true, "downvote": true}'::jsonb;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'super_downvotes') then
    alter publication supabase_realtime add table public.super_downvotes;
  end if;
end $$;
