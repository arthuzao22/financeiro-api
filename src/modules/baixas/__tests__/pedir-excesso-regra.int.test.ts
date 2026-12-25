// S6.4e3 (QA) · quem decide o pedido de excesso em título não aprovado: R1 a R7 do parecer (D75 e, D77 a), pela
// rota. Cada caso é pedido no último centavo do gestor e no primeiro da diretoria: qualquer erro na conta das
// outras parcelas muda quem decide.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { RegraDoCenario } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools, inserirAnalitica } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { baixarParcela } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { historiaDo } from '../../aprovacoes/__tests__/apoio-de-encerramento.js';
import { encerrarTudo, entrar, novaApp, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar, porValor } from '../../titulos/__tests__/apoio-de-edicao.js';
import {
  aprovar,
  DESNECESSARIO,
  type Pedido,
  pedidoRecusado,
  pedirOk,
  regraPara,
  rejeitar,
} from './apoio-do-pedido-de-excesso.js';
import { corpoDe, naVersaoAtual, novaSala, pagarNa, type Sala, t2 } from './apoio-do-teto.js';
import type { TituloDaCena } from './cenario-da-rota-de-baixas.js';

const app = novaApp();
let sala: Sala;
let diretoria: RegraDoCenario;
let daAprovadora: SessaoWeb;

/** Gestor a partir de 500000 (a R1 da sala) e diretoria, em dois níveis, a partir de 5000000. */
beforeEach(async () => {
  sala = await novaSala(app);
  const diretor = await criarMembro(sala.empresa, { papel: 'aprovador' });
  diretoria = await regraPara(sala, [sala.aprovadora, diretor], { valorMinimo: '50000.00' });
  daAprovadora = await entrar(app, sala.aprovadora.email);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Multa e juros pedidos para quitar a parcela de 10000 (padrão: a primeira). */
const pedirNa = async (titulo: TituloDaCena, encargos: bigint, indice = 0): Promise<Pedido> =>
  pedirOk(sala, { titulo, corpo: corpoDe(10_000n, encargos, { parcelaId: titulo.parcelas[indice] }) });

const quemDecide = ({ solicitacao }: Pedido): string => {
  const nomes = new Map([
    [sala.regra.id, 'gestor'],
    [diretoria.id, 'diretoria'],
  ]);
  return nomes.get(solicitacao.regra.id) ?? solicitacao.regra.id;
};

/** O teto da 1ª parcela, aprovado pela gestora. */
async function comTetoNaPrimeira(titulo: TituloDaCena, teto: bigint): Promise<string> {
  const { solicitacao } = await pedirNa(titulo, teto);
  statusDe(await aprovar(sala, { id: solicitacao.id, por: daAprovadora }), 200);
  return solicitacao.id;
}

interface Caso {
  readonly nome: string;
  /** Prepara a 1ª parcela e devolve o título na versão nova. */
  readonly preparar: (titulo: TituloDaCena) => Promise<TituloDaCena>;
  /** Quanto as outras parcelas contam. */
  readonly outras: bigint;
  /** Onde se pede (padrão: na segunda). */
  readonly indice?: number;
}

const CASOS: readonly Caso[] = [
  { nome: 'R1: nada nas outras', preparar: async (t) => Promise.resolve(t), outras: 0n },
  {
    nome: 'R2: P1 pendente conta',
    preparar: async (t) => {
      await pedirNa(t, 3_000_000n);
      return t;
    },
    outras: 3_000_000n,
  },
  {
    nome: 'R3: P1 com teto de 3000000, paga 2000000 e liquidada: conta o teto, sem somar',
    preparar: async (t) => {
      await comTetoNaPrimeira(t, 3_000_000n);
      return pagarNa(sala, t, corpoDe(10_000n, 2_000_000n));
    },
    outras: 3_000_000n,
  },
  {
    nome: 'R4: P1 com teto de 2000000 e pendente de 3000000: conta o pendente, sem somar',
    preparar: async (t) => {
      await comTetoNaPrimeira(t, 2_000_000n);
      await pedirNa(t, 3_000_000n);
      return t;
    },
    outras: 3_000_000n,
  },
  {
    nome: 'R5: P1 com teto de 300000 que pagou 350000: conta o pago',
    preparar: async (t) => {
      // Com 200000 pagos na P2, o limite da P1 é 179999; estornada a P2, sobe para 379999.
      const segunda = t.parcelas[1] ?? '';
      const comAP2 = await pagarNa(sala, t, corpoDe(5_000n, 200_000n, { parcelaId: segunda }));
      await comTetoNaPrimeira(comAP2, 300_000n);
      await baixarParcela(segunda, '0.00');
      return pagarNa(sala, await naVersaoAtual(t), corpoDe(10_000n, 350_000n));
    },
    outras: 350_000n,
  },
  {
    nome: 'R6: P1 rejeitada não conta',
    preparar: async (t) => {
      const { solicitacao } = await pedirNa(t, 4_500_000n);
      statusDe(await rejeitar(sala, { id: solicitacao.id, por: daAprovadora }), 200);
      return t;
    },
    outras: 0n,
  },
  {
    nome: 'R6: P1 com o teto derrubado pela edição não conta',
    preparar: async (t) => {
      await comTetoNaPrimeira(t, 4_500_000n);
      const outra = await inserirAnalitica({ organizacaoId: sala.empresa });
      const corpo = { versao: t.versao, rateio: porValor([outra, '1200.00']) };
      statusDe(await editar(app, sala.sessao, { id: t.tituloId, corpo }), 200);
      return naVersaoAtual(t);
    },
    outras: 0n,
  },
  {
    nome: 'R7: o pendente da própria parcela não conta',
    preparar: async (t) => {
      await pedirNa(t, 3_000_000n);
      return t;
    },
    outras: 0n,
    indice: 0,
  },
];

/** O título (120000), o pedido e as outras somam 4999999. */
const ultimoDoGestor = (outras: bigint): bigint => 4_999_999n - 120_000n - outras;

describe('A regra do total com os pedidos', () => {
  it.each(CASOS)('$nome', async ({ preparar, outras, indice = 1 }) => {
    const titulo = await preparar(await t2(sala));
    const encargos = ultimoDoGestor(outras);
    const doGestor = await pedirNa(titulo, encargos, indice);
    const daDiretoria = await pedirNa(titulo, encargos + 1n, indice);

    expect([doGestor, daDiretoria].map(quemDecide)).toEqual(['gestor', 'diretoria']);
    expect(daDiretoria.solicitacao.quantidadeDeNiveis).toBe(2);
    expect((await historiaDo(doGestor.solicitacao.id)).status).toBe('substituida');
  });

  it('R2: repetir a P1 depois do pedido da P2 vai à diretoria e perde a aprovação do gestor', async () => {
    const titulo = await t2(sala);
    const daP1 = await pedirNa(titulo, 4_500_000n);
    const daP2 = await pedirNa(titulo, 4_500_000n, 1);
    const denovo = await pedirNa(titulo, 4_500_000n);

    expect([daP1, daP2, denovo].map(quemDecide)).toEqual(['gestor', 'diretoria', 'diretoria']);
    expect([denovo.nova, denovo.solicitacao.teto]).toEqual([true, daP1.solicitacao.teto]);
    const fins = [daP1, daP2, denovo].map(
      async ({ solicitacao }) => (await historiaDo(solicitacao.id)).status,
    );
    expect(await Promise.all(fins)).toEqual(['substituida', 'pendente', 'pendente']);
    const tarde = await aprovar(sala, { id: daP1.solicitacao.id, por: daAprovadora });
    expect(tarde.status).toBe(409);
  });

  it('o pendente das outras não muda o limite para pagar', async () => {
    const titulo = await t2(sala);
    await pedirNa(titulo, 4_500_000n);
    const corpo = corpoDe(10_000n, 379_999n, { parcelaId: titulo.parcelas[1] });
    expect(await pedidoRecusado(sala, { titulo, corpo })).toMatchObject(DESNECESSARIO);
    await pagarNa(sala, titulo, corpo);
  });
});
