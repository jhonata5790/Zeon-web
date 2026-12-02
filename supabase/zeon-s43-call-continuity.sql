-- Zeon S4.3: account-private call reservation, explicit release, bounded offers.
create table private.zeon_call_sessions(
 user_id uuid primary key references auth.users(id) on delete cascade,
 device_id uuid not null,
 channel_id uuid not null references public.channels(id) on delete cascade,
 phase text not null check(phase in ('active','offer')),
 expires_at timestamptz not null
);
alter table private.zeon_call_sessions enable row level security;
revoke all on private.zeon_call_sessions from public,anon,authenticated;
create function private.zeon_call_internal(action text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); dev uuid; cid uuid; r private.zeon_call_sessions%rowtype; g uuid; n text; changed boolean:=false; moment timestamptz:=clock_timestamp();
begin
 if me is null then raise exception 'Entre na conta.'; end if;
 if action is null or action not in ('status','claim','heartbeat','release','offer','cancel','recover') then raise exception 'Ação inválida.'; end if;
 dev:=(payload->>'deviceId')::uuid; if dev is null then raise exception 'Dispositivo inválido.'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text,43));
 select * into r from private.zeon_call_sessions where user_id=me;
 if r.phase='offer' and r.expires_at<=moment then
   delete from private.zeon_call_sessions where user_id=me; r:=null;
 end if;
 if action='claim' then
   cid:=(payload->>'channelId')::uuid;
   if not exists(select 1 from public.channels c join public.group_members m on m.group_id=c.group_id where c.id=cid and c.type='voice' and m.user_id=me and (not c.admin_only or m.role in ('owner','admin'))) then raise exception 'Canal de voz indisponível.'; end if;
   if r.phase='active' and r.device_id<>dev then
     if r.expires_at<=moment then raise exception 'Registro antigo. Confirme o encerramento no painel Continuar.'; end if;
     raise exception 'Já existe uma chamada em outro dispositivo. Disponibilize a transferência na origem.';
   end if;
   if r.phase='active' and r.channel_id<>cid then raise exception 'Encerre a chamada anterior primeiro.'; end if;
   if r.phase='offer' and r.channel_id<>cid then raise exception 'Cancele a transferência anterior no painel Continuar.'; end if;
   insert into private.zeon_call_sessions(user_id,device_id,channel_id,phase,expires_at) values(me,dev,cid,'active',moment+interval '120 seconds')
   on conflict(user_id) do update set device_id=excluded.device_id,channel_id=excluded.channel_id,phase=excluded.phase,expires_at=excluded.expires_at;
   changed:=true;
 elsif action='heartbeat' then
   update private.zeon_call_sessions s set expires_at=moment+interval '120 seconds'
    where s.user_id=me and s.phase='active' and s.device_id=dev
    and exists(select 1 from public.channels c join public.group_members m on m.group_id=c.group_id where c.id=s.channel_id and c.type='voice' and m.user_id=me and (not c.admin_only or m.role in ('owner','admin')));
 elsif action='offer' then
   if r.phase is distinct from 'active' or r.device_id is distinct from dev then raise exception 'A origem não possui uma chamada registrada.'; end if;
   update private.zeon_call_sessions set phase='offer',expires_at=moment+interval '120 seconds' where user_id=me;changed:=true;
 elsif action='release' then
   delete from private.zeon_call_sessions where user_id=me and phase='active' and device_id=dev;changed:=found;
 elsif action='cancel' then
   delete from private.zeon_call_sessions where user_id=me and phase='offer';changed:=found;
 elsif action='recover' then
   delete from private.zeon_call_sessions where user_id=me and phase='active' and expires_at<=moment;changed:=found;
 end if;
 if changed then
   begin perform realtime.send(jsonb_build_object('kind','call'),'invalidate','zeon:sync:'||me::text,true);
   exception when others then null; end;
 end if;
 select * into r from private.zeon_call_sessions where user_id=me;
 if r.user_id is null then return jsonb_build_object('state','idle','own',false); end if;
 select c.group_id,c.name into g,n from public.channels c join public.group_members m on m.group_id=c.group_id where c.id=r.channel_id and c.type='voice' and m.user_id=me and (not c.admin_only or m.role in ('owner','admin'));
 if g is null then return jsonb_build_object('state','unavailable','own',false); end if;
 return jsonb_build_object('state',case when r.phase='active' and r.expires_at<=moment then 'stale' else r.phase end,'own',r.phase='active' and r.device_id=dev,'channelId',r.channel_id,'groupId',g,'name',n);
end; $$;
create function public.zeon_call_continuity(action text,payload jsonb default '{}'::jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select private.zeon_call_internal(action,payload); $$;
revoke all on function private.zeon_call_internal(text,jsonb),public.zeon_call_continuity(text,jsonb) from public,anon,authenticated;
grant execute on function private.zeon_call_internal(text,jsonb),public.zeon_call_continuity(text,jsonb) to authenticated;
