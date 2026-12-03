-- Esmero — acompanhamento de encomendas pelos clientes (tracking)
-- Corre isto UMA vez em: Supabase → SQL Editor → New query → Run.
-- Pode ser corrido mais do que uma vez sem estragar nada.

-- 1) Gerador de códigos: ESM-XXXX-XXXX (8 caracteres aleatórios, sem 0/O/1/I)
--    Aleatoriedade criptográfica (gen_random_uuid) → 32^8 ≈ 1,1 bilião de combinações.
create or replace function public.gerar_codigo_tracking() returns text
language plpgsql volatile set search_path = public as $$
declare
  alfabeto constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  b bytea := uuid_send(gen_random_uuid());
  idx int[] := array[0, 1, 2, 3, 4, 5, 10, 11]; -- bytes 100% aleatórios do UUID v4
  r text := '';
  i int;
begin
  foreach i in array idx loop
    r := r || substr(alfabeto, (get_byte(b, i) % 32) + 1, 1);
  end loop;
  return 'ESM-' || substr(r, 1, 4) || '-' || substr(r, 5, 4);
end $$;

-- 2) Tabela de tracking (uma linha por encomenda)
create table if not exists public.esmero_tracking (
  codigo        text primary key default public.gerar_codigo_tracking()
                check (codigo ~ '^ESM-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$'),
  pedido        text not null unique,          -- ID interno (ex.: P003)
  estado        text not null default 'Encomenda recebida',
  nota          text not null default '',      -- mensagem visível para o cliente
  previsao      date,                          -- previsão de entrega (opcional)
  cliente       text not null default '',      -- nome do cliente (mostrado na página pública)
  itens         jsonb not null default '[]',   -- [{descricao, qtd}] — sem preços
  historico     jsonb not null default '[]',   -- [{estado, data}]
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- 3) Segurança: só membros leem/escrevem a tabela. Clientes NÃO têm acesso direto.
alter table public.esmero_tracking enable row level security;
drop policy if exists "membros gerem tracking" on public.esmero_tracking;
create policy "membros gerem tracking" on public.esmero_tracking
  for all to authenticated using (public.e_membro()) with check (public.e_membro());

-- 4) Consulta pública: devolve UMA encomenda só a quem souber o código exato.
--    Não permite listar códigos nem ver preços/custos.
create or replace function public.consultar_tracking(p_codigo text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'codigo', t.codigo, 'pedido', t.pedido, 'estado', t.estado, 'nota', t.nota,
    'previsao', t.previsao, 'cliente', t.cliente, 'itens', t.itens,
    'historico', t.historico, 'atualizado_em', t.atualizado_em)
  from public.esmero_tracking t
  where t.codigo = upper(regexp_replace(coalesce(p_codigo, ''), '\s', '', 'g'))
  limit 1;
$$;
revoke all on function public.consultar_tracking(text) from public;
grant execute on function public.consultar_tracking(text) to anon, authenticated;

-- 5) Tempo real na app
do $$ begin
  alter publication supabase_realtime add table public.esmero_tracking;
exception when duplicate_object then null; end $$;

-- 6) Criar códigos para as encomendas que já existem (não repete as que já têm)
insert into public.esmero_tracking (pedido, estado, cliente, itens, historico)
select
  p.pedido,
  case
    when bool_and(p.estado in ('Recusado', 'Cancelado')) then 'Cancelada'
    when bool_or(p.estado = 'Orçamento') then 'Orçamento'
    when bool_and(p.estado in ('Entregue', 'Recebido', 'Recusado', 'Cancelado')) then 'Recebido'
    when bool_or(p.estado = 'Em produção') then 'Em produção'
    else 'Encomenda recebida'
  end,
  trim(coalesce(max(p.cliente), '')),
  coalesce(jsonb_agg(jsonb_build_object('descricao', coalesce(p.descricao, ''), 'qtd', p.qtd) order by p.ordem), '[]'),
  '[]'
from (
  select dados->>'pedido' as pedido, dados->>'estado' as estado, dados->>'cliente' as cliente,
         dados->>'descricao' as descricao, case when dados->>'qtd' ~ '^-?[0-9]+(\.[0-9]+)?$' then (dados->>'qtd')::numeric else 0 end as qtd,
         case when dados->>'ordem' ~ '^-?[0-9]+(\.[0-9]+)?$' then (dados->>'ordem')::numeric else 0 end as ordem
  from public.esmero_registos
  where tipo = 'pedido' and coalesce(dados->>'pedido', '') <> ''
) p
group by p.pedido
on conflict (pedido) do nothing;

-- Histórico inicial para as encomendas acabadas de criar
update public.esmero_tracking
set historico = jsonb_build_array(jsonb_build_object('estado', estado, 'data', now()))
where historico = '[]'::jsonb;

-- 7) Estados novos: converte os nomes antigos (seguro correr várias vezes)
--    Encomenda recebida → Em fase de modelagem → Em produção → Acabamentos → Enviado → Recebido (ou Cancelada)
with mapa(antigo, novo) as (values
  ('Acabamento', 'Acabamentos'), ('Pronta para entrega', 'Acabamentos'), ('Enviada', 'Enviado'), ('Entregue', 'Recebido'))
update public.esmero_tracking t set
  estado = coalesce((select m.novo from mapa m where m.antigo = t.estado), t.estado),
  historico = (select coalesce(jsonb_agg(case when m.novo is null then x.h else jsonb_set(x.h, '{estado}', to_jsonb(m.novo)) end order by x.o), '[]'::jsonb)
               from jsonb_array_elements(t.historico) with ordinality as x(h, o)
               left join mapa m on m.antigo = x.h->>'estado')
where t.estado in (select antigo from mapa)
   or exists (select 1 from jsonb_array_elements(t.historico) e where e->>'estado' in (select antigo from mapa));

-- Ver o resultado
select pedido, codigo, estado from public.esmero_tracking order by pedido;
