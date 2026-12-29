// S7.4 (QA) · apoio de confirmar, descartar e desfazer: os arquivos A e B das regras (em centavos), a conta com
// corte em 01/12/2026 e o retrato da empresa, para provar que uma recusa não grava nada.
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { comoDonoEmTransacao, dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { JUSTIFICATIVA, mudarConta } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { erroDe } from '../../auth/__tests__/cenario-de-auth.js';
import {
  type AcaoNaRota,
  agir,
  type Bancada,
  type Cena,
  importar,
  novaCena,
  ofx,
  type Transacao,
} from './apoio-das-importacoes.js';

const A2: Transacao = { valor: 50_000n, fitid: 'A2', memo: 'PIX' };
const L3: Transacao = { valor: -990n, fitid: 'A3', memo: 'TARIFA' };
const L4: Transacao = { ...L3, fitid: 'A4' };
/** Três novas, uma possível duplicada (posição 4) e uma de antes do corte. */
export const ARQUIVO_A = ofx([
  { valor: -15_000n, fitid: 'A1', data: '20261205', memo: 'BOLETO' },
  A2,
  L3,
  L4,
  { valor: -2_000n, fitid: 'A5', data: '20261130', memo: 'ANTIGA' },
]);
export const ARQUIVO_B = ofx([A2, L3, L4, { valor: -7_000n, fitid: 'B1', data: '20261212', memo: 'LUZ' }]);

/** A escolha que cabe em cada ação; a versão vai à parte. */
const CORPOS: Readonly<Record<AcaoNaRota, object>> = {
  confirmar: { duplicadasAceitas: [4], justificativa: JUSTIFICATIVA },
  descartar: {},
  desfazer: { justificativa: 'Importada na conta errada' },
};

/** Conta com corte em 01/12/2026 e saldo de R$ 1.000,00. */
export async function cenaDoCorte(bancada: Bancada): Promise<Cena> {
  const cena = await novaCena(bancada);
  await mudarConta(cena.contaId, { data_saldo_inicial: '2026-12-01' }, dono);
  return cena;
}

export interface NaCena {
  readonly cena: Cena;
  readonly id: string;
}

export async function comPrevia(bancada: Bancada, texto = ARQUIVO_A): Promise<NaCena> {
  const cena = await cenaDoCorte(bancada);
  return { cena, id: await importar(cena, texto) };
}

export interface PedidoDaAcao {
  readonly acao: AcaoNaRota;
  readonly versao: number;
  readonly chave?: string;
}

/** A ação com o corpo que ela aceita, na versão dada. */
export async function pedir({ cena, id }: NaCena, pedido: PedidoDaAcao): Promise<Response> {
  const { acao, versao, chave } = pedido;
  const corpo = { versao, ...CORPOS[acao] };
  return agir(cena, { acao, id, corpo }, chave === undefined ? {} : { chave });
}

/** `200`, ou o status e o código da recusa. */
export const resumo = (resposta: Response): string =>
  resposta.status < 400 ? String(resposta.status) : `${String(resposta.status)} ${erroDe(resposta).codigo}`;

/** Tudo que as ações podem mudar na empresa, coluna por coluna. */
export async function retratoDa({ organizacaoId }: Cena): Promise<Record<string, unknown>> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `select (select jsonb_agg(to_jsonb(c) order by c.id) from contas_financeiras c
              where c.organizacao_id = $1) as contas,
            (select jsonb_agg(to_jsonb(i) order by i.id) from importacoes_extrato i
              where i.organizacao_id = $1) as importacoes,
            (select jsonb_agg(to_jsonb(e) order by e.id) from extrato_linhas e
              where e.organizacao_id = $1) as extrato,
            (select jsonb_agg(a.acao order by a.id) from auditoria_logs a
              where a.organizacao_id = $1) as auditorias,
            (select count(*)::int from movimentacoes m where m.organizacao_id = $1) as livro,
            (select count(*)::int from eventos_outbox o where o.organizacao_id = $1) as eventos`,
    [organizacaoId],
  );
  const [retrato] = rows;
  if (retrato === undefined) throw new Error('retrato vazio');
  return retrato;
}

/** Linhas ativas da conta e a soma delas, em centavos. */
export async function ativasDa({ contaId }: Cena): Promise<unknown> {
  const { rows } = await dono.query(
    `select coalesce(sum(valor) * 100, 0)::int as soma, count(*)::int as linhas from extrato_linhas
      where conta_id = $1 and anulada_em is null`,
    [contaId],
  );
  return rows[0];
}

/** `expira_em` fora do alcance da aplicação: só o dono, sem os gatilhos. */
export async function vencerEm(id: string, instante: string): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(
      `update importacoes_extrato
          set created_at = $2::timestamptz - interval '8 days', expira_em = $2::timestamptz
        where id = $1`,
      [id, instante],
    );
  });
}

export const venceu = async (id: string): Promise<void> => vencerEm(id, new Date(0).toISOString());

/** Recusada com este resumo, sem mudar nada na empresa. */
export async function recusadaSemGravar(alvo: NaCena, pedido: PedidoDaAcao, esperado: string): Promise<void> {
  const antes = await retratoDa(alvo.cena);
  expect(resumo(await pedir(alvo, pedido)), pedido.acao).toBe(esperado);
  expect(await retratoDa(alvo.cena), pedido.acao).toEqual(antes);
}
