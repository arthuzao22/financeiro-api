// S6.8b · corridas do estorno do que não é baixa: a mesma tarifa, as duas pernas da mesma transferência,
// transferências cruzadas e o acesso perdido durante a espera. Nenhuma pode dar 5xx (impasse). As esperas são
// por trava.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  encerrarAssinatura,
  encerrarTudo,
  erroDe,
  mudarStatusDaEmpresa,
  novaApp,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  avulsaNa,
  cenaBancaria,
  type CenaBancaria,
  linhasNa,
  transferir,
  travaDaConta,
} from './apoio-da-avulsa.js';
import { resultado } from './apoio-do-comprovante.js';
import { centavosEm, type Estornada, estornadaDe, incoerenciasNa, pedirEstorno } from './apoio-do-estorno.js';
import { gravadoNa, vencerReserva } from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** O id do estorno de cada original, como a resposta o deu. */
const estornoPorOriginal = ({ estorno, estornoDaOutraPerna }: Estornada): Map<string, string> =>
  new Map(
    [estorno, ...(estornoDaOutraPerna === null ? [] : [estornoDaOutraPerna])].map((e) => [
      e.estornoDeId,
      e.id,
    ]),
  );

/** Um 201 e o resto 409 com o estorno da perna que cada um pediu; as contas voltam uma vez só. */
async function umSoEstornou(
  cena: CenaBancaria,
  ids: readonly string[],
  respostas: readonly Response[],
): Promise<void> {
  const [vencedora, ...outras] = respostas.filter(({ status }) => status === 201);
  expect(respostas.map(resultado).sort()).toEqual([
    '201',
    ...Array<string>(respostas.length - 1).fill('409 estorno_existente'),
  ]);
  if (vencedora === undefined || outras.length > 0) throw new Error('mais de um estorno');
  const estornos = estornoPorOriginal(estornadaDe(vencedora));
  for (const [i, resposta] of respostas.entries()) {
    if (resposta === vencedora) continue;
    expect(erroDe(resposta).detalhes).toEqual({ estornoId: estornos.get(ids[i] ?? '') });
  }
  expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
  expect(await centavosEm(cena.outraContaId)).toBe(50_000n);
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
}

describe('dois estornos da mesma movimentação', () => {
  it('a mesma tarifa, em fila e soltos', async () => {
    const cena = await cenaBancaria(app);
    const id = await avulsaNa(cena);
    const estornar = async (): Promise<Response> => pedirEstorno(cena, { id });
    await umSoEstornou(cena, [id, id], await emOrdem(travaDaConta(cena.contaId), estornar, estornar));

    const outra = await avulsaNa(cena);
    const ids = [outra, outra, outra];
    const soltos = await Promise.all(ids.map(async (alvo) => pedirEstorno(cena, { id: alvo })));
    await umSoEstornou(cena, ids, soltos);
    expect(await linhasNa(cena.empresa)).toHaveLength(4);
  });

  it('as duas pernas da mesma transferência, em fila, nas duas ordens e parando em cada conta', async () => {
    const cena = await cenaBancaria(app);
    for (const conta of [cena.contaId, cena.outraContaId]) {
      for (const invertida of [false, true]) {
        const { saida, entrada } = await transferir(cena);
        const ids = invertida ? [entrada, saida] : [saida, entrada];
        const [uma = '', outra = ''] = ids;
        const respostas = await emOrdem(
          travaDaConta(conta),
          async () => pedirEstorno(cena, { id: uma }),
          async () => pedirEstorno(cena, { id: outra }),
        );
        expect(respostas.map(({ status }) => status)).toEqual([201, 409]);
        await umSoEstornou(cena, ids, respostas);
      }
    }
  });

  it('as duas pernas, soltas, várias vezes', async () => {
    const cena = await cenaBancaria(app);
    for (let rodada = 0; rodada < 4; rodada += 1) {
      const { saida, entrada } = await transferir(cena);
      const ids = [saida, entrada, saida, entrada];
      await umSoEstornou(cena, ids, await Promise.all(ids.map(async (id) => pedirEstorno(cena, { id }))));
    }
  });
});

it('estornos de A→B e de B→A ao mesmo tempo: os dois passam, sem impasse', async () => {
  const cena = await cenaBancaria(app);
  const { contaId, outraContaId } = cena;
  const inversa = { ...cena, contaId: outraContaId, outraContaId: contaId };
  for (let rodada = 0; rodada < 4; rodada += 1) {
    const [ida, volta] = [await transferir(cena), await transferir(inversa, { valor: '50.00' })];
    const ids = [ida.saida, volta.saida];
    const respostas = await Promise.all(ids.map(async (id) => pedirEstorno(cena, { id })));
    expect(respostas.map(resultado)).toEqual(['201', '201']);
    expect([await centavosEm(contaId), await centavosEm(outraContaId)]).toEqual([1_000_000n, 50_000n]);
  }
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
});

describe('quem estorna perde o acesso enquanto espera', () => {
  type Perda = (cena: CenaBancaria) => Promise<unknown>;
  const noVinculo =
    (mudanca: string): Perda =>
    async ({ empresa }) =>
      dono.query(`update organizacao_usuarios set ${mudanca} where organizacao_id = $1`, [empresa]);
  const PERDAS: readonly (readonly [string, Perda, string])[] = [
    ['módulo desligado', async (cena) => encerrarAssinatura(cena.assinaturaId), '403 modulo_inativo'],
    ['bancario.movimentar', noVinculo(`permissoes_negadas = '{bancario.movimentar}'`), '403 sem_permissao'],
    ['baixas.estornar', noVinculo(`permissoes_negadas = '{baixas.estornar}'`), '403 sem_permissao'],
    ['titulos.ver', noVinculo(`permissoes_negadas = '{titulos.ver}'`), '403 sem_permissao'],
    ['vínculo suspenso', noVinculo(`status = 'suspenso'`), '403 sem_permissao'],
    [
      'empresa suspensa',
      async ({ empresa }) => mudarStatusDaEmpresa(empresa, 'suspensa'),
      '403 sem_permissao',
    ],
  ];

  it.each(PERDAS)('%s → 403, e nada gravado', async (_caso, perda, esperado) => {
    const cena = await cenaBancaria(app);
    const { entrada: id } = await transferir(cena);
    const antes = await gravadoNa(cena);
    const resposta = await comPausa([travaDaConta(cena.outraContaId)], async ({ pid, soltar }) => {
      const pedido = pedirEstorno(cena, { id });
      await quemEspera(pid);
      await perda(cena);
      await soltar();
      return pedido;
    });
    expect(resultado(resposta)).toBe(esperado);
    expect(await gravadoNa(cena)).toEqual(antes);
  });

  it('na repetição pela chave também: espera o próprio vínculo e é recusada', async () => {
    const cena = await cenaBancaria(app);
    const { saida: id } = await transferir(cena);
    const chave = novaChave('estorno');
    estornadaDe(await pedirEstorno(cena, { id }, { chave }));
    await vencerReserva(chave);
    const negar = `update organizacao_usuarios set permissoes_negadas = '{bancario.movimentar}'
                    where organizacao_id = $1`;
    const resposta = await comPausa([[negar, [cena.empresa]]], async ({ pid, soltar }) => {
      const pedido = pedirEstorno(cena, { id }, { chave });
      await quemEspera(pid);
      await soltar();
      return pedido;
    });
    expect(resultado(resposta)).toBe('403 sem_permissao');
  });
});
