// S5.4a · POST /titulos com alçada, no Postgres real (RN-08, RN-09, RN-18; D60 e, f; D61 a, b; D62 c):
// quando o título nasce em aprovação, qual regra vale, o retrato, a auditoria e o campo `aprovacao`.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { Auditor, type RegistroDeAuditoria } from '../../../infra/auditoria/auditor.js';
import {
  criarMembro,
  porPapel,
  porPessoas,
  type RegraDoCenario,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  dono,
  encerrarPools,
  inserirAnalitica,
  inserirCategoria,
  inserirCentro,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import type { Tx } from '../../../infra/db/banco.js';
import { encerrarAssinatura, encerrarTudo, entrar, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro as criarPessoaLogavel } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  cenaDaAlcada,
  conferirAlcada,
  lancar,
  lancarOk,
  regraNa,
  solicitacoesNa,
} from './apoio-de-alcada.js';
import { cancelarOk } from './apoio-de-cancelamento.js';
import { auditoriasDaEdicao, type Cena, ler, recusaDe } from './apoio-de-edicao.js';
import {
  chave,
  contagensDa,
  corpoDe,
  criarComChave,
  criarPeloService,
  NADA,
  serviceDeTitulos,
} from './apoio-de-titulos.js';
import { referencias, tituloDe } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const encargos = { multa: '2', jurosAoMes: '1' };

/** Rateio por valor; cada linha [categoria, valor, centro]. */
const rateio = (...linhas: readonly (readonly [string, string, string?])[]): object => ({
  rateio: {
    modo: 'valor',
    linhas: linhas.map(([categoriaId, valor, centroDeCustoId]) => ({
      categoriaId,
      valor,
      ...(centroDeCustoId === undefined ? {} : { centroDeCustoId }),
    })),
  },
});

describe('RN-09: a base é o total das parcelas (D61 a)', () => {
  it.each<[string, object, boolean]>([
    ['4999.99', { valorMinimo: '5000.00' }, false],
    ['5000.00', { valorMinimo: '5000.00' }, true],
    ['5000.01', { valorMinimo: '5000.00' }, true],
    ['5000.00', { valorMinimo: null, valorMaximo: '5000.00' }, true],
    ['5000.01', { valorMinimo: null, valorMaximo: '5000.00' }, false],
    ['0.01', { valorMinimo: null }, true],
  ])('título de %s com a faixa %j → em aprovação: %s', async (valor, faixa, emAprovacao) => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena, faixa);

    await conferirAlcada(cena, await lancarOk(cena, valor), emAprovacao ? regra : null);
  });

  it('3 parcelas abaixo do limite que somam 5000.00 → em aprovação', async () => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena);
    const parcelamento = {
      modo: 'partes_iguais',
      valorTotal: '5000.00',
      quantidade: 3,
      primeiroVencimento: '2027-01-10',
      intervalo: { unidade: 'meses', quantidade: 1 },
    };

    await conferirAlcada(cena, await lancarOk(cena, '5000.00', { parcelamento }), regra);
  });

  it('multa e juros não somam; desconto não abate', async () => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena);
    const desconto = { desconto: '100.00', descontoAte: '2027-03-01' };

    const abaixo = await lancarOk(cena, '4999.99', { encargos });
    const comDesconto = await lancarOk(cena, '5000.00', { encargos: { ...encargos, ...desconto } });

    await conferirAlcada(cena, abaixo, null);
    await conferirAlcada(cena, comDesconto, regra);
  });

  it('título a receber nasce aberto, mesmo alcançado por uma regra sem limites', async () => {
    const cena = await cenaDaAlcada();
    await regraNa(cena, { valorMinimo: null });
    const receita = await inserirAnalitica({ organizacaoId: cena.ref.empresa, natureza: 'receita' });

    const t = await lancarOk(cena, '9000.00', { tipo: 'receber', ...rateio([receita, '9000.00']) });

    await conferirAlcada(cena, t, null);
  });
});

describe('RN-09: categoria e centro de custo (D61 a)', () => {
  it('regra na categoria avó e título na neta → em aprovação; em outra categoria → aberto', async () => {
    const cena = await cenaDaAlcada();
    const organizacaoId = cena.ref.empresa;
    const marketing = await inserirCategoria({ organizacaoId });
    const digital = await inserirCategoria({ organizacaoId, paiId: marketing });
    const ads = await inserirAnalitica({ organizacaoId, paiId: digital });
    const regra = await regraNa(cena, { categoriaIds: [marketing] });

    await conferirAlcada(cena, await lancarOk(cena, '9000.00', rateio([ads, '9000.00'])), regra);
    await conferirAlcada(cena, await lancarOk(cena, '9000.01'), null);
  });

  it('regra no centro pai e título no filho → em aprovação; sem centro → aberto', async () => {
    const cena = await cenaDaAlcada();
    const organizacaoId = cena.ref.empresa;
    const loja = await inserirCentro({ organizacaoId });
    const norte = await inserirCentro({ organizacaoId, paiId: loja });
    const regra = await regraNa(cena, { centroCustoIds: [loja] });
    const [categoria] = cena.ref.categorias;

    const noFilho = await lancarOk(cena, '9000.00', rateio([categoria, '9000.00', norte]));

    await conferirAlcada(cena, noFilho, regra);
    await conferirAlcada(cena, await lancarOk(cena, '9000.01'), null);
  });

  it('R$ 9.000,00 com só R$ 1.000,00 na categoria da regra → vale o total: em aprovação', async () => {
    const cena = await cenaDaAlcada();
    const [marketing, outra] = cena.ref.categorias;
    const regra = await regraNa(cena, { categoriaIds: [marketing] });

    const t = await lancarOk(cena, '9000.00', rateio([outra, '8000.00'], [marketing, '1000.00']));

    await conferirAlcada(cena, t, regra);
  });

  it('categoria e centro da regra em linhas diferentes não casam; na mesma linha, sim', async () => {
    const cena = await cenaDaAlcada();
    const [marketing, outra] = cena.ref.categorias;
    const { centroId } = cena.ref;
    const regra = await regraNa(cena, { categoriaIds: [marketing], centroCustoIds: [centroId] });

    const separados = rateio([marketing, '4500.00'], [outra, '4500.00', centroId]);
    const juntos = rateio([marketing, '4500.01', centroId], [outra, '4500.00']);

    await conferirAlcada(cena, await lancarOk(cena, '9000.00', separados), null);
    await conferirAlcada(cena, await lancarOk(cena, '9000.01', juntos), regra);
  });
});

describe('Qual regra vale (D60 e, D61 b)', () => {
  it('cada faixa leva à própria regra', async () => {
    const cena = await cenaDaAlcada();
    const media = await regraNa(cena, { valorMinimo: '1000.00', valorMaximo: '4999.99' });
    const alta = await regraNa(cena, { valorMinimo: '5000.00' });

    await conferirAlcada(cena, await lancarOk(cena, '999.99'), null);
    await conferirAlcada(cena, await lancarOk(cena, '4999.99'), media);
    await conferirAlcada(cena, await lancarOk(cena, '5000.00'), alta);
  });

  it('mais níveis vence prioridade; no mesmo número de níveis, a maior soma dos mínimos', async () => {
    const cena = await cenaDaAlcada();
    await regraNa(cena, { niveis: [porPapel(1, 1, 'aprovador')], prioridade: 9 });
    await regraNa(cena, {
      niveis: [porPapel(1, 1, 'aprovador'), porPapel(2, 1, 'aprovador')],
      prioridade: 5,
    });
    const exigente = await regraNa(cena, {
      niveis: [porPapel(1, 1, 'aprovador'), porPapel(2, 2, 'aprovador')],
    });

    await conferirAlcada(cena, await lancarOk(cena, '9000.00'), exigente);
  });

  it('exigência igual → a de maior prioridade; a inativa, de prioridade maior, não conta', async () => {
    const cena = await cenaDaAlcada();
    await regraNa(cena, { prioridade: 1 });
    const prioritaria = await regraNa(cena, { prioridade: 2 });
    await regraNa(cena, { prioridade: 3, ativo: false });

    await conferirAlcada(cena, await lancarOk(cena, '9000.00'), prioritaria);
  });

  it('regra de outra empresa nunca é escolhida (multiempresa)', async () => {
    const cena = await cenaDaAlcada();
    await regraNa(await cenaDaAlcada(), { valorMinimo: null, prioridade: 9 });

    await conferirAlcada(cena, await lancarOk(cena, '9000.00'), null);
  });
});

describe('Quem lança e o módulo', () => {
  it.each(['operador', 'financeiro'] as const)(
    '%s, sem permissão de ver regras, também cai na alçada',
    async (papel) => {
      const cena = await cenaDaAlcada();
      const regra = await regraNa(cena);
      const { email, usuarioId } = await criarPessoaLogavel(cena.ref.empresa, { papel });
      const ref = { ...cena.ref, usuarioId, sessao: await entrar(cena.app, email) };

      await conferirAlcada(cena, await lancarOk({ ...cena, ref }, '9000.00'), regra);
    },
  );

  it('D61 g: o criador é o único aprovador → nasce em aprovação, nunca aberto', async () => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena, { niveis: [porPessoas(1, 1, [cena.ref.usuarioId])] });

    await conferirAlcada(cena, await lancarOk(cena, '9000.00'), regra);
  });

  it('módulo desligado com regra ativa → aberto: nunca contratado e contrato encerrado', async () => {
    const app = novaApp();
    const semPlano = { app, ref: await referencias(app) };
    const encerrada = await cenaDaAlcada();
    await regraNa(semPlano);
    await regraNa(encerrada);
    await encerrarAssinatura(encerrada.assinaturaId);

    await conferirAlcada(semPlano, await lancarOk(semPlano, '9000.00'), null);
    await conferirAlcada(encerrada, await lancarOk(encerrada, '9000.00'), null);
  });
});

describe('Retrato e auditoria (D62 c, RN-18)', () => {
  it('retrato completo de dois níveis; mudar e desativar a regra depois não muda nada', async () => {
    const cena = await cenaDaAlcada();
    const { empresa, categorias, centroId } = cena.ref;
    const pessoas = [await criarMembro(empresa), await criarMembro(empresa)].sort();
    const niveis = [porPessoas(1, 2, pessoas), porPapel(2, 1, 'aprovador')];
    const filtros = { categoriaIds: [categorias[0]], centroCustoIds: [centroId] };
    const faixa = { valorMinimo: '5000.00', valorMaximo: '9000.50' };
    const regra = await regraNa(cena, { nome: 'Diretoria', niveis, ...faixa, ...filtros });

    const t = await lancarOk(cena, '9000.00', rateio([categorias[0], '9000.00', centroId]));
    const antes = await solicitacoesNa(empresa);
    await dono.query(
      `update regras_aprovacao set nome = 'Outra', ativo = false, valor_minimo = 1, versao = versao + 1 where id = $1`,
      [regra.id],
    );
    await dono.query('update regra_niveis set aprovacoes_minimas = 1 where regra_id = $1 and ordem = 1', [
      regra.id,
    ]);

    expect(antes).toEqual([
      {
        id: antes[0]?.id,
        titulo_id: t.id,
        numero: 1,
        regra_id: regra.id,
        regra_snapshot: {
          id: regra.id,
          nome: 'Diretoria',
          ...faixa,
          categoriaIds: filtros.categoriaIds,
          centroDeCustoIds: [centroId],
          niveis,
        },
        motivo: 'criacao',
        nivel_atual: 1,
        status: 'pendente',
        versao: 1,
      },
    ]);
    expect(await solicitacoesNa(empresa)).toEqual(antes);
    expect(tituloDe(await ler(cena, t.id))).toEqual(t);
    expect(t.aprovacao?.regra).toEqual({ id: regra.id, nome: 'Diretoria' });
  });

  it('titulo.criar e aprovacao.abrir em nome de quem lançou, no mesmo COMMIT; sem regra, só o título', async () => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena, { nome: 'Diretoria' });
    const { empresa, usuarioId } = cena.ref;

    const t = await lancarOk(cena, '9000.00');
    const [solicitacao] = await solicitacoesNa(empresa);
    const [abertura] = await auditoriasDaEdicao(solicitacao?.id ?? '');
    const doTitulo = await dono.query<{ transacao: string; depois: unknown }>(
      `select xmin::text as transacao, depois from auditoria_logs where acao = 'titulo.criar' and entidade_id = $1`,
      [t.id],
    );
    await lancarOk(cena, '10.00');

    expect(abertura).toEqual({
      acao: 'aprovacao.abrir',
      entidade_id: solicitacao?.id,
      usuario_id: usuarioId,
      antes: null,
      depois: { tituloId: t.id, numero: 1, motivo: 'criacao', regraId: regra.id, regraNome: 'Diretoria' },
      transacao: doTitulo.rows[0]?.transacao,
    });
    expect(doTitulo.rows).toMatchObject([{ depois: { status: 'aguardando_aprovacao' } }]);
    expect(await aberturasNa(empresa)).toBe(1);
  });
});

async function aberturasNa(empresa: string): Promise<number> {
  const { rowCount } = await dono.query(
    `select 1 from auditoria_logs where organizacao_id = $1 and acao = 'aprovacao.abrir'`,
    [empresa],
  );
  return rowCount ?? -1;
}

const FALHA = 'falha forçada na auditoria';

/** Grava a auditoria da ação dada e falha em seguida. */
class AuditorQueFalha extends Auditor {
  constructor(private readonly acao: string) {
    super();
  }

  override async registrar(tx: Tx, registro: RegistroDeAuditoria): Promise<void> {
    await super.registrar(tx, registro);
    if (registro.acao === this.acao) throw new Error(FALHA);
  }
}

describe('Tudo ou nada (RN-18)', () => {
  it.each(['aprovacao.abrir', 'titulo.criar'])(
    'falha logo depois de auditar %s → sem título, parcelas, rateio, solicitação nem auditoria',
    async (acao) => {
      const cena = await cenaDaAlcada();
      await regraNa(cena);
      const { ref } = cena;
      const service = serviceDeTitulos({ auditor: new AuditorQueFalha(acao) });

      const criacao = criarPeloService(service, ref, corpoDe(ref, '9000.00', '2027-03-10'));

      await expect(criacao).rejects.toThrow(FALHA);
      expect(await contagensDa(ref.empresa)).toEqual(NADA);
      expect(await solicitacoesNa(ref.empresa)).toEqual([]);
      expect(await aberturasNa(ref.empresa)).toBe(0);
    },
  );

  it('RN-07b: possível duplicidade sem confirmar → 422 e nenhuma solicitação nova; confirmada, abre a dela', async () => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena);
    await lancarOk(cena, '9000.00');

    const recusada = await lancar(cena, '9000.00');
    expect(recusaDe(recusada)).toMatchObject({ status: 422, codigo: 'possivel_duplicidade' });
    expect(await solicitacoesNa(cena.ref.empresa)).toHaveLength(1);

    const confirmacao = { confirmarDuplicidade: true, justificativa: 'Segunda via do mesmo mês' };
    await conferirAlcada(cena, await lancarOk(cena, '9000.00', confirmacao), regra);
  });

  it('mesma Idempotency-Key → o mesmo 201, um título e uma solicitação', async () => {
    const cena = await cenaDaAlcada();
    await regraNa(cena);
    const { app, ref } = cena;
    const pedido = { corpo: corpoDe(ref, '9000.00', '2027-03-10'), chave: chave() };
    const enviar = async (): Promise<Response> => criarComChave(app, ref.sessao, pedido);

    const [primeira, replay] = [await enviar(), await enviar()];

    expect([primeira.status, replay.status]).toEqual([201, 201]);
    expect(replay.body).toEqual(primeira.body);
    expect(tituloDe(primeira).status).toBe('aguardando_aprovacao');
    expect((await contagensDa(ref.empresa)).titulos).toBe(1);
    expect(await solicitacoesNa(ref.empresa)).toHaveLength(1);
    expect(await aberturasNa(ref.empresa)).toBe(1);
  });
});

describe('Campo `aprovacao` do título', () => {
  async function comRegra(): Promise<{ readonly cena: Cena; readonly regra: RegraDoCenario }> {
    const cena = await cenaDaAlcada();
    return { cena, regra: await regraNa(cena, { nome: 'Diretoria' }) };
  }

  it('pendente: só regra, níveis e data (nada de pessoa), igual no POST e no GET', async () => {
    const { cena } = await comRegra();
    const niveis = [porPapel(1, 1, 'aprovador'), porPapel(2, 1, 'admin_empresa')];
    const regra = await regraNa(cena, { nome: 'Dois níveis', niveis });

    const t = await lancarOk(cena, '9000.00');

    expect(t.aprovacao).toEqual({
      situacao: 'pendente',
      regra: { id: regra.id, nome: 'Dois níveis' },
      nivelAtual: 1,
      quantidadeDeNiveis: 2,
      abertaEm: t.criadoEm,
    });
    expect(t.aprovadoEm).toBeNull();
    expect(tituloDe(await ler(cena, t.id))).toEqual(t);
  });

  it('sem regra → null; cancelado em aprovação → null', async () => {
    const { cena } = await comRegra();

    const aberto = await lancarOk(cena, '10.00');
    const t = await lancarOk(cena, '9000.00');
    const cancelado = await cancelarOk({ ...cena, t });

    expect(aberto.aprovacao).toBeNull();
    expect(cancelado.aprovacao).toBeNull();
  });

  it.each<[string, string, string | null]>([
    ['aprovada', 'aberto', '2027-01-02T10:00:00.000Z'],
    ['rejeitada', 'rejeitado', null],
  ])('depois da decisão → %s', async (situacao, status, aprovadoEm) => {
    const { cena, regra } = await comRegra();
    const { id } = await lancarOk(cena, '9000.00');

    await levarTituloA(id, status, aprovadoEm);

    expect(tituloDe(await ler(cena, id))).toMatchObject({
      status,
      aprovadoEm,
      aprovacao: { situacao, regra: { id: regra.id, nome: 'Diretoria' }, quantidadeDeNiveis: 1 },
    });
  });

  it('a empresa B não vê o título em aprovação da A (404)', async () => {
    const { cena } = await comRegra();
    const t = await lancarOk(cena, '9000.00');

    const resposta = await ler(await cenaDaAlcada(), t.id);

    expect(recusaDe(resposta)).toMatchObject({ status: 404, codigo: 'nao_encontrado' });
  });
});
