-- Database tables and functions for the Queens game leaderboard and replay links.
-- Paste the whole file into the Supabase SQL editor and run it.
-- It is safe to run more than once.
--
-- Only the server functions in main-site/api use these, with the service role
-- key. Row level security is on with no policies, and the public roles have no
-- rights at all, so a browser cannot read or change anything directly.

begin;

-- One row for every level the server started. A level solved from one of
-- these is timed against the server's clock. Old rows are tidied away.
create table if not exists public.uwuqueens_games (
  id uuid primary key default gen_random_uuid(),
  client_key text not null,
  seed text not null,
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard')),
  level integer not null check (level between 1 and 99999),
  created_at timestamptz not null default now()
);

-- Used when old started levels are tidied away.
create index if not exists uwuqueens_games_by_age
  on public.uwuqueens_games (created_at);

-- One row for every finished level, checked by the server. The id is made by
-- the browser, so sending the same level twice records it once. Rows are never
-- tidied away, because each level in a chain depends on the one before.
create table if not exists public.uwuqueens_plays (
  id uuid primary key,
  client_key text not null,
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard')),
  level integer not null check (level between 1 and 99999),
  seed text not null,
  -- The started level it came from. Empty for a level dealt offline. Not a
  -- foreign key, because old rows in uwuqueens_games are deleted.
  game_id uuid unique,
  -- True when the server's clock covered the whole level.
  is_timed boolean not null,
  score integer not null,
  hints_used integer not null,
  duration_milliseconds integer not null,
  actions jsonb not null check (jsonb_array_length(actions) <= 3000 and octet_length(actions::text) <= 524288),
  -- True for level 1, and for a level whose previous level is also in order.
  in_order boolean not null,
  started_at timestamptz,
  finished_at timestamptz not null default now(),
  -- Filled in when the player puts this level on the leaderboard.
  name text,
  named_at timestamptz,
  -- Each browser finishes each level once.
  unique (client_key, difficulty, level)
);

-- Names are compared without caring about capital letters.
create index if not exists uwuqueens_plays_by_name
  on public.uwuqueens_plays (lower(name)) where name is not null;

-- Shared replays behind short links. The same replay is stored only once.
create table if not exists public.uwuqueens_replays (
  id text primary key check (id ~ '^[A-Za-z0-9]{8}$'),
  content_hash text not null unique,
  replay jsonb not null check (octet_length(replay::text) <= 524288),
  created_at timestamptz not null default now()
);

-- Counts recent requests, so one visitor cannot flood the server.
create table if not exists public.uwuqueens_rate_limits (
  bucket text primary key,
  window_start timestamptz not null,
  hits integer not null
);

alter table public.uwuqueens_games enable row level security;
alter table public.uwuqueens_plays enable row level security;
alter table public.uwuqueens_replays enable row level security;
alter table public.uwuqueens_rate_limits enable row level security;

-- The "best" board: each name's single best score. When a name has the same
-- top score twice, the earlier one counts.
create or replace view public.uwuqueens_leaderboard_best
with (security_invoker = true) as
select distinct on (lower(name))
  lower(name) as name_key,
  name,
  score,
  difficulty,
  level,
  finished_at as reached_at
from public.uwuqueens_plays
where name is not null
order by lower(name), score desc, finished_at asc;

-- The "total" board: a name's scores added up. Each level counts once, with its
-- best score, so playing it again in another browser adds nothing. The spelling
-- shown is the one used most recently.
create or replace view public.uwuqueens_leaderboard_total
with (security_invoker = true) as
select
  name_key,
  (array_agg(name order by named_at desc))[1] as name,
  sum(score)::bigint as total,
  count(*)::integer as levels,
  max(named_at) as reached_at
from (
  select distinct on (lower(name), difficulty, level)
    lower(name) as name_key,
    name,
    score,
    named_at
  from public.uwuqueens_plays
  where name is not null
  order by lower(name), difficulty, level, score desc, named_at asc
) as best_tries
group by name_key;

-- The "level" board: the highest level each name has reached in each
-- difficulty by playing the levels in order.
create or replace view public.uwuqueens_leaderboard_level
with (security_invoker = true) as
select distinct on (difficulty, lower(name))
  difficulty,
  lower(name) as name_key,
  name,
  level,
  finished_at as reached_at
from public.uwuqueens_plays
where name is not null and in_order
order by difficulty, lower(name), level desc, finished_at asc;

-- Counts one request in a bucket. True while the bucket is within its limit.
-- One statement, so two requests at once cannot both read the old count.
create or replace function public.uwuqueens_hit_rate_limit(
  bucket_name text,
  window_seconds integer,
  most_hits integer
)
returns boolean
language sql
volatile
set search_path = ''
as $$
  insert into public.uwuqueens_rate_limits as limits (bucket, window_start, hits)
  values (bucket_name, now(), 1)
  on conflict (bucket) do update set
    window_start = case
      when limits.window_start <= now() - make_interval(secs => window_seconds) then now()
      else limits.window_start
    end,
    hits = case
      when limits.window_start <= now() - make_interval(secs => window_seconds) then 1
      else limits.hits + 1
    end
  returning hits <= most_hits;
$$;

-- Records a level the server has checked. Asking again with the same play id
-- gives back the saved result, in case the first answer was lost on the way.
-- Statuses: ok, not_yours, level_done.
create or replace function public.uwuqueens_record_play(
  given_play_id uuid,
  given_client_key text,
  given_difficulty text,
  given_level integer,
  given_seed text,
  given_game_id uuid,
  given_is_timed boolean,
  given_score integer,
  given_hints_used integer,
  given_duration_milliseconds integer,
  given_actions jsonb
)
returns table (status text, score integer, duration_milliseconds integer, is_timed boolean)
language plpgsql
volatile
set search_path = ''
as $$
#variable_conflict use_column
declare
  saved_play public.uwuqueens_plays%rowtype;
  follows_on boolean;
  game_started_at timestamptz;
begin
  -- One send per browser at a time, so two sends cannot both miss each other.
  perform pg_advisory_xact_lock(hashtext('uwuqueens_client:' || given_client_key));

  select * into saved_play from public.uwuqueens_plays where id = given_play_id;
  if found then
    if saved_play.client_key <> given_client_key then
      return query select 'not_yours'::text, null::integer, null::integer, null::boolean;
    else
      return query select 'ok'::text, saved_play.score, saved_play.duration_milliseconds, saved_play.is_timed;
    end if;
    return;
  end if;

  if exists (
    select 1 from public.uwuqueens_plays
    where client_key = given_client_key and difficulty = given_difficulty and level = given_level
  ) then
    return query select 'level_done'::text, null::integer, null::integer, null::boolean;
    return;
  end if;

  follows_on := given_level = 1 or exists (
    select 1 from public.uwuqueens_plays
    where client_key = given_client_key and difficulty = given_difficulty
      and level = given_level - 1 and in_order
  );

  if given_is_timed then
    select created_at into game_started_at from public.uwuqueens_games where id = given_game_id;
  end if;

  insert into public.uwuqueens_plays (
    id, client_key, difficulty, level, seed, game_id, is_timed,
    score, hints_used, duration_milliseconds, actions, in_order, started_at
  ) values (
    given_play_id, given_client_key, given_difficulty, given_level, given_seed, given_game_id, given_is_timed,
    given_score, given_hints_used, given_duration_milliseconds, given_actions, follows_on, game_started_at
  );

  return query select 'ok'::text, given_score, given_duration_milliseconds, given_is_timed;
end;
$$;

-- Puts a recorded level on the leaderboard under a name the server has already
-- checked, and reports the name's places. Asking again with the same name
-- reports them again.
-- Statuses: ok, not_found, not_yours, already_submitted, expired, overlap.
create or replace function public.uwuqueens_name_play(
  given_play_id uuid,
  given_client_key text,
  player_name text
)
returns table (
  status text,
  best_score integer,
  best_rank bigint,
  total bigint,
  levels integer,
  total_rank bigint,
  top_level integer,
  top_level_rank bigint
)
language plpgsql
volatile
set search_path = ''
as $$
#variable_conflict use_column
declare
  found_play public.uwuqueens_plays%rowtype;
  refusal text;
begin
  -- "for update" makes a second request wait until this one is done.
  select * into found_play from public.uwuqueens_plays where id = given_play_id for update;

  if not found then
    refusal := 'not_found';
  elsif found_play.client_key <> given_client_key then
    refusal := 'not_yours';
  elsif found_play.name is not null then
    if lower(found_play.name) <> lower(player_name) then
      refusal := 'already_submitted';
    end if;
  elsif found_play.finished_at < now() - interval '24 hours' then
    refusal := 'expired';
  else
    -- One naming per name at a time, so two levels sent together cannot both
    -- miss each other in the overlap check.
    perform pg_advisory_xact_lock(hashtext('uwuqueens_name:' || lower(player_name)));

    -- A person plays one level at a time, so a name cannot rank two timed
    -- levels that were being played at the same moment.
    if found_play.is_timed and exists (
      select 1 from public.uwuqueens_plays as ranked
      where lower(ranked.name) = lower(player_name)
        and ranked.is_timed
        and ranked.started_at < found_play.finished_at
        and ranked.finished_at > found_play.started_at
    ) then
      refusal := 'overlap';
    else
      update public.uwuqueens_plays set name = player_name, named_at = now() where id = given_play_id;
    end if;
  end if;

  if refusal is not null then
    return query select
      refusal, null::integer, null::bigint, null::bigint, null::integer, null::bigint, null::integer, null::bigint;
    return;
  end if;

  -- This name's place on each board, in the same order the boards are listed.
  -- The level columns are empty when the name has no level in order yet.
  return query
  with best_board as (
    select
      name_key,
      score,
      row_number() over (order by score desc, reached_at asc, name_key asc) as place
    from public.uwuqueens_leaderboard_best
  ),
  total_board as (
    select
      name_key,
      total,
      levels,
      row_number() over (order by total desc, levels asc, reached_at asc, name_key asc) as place
    from public.uwuqueens_leaderboard_total
  ),
  level_board as (
    select
      name_key,
      level,
      row_number() over (order by level desc, reached_at asc, name_key asc) as place
    from public.uwuqueens_leaderboard_level
    where difficulty = found_play.difficulty
  )
  select
    'ok'::text,
    best_board.score,
    best_board.place,
    total_board.total,
    total_board.levels,
    total_board.place,
    level_board.level,
    level_board.place
  from best_board
  join total_board on total_board.name_key = best_board.name_key
  left join level_board on level_board.name_key = best_board.name_key
  where best_board.name_key = lower(player_name);
end;
$$;

-- Tidying up: old request counts and old started levels. Finished levels stay.
create or replace function public.uwuqueens_prune()
returns void
language sql
volatile
set search_path = ''
as $$
  delete from public.uwuqueens_rate_limits where window_start < now() - interval '1 day';
  delete from public.uwuqueens_games where created_at < now() - interval '2 days';
$$;

-- Take every right away from the public roles, then give the server's role
-- what it needs.
revoke all on table
  public.uwuqueens_games,
  public.uwuqueens_plays,
  public.uwuqueens_replays,
  public.uwuqueens_rate_limits,
  public.uwuqueens_leaderboard_best,
  public.uwuqueens_leaderboard_total,
  public.uwuqueens_leaderboard_level
from public, anon, authenticated;

grant select, insert, update, delete on table
  public.uwuqueens_games,
  public.uwuqueens_plays,
  public.uwuqueens_replays,
  public.uwuqueens_rate_limits
to service_role;

grant select on table
  public.uwuqueens_leaderboard_best,
  public.uwuqueens_leaderboard_total,
  public.uwuqueens_leaderboard_level
to service_role;

revoke all on function
  public.uwuqueens_hit_rate_limit(text, integer, integer),
  public.uwuqueens_record_play(uuid, text, text, integer, text, uuid, boolean, integer, integer, integer, jsonb),
  public.uwuqueens_name_play(uuid, text, text),
  public.uwuqueens_prune()
from public, anon, authenticated;

grant execute on function
  public.uwuqueens_hit_rate_limit(text, integer, integer),
  public.uwuqueens_record_play(uuid, text, text, integer, text, uuid, boolean, integer, integer, integer, jsonb),
  public.uwuqueens_name_play(uuid, text, text),
  public.uwuqueens_prune()
to service_role;

commit;
