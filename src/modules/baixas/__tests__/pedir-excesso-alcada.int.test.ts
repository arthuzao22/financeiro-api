// S6.4e3 (QA) · quem decide quando o máximo da regra estoura, no retrato e com o módulo desligado (D72 c, D75 e,
// g, D77 c, i; L2 do parecer). O título aprovado nasce e é aprovado pela rota.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { RegraDoCenario } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarAssinatura, encerrarTudo, entrar, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  aprovadoPelaRota,
  aprovar,
  desativarRegra,
  DESNECESSARIO,
  type MembroLogado,
  novoMembro,
  type Pedido,
  pedidoRecusado,
  pedirOk,
  regraPara,
  rejeitar,
} from './apoio-do-pedido-de-excesso.js';
import { corpoDe, DIA_11, novaSala, pagarNa, type Sala, semAprovacao, t2 } from './apoio-do-teto.js';
import type { TituloDaCena } from './cenario-da-rota-de-baixas.js';

const app = novaApp();
let sala: Sala;
let chefe: MembroLogado;

/** Sem a R1: cada teste põe as regras dele. O chefe decide por todas. */
beforeEach(async () => {
  sala = await novaSala(app);
  await desativarRegra(sala.regra);
  const { aprovadora } = sala;
  chefe = { ...aprovadora, sessao: await entrar(app, aprovadora.email) };
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const SUPERVISOR = { nome: 'Supervisor', valorMaximo: '1000.00', valorMinimo: null };
const GESTOR = { nome: 'Gestor', valorMinimo: '5000.00', valorMaximo: '10000.00' };
const regra = async (dados: object): Promise<RegraDoCenario> => regraPara(sala, [chefe], dados);

/** Quita a 1ª parcela, ou a dada, em 11/12. */
const pedirDe = async (titulo: TituloDaCena, encargos: bigint, indice = 0): Promise<Pedido> =>
  pedirOk(sala, {
    titulo,
    corpo: corpoDe(100_000n, encargos, { dataEfetiva: DIA_11, parcelaId: titulo.parcelas[indice] }),
  });

const nomeDa = ({ solicitacao }: Pedido): string => solicitacao.regra.nome;

const aprovado = async (...valores: readonly bigint[]): Promise<TituloDaCena> =>
  aprovadoPelaRota(sala, { valores, por: chefe.sessao });

async function desligarModulo(): Promise<void> {
  const { rows } = await dono.query<{ id: string }>(
    'select id from assinaturas_plataforma where organizacao_id = $1',
    [sala.empresa],
  );
  await encerrarAssinatura(rows[0]?.id ?? '');
}

/** O pedido leva a cópia exata (regra e retrato) da aprovação do título. */
async function copiaDaAprovacao({ solicitacao }: Pedido): Promise<boolean | undefined> {
  const { rows } = await dono.query<{ igual: boolean }>(
    `select e.regra_id = n.regra_id and e.regra_snapshot = n.regra_snapshot as igual
       from solicitacoes_aprovacao e join solicitacoes_aprovacao n
         on n.titulo_id = e.titulo_id and n.parcela_id is null where e.id = $1`,
    [solicitacao.id],
  );
  return rows[0]?.igual;
}

describe('L2: título de 100000 aprovado pelo supervisor; gestor de 500000 a 1000000', () => {
  beforeEach(async () => {
    await regra(SUPERVISOR);
    await regra(GESTOR);
  });

  it.each([
    ['total 499999: nenhuma alcançada, o retrato', 399_999n, 'Supervisor'],
    ['total 500000: o gestor', 400_000n, 'Gestor'],
    ['total 700000: o gestor', 600_000n, 'Gestor'],
    ['total 1000001: passou do máximo do gestor, ainda ele', 900_001n, 'Gestor'],
    ['total 5100000: o gestor, nunca o supervisor', 5_000_000n, 'Gestor'],
  ])('%s', async (_nome, encargos, quem) => {
    const pedido = await pedirDe(await aprovado(100_000n), encargos);
    expect([nomeDa(pedido), await copiaDaAprovacao(pedido)]).toEqual([quem, quem === 'Supervisor']);
  });
});

describe('Título aprovado: o retrato', () => {
  it('D77 c: 500000 aprovado pela diretoria; só sobra o supervisor até 100000 → a diretoria', async () => {
    const diretoria = await regra({ nome: 'Diretoria', valorMinimo: '5000.00' });
    const titulo = await aprovado(500_000n);
    await desativarRegra(diretoria);
    await regra(SUPERVISOR);

    const corpo = corpoDe(500_000n, 5_000_000n, { dataEfetiva: DIA_11 });
    const pedido = await pedirOk(sala, { titulo, corpo });

    expect([pedido.solicitacao.regra.id, await copiaDaAprovacao(pedido)]).toEqual([diretoria.id, true]);
  });

  it('D72 c: módulo desligado → decide o retrato, embora o gestor alcance o total; aprovado, paga', async () => {
    await regra(SUPERVISOR);
    await regra(GESTOR);
    const titulo = await aprovado(100_000n);
    await desligarModulo();

    const pedido = await pedirDe(titulo, 600_000n);

    expect([nomeDa(pedido), await copiaDaAprovacao(pedido)]).toEqual(['Supervisor', true]);
    statusDe(await aprovar(sala, { id: pedido.solicitacao.id, por: chefe.sessao }), 200);
    await pagarNa(sala, titulo, corpoDe(100_000n, 600_000n, { dataEfetiva: DIA_11 }));
  });

  it('com um excesso anterior do gestor, rejeitado: o retrato segue o da aprovação do título', async () => {
    await regra(SUPERVISOR);
    await regra(GESTOR);
    const titulo = await aprovado(100_000n);
    const doGestor = await pedirDe(titulo, 600_000n);
    statusDe(await rejeitar(sala, { id: doGestor.solicitacao.id, por: chefe.sessao }), 200);

    const menor = await pedirDe(titulo, 6_000n);

    expect([doGestor, menor].map(nomeDa)).toEqual(['Gestor', 'Supervisor']);
    expect(await copiaDaAprovacao(menor)).toBe(true);
  });

  it('com um excesso anterior do gestor, aprovado em outra parcela, e o gestor desativado: idem', async () => {
    await regra(SUPERVISOR);
    const gestor = await regra(GESTOR);
    const titulo = await aprovado(50_000n, 50_000n);
    const corpo = (indice: number, encargos: bigint): object =>
      corpoDe(50_000n, encargos, { dataEfetiva: DIA_11, parcelaId: titulo.parcelas[indice] });
    const doGestor = await pedirOk(sala, { titulo, corpo: corpo(0, 600_000n) });
    statusDe(await aprovar(sala, { id: doGestor.solicitacao.id, por: chefe.sessao }), 200);
    await desativarRegra(gestor);

    const naOutra = await pedirOk(sala, { titulo, corpo: corpo(1, 6_000n) });

    expect([doGestor, naOutra].map(nomeDa)).toEqual(['Gestor', 'Supervisor']);
    expect(await copiaDaAprovacao(naOutra)).toBe(true);
  });
});

describe('Título que não passou por aprovação', () => {
  const corpo = corpoDe(10_000n, 5_000_000n);

  it('D75 e: o total passa do máximo da única regra → ela', async () => {
    await regra(GESTOR);
    expect(nomeDa(await pedirOk(sala, { titulo: await t2(sala), corpo }))).toBe('Gestor');
  });

  it('D75 e: passa do máximo de duas → a mais restritiva, não a de maior valor', async () => {
    await regraPara(sala, [chefe, await novoMembro(sala)], { ...GESTOR, nome: 'Dois níveis' });
    await regra({ nome: 'Maior valor', valorMinimo: '10000.01', valorMaximo: '20000.00' });
    await regra({ nome: 'Não alcançada', valorMinimo: '99999.00', prioridade: 9 });
    expect(nomeDa(await pedirOk(sala, { titulo: await t2(sala), corpo }))).toBe('Dois níveis');
  });

  it('D75 g: módulo desligado → excesso_desnecessario, e a baixa passa', async () => {
    await regra(GESTOR);
    const titulo = await t2(sala);
    await desligarModulo();
    expect(await pedidoRecusado(sala, { titulo, corpo })).toMatchObject(DESNECESSARIO);
    await pagarNa(sala, titulo, corpo);
  });

  it('nenhuma regra casa → excesso_desnecessario', async () => {
    await regra(SUPERVISOR);
    const titulo = await semAprovacao(sala, [200_000n]);
    const alvo = { titulo, corpo: corpoDe(200_000n, 5_000_000n) };
    expect(await pedidoRecusado(sala, alvo)).toMatchObject(DESNECESSARIO);
  });
});
