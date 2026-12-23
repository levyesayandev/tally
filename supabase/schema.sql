-- Tally database. Paste this whole file into the Supabase SQL editor and run it once.
-- It is safe to run again: tables are kept, functions are replaced.
--
-- Security model: no table can be read or written directly from the browser.
-- Everything goes through the functions below, and each one checks who is asking.

create schema if not exists app;
revoke all on schema app from public;

-- ───────────────────────── tables ─────────────────────────

-- A person is either a registered user (user_id set) or a placeholder that a friend
-- added by name. Placeholders are merged into a real person when an invite is accepted.
create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  name text not null check (char_length(name) between 1 and 80),
  email text check (char_length(email) <= 200),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  invite_token uuid not null unique default gen_random_uuid(),
  created_by uuid references public.people(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists people_email on public.people (lower(email));

create table if not exists public.friendships (
  person_id uuid not null references public.people(id) on delete cascade,
  friend_id uuid not null references public.people(id) on delete cascade,
  primary key (person_id, friend_id),
  check (person_id <> friend_id)
);
create index if not exists friendships_friend on public.friendships (friend_id);

create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  type text not null default 'other' check (type in ('home', 'trip', 'couple', 'other')),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  simplify boolean not null default true,
  notes text not null default '' check (char_length(notes) <= 5000),
  invite_token uuid not null unique default gen_random_uuid(),
  created_by uuid references public.people(id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  joined_at timestamptz not null default clock_timestamp(),
  primary key (group_id, person_id)
);
create index if not exists group_members_person on public.group_members (person_id);

-- Amounts are whole minor units (cents). A settle-up payment is an expense with
-- is_payment = true: the sender "paid" it and the receiver "owes" it.
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  group_id uuid references public.groups(id) on delete cascade,
  description text not null check (char_length(description) between 1 and 200),
  amount bigint not null check (amount between 1 and 10000000000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  category text not null default 'general',
  date date not null default current_date,
  notes text not null default '' check (char_length(notes) <= 5000),
  is_payment boolean not null default false,
  split_type text not null default 'equal'
    check (split_type in ('equal', 'exact', 'percent', 'shares', 'adjust', 'items')),
  split jsonb,
  original_amount bigint,
  original_currency text,
  created_by uuid references public.people(id) on delete set null,
  updated_by uuid references public.people(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists expenses_group on public.expenses (group_id);

create table if not exists public.expense_parties (
  expense_id uuid not null references public.expenses(id) on delete cascade,
  person_id uuid not null references public.people(id),
  paid bigint not null default 0 check (paid >= 0),
  owed bigint not null default 0 check (owed >= 0),
  primary key (expense_id, person_id)
);
create index if not exists expense_parties_person on public.expense_parties (person_id);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses(id) on delete cascade,
  person_id uuid not null references public.people(id),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists comments_expense on public.comments (expense_id);

create table if not exists public.activity (
  id bigint generated always as identity primary key,
  actor_id uuid references public.people(id) on delete set null,
  kind text not null,
  group_id uuid references public.groups(id) on delete cascade,
  expense_id uuid references public.expenses(id) on delete cascade,
  data jsonb not null default '{}',
  audience uuid[] not null,
  created_at timestamptz not null default now()
);
create index if not exists activity_audience on public.activity using gin (audience);

-- Row level security on with no policies, and no table privileges: closed to the API.
do $$
declare t text;
begin
  foreach t in array array['people','friendships','groups','group_members','expenses','expense_parties','comments','activity'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ───────────────────────── private helpers ─────────────────────────

create or replace function app.ensure_person(p_user uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare pid uuid;
begin
  select id into pid from public.people where user_id = p_user;
  if pid is null then
    insert into public.people (user_id, name, email)
    select u.id,
           left(coalesce(nullif(trim(u.raw_user_meta_data->>'name'), ''), nullif(split_part(u.email, '@', 1), ''), 'Someone'), 80),
           lower(u.email)
    from auth.users u where u.id = p_user
    on conflict (user_id) do nothing;
    select id into pid from public.people where user_id = p_user;
  end if;
  return pid;
end $$;

create or replace function app.on_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.ensure_person(new.id);
  return new;
end $$;

drop trigger if exists tally_on_signup on auth.users;
create trigger tally_on_signup after insert on auth.users
  for each row execute function app.on_signup();

create or replace function app.me() returns uuid
language plpgsql security definer set search_path = '' as $$
declare pid uuid;
begin
  if auth.uid() is not null then pid := app.ensure_person(auth.uid()); end if;
  if pid is null then raise exception 'Please sign in again.'; end if;
  return pid;
end $$;

create or replace function app.in_group(p_group uuid, p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members m join public.groups g on g.id = m.group_id
    where m.group_id = p_group and m.person_id = p_person and g.deleted_at is null)
$$;

create or replace function app.need_group(p_group uuid, p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.in_group(p_group, p_person), false) then
    raise exception 'You are not a member of this group.';
  end if;
end $$;

create or replace function app.can_see_expense(p_expense uuid, p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.expenses e where e.id = p_expense and case
      when e.group_id is not null then app.in_group(e.group_id, p_person)
      else exists (select 1 from public.expense_parties x where x.expense_id = e.id and x.person_id = p_person) end)
$$;

create or replace function app.need_expense(p_expense uuid, p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_see_expense(p_expense, p_person), false) then
    raise exception 'You do not have access to this expense.';
  end if;
end $$;

-- People I may share expenses with: myself, my friends, and members of my groups.
create or replace function app.knows(p_me uuid, p_other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_me = p_other
    or exists (select 1 from public.friendships f where f.person_id = p_me and f.friend_id = p_other)
    or exists (select 1 from public.group_members a
               join public.group_members b on b.group_id = a.group_id
               join public.groups g on g.id = a.group_id and g.deleted_at is null
               where a.person_id = p_me and b.person_id = p_other)
$$;

create or replace function app.befriend(a uuid, b uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.friendships (person_id, friend_id)
  select x, y from (values (a, b), (b, a)) v(x, y) where a <> b
  on conflict do nothing
$$;

create or replace function app.name_of(p uuid) returns text
language sql stable security definer set search_path = '' as $$
  select name from public.people where id = p
$$;

create or replace function app.log(p_actor uuid, p_kind text, p_group uuid, p_expense uuid, p_data jsonb, p_extra uuid[] default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.activity (actor_id, kind, group_id, expense_id, data, audience)
  select p_actor, p_kind, p_group, p_expense, p_data, coalesce(array_agg(distinct x), '{}')
  from (
    select p_actor as x
    union select person_id from public.group_members where group_id = p_group
    union select person_id from public.expense_parties where expense_id = p_expense
    union select unnest(p_extra)
  ) s where x is not null
$$;

create or replace function app.expense_summary(p_expense uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'description', e.description, 'amount', e.amount, 'currency', e.currency, 'is_payment', e.is_payment,
    'group', (select g.name from public.groups g where g.id = e.group_id),
    'from', case when e.is_payment then (select app.name_of(x.person_id) from public.expense_parties x where x.expense_id = e.id and x.paid > 0 limit 1) end,
    'to', case when e.is_payment then (select app.name_of(x.person_id) from public.expense_parties x where x.expense_id = e.id and x.owed > 0 limit 1) end)
  from public.expenses e where e.id = p_expense
$$;

-- Move everything that belongs to a placeholder over to a real person.
create or replace function app.merge_people(p_from uuid, p_into uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_from = p_into then return; end if;
  -- Where both were on the same expense, the stored split inputs no longer make sense.
  update public.expenses e set split_type = 'exact', split = null
  where exists (select 1 from public.expense_parties a where a.expense_id = e.id and a.person_id = p_from)
    and exists (select 1 from public.expense_parties b where b.expense_id = e.id and b.person_id = p_into);
  insert into public.expense_parties as t (expense_id, person_id, paid, owed)
    select expense_id, p_into, paid, owed from public.expense_parties where person_id = p_from
    on conflict (expense_id, person_id) do update set paid = t.paid + excluded.paid, owed = t.owed + excluded.owed;
  delete from public.expense_parties where person_id = p_from;
  update public.expenses set split = replace(split::text, p_from::text, p_into::text)::jsonb
    where split is not null and strpos(split::text, p_from::text) > 0;
  update public.expenses set created_by = p_into where created_by = p_from;
  update public.expenses set updated_by = p_into where updated_by = p_from;
  insert into public.group_members (group_id, person_id, joined_at)
    select group_id, p_into, joined_at from public.group_members where person_id = p_from on conflict do nothing;
  insert into public.friendships (person_id, friend_id)
    select p_into, friend_id from public.friendships where person_id = p_from and friend_id <> p_into
    union select person_id, p_into from public.friendships where friend_id = p_from and person_id <> p_into
    on conflict do nothing;
  update public.groups set created_by = p_into where created_by = p_from;
  update public.people set created_by = p_into where created_by = p_from and id <> p_into;
  update public.comments set person_id = p_into where person_id = p_from;
  update public.activity set actor_id = p_into where actor_id = p_from;
  update public.activity set audience = array_replace(audience, p_from, p_into) where audience @> array[p_from];
  delete from public.people where id = p_from;
end $$;

-- ───────────────────────── reading ─────────────────────────

create or replace function public.get_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.me();
  v_groups uuid[]; v_expenses uuid[]; v_friends uuid[]; v_activity bigint[]; v_people uuid[];
begin
  select coalesce(array_agg(g.id), '{}') into v_groups from public.groups g
    join public.group_members m on m.group_id = g.id and m.person_id = v_me where g.deleted_at is null;
  select coalesce(array_agg(e.id), '{}') into v_expenses from public.expenses e
    where e.group_id = any(v_groups)
       or (e.group_id is null and exists (select 1 from public.expense_parties x where x.expense_id = e.id and x.person_id = v_me));
  select coalesce(array_agg(f.friend_id), '{}') into v_friends from public.friendships f where f.person_id = v_me;
  select coalesce(array_agg(id), '{}') into v_activity from
    (select id from public.activity where audience @> array[v_me] order by id desc limit 300) a;
  select array_agg(distinct x) into v_people from (
    select v_me as x union select unnest(v_friends)
    union select person_id from public.group_members where group_id = any(v_groups)
    union select person_id from public.expense_parties where expense_id = any(v_expenses)
    union select person_id from public.comments where expense_id = any(v_expenses)
    union select unnest(array[created_by, updated_by]) from public.expenses where id = any(v_expenses)
    union select actor_id from public.activity where id = any(v_activity)) s where x is not null;

  return jsonb_build_object(
    'me', v_me,
    'version', coalesce((select max(x) from unnest(v_activity) x), 0),
    'friends', to_jsonb(v_friends),
    'people', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'email', p.email, 'currency', p.currency,
        'registered', p.user_id is not null,
        'invite_token', case when p.user_id is null then p.invite_token end,
        'invited_by_me', p.created_by = v_me)), '[]')
      from public.people p where p.id = any(v_people)),
    'groups', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'type', g.type, 'currency', g.currency, 'simplify', g.simplify,
        'notes', g.notes, 'invite_token', g.invite_token, 'created_at', g.created_at,
        'members', (select coalesce(jsonb_agg(m.person_id order by m.joined_at, m.person_id), '[]') from public.group_members m where m.group_id = g.id)
      ) order by g.created_at desc), '[]') from public.groups g where g.id = any(v_groups)),
    'expenses', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'group_id', e.group_id, 'description', e.description, 'amount', e.amount, 'currency', e.currency,
        'category', e.category, 'date', e.date, 'notes', e.notes, 'is_payment', e.is_payment,
        'split_type', e.split_type, 'split', e.split,
        'original_amount', e.original_amount, 'original_currency', e.original_currency,
        'created_by', e.created_by, 'updated_by', e.updated_by,
        'created_at', e.created_at, 'updated_at', e.updated_at, 'deleted_at', e.deleted_at,
        'parties', (select jsonb_agg(jsonb_build_object('person', x.person_id, 'paid', x.paid, 'owed', x.owed) order by x.person_id)
                    from public.expense_parties x where x.expense_id = e.id)
      ) order by e.date desc, e.created_at desc), '[]') from public.expenses e where e.id = any(v_expenses)),
    'comments', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'expense_id', c.expense_id, 'person_id', c.person_id, 'body', c.body, 'created_at', c.created_at)
      order by c.created_at), '[]') from public.comments c where c.expense_id = any(v_expenses)),
    'activity', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'actor_id', a.actor_id, 'kind', a.kind, 'group_id', a.group_id, 'expense_id', a.expense_id,
        'data', a.data, 'created_at', a.created_at) order by a.id desc), '[]')
      from public.activity a where a.id = any(v_activity))
  );
end $$;

-- Cheap check the app polls to learn whether anything changed.
create or replace function public.latest_change() returns bigint
language sql security definer set search_path = '' as $$
  select coalesce(max(id), 0) from public.activity where audience @> array[app.me()]
$$;

-- ───────────────────────── profile and friends ─────────────────────────

create or replace function public.update_profile(p_name text, p_currency text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.people set name = trim(p_name), currency = p_currency where id = app.me();
end $$;

create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me();
begin
  -- Shared history stays for everyone else, under the name only.
  update public.people set user_id = null, email = null, created_by = null, invite_token = gen_random_uuid() where id = v_me;
  delete from auth.users where id = auth.uid();
end $$;

create or replace function public.add_friend(p_name text, p_email text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me(); v_email text := nullif(lower(trim(p_email)), ''); v_id uuid; v_new boolean := false;
begin
  if v_email is not null then
    select id into v_id from public.people where lower(email) = v_email and user_id is not null limit 1;
    if v_id = v_me then raise exception 'That is your own email address.'; end if;
    if v_id is null then
      select p.id into v_id from public.people p join public.friendships f on f.friend_id = p.id and f.person_id = v_me
      where lower(p.email) = v_email limit 1;
    end if;
  end if;
  if v_id is null then
    if nullif(trim(p_name), '') is null then raise exception 'Please enter a name.'; end if;
    insert into public.people (name, email, created_by) values (trim(p_name), v_email, v_me) returning id into v_id;
    v_new := true;
  end if;
  if v_new or not exists (select 1 from public.friendships where person_id = v_me and friend_id = v_id) then
    perform app.befriend(v_me, v_id);
    perform app.log(v_me, 'friend_added', null, null, jsonb_build_object('person', app.name_of(v_id)), array[v_id]);
  end if;
  return v_id;
end $$;

create or replace function public.update_friend(p_person uuid, p_name text, p_email text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me();
begin
  if not app.knows(v_me, p_person) then raise exception 'This person is not your friend.'; end if;
  update public.people set name = trim(p_name), email = nullif(lower(trim(p_email)), '')
    where id = p_person and user_id is null;
  if not found then raise exception 'They have their own account, so only they can change these details.'; end if;
end $$;

create or replace function public.remove_friend(p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me();
begin
  delete from public.friendships where (person_id = v_me and friend_id = p_person) or (person_id = p_person and friend_id = v_me);
  perform app.log(v_me, 'friend_removed', null, null, jsonb_build_object('person', app.name_of(p_person)));
end $$;

-- ───────────────────────── groups ─────────────────────────

create or replace function public.save_group(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me(); v_id uuid := (p->>'id')::uuid; v_person uuid;
begin
  if exists (select 1 from public.groups where id = v_id) then
    perform app.need_group(v_id, v_me);
    update public.groups set name = trim(p->>'name'), type = p->>'type', currency = p->>'currency',
      simplify = (p->>'simplify')::boolean, notes = coalesce(p->>'notes', '') where id = v_id;
    perform app.log(v_me, 'group_updated', v_id, null, jsonb_build_object('group', trim(p->>'name')));
  else
    insert into public.groups (id, name, type, currency, simplify, notes, created_by)
    values (v_id, trim(p->>'name'), p->>'type', p->>'currency', coalesce((p->>'simplify')::boolean, true), coalesce(p->>'notes', ''), v_me);
    insert into public.group_members (group_id, person_id) values (v_id, v_me);
    for v_person in select value::uuid from jsonb_array_elements_text(coalesce(p->'members', '[]')) loop
      if not app.knows(v_me, v_person) then raise exception 'You can only add your own friends.'; end if;
      insert into public.group_members (group_id, person_id) values (v_id, v_person) on conflict do nothing;
    end loop;
    perform app.log(v_me, 'group_created', v_id, null, jsonb_build_object('group', trim(p->>'name')));
  end if;
  return v_id;
end $$;

create or replace function public.add_member(p_group uuid, p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me();
begin
  perform app.need_group(p_group, v_me);
  if not app.knows(v_me, p_person) then raise exception 'You can only add your own friends.'; end if;
  insert into public.group_members (group_id, person_id) values (p_group, p_person) on conflict do nothing;
  if found then
    perform app.log(v_me, 'member_added', p_group, null,
      jsonb_build_object('person', app.name_of(p_person), 'group', (select name from public.groups where id = p_group)));
  end if;
end $$;

create or replace function public.remove_member(p_group uuid, p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me();
begin
  perform app.need_group(p_group, v_me);
  perform 1 from public.groups where id = p_group for update;
  if exists (select 1 from public.expenses e join public.expense_parties x on x.expense_id = e.id
             where e.group_id = p_group and e.deleted_at is null and x.person_id = p_person
             group by e.currency having sum(x.paid - x.owed) <> 0) then
    raise exception 'All debts have to be settled before someone can leave the group.';
  end if;
  delete from public.group_members where group_id = p_group and person_id = p_person;
  if not found then return; end if;
  perform app.log(v_me, 'member_removed', p_group, null,
    jsonb_build_object('person', app.name_of(p_person), 'self', v_me = p_person, 'group', (select name from public.groups where id = p_group)),
    array[p_person]);
  if not exists (select 1 from public.group_members m join public.people p on p.id = m.person_id
                 where m.group_id = p_group and p.user_id is not null) then
    update public.groups set deleted_at = now() where id = p_group;
  end if;
end $$;

create or replace function public.delete_group(p_group uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me();
begin
  perform app.need_group(p_group, v_me);
  update public.groups set deleted_at = now() where id = p_group;
  perform app.log(v_me, 'group_deleted', p_group, null, jsonb_build_object('group', (select name from public.groups where id = p_group)));
end $$;

create or replace function public.restore_group(p_group uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me();
begin
  if not exists (select 1 from public.group_members where group_id = p_group and person_id = v_me) then
    raise exception 'You are not a member of this group.';
  end if;
  update public.groups set deleted_at = null where id = p_group and deleted_at is not null;
  if found then
    perform app.log(v_me, 'group_restored', p_group, null, jsonb_build_object('group', (select name from public.groups where id = p_group)));
  end if;
end $$;

create or replace function public.reset_group_invite(p_group uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.need_group(p_group, app.me());
  update public.groups set invite_token = gen_random_uuid() where id = p_group;
end $$;

-- ───────────────────────── expenses ─────────────────────────

create or replace function public.save_expense(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.me();
  v_id uuid := (p->>'id')::uuid;
  v_group uuid := (p->>'group_id')::uuid;
  v_amount bigint := (p->>'amount')::bigint;
  v_payment boolean := coalesce((p->>'is_payment')::boolean, false);
  v_old public.expenses; v_exists boolean; v_old_parties jsonb; v_new_parties jsonb;
  v_paid bigint; v_owed bigint; v_count int; v_changes jsonb := '[]'; v_bad text;
begin
  select * into v_old from public.expenses where id = v_id for update;
  v_exists := found;
  if v_exists then
    perform app.need_expense(v_id, v_me);
    if v_old.deleted_at is not null then raise exception 'This expense was deleted. Restore it before editing.'; end if;
    v_payment := v_old.is_payment;
  end if;
  if v_group is not null then perform app.need_group(v_group, v_me); end if;

  select sum((x->>'paid')::bigint), sum((x->>'owed')::bigint), count(*) into v_paid, v_owed, v_count
  from jsonb_array_elements(p->'parties') x;
  if v_count is null or v_count = 0 or v_paid is distinct from v_amount or v_owed is distinct from v_amount then
    raise exception 'The amounts do not add up to the total.';
  end if;
  if v_payment and (v_count <> 2 or (select count(*) from jsonb_array_elements(p->'parties') x where (x->>'paid')::bigint = v_amount) <> 1
                    or exists (select 1 from jsonb_array_elements(p->'parties') x where (x->>'paid')::bigint > 0 and (x->>'owed')::bigint > 0)) then
    raise exception 'A payment goes from one person to one other person.';
  end if;
  if v_group is null and not exists (select 1 from jsonb_array_elements(p->'parties') x where (x->>'person')::uuid = v_me) then
    raise exception 'You have to be part of an expense outside a group.';
  end if;

  -- Everyone must belong here, except people who were already on this same expense.
  select string_agg(coalesce(app.name_of((x->>'person')::uuid), '?'), ', ') into v_bad
  from jsonb_array_elements(p->'parties') x
  where not (case when v_group is not null
      then exists (select 1 from public.group_members m where m.group_id = v_group and m.person_id = (x->>'person')::uuid)
      else app.knows(v_me, (x->>'person')::uuid) end)
    and not (v_exists and v_old.group_id is not distinct from v_group
      and exists (select 1 from public.expense_parties y where y.expense_id = v_id and y.person_id = (x->>'person')::uuid));
  if v_bad is not null then raise exception 'Not everyone on this expense is in the group or your friends list.'; end if;

  if v_exists then
    select jsonb_agg(jsonb_build_array(person_id, paid, owed) order by person_id) into v_old_parties
      from public.expense_parties where expense_id = v_id;
    update public.expenses set
      group_id = v_group, description = trim(p->>'description'), amount = v_amount, currency = p->>'currency',
      category = coalesce(p->>'category', 'general'), date = (p->>'date')::date, notes = coalesce(p->>'notes', ''),
      split_type = coalesce(p->>'split_type', 'equal'), split = nullif(p->'split', 'null'),
      original_amount = (p->>'original_amount')::bigint, original_currency = p->>'original_currency',
      updated_by = v_me, updated_at = now()
    where id = v_id;
  else
    insert into public.expenses (id, group_id, description, amount, currency, category, date, notes, is_payment,
      split_type, split, original_amount, original_currency, created_by, updated_by)
    values (v_id, v_group, trim(p->>'description'), v_amount, p->>'currency', coalesce(p->>'category', 'general'),
      (p->>'date')::date, coalesce(p->>'notes', ''), v_payment, coalesce(p->>'split_type', 'equal'), nullif(p->'split', 'null'),
      (p->>'original_amount')::bigint, p->>'original_currency', v_me, v_me);
  end if;

  delete from public.expense_parties where expense_id = v_id
    and person_id not in (select (x->>'person')::uuid from jsonb_array_elements(p->'parties') x);
  insert into public.expense_parties (expense_id, person_id, paid, owed)
    select v_id, (x->>'person')::uuid, (x->>'paid')::bigint, (x->>'owed')::bigint from jsonb_array_elements(p->'parties') x
    on conflict (expense_id, person_id) do update set paid = excluded.paid, owed = excluded.owed;

  if not v_exists then
    perform app.log(v_me, 'expense_added', v_group, v_id, app.expense_summary(v_id));
  else
    select jsonb_agg(jsonb_build_array(person_id, paid, owed) order by person_id) into v_new_parties
      from public.expense_parties where expense_id = v_id;
    select coalesce(jsonb_agg(c), '[]') into v_changes from (
      select jsonb_build_object('field', 'description', 'from', v_old.description, 'to', e.description) c from public.expenses e where e.id = v_id and e.description <> v_old.description
      union all select jsonb_build_object('field', 'amount', 'from', v_old.amount, 'from_currency', v_old.currency, 'to', e.amount, 'to_currency', e.currency) from public.expenses e where e.id = v_id and (e.amount, e.currency) <> (v_old.amount, v_old.currency)
      union all select jsonb_build_object('field', 'date', 'from', v_old.date, 'to', e.date) from public.expenses e where e.id = v_id and e.date <> v_old.date
      union all select jsonb_build_object('field', 'category', 'from', v_old.category, 'to', e.category) from public.expenses e where e.id = v_id and e.category <> v_old.category
      union all select jsonb_build_object('field', 'group') from public.expenses e where e.id = v_id and e.group_id is distinct from v_old.group_id
      union all select jsonb_build_object('field', 'notes') from public.expenses e where e.id = v_id and e.notes <> v_old.notes
      union all select jsonb_build_object('field', 'split') where v_new_parties <> v_old_parties and v_old.amount = v_amount
    ) s;
    perform app.log(v_me, 'expense_updated', v_group, v_id,
      app.expense_summary(v_id) || jsonb_build_object('changes', v_changes),
      (select array_agg((x->>0)::uuid) from jsonb_array_elements(v_old_parties) x));
  end if;
  return v_id;
end $$;

create or replace function public.delete_expense(p_expense uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me();
begin
  perform app.need_expense(p_expense, v_me);
  update public.expenses set deleted_at = now(), updated_by = v_me, updated_at = now() where id = p_expense and deleted_at is null;
  if found then
    perform app.log(v_me, 'expense_deleted', (select group_id from public.expenses where id = p_expense), p_expense, app.expense_summary(p_expense));
  end if;
end $$;

create or replace function public.restore_expense(p_expense uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me();
begin
  perform app.need_expense(p_expense, v_me);
  update public.expenses set deleted_at = null, updated_by = v_me, updated_at = now() where id = p_expense and deleted_at is not null;
  if found then
    perform app.log(v_me, 'expense_restored', (select group_id from public.expenses where id = p_expense), p_expense, app.expense_summary(p_expense));
  end if;
end $$;

-- Rewrite a group's expenses in one currency. The browser works out the amounts;
-- this checks that they add up and that nothing changed in the meantime.
create or replace function public.convert_group(p_group uuid, p_currency text, p_expenses jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me(); x jsonb; v_id uuid; v_amount bigint;
begin
  perform app.need_group(p_group, v_me);
  for x in select value from jsonb_array_elements(p_expenses) loop
    v_id := (x->>'id')::uuid; v_amount := (x->>'amount')::bigint;
    if (select sum((y->>'paid')::bigint) from jsonb_array_elements(x->'parties') y) is distinct from v_amount
       or (select sum((y->>'owed')::bigint) from jsonb_array_elements(x->'parties') y) is distinct from v_amount then
      raise exception 'The converted amounts do not add up.';
    end if;
    update public.expenses set
      original_amount = coalesce(original_amount, amount), original_currency = coalesce(original_currency, currency),
      amount = v_amount, currency = p_currency,
      split = case when split_type in ('percent', 'shares') then split end,
      split_type = case when split_type in ('adjust', 'items') then 'exact' else split_type end,
      updated_by = v_me, updated_at = now()
    where id = v_id and group_id = p_group and deleted_at is null
      and amount = (x->>'from_amount')::bigint and currency = x->>'from_currency';
    if not found then raise exception 'Something in this group just changed. Please try again.'; end if;
    update public.expense_parties t set paid = (y->>'paid')::bigint, owed = (y->>'owed')::bigint
      from jsonb_array_elements(x->'parties') y where t.expense_id = v_id and t.person_id = (y->>'person')::uuid;
    if (select (sum(paid), sum(owed)) is distinct from (v_amount::numeric, v_amount::numeric) from public.expense_parties where expense_id = v_id) then
      raise exception 'The converted amounts do not add up.';
    end if;
  end loop;
  update public.groups set currency = p_currency where id = p_group;
  perform app.log(v_me, 'group_converted', p_group, null,
    jsonb_build_object('group', (select name from public.groups where id = p_group), 'currency', p_currency));
end $$;

create or replace function public.add_comment(p_expense uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me();
begin
  perform app.need_expense(p_expense, v_me);
  insert into public.comments (expense_id, person_id, body) values (p_expense, v_me, trim(p_body));
  perform app.log(v_me, 'comment_added', (select group_id from public.expenses where id = p_expense), p_expense,
    app.expense_summary(p_expense) || jsonb_build_object('body', left(trim(p_body), 200)));
end $$;

create or replace function public.delete_comment(p_comment uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.comments where id = p_comment and person_id = app.me();
  if not found then raise exception 'You can only delete your own comments.'; end if;
end $$;

-- ───────────────────────── invites ─────────────────────────

-- Works signed out too, so people see who invited them before creating an account.
create or replace function public.preview_invite(p_token uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me uuid; v_person public.people; v_group public.groups;
begin
  if auth.uid() is not null then v_me := app.me(); end if;
  select * into v_person from public.people where invite_token = p_token and user_id is null;
  if found then
    return jsonb_build_object('kind', 'friend', 'name', v_person.name, 'inviter', app.name_of(v_person.created_by),
      'own', coalesce(v_person.created_by = v_me, false));
  end if;
  select * into v_group from public.groups where invite_token = p_token and deleted_at is null;
  if found then
    return jsonb_build_object('kind', 'group', 'group_id', v_group.id, 'name', v_group.name, 'type', v_group.type,
      'inviter', app.name_of(v_group.created_by), 'member', coalesce(app.in_group(v_group.id, v_me), false),
      'placeholders', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name), '[]')
        from public.group_members m join public.people p on p.id = m.person_id
        where m.group_id = v_group.id and p.user_id is null));
  end if;
  return null;
end $$;

create or replace function public.accept_invite(p_token uuid, p_claim uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me(); v_person public.people; v_group public.groups;
begin
  select * into v_person from public.people where invite_token = p_token and user_id is null for update;
  if found then
    if v_person.created_by = v_me then raise exception 'This invite is for your friend. Send them the link.'; end if;
    perform app.merge_people(v_person.id, v_me);
    if v_person.created_by is not null then perform app.befriend(v_me, v_person.created_by); end if;
    perform app.log(v_me, 'friend_joined', null, null, jsonb_build_object('person', app.name_of(v_me)),
      (select array_agg(friend_id) from public.friendships where person_id = v_me));
    return null;
  end if;
  select * into v_group from public.groups where invite_token = p_token and deleted_at is null;
  if not found then raise exception 'This invite link is no longer valid.'; end if;
  if app.in_group(v_group.id, v_me) then raise exception 'You are already in this group.'; end if;
  if p_claim is not null then
    if not exists (select 1 from public.group_members m join public.people p on p.id = m.person_id
                   where m.group_id = v_group.id and p.id = p_claim and p.user_id is null) then
      raise exception 'That person is no longer available to claim.';
    end if;
    perform app.merge_people(p_claim, v_me);
  end if;
  insert into public.group_members (group_id, person_id) values (v_group.id, v_me) on conflict do nothing;
  perform app.log(v_me, 'member_joined', v_group.id, null, jsonb_build_object('group', v_group.name));
  return v_group.id;
end $$;

-- ───────────────────────── who may call what ─────────────────────────

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' or (n.nspname = 'public' and p.proname in (
      'get_state','latest_change','update_profile','delete_account','add_friend','update_friend','remove_friend',
      'save_group','add_member','remove_member','delete_group','restore_group','reset_group_invite',
      'save_expense','delete_expense','restore_expense','convert_group','add_comment','delete_comment',
      'preview_invite','accept_invite'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then
      execute format('grant execute on function %s to authenticated', f.sig);
      if f.proname = 'preview_invite' then execute format('grant execute on function %s to anon', f.sig); end if;
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
