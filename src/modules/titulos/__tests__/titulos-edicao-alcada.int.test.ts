// S5.4b · PATCH /titulos/:id com alçada, no Postgres real (RN-08, RN-10, RN-17, RN-18; D60, D61, D64):
// cenários E01 a E40 do finance-analyst. `editarNaAlcada` confere em toda edição status, aprovado_em,
// editor, versão, solicitações, auditoria e DTO; cada teste só diz o efeito esperado.
import { afterAll, describe, expect, it } from 'vitest';
import { linhaBancaria } from '../../../domain/titulos/__tests__/montar-linha.js';
import { inserirRegra, porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  dono,
  encerrarPools,
  inserirAnalitica,
  inserirPessoa,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarAssinatura, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { patchAgendamento } from './apoio-de-agendamento.js';
import { cancelarOk } from './apoio-de-cancelamento.js';
import {
  desativar,
  iguais,
  manual,
  parcela,
  parcelaEm,
  percentual,
  porValor,
  semEfeito,
} from './apoio-de-edicao.js';
import {
  aprovado,
  auditoriasCompletas,
  type CenaDaEdicao,
  cenaDaEdicao,
  cenaDe,
  comTotal,
  comVencimento,
  type EdicaoEsperada,
  editarNaAlcada,
  emAprovacao,
  fotografar,
  JUSTIFICATIVA,
  lancado,
  recusadaNaAlcada,
  rejeitado,
  T1,
  ultimaEdicao,
  VENCIMENTO,
} from './apoio-de-edicao-com-alcada.js';
import type { Titulo } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const VALOR_E_RATEIO = ['valor', 'rateio'];
const comTexto = (corpo: object): object => ({ ...corpo, justificativa: JUSTIFICATIVA });

const volta = (cena: CenaDaEdicao, campos: readonly string[]): EdicaoEsperada => ({
  efeito: 'volta',
  campos,
  regra: cena.r1,
  alcada: 'com_regra',
});
const reinicia = (cena: CenaDaEdicao, campos: readonly string[]): EdicaoEsperada => ({
  efeito: 'reinicia',
  campos,
  regra: cena.r1,
  alcada: 'com_regra',
});
const dispensa = (campos: readonly string[]): EdicaoEsperada => ({
  efeito: 'dispensa',
  campos,
  alcada: 'sem_regra',
});
const seguir = (campos: readonly string[], alcada: EdicaoEsperada['alcada']): EdicaoEsperada => ({
  efeito: 'edita',
  campos,
  alcada,
});
const NAO_SENSIVEL = seguir([], null);

/** Estados iniciais do parecer, com o total padrão de R$ 9.000,00. */
const estadoP = async (cena: CenaDaEdicao, valor = '9000.00', extra: object = {}): Promise<Titulo> =>
  emAprovacao(cena, await lancado(cena, valor, extra));
const estadoA = async (cena: CenaDaEdicao, valor = '9000.00', extra: object = {}): Promise<Titulo> =>
  aprovado(cena, await lancado(cena, valor, extra));

describe('Título em aprovação (RN-10; D60 c, d)', () => {
  it('E01: 9000 → 9500 reinicia pela mesma regra; E02: → 60000 reinicia pela R2', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoP(cena);
    const outro = await estadoP(cena, '9000.01');

    await editarNaAlcada(cena, { t, corpo: comTotal(t, '9500.00') }, reinicia(cena, VALOR_E_RATEIO));
    await editarNaAlcada(
      cena,
      { t: outro, corpo: comTotal(outro, '60000.00') },
      { ...reinicia(cena, VALOR_E_RATEIO), regra: cena.r2 },
    );
  });

  it.each(['4000.00', '4999.99'])(
    'E03/E05: 9000 → %s sai de toda regra: dispensada, aberto',
    async (valor) => {
      const cena = await cenaDaEdicao();
      const t = await estadoP(cena);

      const depois = await editarNaAlcada(cena, { t, corpo: comTotal(t, valor) }, dispensa(VALOR_E_RATEIO));

      expect(depois.aprovacao).toBeNull();
    },
  );

  it('E04: 9000 → 5000.00 (o limite) reinicia', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoP(cena);

    await editarNaAlcada(cena, { t, corpo: comTotal(t, '5000.00') }, reinicia(cena, VALOR_E_RATEIO));
  });

  it('E16: 5000.00 com desconto de 100.00 → a base não muda: reinicia, não dispensa', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoP(cena, '5000.00');
    const encargos = { multa: '0', jurosAoMes: '0', desconto: '100.00', descontoAte: VENCIMENTO };

    await editarNaAlcada(cena, { t, corpo: { encargos } }, reinicia(cena, ['encargos']));
  });

  it('E20: 4000 + 2000, sai a de 2000 → dispensada, aberto, parcela.cancelar', async () => {
    const cena = await cenaDaEdicao();
    const parcelamento = manual(parcela('4000.00', VENCIMENTO), parcela('2000.00', '2027-05-10'));
    const t = await estadoP(cena, '6000.00', { parcelamento });

    await editarNaAlcada(
      cena,
      { t, corpo: comTotal(t, '4000.00') },
      { ...dispensa(['valor', 'vencimento', 'rateio']), parcelasCanceladas: 1 },
    );
  });

  it('E32: 9000 → 9500 → 9000 reinicia duas vezes (nº 1 e nº 2 substituídas, nº 3 pendente)', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoP(cena);
    const esperada = reinicia(cena, VALOR_E_RATEIO);

    const t2 = await editarNaAlcada(cena, { t, corpo: comTotal(t, '9500.00') }, esperada);
    await editarNaAlcada(cena, { t: t2, corpo: comTotal(t2, '9000.00') }, esperada);

    const { solicitacoes } = await fotografar(t.id);
    expect(solicitacoes.map((s) => s.status)).toEqual(['substituida', 'substituida', 'pendente']);
  });
});

describe('Título aberto, nunca aprovado (D60 d, f)', () => {
  it('E06: 4000 → 9000 vai para aprovação, sem justificativa; E07: 4000 → 4500 segue aberto', async () => {
    const cena = await cenaDaEdicao();
    const t = await lancado(cena, '4000.00');
    const outro = await lancado(cena, '4000.01');

    await editarNaAlcada(cena, { t, corpo: comTotal(t, '9000.00') }, volta(cena, VALOR_E_RATEIO));
    await editarNaAlcada(
      cena,
      { t: outro, corpo: comTotal(outro, '4500.00') },
      seguir(VALOR_E_RATEIO, 'sem_regra'),
    );
  });

  it('E17: rateio de Aluguel para Ads com regra em Marketing → a regra vê o rateio final', async () => {
    const cena = await cenaDaEdicao();
    const marketing = await inserirRegra({
      organizacaoId: cena.ref.empresa,
      nome: 'Marketing',
      valorMinimo: '1000.00',
      categoriaIds: [cena.marketing],
      niveis: [porPessoas(1, 1, [cena.ana])],
    });
    const t = await lancado(cena, '4000.00');
    const corpo = { rateio: percentual([cena.ads, '100']) };

    await editarNaAlcada(cena, { t, corpo }, { ...volta(cena, ['rateio']), regra: marketing });
  });

  it('E33 (D60 f): regra criada depois não alcança o título até a próxima edição sensível', async () => {
    const cena = await cenaDaEdicao();
    const t = await lancado(cena, '4000.00');
    const nova = await inserirRegra({
      organizacaoId: cena.ref.empresa,
      nome: 'Nova',
      valorMinimo: '3000.00',
      niveis: [porPessoas(1, 1, [cena.ana])],
    });

    const t2 = await editarNaAlcada(cena, { t, corpo: { descricao: 'Loja nova' } }, NAO_SENSIVEL);
    await editarNaAlcada(
      cena,
      { t: t2, corpo: comVencimento(t2, '2027-04-20') },
      { ...volta(cena, ['vencimento']), regra: nova },
    );
  });

  it('E37 (RN-09): a receber, 9000 → 9500, segue aberto sem consultar regra', async () => {
    const cena = await cenaDaEdicao();
    const receita = await inserirAnalitica({ organizacaoId: cena.ref.empresa, natureza: 'receita' });
    const t = await lancado(cena, '9000.00', { tipo: 'receber', rateio: percentual([receita, '100']) });

    await editarNaAlcada(cena, { t, corpo: comTotal(t, '9500.00') }, seguir(VALOR_E_RATEIO, null));
  });
});

describe('Título aprovado (RN-10, RN-17; D64 b, c)', () => {
  it('E08: 9000 → 8500, menor, volta para aprovação; o texto e a aprovação perdida ficam na auditoria', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);

    const corpo = comTexto(comTotal(t, '8500.00'));
    await editarNaAlcada(cena, { t, corpo }, volta(cena, VALOR_E_RATEIO));

    expect(await ultimaEdicao(t.id)).toMatchObject({
      justificativa: JUSTIFICATIVA,
      aprovadoEm: null,
      valorTotal: '8500.00',
    });
  });

  it('E09: → 4000 segue aberto sem a marca de aprovado; E10: depois → 9000 volta sem justificativa', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);

    const corpo = comTexto(comTotal(t, '4000.00'));
    const t2 = await editarNaAlcada(cena, { t, corpo }, seguir(VALOR_E_RATEIO, 'sem_regra'));
    expect(t2.aprovacao).toBeNull();

    await editarNaAlcada(cena, { t: t2, corpo: comTotal(t2, '9000.00') }, volta(cena, VALOR_E_RATEIO));
  });

  it('E12: 60000 aprovado pela R2 (3 níveis) → 9000 volta pela R1 (2 níveis)', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena, '60000.00');

    const corpo = comTexto(comTotal(t, '9000.00'));
    await editarNaAlcada(cena, { t, corpo }, volta(cena, VALOR_E_RATEIO));
  });

  it('E13: 1 parcela → 3 de 3000, mesmo total; E14: 4000 + 5000 → 4500 + 4500', async () => {
    const cena = await cenaDaEdicao();
    const uma = await estadoA(cena);
    const duas = await estadoA(cena, '9000.00', {
      parcelamento: manual(parcela('4000.00', VENCIMENTO), parcela('5000.00', '2027-05-10')),
    });
    const em3 = manual(
      parcela('3000.00', VENCIMENTO, parcelaEm(uma, 0).id),
      parcela('3000.00', '2027-05-10'),
      parcela('3000.00', '2027-06-10'),
    );
    const meio = manual(
      parcela('4500.00', VENCIMENTO, parcelaEm(duas, 0).id),
      parcela('4500.00', '2027-05-10', parcelaEm(duas, 1).id),
    );

    await editarNaAlcada(
      cena,
      { t: uma, corpo: comTexto({ parcelamento: em3 }) },
      volta(cena, ['valor', 'vencimento']),
    );
    await editarNaAlcada(cena, { t: duas, corpo: comTexto({ parcelamento: meio }) }, volta(cena, ['valor']));
  });

  it('E15: só multa e juros → volta para aprovação pela mesma regra', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);
    const corpo = comTexto({ encargos: { multa: '2', jurosAoMes: '1' } });

    await editarNaAlcada(cena, { t, corpo }, volta(cena, ['encargos']));
  });

  it('E18/E19 (D54 k): rateio só reordenado conta; por percentual, 1 centavo troca de categoria', async () => {
    const cena = await cenaDaEdicao();
    const [aluguel] = cena.ref.categorias;
    const { ads } = cena;
    const doValor = porValor([aluguel, '6000.00'], [ads, '3000.00']);
    const v = await estadoA(cena, '9000.00', { rateio: doValor });
    const p = await estadoA(cena, '5000.01', { rateio: percentual([aluguel, '50'], [ads, '50']) });
    expect(p.rateio.linhas.map((l) => l.valor)).toEqual(['2500.00', '2500.01']);

    const porValorTrocado = comTexto({ rateio: porValor([ads, '3000.00'], [aluguel, '6000.00']) });
    await editarNaAlcada(cena, { t: v, corpo: porValorTrocado }, volta(cena, ['rateio']));
    const percentualTrocado = comTexto({ rateio: percentual([ads, '50'], [aluguel, '50']) });
    const depois = await editarNaAlcada(cena, { t: p, corpo: percentualTrocado }, volta(cena, ['rateio']));

    expect(depois.rateio.linhas.map((l) => [l.categoriaId, l.valor])).toEqual([
      [ads, '2500.00'],
      [aluguel, '2500.01'],
    ]);
  });

  it('E24: parcela idêntica reenviada sem id → outra parcela: volta para aprovação', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);
    const corpo = comTexto({ parcelamento: manual(parcela('9000.00', VENCIMENTO)) });

    await editarNaAlcada(
      cena,
      { t, corpo },
      { ...volta(cena, ['valor', 'vencimento']), parcelasCanceladas: 1 },
    );
  });

  it('E40: categoria desativada depois da aprovação não impede a edição', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);
    await desativar('categorias', cena.ref.categorias[0]);

    const corpo = comTexto(comVencimento(t, '2027-04-20'));
    await editarNaAlcada(cena, { t, corpo }, volta(cena, ['vencimento']));
  });
});

const linhaDe = (livre: string): string => linhaBancaria({ fator: '1777', valor: '0000900000', livre });
const LINHA = linhaDe('1234567890123456789012345');
const OUTRA_LINHA = linhaDe('9876543210987654321098765');

interface MudancaDeCampo {
  readonly caso: string;
  readonly campo: string;
  readonly nascido?: object;
  readonly corpo: (cena: CenaDaEdicao, t: Titulo) => Promise<object> | object;
}

const SENSIVEIS: readonly MudancaDeCampo[] = [
  { caso: 'vencimento', campo: 'vencimento', corpo: (_c, t) => comVencimento(t, '2027-04-20') },
  {
    caso: 'fornecedor',
    campo: 'pessoa',
    corpo: async (c) => ({
      pessoaId: await inserirPessoa({ organizacaoId: c.ref.empresa, ehFornecedor: true }),
    }),
  },
  {
    caso: 'centro de custo',
    campo: 'rateio',
    corpo: ({ ref }) => ({
      rateio: {
        modo: 'percentual',
        linhas: [{ categoriaId: ref.categorias[0], centroDeCustoId: ref.centroId, percentual: '100' }],
      },
    }),
  },
  { caso: 'incluir a linha', campo: 'linhaDigitavel', corpo: () => ({ linhaDigitavel: LINHA }) },
  {
    caso: 'trocar a linha',
    campo: 'linhaDigitavel',
    nascido: { linhaDigitavel: LINHA },
    corpo: () => ({ linhaDigitavel: OUTRA_LINHA }),
  },
  {
    caso: 'remover a linha',
    campo: 'linhaDigitavel',
    nascido: { linhaDigitavel: LINHA },
    corpo: () => ({ linhaDigitavel: null }),
  },
];

const NAO_SENSIVEIS: readonly (readonly [string, (cena: CenaDaEdicao) => object])[] = [
  ['descrição', () => ({ descricao: 'Aluguel da loja nova' })],
  ['nº do documento', () => ({ documentoNumero: 'NF 77' })],
  ['competência', () => ({ competencia: '2027-04' })],
  ['conta prevista', ({ ref }) => ({ contaPrevistaId: ref.contaId })],
];

describe('Campos (RN-10; D60 a, b)', () => {
  it.each(SENSIVEIS)('E21: só $caso de título aprovado → exige justificativa e volta', async (mudanca) => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena, '9000.00', mudanca.nascido);
    const corpo = await mudanca.corpo(cena, t);

    const erro = await recusadaNaAlcada(cena, t, corpo);
    await editarNaAlcada(cena, { t, corpo: comTexto(corpo) }, volta(cena, [mudanca.campo]));

    expect(erro).toEqual({
      status: 422,
      codigo: 'justificativa_obrigatoria',
      detalhes: { minimo: 10, camposSensiveis: [mudanca.campo] },
    });
  });

  it.each(NAO_SENSIVEIS)(
    'E22: só %s → aprovação intacta, em aprovado e em aprovação',
    async (_caso, corpo) => {
      const cena = await cenaDaEdicao();
      const a = await estadoA(cena);
      const p = await estadoP(cena, '9000.01');

      const a2 = await editarNaAlcada(cena, { t: a, corpo: corpo(cena) }, NAO_SENSIVEL);
      const p2 = await editarNaAlcada(cena, { t: p, corpo: corpo(cena) }, NAO_SENSIVEL);

      expect([a2.aprovadoEm, a2.aprovacao?.situacao]).toEqual([T1, 'aprovada']);
      expect([p2.aprovacao?.situacao, p2.aprovacao?.nivelAtual]).toEqual(['pendente', 2]);
    },
  );

  it('E23: duas parcelas no mesmo dia trocam só de número → aprovação intacta', async () => {
    const cena = await cenaDaEdicao();
    const [a, b] = [parcela('4000.00', VENCIMENTO), parcela('5000.00', VENCIMENTO)];
    const t = await estadoA(cena, '9000.00', { parcelamento: manual(a, b) });
    const [p1, p2] = [parcelaEm(t, 0), parcelaEm(t, 1)];
    const trocadas = manual(parcela(p2.valor, VENCIMENTO, p2.id), parcela(p1.valor, VENCIMENTO, p1.id));

    const depois = await editarNaAlcada(cena, { t, corpo: { parcelamento: trocadas } }, NAO_SENSIVEL);

    expect(depois.parcelas.map((p) => [p.numero, p.id])).toEqual([
      [1, p2.id],
      [2, p1.id],
    ]);
  });

  it('E25: 9000 "para" 9000, com justificativa → nada gravado', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);
    const antes = await fotografar(t.id);

    await semEfeito({ ...cena.bia, t }, comTexto(comTotal(t, '9000.00')));

    expect(await fotografar(t.id)).toEqual(antes);
  });

  it('E29: só a descrição, com justificativa → 200 e o texto vai para a auditoria', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);

    await editarNaAlcada(cena, { t, corpo: comTexto({ descricao: 'Loja nova' }) }, NAO_SENSIVEL);

    expect(await ultimaEdicao(t.id)).toMatchObject({ justificativa: JUSTIFICATIVA });
  });
});

describe('Justificativa e duplicidade (RN-17, RN-07b)', () => {
  it('E26: ausente, curta ou só espaços → 422; 501 → 400; 10 caracteres → 200', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);
    const total = comTotal(t, '8500.00');

    for (const texto of [{}, { justificativa: '123456789' }, { justificativa: ' 12345678 '.padEnd(20) }]) {
      expect(await recusadaNaAlcada(cena, t, { ...total, ...texto })).toEqual({
        status: 422,
        codigo: 'justificativa_obrigatoria',
        detalhes: { minimo: 10, camposSensiveis: VALOR_E_RATEIO },
      });
    }
    const longa = await recusadaNaAlcada(cena, t, { ...total, justificativa: 'x'.repeat(501) });
    expect(longa.status).toBe(400);

    const corpo = { ...total, justificativa: '1234567890' };
    await editarNaAlcada(cena, { t, corpo }, volta(cena, VALOR_E_RATEIO));
  });

  it('E27: a justificativa da edição não confirma a duplicidade → 422; E28: confirmada, fica nos dois', async () => {
    const cena = await cenaDaEdicao();
    const outro = await lancado(cena, '8500.00');
    const t = await estadoA(cena);
    const corpo = comTexto(comTotal(t, '8500.00'));

    const erro = await recusadaNaAlcada(cena, t, corpo);
    expect(erro).toMatchObject({
      status: 422,
      codigo: 'possivel_duplicidade',
      detalhes: { existentes: [{ tituloId: outro.id }] },
    });

    await editarNaAlcada(
      cena,
      { t, corpo: { ...corpo, confirmarDuplicidade: true } },
      { ...volta(cena, VALOR_E_RATEIO), confirmaDuplicidade: true },
    );
    const registros = await auditoriasCompletas(t.id);
    const comOTexto = registros.filter((r) => r.depois.justificativa === JUSTIFICATIVA).map((r) => r.acao);
    expect(comOTexto).toEqual(['titulo.editar', 'titulo.confirmar_duplicidade']);
  });
});

describe('Segregação (RN-08)', () => {
  it('E30: depois da edição de Bia, Davi muda só a descrição → os editores continuam só Bia', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);
    const corpo = comTexto(comTotal(t, '8500.00'));
    const t2 = await editarNaAlcada(cena, { t, corpo }, volta(cena, VALOR_E_RATEIO));
    const por = { cena: await cenaDe(cena, cena.davi.email), usuarioId: cena.davi.usuarioId };

    await editarNaAlcada(cena, { t: t2, corpo: { descricao: 'Loja nova' }, por }, NAO_SENSIVEL);

    expect((await fotografar(t.id)).editores).toEqual([cena.biaId]);
  });

  it('E31 (D61 g): o único aprovador do nível 2 edita → reinicia e aguarda, com ele como editor', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoP(cena);
    const por = { cena: await cenaDe(cena, cena.davi.email), usuarioId: cena.davi.usuarioId };

    await editarNaAlcada(cena, { t, corpo: comTotal(t, '9500.00'), por }, reinicia(cena, VALOR_E_RATEIO));
  });
});

describe('Regra desativada, módulo desligado e rejeitado', () => {
  it('E34: a R1 é desativada → descrição não mexe na solicitação; vencimento dispensa', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoP(cena);
    await dono.query('update regras_aprovacao set ativo = false where id = $1', [cena.r1.id]);

    const t2 = await editarNaAlcada(cena, { t, corpo: { descricao: 'Loja nova' } }, NAO_SENSIVEL);
    await editarNaAlcada(cena, { t: t2, corpo: comVencimento(t2, '2027-04-20') }, dispensa(['vencimento']));
  });

  it('E35: aprovado com o módulo desligado → segue aberto, sem marca, e exige justificativa', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);
    await encerrarAssinatura(cena.assinaturaId);
    const corpo = comTotal(t, '9500.00');

    const erro = await recusadaNaAlcada(cena, t, corpo);
    await editarNaAlcada(cena, { t, corpo: comTexto(corpo) }, seguir(VALOR_E_RATEIO, 'modulo_desligado'));

    expect(erro.codigo).toBe('justificativa_obrigatoria');
  });

  it('E36: em aprovação com o módulo desligado, 1 centavo a mais → reinicia, não dispensa', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoP(cena);
    await encerrarAssinatura(cena.assinaturaId);

    await editarNaAlcada(cena, { t, corpo: comTotal(t, '9000.01') }, reinicia(cena, VALOR_E_RATEIO));
  });

  it.each(['8500.00', '4000.00'])('E11 (RN-12): rejeitado, 9000 → %s, continua rejeitado', async (valor) => {
    const cena = await cenaDaEdicao();
    const t = await rejeitado(cena, await lancado(cena, '9000.00'));

    const depois = await editarNaAlcada(cena, { t, corpo: comTotal(t, valor) }, seguir(VALOR_E_RATEIO, null));

    expect(depois.aprovacao?.situacao).toBe('rejeitada');
  });
});

describe('Cancelar e agendar não são edição sensível', () => {
  it('E38 (RN-05): cancelar em aprovação, com parcelas → título, parcelas e solicitação cancelados', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoP(cena, '9000.00', { parcelamento: iguais('9000.00', 3, VENCIMENTO) });

    const depois = await cancelarOk({ ...cena.bia, t });

    expect(depois.parcelas.map((p) => p.status)).toEqual(Array(3).fill('cancelada'));
    expect((await fotografar(t.id)).solicitacoes.map((s) => s.status)).toEqual(['cancelada']);
  });

  it('E38: cancelar aprovado → a solicitação segue aprovada', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);

    await cancelarOk({ ...cena.bia, t });

    expect((await fotografar(t.id)).solicitacoes.map((s) => s.status)).toEqual(['aprovada']);
  });

  it('E39 (P-39): agendar data e conta não muda status, aprovado_em, editor nem solicitação', async () => {
    const cena = await cenaDaEdicao();
    const titulos = [await estadoP(cena), await estadoA(cena, '9000.01')];

    for (const t of titulos) {
      const antes = await fotografar(t.id);
      const corpo = { versao: 1, dataProgramada: '2027-04-08', contaPrevistaId: cena.ref.contaId };
      const { app, ref } = cena.bia;
      const resposta = await patchAgendamento(app, ref.sessao, { id: parcelaEm(t, 0).id, corpo });

      expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
      expect(await fotografar(t.id)).toEqual({ ...antes, versao: antes.versao + 1 });
    }
  });
});
