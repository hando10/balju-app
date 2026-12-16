-- =========================================================
-- 발주 관리 앱 서버 설정 (Supabase → SQL Editor에 붙여넣고 Run)
-- 여러 번 실행해도 괜찮아요.
-- =========================================================

-- 1) 상호(번호 + 상호) 표
create table if not exists public.companies (
  id          text primary key,
  no          integer,
  name        text not null,
  created_ms  bigint not null,               -- 처음 발주를 넣은 시각
  updated_ms  bigint,
  created_by  uuid default auth.uid(),       -- 만든 직원
  inserted_at timestamptz not null default now()
);

-- 2) 발주 내역 표
create table if not exists public.order_rows (
  id          text primary key,
  company_id  text not null references public.companies(id) on delete cascade,
  date        text not null,                 -- 일자 (YYYY-MM-DD)
  orderer     text,                          -- 발주자
  supplier    text,                          -- 출고처
  item        text,                          -- 품목
  color       text,                          -- 색상
  qty         integer,                       -- 수량
  unit        text,                          -- 단위 (야드/절)
  memo        text default '',               -- 비고
  time        text,                          -- (예전 데이터용) 발주 시각
  created_ms  bigint,                        -- 발주 버튼을 누른 시각
  edit_of     text,                          -- 수정본이면 원래 줄의 id
  replaced_by text,                          -- 수정됐으면 새 줄의 id
  status      text,                          -- null / 'edited'(수정 전) / 'deleted'(삭제)
  changed_ms  bigint,                        -- 수정·삭제한 시각
  created_by  uuid default auth.uid(),       -- 입력한 직원
  inserted_at timestamptz not null default now()
);
create index if not exists order_rows_company_idx on public.order_rows(company_id);
create index if not exists order_rows_date_idx on public.order_rows(date);

-- 3) 보안 규칙: 로그인한 직원만 읽고 쓸 수 있어요. 로그인 안 한 사람은 아무것도 못 봐요.
alter table public.companies  enable row level security;
alter table public.order_rows enable row level security;

drop policy if exists "직원만 상호 사용" on public.companies;
create policy "직원만 상호 사용" on public.companies
  for all to authenticated using (true) with check (true);

drop policy if exists "직원만 발주 사용" on public.order_rows;
create policy "직원만 발주 사용" on public.order_rows
  for all to authenticated using (true) with check (true);

revoke all on public.companies, public.order_rows from anon;
grant select, insert, update, delete on public.companies, public.order_rows to authenticated;

-- 4) (추가) 출고처 칸
alter table public.order_rows add column if not exists supplier text;
