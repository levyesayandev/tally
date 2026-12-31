-- Understanding speech now uses the same AI allowance as reading receipts, so the daily limit goes up.
-- Only this function changes. Its name and its counters stay as they are.
create or replace function public.use_receipt_read() returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.me(); v_used int;
begin
  delete from public.receipt_reads where day < current_date - 7;
  insert into public.receipt_reads as r (person_id) values (v_me)
    on conflict (person_id, day) do update set used = r.used + 1 returning used into v_used;
  if v_used > 60 then raise exception 'You have used voice and receipt scanning a lot today. Try again tomorrow, or type it in.'; end if;
  if (select sum(used) from public.receipt_reads where day = current_date) > 400 then
    raise exception 'Today''s allowance for voice and receipt scanning is used up. Try again tomorrow, or type it in.';
  end if;
end $$;
