// S6.F3 · o preenchimento da 08h quando a baixa não tem auditoria: o horário decide qual troca veio depois.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, type Executor } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Cena, novaCena } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { estornarOk, noBanco } from '../../baixas/__tests__/apoio-do-estorno.js';
import { novoTitulo, pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { pessoasNo, preencher } from './apoio-da-migration-da-pessoa.js';
import { trocarPessoa } from './apoio-da-pessoa.js';

const app = novaApp();
let cena: Cena;
/** As pessoas do título, na ordem: a baixa e o estorno são da segunda. */
let pessoas: readonly [string, string, string, string];
let baixa: string;
let estorno: string;
let viva: string;

beforeAll(async () => {
  cena = await novaCena(app);
  const titulo = await novoTitulo(cena);
  const daEpoca = await trocarPessoa(cena, titulo.tituloId);
  const pagarTudo = async (): Promise<string> => {
    const { versao } = await noBanco(titulo.tituloId);
    const corpo = { valorPago: '1000.00', dataEfetiva: '2026-12-21' };
    return (await pagarOk(cena, { ...titulo, versao }, corpo)).baixa.id;
  };
  baixa = await pagarTudo();
  estorno = (await estornarOk(cena, baixa)).estorno.id;
  const terceira = await trocarPessoa(cena, titulo.tituloId);
  pessoas = [cena.pessoaId, daEpoca, terceira, await trocarPessoa(cena, titulo.tituloId)];
  viva = await pagarTudo();
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** A empresa perde as auditorias de baixa: é o dono, dentro da transação que se desfaz. */
async function semAuditoria(x: Executor): Promise<void> {
  await x.query('alter table auditoria_logs disable trigger auditoria_logs_imutavel');
  const { rows } = await x.query(
    `delete from auditoria_logs where organizacao_id = $1 and entidade_tipo = 'baixa' returning id`,
    [cena.empresa],
  );
  expect(rows).toHaveLength(3);
}

/** A baixa passa a ter começado logo antes (ou depois) da troca de número `troca`. */
const movida =
  (troca: number, intervalo: string) =>
  async (x: Executor): Promise<void> => {
    await semAuditoria(x);
    const { rows } = await x.query<{ id: string }>(
      `update movimentacoes set created_at = $2::interval + (
         select l.created_at from auditoria_logs l
          where l.organizacao_id = $3 and l.acao = 'titulo.editar' order by l.id offset $4 limit 1)
        where id = $1 returning id`,
      [baixa, intervalo, cena.empresa, troca],
    );
    expect(rows).toHaveLength(1);
  };

describe('baixa sem auditoria', () => {
  it('vale a primeira troca depois do horário dela; a viva fica com a atual', async () => {
    const lidas = await preencher(cena.empresa, semAuditoria);
    expect(lidas).toEqual(await pessoasNo(dono, cena.empresa));
    expect([baixa, estorno, viva].map((id) => lidas.get(id))).toEqual([pessoas[1], pessoas[1], pessoas[3]]);
  });

  it.each([
    ['antes da primeira troca', 0, '-1 millisecond', 0],
    ['no mesmo instante da primeira: não conta como depois', 0, '0', 1],
    ['entre a segunda e a terceira', 1, '1 microsecond', 2],
    ['depois da última: a pessoa atual', 2, '1 millisecond', 3],
  ] as const)('%s', async (...caso) => {
    const [, troca, intervalo, esperada] = caso;
    const lidas = await preencher(cena.empresa, movida(troca, intervalo));
    expect([lidas.get(baixa), lidas.get(estorno)]).toEqual([pessoas[esperada], pessoas[esperada]]);
  });

  it('com a auditoria, o mesmo horário errado não engana', async () => {
    const soOHorario = async (x: Executor): Promise<unknown> =>
      x.query(`update movimentacoes set created_at = created_at - interval '1 day' where id = $1`, [baixa]);
    expect((await preencher(cena.empresa, soOHorario)).get(baixa)).toBe(pessoas[1]);
  });
});
