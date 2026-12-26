// A baixa dos cenários de teste, gravada como a aplicação grava (S6.2b): movimentação e alocação no livro,
// a parcela acompanha e, por fim, o título liquida ou reabre. Desde a 08b titulos_sob_baixa, valor_baixado
// sem livro, ou título aberto com tudo liquidado, é recusado no COMMIT.
import { randomUUID } from 'node:crypto';
import { comoDonoEmTransacao, dono, type Executor, inserirConta } from './cenario-de-cadastros.js';

interface ParcelaLida {
  readonly organizacaoId: string;
  readonly tituloId: string;
}

async function lerParcela(id: string, executor: Executor): Promise<ParcelaLida> {
  const { rows } = await executor.query<ParcelaLida>(
    `select organizacao_id as "organizacaoId", titulo_id as "tituloId" from parcelas where id = $1::uuid`,
    [id],
  );
  const [parcela] = rows;
  if (parcela === undefined) throw new Error('parcela do cenário não existe');
  return parcela;
}

/** Uma conta ativa da empresa; sem nenhuma, cria. */
async function contaDa(organizacaoId: string, executor: Executor): Promise<string> {
  const { rows } = await executor.query<{ id: string }>(
    `select id from contas_financeiras where organizacao_id = $1::uuid and ativo order by id limit 1`,
    [organizacaoId],
  );
  return rows[0]?.id ?? inserirConta({ organizacaoId }, executor);
}

/** Paga (ou recebe) `principal` da parcela, sem encargos, na data de corte da conta. */
async function lancarBaixa(parcelaId: string, principal: string, executor: Executor): Promise<void> {
  const { organizacaoId } = await lerParcela(parcelaId, executor);
  const id = randomUUID();
  await executor.query(
    `insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                pessoa_id, origem, chave_idempotencia, criado_por)
     select $1::uuid, p.organizacao_id, c.id, c.data_saldo_inicial, $4::numeric,
            case t.tipo when 'pagar' then 'saida' else 'entrada' end,
            case t.tipo when 'pagar' then 'pagamento' else 'recebimento' end,
            'Baixa do cenário', t.pessoa_id, 'manual', $1::text,
            coalesce(nullif(current_setting('app.usuario_id', true), '')::uuid, t.criado_por)
       from parcelas p
       join titulos t on t.organizacao_id = p.organizacao_id and t.id = p.titulo_id
       join contas_financeiras c on c.organizacao_id = p.organizacao_id and c.id = $3::uuid
      where p.id = $2::uuid`,
    [id, parcelaId, await contaDa(organizacaoId, executor), principal],
  );
  await executor.query(
    `insert into movimentacao_alocacoes (id, organizacao_id, movimentacao_id, parcela_id, principal)
     values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::numeric)`,
    [randomUUID(), organizacaoId, id, parcelaId, principal],
  );
}

/** Estorna, no mesmo dia da original, toda baixa viva da parcela. */
async function estornarBaixas(parcelaId: string, executor: Executor): Promise<void> {
  await executor.query(
    `insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                pessoa_id, estorno_de_id, origem, chave_idempotencia, criado_por)
     select gen_random_uuid(), m.organizacao_id, m.conta_id, m.data_efetiva, m.valor,
            case m.sentido when 'saida' then 'entrada' else 'saida' end, 'estorno', 'Estorno do cenário',
            m.pessoa_id, m.id, 'manual', 'estorno-' || m.id,
            coalesce(nullif(current_setting('app.usuario_id', true), '')::uuid, m.criado_por)
       from movimentacao_alocacoes a
       join movimentacoes m on m.organizacao_id = a.organizacao_id and m.id = a.movimentacao_id
      where a.parcela_id = $1::uuid
        and not exists (select 1 from movimentacoes e
                         where e.organizacao_id = m.organizacao_id and e.estorno_de_id = m.id)`,
    [parcelaId],
  );
}

/**
 * Leva o livro (só ele) até `principal` baixado na parcela: paga a diferença, ou estorna tudo e paga de
 * novo. Olha o que o livro já tem, e não a parcela: tanto faz qual dos dois se grava antes.
 */
export async function lancarAte(parcelaId: string, principal: string, executor: Executor): Promise<void> {
  const { rows } = await executor.query<{ falta: string; paga: boolean; estorna: boolean }>(
    `select ($1::numeric - l.baixado)::text as falta, $1::numeric > l.baixado as paga,
            $1::numeric < l.baixado as estorna
       from (select coalesce(sum(a.principal), 0) as baixado
               from movimentacao_alocacoes a
              where a.parcela_id = $2::uuid
                and not exists (select 1 from movimentacoes e
                                 where e.organizacao_id = a.organizacao_id
                                   and e.estorno_de_id = a.movimentacao_id)) l`,
    [principal, parcelaId],
  );
  const [conta] = rows;
  if (conta === undefined) throw new Error('conta da baixa vazia');
  if (conta.paga) await lancarBaixa(parcelaId, conta.falta, executor);
  if (!conta.estorna) return;
  await estornarBaixas(parcelaId, executor);
  if (Number(principal) > 0) await lancarBaixa(parcelaId, principal, executor);
}

/** valor_baixado e status da parcela no mesmo UPDATE, iguais ao livro (situacaoApos, RN-13). */
export async function parcelaAcompanhaOLivro(parcelaId: string, executor: Executor): Promise<void> {
  await executor.query(
    `update parcelas p
        set valor_baixado = l.baixado,
            status = case when l.baixado = 0 then 'aberta' when l.baixado < p.valor then 'parcial'
                          else 'liquidada' end,
            versao = p.versao + 1, updated_at = now()
       from (select coalesce(sum(a.principal), 0) as baixado
               from movimentacao_alocacoes a
              where a.parcela_id = $1::uuid
                and not exists (select 1 from movimentacoes e
                                 where e.organizacao_id = a.organizacao_id
                                   and e.estorno_de_id = a.movimentacao_id)) l
      where p.id = $1::uuid and p.valor_baixado <> l.baixado`,
    [parcelaId],
  );
}

/** Aberto com todas as parcelas não canceladas liquidadas liquida; liquidado sem isso reabre. */
export async function tituloDaParcelaAcompanha(parcelaId: string, executor: Executor): Promise<void> {
  const { tituloId } = await lerParcela(parcelaId, executor);
  await executor.query(
    `update titulos t set status = case when p.tudo then 'liquidado' else 'aberto' end,
                          versao = t.versao + 1, updated_at = now()
       from (select coalesce(bool_and(status = 'liquidada'), false) as tudo
               from parcelas where titulo_id = $1::uuid and status <> 'cancelada') p
      where t.id = $1::uuid and ((t.status = 'aberto' and p.tudo) or (t.status = 'liquidado' and not p.tudo))`,
    [tituloId],
  );
}

/**
 * A parcela passa a ter `principal` baixado (menor que o atual = estorno), com o livro por baixo. O título
 * liquida quando esta era a última em aberto e reabre quando ela deixa de estar liquidada.
 */
export async function baixarParcela(id: string, principal: string, executor: Executor = dono): Promise<void> {
  if (executor === dono) {
    await comoDonoEmTransacao(async (conexao) => baixarParcela(id, principal, conexao));
    return;
  }
  await lancarAte(id, principal, executor);
  await parcelaAcompanhaOLivro(id, executor);
  await tituloDaParcelaAcompanha(id, executor);
}

async function parcelasVivas(tituloId: string, executor: Executor): Promise<{ id: string; valor: string }[]> {
  const { rows } = await executor.query<{ id: string; valor: string }>(
    `select id, valor::text as valor from parcelas where titulo_id = $1::uuid and status <> 'cancelada' order by id`,
    [tituloId],
  );
  return rows;
}

/** Baixa todas as parcelas; quem chama muda o status do título. */
export async function baixarTodas(tituloId: string, executor: Executor): Promise<void> {
  for (const { id, valor } of await parcelasVivas(tituloId, executor)) {
    await lancarAte(id, valor, executor);
    await parcelaAcompanhaOLivro(id, executor);
  }
}

/** Estorna todas as baixas; quem chama muda o status do título. */
export async function estornarTodas(tituloId: string, executor: Executor): Promise<void> {
  for (const { id } of await parcelasVivas(tituloId, executor)) {
    await estornarBaixas(id, executor);
    await parcelaAcompanhaOLivro(id, executor);
  }
}
