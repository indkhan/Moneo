do $$
declare actor uuid:=gen_random_uuid(); other_actor uuid:=gen_random_uuid(); w uuid; account uuid:=gen_random_uuid();
  ids uuid[]:=array[gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid()];
  monthly_evidence jsonb; quarterly_evidence jsonb; first_series public.recurring_series%rowtype; second_series public.recurring_series%rowtype;
  imp_id uuid:=gen_random_uuid(); job_id uuid:=gen_random_uuid(); conv_id uuid:=gen_random_uuid(); req_id uuid:=gen_random_uuid();
begin
  insert into auth.users(id,email) values(actor,'dismiss-overlap-'||actor||'@example.invalid'),(other_actor,'dismiss-other-'||other_actor||'@example.invalid');
  select id into strict w from public.workspaces where owner_id=actor;
  insert into public.accounts(id,workspace_id,name,currency_code) values(account,w,'Checking','EUR');
  insert into public.transactions(id,workspace_id,account_id,posted_on,description,amount_minor,currency_code,status,kind) values
    (ids[1],w,account,'2026-01-10','Netto Marken-Discount',-1635,'EUR','posted','ordinary'),
    (ids[2],w,account,'2026-02-10','Netto Marken-Discount',-1635,'EUR','posted','ordinary'),
    (ids[3],w,account,'2026-03-10','Netto Marken-Discount',-1635,'EUR','posted','ordinary'),
    (ids[4],w,account,'2026-04-10','Netto Marken-Discount',-1635,'EUR','posted','ordinary'),
    (ids[5],w,account,'2026-07-10','Netto Marken-Discount',-1635,'EUR','posted','ordinary');
  select jsonb_agg(public.recurring_evidence_snapshot(t)||jsonb_build_object('version',t.version) order by t.posted_on,t.id) into monthly_evidence
    from public.transactions t where id in (ids[1],ids[2],ids[3]);
  select jsonb_agg(public.recurring_evidence_snapshot(t)||jsonb_build_object('version',t.version) order by t.posted_on,t.id) into quarterly_evidence
    from public.transactions t where id in (ids[1],ids[4],ids[5]);

  perform set_config('request.jwt.claim.sub',actor::text,true);
  execute 'set local role authenticated';
  first_series:=public.review_recurring_series('dismissed',account,'Netto Marken-Discount','monthly','EUR',monthly_evidence,ids[1]);
  second_series:=public.review_recurring_series('dismissed',account,'Netto Marken-Discount','quarterly','EUR',quarterly_evidence,ids[1]);
  if first_series.id=second_series.id or second_series.cadence<>'quarterly' or second_series.status<>'dismissed' then
    raise exception 'Cross-cadence dismissal did not record separate dismissed series';
  end if;
  begin
    perform public.review_recurring_series('confirmed',account,'Netto Marken-Discount','quarterly','EUR',quarterly_evidence,ids[1]);
    raise exception 'Cross-cadence confirmation unexpectedly succeeded';
  exception when sqlstate '22023' then null; end;
  execute 'reset role';

  insert into public.imports(id,workspace_id,filename,storage_path,file_hash,status,error) values(imp_id,w,'broken.csv','imports/broken.csv','hash-1','failed','Bad CSV');
  insert into public.background_jobs(id,workspace_id,kind,status,stage,error) values(job_id,w,'financial_review','failed','failed','Timeout');
  insert into public.conversations(id,workspace_id,title) values(conv_id,w,'Test chat');
  insert into public.chat_requests(id,workspace_id,conversation_id,message,status,error) values(req_id,w,conv_id,'Hi','failed','Error');

  perform set_config('request.jwt.claim.sub',other_actor::text,true);
  execute 'set local role authenticated';
  if public.dismiss_attention_item('import',imp_id) then raise exception 'Foreign actor dismissed import'; end if;
  execute 'reset role';

  perform set_config('request.jwt.claim.sub',actor::text,true);
  execute 'set local role authenticated';
  if not public.dismiss_attention_item('import',imp_id) then raise exception 'Import dismissal failed'; end if;
  if not public.dismiss_attention_item('analysis',job_id) then raise exception 'Review dismissal failed'; end if;
  if not public.dismiss_attention_item('chat',req_id) then raise exception 'Chat dismissal failed'; end if;
  execute 'reset role';

  if exists(select 1 from public.imports where id=imp_id and attention_dismissed_at is null)
    or exists(select 1 from public.background_jobs where id=job_id and attention_dismissed_at is null)
    or exists(select 1 from public.chat_requests where id=req_id and attention_dismissed_at is null) then
    raise exception 'Attention dismissals were not saved';
  end if;
end;
$$;
