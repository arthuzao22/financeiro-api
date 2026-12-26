// S6.F4 (D88) · bordas da primeira transferência: ida e volta simultâneas, a primeira que não vale, quem
// recebe e a outra empresa.
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { resultado } from '../../baixas/__tests__/apoio-do-comprovante.js';
import { novoMembro } from '../../baixas/__tests__/apoio-do-pedido-de-excesso.js';
import { novaConta } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { avisadosEm, primeirasNa } from '../../contas-financeiras/__tests__/apoio-de-avisos-da-conta.js';
import { criarMembro, gravarVinculo } from '../../equipe/__tests__/cenario-de-equipe.js';
import { emOrdem } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  auditoriasNa,
  type Cena,
  novaCena,
  saldos,
  transferenciaRecusada,
  transferir,
  transferirOk,
} from './apoio-das-avulsas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const ADMIN = { papel: 'admin_empresa' } as const;
const deVolta = ({ contaId, outraContaId }: Cena): object => ({
  contaOrigemId: outraContaId,
  contaDestinoId: contaId,
});
/** Um evento por conta, sem importar a ordem. */
const asDuas = ({ contaId, outraContaId, usuarioId }: Cena): unknown =>
  new Map([contaId, outraContaId].map((conta) => [conta, { autorId: usuarioId }]));
const PorConta = z.array(z.tuple([z.string(), z.unknown()]));
const eventosPorConta = async ({ empresa }: Cena): Promise<unknown> => {
  const eventos = PorConta.parse(await primeirasNa(empresa));
  expect(eventos).toHaveLength(2);
  return new Map(eventos);
};

describe('A para B e B para A ao mesmo tempo: a primeira de cada uma', () => {
  it.each([
    ['a ida na frente', true],
    ['a volta na frente', false],
  ])('em fila, %s: dois eventos, sem impasse, e o saldo volta ao que era', async (_caso, idaNaFrente) => {
    const cena = await novaCena(app);
    const ida = async (): ReturnType<typeof transferir> => transferir(cena);
    const volta = async (): ReturnType<typeof transferir> => transferir(cena, deVolta(cena));
    // As duas travam as contas por id: a menor é onde a fila se forma.
    const [menor = ''] = [cena.contaId, cena.outraContaId].sort();
    const [primeira, segunda] = idaNaFrente ? [ida, volta] : [volta, ida];
    const respostas = await emOrdem(travaDaConta(menor), primeira, segunda);
    expect(respostas.map(resultado)).toEqual(['201', '201']);
    expect(await eventosPorConta(cena)).toEqual(asDuas(cena));
    expect(await saldos(cena)).toEqual([1_000_000n, 50_000n]);
  });

  it('três idas e três voltas soltas: ainda dois eventos', async () => {
    const cena = await novaCena(app);
    const corpos = Array.from({ length: 6 }, (_, i) => (i % 2 === 0 ? {} : deVolta(cena)));
    const respostas = await Promise.all(corpos.map(async (corpo) => transferir(cena, corpo)));
    expect(respostas.map(resultado)).toEqual(Array<string>(6).fill('201'));
    expect(await eventosPorConta(cena)).toEqual(asDuas(cena));
  });
});

it('a da frente é desfeita depois de publicar: a de trás é a primeira, com o autor dela', async () => {
  const cena = await novaCena(app);
  const outro = await novoMembro(cena);
  const cheia = await novaConta(cena.empresa, '9999999999990.00');
  const respostas = await emOrdem(
    travaDaConta(cheia),
    async () => transferir(cena, { contaDestinoId: cheia, valor: '100.00' }),
    async () => transferir(cena, { contaDestinoId: cheia, valor: '1.00' }, { sessao: outro.sessao }),
  );
  expect(respostas.map(resultado)).toEqual(['422 saldo_fora_do_limite', '201']);
  expect(await primeirasNa(cena.empresa)).toEqual([[cheia, { autorId: outro.usuarioId }]]);
});

describe('quem recebe', () => {
  it('administrador único que transfere: ninguém é avisado, fica a auditoria', async () => {
    const cena = await novaCena(app);
    const { empresa, usuarioId } = cena;
    const { usuarioId: financeiro } = await criarMembro(empresa, { papel: 'financeiro' });
    const { saida } = await transferirOk(cena);
    expect(await primeirasNa(empresa)).toHaveLength(1);
    expect(await avisadosEm(empresa, [usuarioId, financeiro])).toEqual([]);
    expect(await auditoriasNa(empresa)).toMatchObject([
      { acao: 'movimentacao.transferir', entidade: saida.id, usuario: usuarioId },
    ]);
  });

  it('o suspenso entre a ação e a entrega recebe; o rebaixado, não', async () => {
    const cena = await novaCena(app);
    const { empresa, usuarioId } = cena;
    const [suspenso, rebaixado] = [await criarMembro(empresa, ADMIN), await criarMembro(empresa, ADMIN)];
    await transferirOk(cena);
    await dono.query(`update organizacao_usuarios set status = 'suspenso' where id = $1`, [
      suspenso.vinculoId,
    ]);
    await dono.query(`update organizacao_usuarios set papel = 'operador' where id = $1`, [
      rebaixado.vinculoId,
    ]);
    const recebidas = await avisadosEm(empresa, [usuarioId, suspenso.usuarioId, rebaixado.usuarioId]);
    expect(recebidas.map((recebida) => recebida.usuarioId)).toEqual([suspenso.usuarioId]);
  });

  it('outra empresa: a conta dela é recusada sem evento, e o administrador das duas recebe um aviso só', async () => {
    const [cena, alheia] = [await novaCena(app), await novaCena(app)];
    const comum = await criarMembro(cena.empresa, ADMIN);
    await gravarVinculo(alheia.empresa, comum.usuarioId, ADMIN);
    await transferenciaRecusada(cena, { contaDestinoId: alheia.outraContaId });
    expect(await primeirasNa(alheia.empresa)).toEqual([]);
    await transferirOk(cena);
    const recebidas = await avisadosEm(cena.empresa, [comum.usuarioId, alheia.usuarioId]);
    expect(recebidas).toMatchObject([{ usuarioId: comum.usuarioId, organizacaoId: cena.empresa }]);
    expect(await primeirasNa(alheia.empresa)).toEqual([]);
  });
});
