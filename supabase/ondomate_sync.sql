-- 온도 메이트 OndoMate v1.1.0 — 기기 간 자동 동기화 표 + RPC
-- Supabase 대시보드 → SQL Editor 에 통째로 붙여 넣고 Run. 여러 번 실행해도 안전하다.
--
-- 공부메이트(studymate_sync / studymate_pull / studymate_push)와 같은 보안 모델:
--   · 표는 RLS 를 켜고 정책을 만들지 않는다 → anon(공개 키)은 표를 직접 읽고 쓸 수 없다(401).
--   · 코드가 정확히 일치하는 줄만 다루는 security definer RPC 로만 접근한다.
--   · 동기화 코드는 12자 랜덤 코드(sm 처럼 om-xxxx-xxxx-xxxx)로 기기마다 직접 만든다.

create table if not exists public.ondomate_sync (
  sync_code  text primary key,
  data       jsonb not null,
  updated_at bigint not null,
  created_at timestamptz not null default now()
);

alter table public.ondomate_sync enable row level security;
revoke all on table public.ondomate_sync from anon, authenticated;

-- 내려받기: 코드에 맞는 자료 한 벌(없으면 null)
create or replace function public.ondomate_pull(p_code text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select data
    from public.ondomate_sync
   where sync_code = lower(btrim(coalesce(p_code, '')))
     and length(lower(btrim(coalesce(p_code, '')))) >= 4
   limit 1;
$$;

-- 올리기: 코드 줄에 자료를 넣거나 덮어쓴다. 저장된 updated_at 을 돌려준다.
create or replace function public.ondomate_push(p_code text, p_data jsonb, p_updated_at bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := lower(btrim(coalesce(p_code, '')));
  v_at   bigint := coalesce(p_updated_at, 0);
begin
  if length(v_code) < 4 then
    raise exception '동기화 코드가 너무 짧아요';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception '자료 형식이 올바르지 않아요';
  end if;
  insert into public.ondomate_sync (sync_code, data, updated_at)
  values (v_code, p_data, v_at)
  on conflict (sync_code) do update
    set data = excluded.data,
        updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true, 'updated_at', v_at);
end;
$$;

-- 연결 확인용: 코드 줄이 있는지와 마지막 시각만 (자료는 싣지 않는다)
create or replace function public.ondomate_meta(p_code text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object('exists', true, 'updated_at', updated_at)
    from public.ondomate_sync
   where sync_code = lower(btrim(coalesce(p_code, '')))
     and length(lower(btrim(coalesce(p_code, '')))) >= 4
   limit 1;
$$;

revoke all on function public.ondomate_pull(text) from public;
revoke all on function public.ondomate_push(text, jsonb, bigint) from public;
revoke all on function public.ondomate_meta(text) from public;

grant execute on function public.ondomate_pull(text) to anon;
grant execute on function public.ondomate_push(text, jsonb, bigint) to anon;
grant execute on function public.ondomate_meta(text) to anon;
