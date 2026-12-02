-- S4.2: consent-based presence and mutually approved contacts.
create table private.zeon_friendships (
 a uuid not null references auth.users(id) on delete cascade,
 b uuid not null references auth.users(id) on delete cascade,
 requester uuid not null,
 accepted boolean not null default false,
 created_at timestamptz not null default now(),
 primary key(a,b), check(a<b), check(requester in (a,b))
);
create index zeon_friendships_b on private.zeon_friendships(b);
create table private.zeon_presence_preferences (
 user_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default false
);
create table private.zeon_presence_devices (
 user_id uuid not null references auth.users(id) on delete cascade,
 device_id uuid not null,
 expires_at timestamptz not null,
 primary key(user_id,device_id)
);
create index zeon_presence_expiration on private.zeon_presence_devices(expires_at);
alter table private.zeon_friendships enable row level security;
alter table private.zeon_presence_preferences enable row level security;
alter table private.zeon_presence_devices enable row level security;
revoke all on private.zeon_friendships, private.zeon_presence_preferences, private.zeon_presence_devices from public,anon,authenticated;
create function private.zeon_social_internal(action text, payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); peer uuid; dev uuid; lo uuid; hi uuid; share_enabled boolean:=false; result jsonb; notify_peer boolean:=false;
begin
 if me is null then raise exception 'Entre na conta.'; end if;
 if action not in ('list','request','accept','remove','presence','heartbeat','disconnect') then raise exception 'Ação inválida.'; end if;
 if action in ('presence','heartbeat','disconnect') then
   insert into private.zeon_presence_preferences(user_id) values(me) on conflict do nothing;
   select p.enabled into share_enabled from private.zeon_presence_preferences p where p.user_id=me for update;
   delete from private.zeon_presence_devices where user_id=me and expires_at<=now();
   if action='presence' then
     if jsonb_typeof(payload->'enabled') is distinct from 'boolean' then raise exception 'Preferência inválida.'; end if;
     share_enabled := (payload->>'enabled')::boolean;
     update private.zeon_presence_preferences set enabled=share_enabled where user_id=me;
     if not share_enabled then delete from private.zeon_presence_devices where user_id=me; end if;
   else
     dev:=(payload->>'deviceId')::uuid;
     if dev is null then raise exception 'Dispositivo inválido.'; end if;
     if action='disconnect' then delete from private.zeon_presence_devices where user_id=me and device_id=dev;
     elsif share_enabled then
       if (select count(*) from private.zeon_presence_devices where user_id=me)>=20 and not exists(select 1 from private.zeon_presence_devices where user_id=me and device_id=dev) then raise exception 'Limite de dispositivos.'; end if;
       insert into private.zeon_presence_devices(user_id,device_id,expires_at) values(me,dev,now()+interval '90 seconds')
       on conflict(user_id,device_id) do update set expires_at=excluded.expires_at;
     end if;
   end if;
 elsif action in ('request','accept','remove') then
   if action='request' then
     select p.id into peer from public.consivo_profiles p where p.handle=lower(trim(payload->>'handle')) and p.id<>me;
     if peer is null or not exists(select 1 from public.zeon_dm_threads t where (t.user_a=me and t.user_b=peer) or (t.user_b=me and t.user_a=peer)) then raise exception 'Use o @ de uma conversa privada existente.'; end if;
   else peer:=(payload->>'peerId')::uuid; end if;
   if peer is null or peer=me then raise exception 'Contato inválido.'; end if;
   lo:=least(me,peer); hi:=greatest(me,peer);
   -- Serialize requests touching the same accounts, with consistent lock order.
   perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(lo::text,42));
   perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(hi::text,42));
   if action='request' then
     if (select count(*) from private.zeon_friendships where a=me or b=me)>=100 or (select count(*) from private.zeon_friendships where a=peer or b=peer)>=100 then raise exception 'Limite de contatos.'; end if;
     insert into private.zeon_friendships(a,b,requester) values(lo,hi,me) on conflict do nothing;
     notify_peer:=found;
   elsif action='accept' then
     update private.zeon_friendships set accepted=true where a=lo and b=hi and requester=peer and not accepted;
     notify_peer:=found;
   else
     delete from private.zeon_friendships where a=lo and b=hi;
     notify_peer:=found;
   end if;
   if notify_peer then
     begin
       perform realtime.send(jsonb_build_object('kind','social'),'invalidate','zeon:sync:'||me::text,true);
       perform realtime.send(jsonb_build_object('kind','social'),'invalidate','zeon:sync:'||peer::text,true);
     exception when others then null; end;
   end if;
 end if;
 select coalesce(p.enabled,false) into share_enabled from private.zeon_presence_preferences p where p.user_id=me;
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'handle',p.handle,'name',p.display_name,'state',case when f.accepted then 'friend' when f.requester=me then 'outgoing' else 'incoming' end,'online',f.accepted and exists(select 1 from private.zeon_presence_preferences v join private.zeon_presence_devices d on d.user_id=v.user_id where v.user_id=p.id and v.enabled and d.expires_at>now())) order by p.display_name,p.id),'[]'::jsonb)
 into result from private.zeon_friendships f join public.consivo_profiles p on p.id=case when f.a=me then f.b else f.a end where f.a=me or f.b=me;
 return jsonb_build_object('enabled',coalesce(share_enabled,false),'contacts',result);
end; $$;
-- qualify local variable vs table field in UPDATE
create function public.zeon_social(action text, payload jsonb default '{}'::jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select private.zeon_social_internal(action,payload); $$;
revoke all on function private.zeon_social_internal(text,jsonb), public.zeon_social(text,jsonb) from public,anon,authenticated;
grant execute on function private.zeon_social_internal(text,jsonb), public.zeon_social(text,jsonb) to authenticated;
