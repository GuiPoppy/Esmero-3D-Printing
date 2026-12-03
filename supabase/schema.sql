-- Esmero 3D Printing — base de dados no Supabase
-- Corre isto UMA vez em: Supabase → SQL Editor → New query → Run.

-- 1) Quem pode entrar na app (troca pelos vossos emails)
create table if not exists public.membros (
  email text primary key
);

insert into public.membros (email) values
  ('o-teu-email@exemplo.com'),
  ('email-da-namorada@exemplo.com')
on conflict do nothing;

-- 2) Todos os dados da app (pedidos, clientes, compras, parâmetros…)
create table if not exists public.esmero_registos (
  id            text primary key,
  tipo          text not null,
  dados         jsonb not null,
  atualizado_em timestamptz not null default now(),
  atualizado_por text
);
create index if not exists esmero_registos_tipo on public.esmero_registos (tipo);

-- 3) Segurança: só utilizadores autenticados cujo email está em "membros"
alter table public.membros enable row level security;
alter table public.esmero_registos enable row level security;

create or replace function public.e_membro() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.membros where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

drop policy if exists "membros leem a lista" on public.membros;
create policy "membros leem a lista" on public.membros
  for select to authenticated using (public.e_membro());

drop policy if exists "membros leem" on public.esmero_registos;
drop policy if exists "membros inserem" on public.esmero_registos;
drop policy if exists "membros atualizam" on public.esmero_registos;
drop policy if exists "membros apagam" on public.esmero_registos;
create policy "membros leem"      on public.esmero_registos for select to authenticated using (public.e_membro());
create policy "membros inserem"   on public.esmero_registos for insert to authenticated with check (public.e_membro());
create policy "membros atualizam" on public.esmero_registos for update to authenticated using (public.e_membro()) with check (public.e_membro());
create policy "membros apagam"    on public.esmero_registos for delete to authenticated using (public.e_membro());

-- 4) Atualizações em tempo real (quando um muda, o outro vê logo)
do $$ begin
  alter publication supabase_realtime add table public.esmero_registos;
exception when duplicate_object then null; end $$;

-- 5) Função pública mínima usada pelo "keep-alive" (não devolve dados)
create or replace function public.ping() returns text language sql stable as $$ select 'pong'::text $$;
grant execute on function public.ping() to anon;
