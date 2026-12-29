// Uma conta com muitas linhas já importadas e o arquivo grande que se compara com ela (D100).
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { type Cena, confirmarOk, importar, ofx, type Transacao } from './apoio-das-importacoes.js';

/** Linhas confirmadas gravadas pelo dono, sem passar pelos gatilhos: só o volume importa aqui. */
export async function encherConta(cena: Cena, quantas: number): Promise<void> {
  const semente = await importar(cena, ofx([{ valor: 1n, memo: 'SEMENTE' }]));
  await confirmarOk(cena, semente);
  const x = await dono.connect();
  try {
    await x.query('begin');
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(
      `insert into extrato_linhas (id, organizacao_id, conta_id, importacao_id, posicao, data, valor, descricao,
                                   fitid, impressao_digital, ocorrencia)
       select gen_random_uuid(), $1, $2, $3::uuid, g + 1, date '2026-01-01' + g % 340, -(g % 700 + 1) / 100.0, 'PIX ' || g,
              case when g % 2 = 0 then 'G' || g end, encode(sha256(convert_to($3::uuid::text || g, 'UTF8')), 'hex'), 1
         from generate_series(1, $4::int) g`,
      [cena.organizacaoId, cena.contaId, semente, quantas],
    );
    await x.query('commit');
  } catch (erro) {
    await x.query('rollback');
    throw erro;
  } finally {
    x.release();
  }
}

const DIA_BASE = DataDeNegocio.deTexto('2026-01-01');
/** A linha `i` do arquivo grande: parte repete as da conta, por código do banco ou por data e valor. */
export const noArquivo = (i: number): Transacao => ({
  valor: -BigInt((i % 900) + 1),
  data: DIA_BASE.somarDias(i % 330)
    .paraTexto()
    .replaceAll('-', ''),
  ...(i % 3 === 0 && { fitid: `G${String(i)}` }),
  memo: `COMPRA ${String(i % 4_000)}`,
});
