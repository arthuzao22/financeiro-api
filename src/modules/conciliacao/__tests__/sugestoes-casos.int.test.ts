// S7.6 (QA) · casos escritos à mão, em centavos: bordas da janela na virada de mês e de ano, texto, estorno,
// parcela em cada situação, conta de caixa, o que a resposta não pode trazer e a prova de que nada é gravado.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { cancelarTitulo, levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import {
  type Cena,
  DOCUMENTO,
  emDezembro,
  type Item,
  noExtrato,
  novaCenaDeConciliacao,
  novaParcela,
  pagamento,
  pagina,
  pedir,
  sugeridas,
  tudo,
} from './apoio-das-sugestoes.js';
import {
  apagarTitulosDiretos,
  carregar,
  DOCUMENTO_DO_EXTRATO,
  FITID_SECRETO,
  type LinhaCrua,
  novaLinha,
  novaMovimentacao,
  novaParcelaCrua,
  type ParcelaCrua,
} from './carga-direta.js';
import { dataDe, diaDe } from './referencia-das-sugestoes.js';

const app = novaApp();
let cena: Cena;

beforeAll(async () => {
  cena = await novaCenaDeConciliacao(app);
});

afterAll(async () => {
  await apagarTitulosDiretos();
  await encerrarTudo();
  await encerrarPools();
}, 60_000);

/** `pontos confiança` de cada sugestão, por linha. */
async function notas(daCena: Cena): Promise<Map<string, string[]>> {
  const { itens } = await tudo(daCena, 200);
  const nota = ({ pontos, confianca }: Item['sugestoes'][number]): string => `${String(pontos)} ${confianca}`;
  return new Map(itens.map(({ linha, sugestoes }) => [linha.id, sugestoes.map(nota)]));
}

interface Caso {
  readonly linha: LinhaCrua;
  readonly parcela: LinhaCrua;
  readonly pontos: number | null;
  readonly data: string;
  readonly candidata: string;
  readonly centavos: number;
}

describe('janela de três dias', () => {
  const DATAS = [
    '2026-11-30',
    '2026-12-01',
    '2026-12-31',
    '2027-01-01',
    '2027-02-28',
    '2027-03-01',
    '2028-02-29',
  ];
  /** Da candidata quatro dias antes da linha até a de quatro dias depois. */
  const PONTOS = [null, 57, 65, 72, 80, 72, 65, 57, null];

  /** Uma linha para o livro e uma, R$ 500,00 acima, para a parcela; cada caso com um valor só dele. */
  function casosDa(data: string, i: number): Caso[] {
    return PONTOS.map((pontos, j) => {
      const centavos = -(10_000 + i * 100 + j);
      const linha = novaLinha({ data, centavos });
      const parcela = novaLinha({ data, centavos: centavos - 50_000 });
      return { linha, parcela, pontos, data, centavos, candidata: dataDe(diaDe(data) + j - 4) };
    });
  }

  it('dos dois lados, na virada de mês, de ano e em 29/02, no livro e nas parcelas', async () => {
    const daVez = await novaCenaDeConciliacao(app);
    const casos = DATAS.flatMap(casosDa);
    await carregar(daVez, {
      linhas: casos.flatMap(({ linha, parcela }) => [linha, parcela]),
      movimentacoes: casos.map(({ centavos, candidata }) => novaMovimentacao({ centavos, data: candidata })),
      parcelas: casos.map(({ centavos, candidata }) =>
        novaParcelaCrua({ pessoaId: daVez.pessoaId, valor: 50_000 - centavos, vencimento: candidata }),
      ),
    });
    const lidas = await notas(daVez);
    for (const { linha, parcela, pontos, data, candidata } of casos) {
      const caso = `linha ${data}, candidata ${candidata}`;
      const noLivro = pontos === null ? [] : [`${String(pontos)} ${pontos === 80 ? 'alta' : 'media'}`];
      expect(lidas.get(linha.id), caso).toEqual(noLivro);
      expect(lidas.get(parcela.id), `parcela, ${caso}`).toEqual(
        pontos === null ? [] : [`${String(pontos)} media`],
      );
    }
  });
});

describe('texto', () => {
  /** A pessoa é a Padaria do Bairro Azul Ltda: três palavras contam. */
  const casos = [
    ['PIX PADARIA DO BAIRRO AZUL', 0, '100 alta'],
    ['Pix: azul, bairro/padaria', 1, '92 alta'],
    ['PADARIA BAIRRO AZUL', 2, '85 alta'],
    ['PADARIA BAIRRO AZUL', 3, '77 media'],
    ['PIX PADARIA AZUL', 0, '90 alta'],
    ['PIX PADARIA AZUL', 1, '82 media'],
    ['PIX PADARIA', 0, '80 alta'],
    ['PADA\u0301RIA BAÍRRO ÁZUL', 1, '92 alta'],
    ['CNPJ 11.222.333/0001-81', 1, '92 alta'],
    ['CNPJ 11.222.333/0001-82', 1, '72 media'],
    ['911222333000181', 1, '72 media'],
  ] as const;

  it.each(casos)('%s, a %i dia(s): %s', async (descricao, dias, esperado) => {
    const centavos = -(20_000 + casos.findIndex((caso) => caso[0] === descricao && caso[1] === dias));
    const linha = novaLinha({ centavos, descricao });
    const { pessoaId } = cena;
    const pagamentoCru = { centavos, tipo: 'pagamento', pessoaId, data: emDezembro(10 + dias) };
    await carregar(cena, { linhas: [linha], movimentacoes: [novaMovimentacao(pagamentoCru)] });
    expect((await notas(cena)).get(linha.id)).toEqual([esperado]);
  });

  it('o nome pela metade não faz alta, mas tira a folga da outra', async () => {
    const linha = novaLinha({ centavos: -21_000, descricao: 'PADARIA AZUL' });
    const parcial = { tipo: 'pagamento', pessoaId: cena.pessoaId, data: emDezembro(11) };
    const movimentacoes = [{}, parcial].map((m) => novaMovimentacao({ centavos: -21_000, ...m }));
    await carregar(cena, { linhas: [linha], movimentacoes });
    expect((await notas(cena)).get(linha.id)).toEqual(['82 media', '80 media']);
  });
});

describe('estorno pela rota (D83 k)', () => {
  it('de recebimento: a estornada e o estorno, cada um no seu lado, e a parcela reaberta por último', async () => {
    const titulo = await novaParcela(cena, { tipo: 'receber', centavos: 30_000n, dia: 10 });
    const corpo = { contaId: cena.contaId, valorPago: '300.00', dataEfetiva: emDezembro(10) };
    const { baixa } = await pagarOk(cena, titulo, corpo);
    const [entrou = '', saiu = ''] = await noExtrato(cena, [
      { centavos: 30_000n, dia: 10 },
      { centavos: -30_000n, dia: 11 },
    ]);
    expect(await sugeridas(cena, entrou)).toEqual([[baixa.id, 80, 'alta']]);
    const { estorno } = await estornarOk(cena, baixa.id, { dataEfetiva: emDezembro(11) });
    expect(await sugeridas(cena, entrou)).toEqual([
      [baixa.id, 80, 'media'],
      [titulo.parcelas[0], 80, 'media'],
    ]);
    expect(await sugeridas(cena, saiu)).toEqual([[estorno.id, 80, 'media']]);
  });

  it('o estorno conta no empate: o pagamento de mesmo valor perde a alta', async () => {
    const titulo = await novaParcela(cena, { tipo: 'receber', centavos: 31_000n, dia: 28 });
    const corpo = { contaId: cena.contaId, valorPago: '310.00', dataEfetiva: emDezembro(10) };
    const { baixa } = await pagarOk(cena, titulo, corpo);
    const pago = await pagamento(cena, 31_000n);
    const [linha = ''] = await noExtrato(cena, [{ centavos: -31_000n }]);
    expect(await sugeridas(cena, linha)).toEqual([[pago, 80, 'alta']]);
    const { estorno } = await estornarOk(cena, baixa.id, { dataEfetiva: emDezembro(10) });
    const empatadas = [pago, estorno.id].sort().map((id) => [id, 80, 'media']);
    expect(await sugeridas(cena, linha)).toEqual(empatadas);
  });
});

/** Uma linha por caso; de cada uma, `saldo valorNaData pontos` da parcela, ou nada. */
async function daParcela(
  dados: Partial<ParcelaCrua>,
  linhas: readonly (readonly [dia: number, centavos: number])[],
): Promise<string[]> {
  const parcela = novaParcelaCrua({ pessoaId: cena.pessoaId, ...dados });
  const cruas = linhas.map(([dia, centavos]) => novaLinha({ data: emDezembro(dia), centavos }));
  await carregar(cena, { linhas: cruas, parcelas: [parcela] });
  const { itens } = await tudo(cena, 200);
  const porId = new Map(itens.map((item) => [item.linha.id, item]));
  return cruas.map(({ id }) => {
    const sugestao = porId.get(id)?.sugestoes.find((uma) => uma.id === parcela.id);
    if (sugestao?.parcela === null || sugestao === undefined) return '';
    return `${sugestao.parcela.saldo} ${sugestao.parcela.valorNaData} ${String(sugestao.pontos)}`;
  });
}

describe('parcela', () => {
  it('vencida: multa e juros do dia de cada linha, e não de hoje', async () => {
    // Vence na terça, 8: multa de 2% (2.000) e juros de 1% ao mês (33, 67 e 100).
    const dados = { valor: 100_000, vencimento: emDezembro(8), multa: 200, juros: 100 };
    const linhas = [
      [8, -100_000],
      [9, -102_033],
      [10, -102_067],
      [11, -102_100],
      [9, -102_067],
      [10, -102_033],
      [12, -102_133],
      [10, 102_067],
    ] as const;
    expect(await daParcela(dados, linhas)).toEqual([
      '1000.00 1000.00 80',
      '1000.00 1020.33 72',
      '1000.00 1020.67 65',
      '1000.00 1021.00 57',
      '',
      '',
      '',
      '',
    ]);
  });

  it('vence no sábado: sem encargos até segunda; na terça, três dias de juros', async () => {
    const dados = { valor: 110_000, vencimento: emDezembro(12), multa: 200, juros: 100 };
    const linhas = [
      [14, -110_000],
      [14, -112_273],
      [15, -112_310],
    ] as const;
    expect(await daParcela(dados, linhas)).toEqual(['1100.00 1100.00 65', '', '1100.00 1123.10 57']);
  });

  it('paga em parte e vencida: encargos só sobre o saldo, e sem o desconto', async () => {
    const parcial = { valor: 120_000, baixado: 45_000, status: 'parcial', vencimento: emDezembro(8) };
    const vencida = { ...parcial, multa: 200, juros: 100 };
    // 75.000 + 1.500 + 50.
    expect(await daParcela(vencida, [[10, -76_550]])).toEqual(['750.00 765.50 65']);
    const comDesconto = { ...parcial, baixado: 44_000, desconto: 1_000, descontoAte: emDezembro(8) };
    const linhas = [
      [7, -75_000],
      [7, -76_000],
    ] as const;
    expect(await daParcela(comDesconto, linhas)).toEqual(['', '760.00 760.00 72']);
  });

  it('desconto até a data, inclusive: depois dela, só o valor cheio', async () => {
    const dados = {
      valor: 130_000,
      vencimento: emDezembro(11),
      desconto: 1_500,
      descontoAte: emDezembro(10),
    };
    const linhas = [
      [10, -128_500],
      [10, -130_000],
      [11, -128_500],
      [11, -130_000],
    ] as const;
    expect(await daParcela(dados, linhas)).toEqual([
      '1300.00 1285.00 72',
      '1300.00 1285.00 72',
      '',
      '1300.00 1300.00 80',
    ]);
  });

  it('agendada: vale a data mais perto da linha, uma vez só', async () => {
    const dados = { valor: 140_000, vencimento: emDezembro(12), agendada: emDezembro(9) };
    const linhas = [
      [9, -140_000],
      [11, -140_000],
      [6, -140_000],
      [5, -140_000],
      [15, -140_000],
    ] as const;
    expect(await daParcela(dados, linhas)).toEqual([
      '1400.00 1400.00 80',
      '1400.00 1400.00 72',
      '1400.00 1400.00 57',
      '',
      '1400.00 1400.00 57',
    ]);
    const { itens } = await tudo(cena, 200);
    for (const { linha, sugestoes } of itens) {
      expect(new Set(sugestoes.map(({ id }) => id)).size, linha.id).toBe(sugestoes.length);
    }
  });

  it('o lado vem do sinal: a pagar só na saída, a receber só na entrada', async () => {
    const linhas = [
      [10, -150_000],
      [10, 150_000],
    ] as const;
    const sim = '1500.00 1500.00 80';
    expect(await daParcela({ valor: 150_000, tipo: 'pagar' }, linhas)).toEqual([sim, '']);
    expect(await daParcela({ valor: 150_000, tipo: 'receber' }, linhas)).toEqual(['', sim]);
  });

  it('pelo ciclo real: some em aprovação, volta aprovada, some cancelada', async () => {
    const { tituloId, parcelas } = await novaParcela(cena, { tipo: 'pagar', centavos: 160_000n, dia: 10 });
    const [linha = ''] = await noExtrato(cena, [{ centavos: -160_000n }]);
    const sugerida = [[parcelas[0], 80, 'media']];
    expect(await sugeridas(cena, linha)).toEqual(sugerida);
    await levarTituloA(tituloId, 'aguardando_aprovacao');
    expect(await sugeridas(cena, linha)).toEqual([]);
    await levarTituloA(tituloId, 'aberto', '2026-12-05T12:00:00Z');
    expect(await sugeridas(cena, linha)).toEqual(sugerida);
    await cancelarTitulo(tituloId);
    expect(await sugeridas(cena, linha)).toEqual([]);
  });

  it('liquidada (saldo zero) ou cancelada, com o título ainda aberto: não é sugerida', async () => {
    for (const status of ['liquidada', 'cancelada']) {
      const fora = { valor: 170_000, status, baixado: status === 'liquidada' ? 170_000 : 0 };
      expect(await daParcela(fora, [[10, -170_000]]), status).toEqual(['']);
    }
  });
});

describe('o que não sai e o que não muda', () => {
  it('conta de caixa, que não importa extrato: lista vazia', async () => {
    const contaId = await inserirConta({ organizacaoId: cena.empresa, tipo: 'caixa' });
    expect(await pagina({ ...cena, contaId })).toEqual({ dados: [], meta: { proximoCursor: null } });
  });

  it('nem documento, FITID, conta ou dado bancário', async () => {
    const daVez = await novaCenaDeConciliacao(app);
    const { pessoaId, contaId } = daVez;
    await dono.query(`update contas_financeiras set conta = '99887766' where id = $1`, [contaId]);
    await carregar(daVez, {
      linhas: [novaLinha()],
      movimentacoes: [novaMovimentacao({ tipo: 'pagamento', pessoaId })],
      parcelas: [novaParcelaCrua({ pessoaId })],
    });
    const resposta = await pedir(daVez);
    const { dados } = await pagina(daVez);
    expect(dados[0]?.sugestoes.map(({ tipo }) => tipo)).toEqual(['movimentacao', 'parcela']);
    for (const segredo of [
      DOCUMENTO,
      FITID_SECRETO,
      DOCUMENTO_DO_EXTRATO,
      '99887766',
      daVez.empresa,
      contaId,
    ]) {
      expect(resposta.text).not.toContain(segredo);
    }
    expect(resposta.text).not.toMatch(/fitid|cnpj|cpf|pix_|chavePix|bancari|impressao/i);
  });

  it('RN-19: nenhuma linha de nenhuma tabela da empresa é criada nem regravada', async () => {
    const { rows: tabelas } = await dono.query<{ tabela: string }>(
      `select c.table_name as tabela from information_schema.columns c
         join information_schema.tables t using (table_schema, table_name)
        where c.table_schema = 'public' and c.column_name = 'organizacao_id' and t.table_type = 'BASE TABLE'
        order by 1`,
    );
    expect(tabelas.length).toBeGreaterThan(20);
    const retrato = async (): Promise<string[]> => {
      const digitais: string[] = [];
      for (const { tabela } of tabelas) {
        const { rows } = await dono.query<{ digital: string }>(
          `select count(*) || ' ' || coalesce(md5(string_agg(t.xmin::text || t::text, '' order by t::text)), '')
                  as digital
             from ${tabela} t where organizacao_id = $1`,
          [cena.empresa],
        );
        digitais.push(`${tabela} ${rows[0]?.digital ?? ''}`);
      }
      return digitais;
    };
    const antes = await retrato();
    await tudo(cena, 7);
    await pedir(cena, { cursor: 'xyz' });
    expect(await retrato()).toEqual(antes);
  });

  it('sem sessão: 401, sem dados', async () => {
    const resposta = await pedir(cena, {}, { ...cena.sessao, sid: 'nenhuma' });
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).not.toBe('');
    expect(resposta.body).not.toHaveProperty('dados');
  });
});
