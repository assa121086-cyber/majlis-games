-- ألعاب المجلس الجماعية — جداول الحساب الاختياري والمزامنة السحابية
-- يُنفَّذ مرة واحدة في Supabase Dashboard → SQL Editor (مشروع التوقعات نفسه).
-- لا يمسّ جداول التوقعات. اللعب كضيف لا يحتاج هذه الجداول إطلاقًا.
-- بعد التنفيذ: Authentication → URL Configuration أضف
--   Site URL: https://majlis-games-seven.vercel.app
--   Redirect URLs: https://majlis-games-seven.vercel.app/**
-- ولتفعيل Google: Authentication → Providers → Google (Client ID/Secret من Google Cloud).

-- 1) الملف الشخصي
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nickname text,
  emoji text,
  avatar_url text,
  total_wins integer not null default 0,
  total_points integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2) سجل الجولات الملعوبة (منع تكرار الأسئلة عبر الأجهزة)
-- client_key = معرّف الجولة المحلي الثابت، وهو مفتاح الدمج دون تكرار.
create table if not exists public.played_rounds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  client_key text not null,
  room_code text,
  game_mode text,
  categories jsonb not null default '[]'::jsonb,
  category_ids jsonb not null default '[]'::jsonb,
  question_ids jsonb not null default '[]'::jsonb,
  winner_name text,
  scores_summary text,
  played_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, client_key)
);
create index if not exists played_rounds_user_played_idx
  on public.played_rounds (user_id, played_at desc);

-- 3) حزم الأسئلة الخاصة
create table if not exists public.custom_packs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  client_key text not null,
  name text not null,
  questions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, client_key)
);
create index if not exists custom_packs_user_idx
  on public.custom_packs (user_id);

-- تفعيل RLS: كل مستخدم يرى ويعدّل بياناته فقط، ولا وصول للزوار (anon)
alter table public.profiles enable row level security;
alter table public.played_rounds enable row level security;
alter table public.custom_packs enable row level security;

revoke all on public.profiles from anon;
revoke all on public.played_rounds from anon;
revoke all on public.custom_packs from anon;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.played_rounds to authenticated;
grant select, insert, update, delete on public.custom_packs to authenticated;

drop policy if exists "profiles: own row" on public.profiles;
create policy "profiles: own row" on public.profiles
  for all to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "played_rounds: own rows" on public.played_rounds;
create policy "played_rounds: own rows" on public.played_rounds
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "custom_packs: own rows" on public.custom_packs;
create policy "custom_packs: own rows" on public.custom_packs
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
