-- Counts receipt photos read per person and day, so that nobody can use up (or run up) the AI allowance.
-- The photos themselves are never stored.

create table if not exists public.receipt_reads (
  person_id uuid not null references public.people(id) on delete cascade,
  day date not null default current_date,
  used int not null default 1,
  primary key (person_id, day)
);
alter table public.receipt_reads enable row level security;
revoke all on public.receipt_reads from public, anon, authenticated;

-- Called by the read-receipt function with the user's own sign-in. Fails when there is none, or no allowance left.
create or replace function public.use_receipt_read() returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me(); v_used int;
begin
  delete from public.receipt_reads where day < current_date - 7;
  insert into public.receipt_reads as r (person_id) values (v_me)
    on conflict (person_id, day) do update set used = r.used + 1 returning used into v_used;
  if v_used > 25 then raise exception 'You have scanned a lot of receipts today. Try again tomorrow, or type the items in.'; end if;
  if (select sum(used) from public.receipt_reads where day = current_date) > 250 then
    raise exception 'Today''s allowance for scanning receipts is used up. Try again tomorrow, or type the items in.';
  end if;
end $$;
revoke all on function public.use_receipt_read() from public, anon, authenticated;
grant execute on function public.use_receipt_read() to authenticated;

notify pgrst, 'reload schema';
