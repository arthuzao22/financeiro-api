// S6.4c1 · QA da D75: corridas da baixa com multa contra regra, módulo, edição, criação e a outra parcela. Impasse
// (40P01) viraria 500. As esperas são por trava, sem sleep fixo.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import {
  inserirRegra,
  porPapel,
  type RegraDoCenario,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { alterar } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { postar } from '../../assinaturas/__tests__/cenario-de-assinaturas.js';
import {
  assinar,
  criarPlano,
  encerrarTudo,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { criarAdmin, entrarComoAdmin } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import {
  type Comando,
  comPausa,
  emOrdem,
  quemEspera,
  statusDe,
} from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar } from '../../titulos/__tests__/apoio-de-edicao.js';
import { criar, tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  movimentacoesNa,
  novoTitulo,
  pagar,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo: cada app abre o próprio pool. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

interface Cena extends CenaDePagamento {
  readonly regra: RegraDoCenario;
}

const reais = (centavos: bigint): string => Dinheiro.deCentavos(centavos).paraDecimal();

/** Empresa com o módulo e uma regra a partir de R$ 5.000,00. */
async function cenaComRegra(ativo = true): Promise<Cena> {
  const cena = await cenaDePagamento({}, app);
  await assinar({ organizacaoId: cena.empresa }, { modulos: ['aprovacoes'] });
  const niveis = [porPapel(1, 1, 'admin_empresa')];
  const regra = await inserirRegra({ organizacaoId: cena.empresa, valorMinimo: '5000.00', niveis, ativo });
  return { ...cena, regra };
}

/** Sem aprovação, em parcelas de R$ 100,00. */
async function titulo(cena: Cena, quantas = 1): Promise<TituloDaCena> {
  const parcelas = Array.from({ length: quantas }, () => ({ valor: '100.00', vencimento: '2026-12-01' }));
  return novoTitulo(cena, { total: reais(10_000n * BigInt(quantas)), parcelas, aprovado: false });
}

/** Paga R$ 100,00 e a multa, em centavos, na 1ª parcela ou na dada. */
const baixar = async (
  cena: Cena,
  t: TituloDaCena,
  { multa, parcelaId = t.parcelas[0] }: { readonly multa: bigint; readonly parcelaId?: string | undefined },
): Promise<Response> =>
  pagar(cena, {
    titulo: t,
    corpo: { valorPago: reais(10_000n + multa), multa: reais(multa), parcelaId },
  });

const mudarRegra = async (cena: Cena, mudancas: object, versao = 1): Promise<Response> =>
  alterar(cena, { id: cena.regra.id, corpo: { versao, ...mudancas } });

const lancar = async (cena: Cena, valor: string): Promise<Response> =>
  criar(app, cena.sessao, {
    tipo: 'pagar',
    pessoaId: cena.pessoaId,
    descricao: 'Compra de insumos',
    competencia: '2027-03',
    contaPrevistaId: cena.contaId,
    parcelamento: { modo: 'manual', parcelas: [{ valor, vencimento: '2027-03-10' }] },
    rateio: { modo: 'valor', linhas: [{ categoriaId: cena.categoriaId, valor }] },
  });

const editarDescricao = async (cena: Cena, { tituloId, versao }: TituloDaCena): Promise<Response> =>
  editar(app, cena.sessao, {
    id: tituloId,
    corpo: { versao, descricao: 'Aluguel corrigido', contaPrevistaId: cena.contaId },
  });

/** A baixa para aqui antes da regra. */
const naConta = ({ contaId }: Cena): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];
/** A baixa para aqui já com o módulo e as regras travados (só a gravação espera). */
const NO_LIVRO: Comando = ['lock table movimentacoes in share mode'];

const resultado = (resposta: Response): unknown =>
  resposta.status < 400 ? resposta.status : [resposta.status, erroDe(resposta).codigo];
const EXIGE = [422, 'encargos_exigem_aprovacao'];
const ALTERADO = [409, 'estado_alterado'];

/** Quantas movimentações e o saldo que sobrou dos R$ 10.000,00. */
async function conferirDinheiro(cena: Cena, quantas: number, saldo: string): Promise<void> {
  expect({ quantas: await movimentacoesNa(cena.empresa), saldo: await saldoDe(cena.contaId) }).toEqual({
    quantas,
    saldo,
  });
}

/** A mudança já foi gravada e ainda não confirmada quando a baixa chega à regra. */
const comMudancaEmCurso = async (mudanca: Comando, baixa: () => Promise<Response>): Promise<Response> =>
  comPausa([mudanca], async ({ pid, soltar }) => {
    const resposta = baixa();
    await quemEspera(pid);
    await soltar();
    return resposta;
  });

describe('baixa com multa × regra', () => {
  it('ativar: confirmada enquanto a baixa espera a conta → 422; em curso, a baixa vem antes', async () => {
    const cena = await cenaComRegra(false);
    const t = await titulo(cena);
    const barrada = await comPausa([naConta(cena)], async ({ pid, soltar }) => {
      const baixa = baixar(cena, t, { multa: 490_000n });
      await quemEspera(pid);
      statusDe(await mudarRegra(cena, { ativo: true }), 200);
      await soltar();
      return baixa;
    });
    expect(resultado(barrada)).toEqual(EXIGE);
    await conferirDinheiro(cena, 0, '10000.00');

    const outra = await cenaComRegra(false);
    const ativando: Comando = ['update regras_aprovacao set ativo = true where id = $1', [outra.regra.id]];
    const paga = await comPausa([ativando], async () =>
      baixar(outra, await titulo(outra), { multa: 490_000n }),
    );
    expect(resultado(paga)).toBe(201);
    await conferirDinheiro(outra, 1, '5000.00');
  });

  it('desativar ou subir o mínimo antes: a baixa espera e passa; baixar o mínimo: espera e recusa', async () => {
    const cena = await cenaComRegra();
    const mudando = (mudanca: string): Comando => [
      `update regras_aprovacao set ${mudanca} where id = $1`,
      [cena.regra.id],
    ];
    const [t1, t2, t3] = [await titulo(cena), await titulo(cena), await titulo(cena)];
    const subiu = await comMudancaEmCurso(mudando('valor_minimo = 6000'), async () =>
      baixar(cena, t1, { multa: 490_000n }),
    );
    expect(resultado(subiu)).toBe(201);
    const caiu = await comMudancaEmCurso(mudando('valor_minimo = 1000'), async () =>
      baixar(cena, t2, { multa: 90_000n }),
    );
    expect(erroDe(statusDe(caiu, 422)).detalhes).toEqual({
      limite: '899.99',
      informado: '900.00',
      excesso: '0.01',
      totalComEncargos: '1000.00',
    });
    const desativou = await comMudancaEmCurso(mudando('ativo = false'), async () =>
      baixar(cena, t3, { multa: 90_000n }),
    );
    expect(resultado(desativou)).toBe(201);
    await conferirDinheiro(cena, 2, '4000.00');
  });

  it.each([
    ['desativar', { ativo: false }],
    ['alterar o mínimo', { valorMinimo: '200.00' }],
  ])('%s depois: espera a baixa, e os dois passam', async (_caso, mudancas) => {
    const cena = await cenaComRegra();
    const t = await titulo(cena);
    const respostas = await emOrdem(
      NO_LIVRO,
      async () => baixar(cena, t, { multa: 489_999n }),
      async () => mudarRegra(cena, mudancas),
    );
    expect(respostas.map(resultado)).toEqual([201, 200]);
    await conferirDinheiro(cena, 1, '5000.01');
  });
});

describe('baixa com multa × título', () => {
  it('editar o mesmo título, nas duas ordens → a primeira passa e a outra dá 409', async () => {
    const cena = await cenaComRegra();
    const [t1, t2] = [await titulo(cena), await titulo(cena)];
    const baixaAntes = await emOrdem(
      naConta(cena),
      async () => baixar(cena, t1, { multa: 100n }),
      async () => editarDescricao(cena, t1),
    );
    expect(baixaAntes.map(resultado)).toEqual([201, ALTERADO]);
    const edicaoAntes = await emOrdem(
      naConta(cena),
      async () => editarDescricao(cena, t2),
      async () => baixar(cena, t2, { multa: 100n }),
    );
    expect(edicaoAntes.map(resultado)).toEqual([200, ALTERADO]);
    await conferirDinheiro(cena, 1, '9899.00');
  });

  it('criar título na mesma conta, nas duas ordens → os dois passam', async () => {
    const cena = await cenaComRegra();
    const [t1, t2] = [await titulo(cena), await titulo(cena)];
    const [paga, criado] = await emOrdem(
      naConta(cena),
      async () => baixar(cena, t1, { multa: 100n }),
      async () => lancar(cena, '9000.00'),
    );
    expect(resultado(paga)).toBe(201);
    expect(tituloDe(statusDe(criado, 201)).status).toBe('aguardando_aprovacao');
    const [segundo, outraPaga] = await emOrdem(
      naConta(cena),
      async () => lancar(cena, '9000.01'),
      async () => baixar(cena, t2, { multa: 100n }),
    );
    expect([segundo, outraPaga].map(resultado)).toEqual([201, 201]);
    await conferirDinheiro(cena, 2, '9798.00');
  });

  it('duas parcelas ao mesmo tempo, cuja soma alcança a faixa → só uma passa', async () => {
    const cena = await cenaComRegra();
    const t = await titulo(cena, 2);
    const daParcela =
      (indice: number, versao = t.versao) =>
      async (): Promise<Response> =>
        baixar(cena, { ...t, versao }, { multa: 240_000n, parcelaId: t.parcelas[indice] });
    const respostas = await Promise.all([daParcela(0)(), daParcela(1)()]);
    expect(respostas.map(resultado)).toEqual(expect.arrayContaining([201, ALTERADO]));
    const quePerdeu = respostas.findIndex(({ status }) => status !== 201);

    const denovo = await daParcela(quePerdeu, t.versao + 1)();
    expect(erroDe(statusDe(denovo, 422)).detalhes).toEqual({
      limite: '2399.99',
      informado: '2400.00',
      excesso: '0.01',
      totalComEncargos: '5000.00',
    });
    await conferirDinheiro(cena, 1, '7500.00');
  });
});

describe('baixa com multa × tirar o módulo', () => {
  interface Plataforma {
    readonly admin: SessaoWeb;
    readonly planoId: string;
  }
  const plataforma = async (): Promise<Plataforma> => ({
    admin: await entrarComoAdmin(app, (await criarAdmin()).email),
    planoId: await criarPlano(['cobranca']),
  });
  const desligar = async ({ empresa }: Cena, { admin, planoId }: Plataforma): Promise<Response> =>
    postar(app, admin, { caminho: `/organizacoes/${empresa}/assinaturas`, corpo: { planoId } });

  it('a baixa antes: desligar espera; os dois passam', async () => {
    const [cena, daPlataforma] = [await cenaComRegra(), await plataforma()];
    const t = await titulo(cena);
    const respostas = await emOrdem(
      NO_LIVRO,
      async () => baixar(cena, t, { multa: 489_999n }),
      async () => desligar(cena, daPlataforma),
    );
    expect(respostas.map(resultado)).toEqual([201, 200]);
    await conferirDinheiro(cena, 1, '5000.01');
  });

  it('desligar antes: a baixa espera, relê os módulos e passa sem limite', async () => {
    const [cena, daPlataforma] = [await cenaComRegra(), await plataforma()];
    const t = await titulo(cena);
    const noPlano: Comando = ['select 1 from planos where id = $1 for update', [daPlataforma.planoId]];
    const respostas = await emOrdem(
      noPlano,
      async () => desligar(cena, daPlataforma),
      async () => baixar(cena, t, { multa: 490_000n }),
    );
    expect(respostas.map(resultado)).toEqual([200, 201]);
    await conferirDinheiro(cena, 1, '5000.00');
  });
});

describe('tudo solto', () => {
  /** O maior total com encargos entre os títulos da empresa que têm multa paga, e a soma do livro. */
  async function noFim({ empresa }: Cena): Promise<{ maior: string; pago: string; quantas: number }> {
    const { rows } = await dono.query<{ maior: string; pago: string; quantas: number }>(
      `select (select max(t.valor_total + e.multa)::text from titulos t
                 join (select p.titulo_id, sum(a.multa) as multa from movimentacao_alocacoes a
                         join parcelas p on p.id = a.parcela_id group by p.titulo_id) e on e.titulo_id = t.id
                where t.organizacao_id = $1) as maior,
              (select sum(valor)::text from movimentacoes where organizacao_id = $1) as pago,
              (select count(*)::int from movimentacoes where organizacao_id = $1) as quantas`,
      [empresa],
    );
    const [linha] = rows;
    if (linha === undefined) throw new Error('empresa sem movimentação');
    return linha;
  }

  it('baixas, edição, criação e regra mudando → nenhum 5xx, e nenhum título pago alcança a faixa', async () => {
    const cena = await cenaComRegra();
    const titulos = [await titulo(cena, 2), await titulo(cena, 2), await titulo(cena, 2)];
    const disputas = titulos.flatMap((t) => [
      baixar(cena, t, { multa: 240_000n }),
      baixar(cena, t, { multa: 240_000n, parcelaId: t.parcelas[1] }),
      editarDescricao(cena, t),
    ]);
    const [acima, semRival] = [await titulo(cena), await titulo(cena, 2)];
    const [barrada, livre, ...respostas] = await Promise.all([
      baixar(cena, acima, { multa: 490_000n }),
      baixar(cena, semRival, { multa: 240_000n }),
      ...disputas,
      lancar(cena, '9000.00'),
      lancar(cena, '9000.01'),
      mudarRegra(cena, { valorMinimo: '4000.00' }),
    ]);

    expect([barrada, livre].map(resultado)).toEqual([EXIGE, 201]);
    expect(respostas.filter(({ status }) => status >= 500).map(resultado)).toEqual([]);
    const pagas = respostas.slice(0, disputas.length).filter(({ status }) => status === 201).length + 1;
    const { maior, pago, quantas } = await noFim(cena);
    expect({ maior, quantas }).toEqual({ maior: '2600.00', quantas: pagas });
    const saldo = Dinheiro.deTexto('10000.00').subtrair(Dinheiro.deTexto(pago)).paraDecimal();
    expect(await saldoDe(cena.contaId)).toBe(saldo);
  });
});
