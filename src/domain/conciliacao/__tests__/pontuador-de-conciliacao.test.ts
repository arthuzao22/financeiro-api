// Nomes, documentos e valores fictícios.
import { describe, expect, it } from 'vitest';
import { encargosSugeridos } from '../../baixas/baixa-sugerida.js';
import { RegraDeEncargos } from '../../titulos/regra-de-encargos.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { Documento } from '../../valores/documento.js';
import { Percentual } from '../../valores/percentual.js';
import type { Candidata, LinhaPendente, PessoaDaCandidata } from '../candidata.js';
import { criteriosDeConciliacao } from '../criterios-de-conciliacao.js';
import { MovimentacaoCandidata, type DadosDaMovimentacao } from '../movimentacao-candidata.js';
import { ParcelaCandidata, type DadosDaParcela } from '../parcela-candidata.js';
import { PontuadorDeConciliacao } from '../pontuador-de-conciliacao.js';

const dia = (numero: number): DataDeNegocio => DataDeNegocio.deCampos(2026, 12, numero);
const centavos = (valor: bigint): Dinheiro => Dinheiro.deCentavos(valor);
const SEM_ENCARGOS = { multa: Dinheiro.zero(), juros: Dinheiro.zero(), desconto: Dinheiro.zero() };
const PADARIA: PessoaDaCandidata = {
  nome: 'Padaria do Bairro Azul Ltda',
  documento: Documento.criar('11.222.333/0001-81'),
};

const linha = (dados: Partial<LinhaPendente> = {}): LinhaPendente => ({
  id: 'l1',
  data: dia(10),
  valor: centavos(-100000n),
  descricao: 'PIX ENVIADO',
  ...dados,
});
const mov = (id: string, dados: Partial<DadosDaMovimentacao> = {}): Candidata =>
  new MovimentacaoCandidata({
    id,
    tipo: 'pagamento',
    sentido: 'saida',
    valor: centavos(100000n),
    dataEfetiva: dia(10),
    pessoa: PADARIA,
    estornada: false,
    ...dados,
  });
const parcela = (id: string, dados: Partial<DadosDaParcela> = {}): Candidata =>
  new ParcelaCandidata({
    id,
    tipo: 'pagar',
    saldoDoPrincipal: centavos(100000n),
    encargosEm: () => SEM_ENCARGOS,
    dataProgramada: null,
    vencimento: dia(10),
    pessoa: PADARIA,
    ...dados,
  });

const pontuador = new PontuadorDeConciliacao(criteriosDeConciliacao());
/** Por linha, as sugestões como `id:pontos:confiança`. */
const sugerir = (
  linhas: readonly LinhaPendente[],
  candidatas: readonly Candidata[],
): readonly (readonly string[])[] =>
  pontuador
    .sugerir(linhas, candidatas)
    .map(({ sugestoes }) =>
      sugestoes.map(({ candidata, pontos, confianca }) => `${candidata.id}:${String(pontos)}:${confianca}`),
    );

describe('Pontuador de conciliação', () => {
  it.each([
    'PIX PADARIA DO BAIRRO AZUL',
    'pix padaria bairro azul',
    'PIX 11.222.333/0001-81',
    'PIX11222333000181',
  ])('30: mesmo dia, com nome ou documento completo (%s): 100, alta', (descricao) => {
    expect(sugerir([linha({ descricao })], [mov('m1')])).toEqual([['m1:100:alta']]);
  });

  it.each([
    [0, ['m1:80:alta']],
    [1, ['m1:72:media']],
    [2, ['m1:65:media']],
    [3, ['m1:57:media']],
    [4, []],
  ])('31: sem texto, a %i dias, para antes e para depois', (dias, esperado) => {
    expect(sugerir([linha()], [mov('m1', { dataEfetiva: dia(10 + dias) })])).toEqual([esperado]);
    expect(sugerir([linha()], [mov('m1', { dataEfetiva: dia(10 - dias) })])).toEqual([esperado]);
  });

  it('32 (RN-20): um centavo ou o sinal diferente não é sugerido', () => {
    const outras = [mov('m1', { valor: centavos(99999n) }), mov('m2', { sentido: 'entrada' })];
    expect(sugerir([linha()], outras)).toEqual([[]]);
  });

  it('33: empate: as duas aparecem na ordem do id, nenhuma alta', () => {
    expect(sugerir([linha()], [mov('m2'), mov('m1')])).toEqual([['m1:80:media', 'm2:80:media']]);
  });

  it('34 (P-62): transferência na sexta, crédito na segunda', () => {
    const perna = {
      tipo: 'transferencia',
      valor: centavos(500000n),
      dataEfetiva: dia(11),
      pessoa: null,
    } as const;
    const credito = linha({ data: dia(14), valor: centavos(500000n) });
    const debito = linha({ data: dia(11), valor: centavos(-500000n) });
    expect(sugerir([credito], [mov('e', { ...perna, sentido: 'entrada' })])).toEqual([['e:57:media']]);
    expect(sugerir([debito], [mov('s', perna)])).toEqual([['s:80:alta']]);
  });

  it('35 (D83 k): a estornada fica abaixo, nunca alta, e não atrapalha a válida', () => {
    const candidatas = [
      mov('a', { estornada: true }),
      mov('b', { tipo: 'estorno', sentido: 'entrada' }),
      mov('c'),
    ];
    expect(sugerir([linha()], candidatas)).toEqual([['c:80:alta', 'a:80:media']]);
    expect(sugerir([linha()], [mov('a', { estornada: true })])).toEqual([['a:80:media']]);
  });

  it('35: o estorno nunca é alta, mas conta no empate', () => {
    const entrada = linha({ valor: centavos(100000n), descricao: 'DEVOLUCAO PADARIA BAIRRO AZUL' });
    const estorno = mov('e', { tipo: 'estorno', sentido: 'entrada' });
    expect(sugerir([entrada], [estorno])).toEqual([['e:100:media']]);
    const recebimento = mov('r', { tipo: 'recebimento', sentido: 'entrada', pessoa: null });
    expect(sugerir([entrada], [recebimento, estorno])).toEqual([['e:100:media', 'r:80:media']]);
  });

  it('36: parcela a receber que vence em 2 dias; nem com 100 pontos é alta', () => {
    const receber = parcela('p1', { tipo: 'receber', vencimento: dia(12) });
    expect(sugerir([linha({ valor: centavos(100000n) })], [receber])).toEqual([['p1:65:media']]);
    expect(sugerir([linha({ descricao: 'PADARIA BAIRRO AZUL' })], [parcela('p1')])).toEqual([
      ['p1:100:media'],
    ]);
  });

  it('24: parcela casa pelo sugerido ou pelo principal, na data agendada ou no vencimento', () => {
    const encargosEm = (): typeof SEM_ENCARGOS => ({ ...SEM_ENCARGOS, multa: centavos(2333n) });
    const comMulta = { encargosEm, dataProgramada: dia(10), vencimento: dia(1) };
    const esperado = [['p1:80:media']];
    expect(sugerir([linha()], [parcela('p1', comMulta)])).toEqual(esperado);
    expect(sugerir([linha({ valor: centavos(-102333n) })], [parcela('p1', comMulta)])).toEqual(esperado);
    expect(sugerir([linha({ data: dia(1) })], [parcela('p1', comMulta)])).toEqual(esperado);
  });

  it('24: o sugerido é o da data da linha, e não o do dia da consulta', () => {
    const principal = centavos(100000n);
    const regra = RegraDeEncargos.de({
      multa: Percentual.deTexto('2'),
      jurosAoMes: Percentual.deTexto('1'),
      desconto: Dinheiro.zero(),
      descontoAte: null,
    });
    const dados = { valor: principal, valorBaixado: Dinheiro.zero(), vencimento: dia(8), encargos: regra };
    const vencida = parcela('p1', {
      vencimento: dia(8),
      encargosEm: (data) => encargosSugeridos(dados, { principal, data }),
    });
    // Paga em 10/12: 2% de multa e 2 dias de juros. Em 26/12 seriam 18 dias: 102600.
    expect(sugerir([linha({ valor: centavos(-102067n) })], [vencida])).toEqual([['p1:65:media']]);
    expect(sugerir([linha({ valor: centavos(-102600n) })], [vencida])).toEqual([[]]);
    expect(sugerir([linha({ valor: centavos(-102033n), data: dia(9) })], [vencida])).toEqual([
      ['p1:72:media'],
    ]);
  });

  it('24: parcela e movimentação empatadas: a movimentação não é alta', () => {
    expect(sugerir([linha()], [parcela('p1'), mov('m1')])).toEqual([['m1:80:media', 'p1:80:media']]);
  });

  it('24: a parcela vem depois das movimentações, mesmo com mais pontos', () => {
    const candidatas = [parcela('p1'), mov('m1', { dataEfetiva: dia(13) })];
    expect(sugerir([linha()], candidatas)).toEqual([['m1:57:media', 'p1:80:media']]);
  });

  it('37: duas movimentações que somam a linha não são sugeridas', () => {
    const partes = [mov('m1', { valor: centavos(10000n) }), mov('m2', { valor: centavos(20000n) })];
    expect(sugerir([linha({ valor: centavos(-30000n) })], partes)).toEqual([[]]);
  });

  it('23: duas linhas disputando a mesma movimentação: nenhuma alta', () => {
    const linhas = [linha({ descricao: 'PADARIA BAIRRO AZUL' }), linha({ id: 'l2', data: dia(13) })];
    expect(sugerir(linhas, [mov('m1')])).toEqual([['m1:100:media'], ['m1:57:media']]);
  });

  it('23: com 10 pontos ou mais de folga a melhor é alta; com menos, não', () => {
    const descricao = 'PADARIA BAIRRO AZUL';
    const comFolga = [mov('m1'), mov('m2', { pessoa: null })];
    expect(sugerir([linha({ descricao })], comFolga)).toEqual([['m1:100:alta', 'm2:80:media']]);
    const semFolga = [mov('m1'), mov('m2', { dataEfetiva: dia(11) })];
    expect(sugerir([linha({ descricao })], semFolga)).toEqual([['m1:100:media', 'm2:92:media']]);
  });

  it('23: até 5 por linha, por pontos, data e id', () => {
    const datas: readonly [string, number][] = [
      ['g', 13],
      ['f', 7],
      ['e', 11],
      ['d', 9],
      ['c', 10],
      ['b', 12],
    ];
    const candidatas = datas.map(([id, numero]) => mov(id, { dataEfetiva: dia(numero) }));
    expect(sugerir([linha()], candidatas)).toEqual([
      ['c:80:media', 'd:72:media', 'e:72:media', 'b:65:media', 'f:57:media'],
    ]);
  });

  const movimentacoesEm = (numero: number, quantidade: number): readonly Candidata[] =>
    Array.from({ length: quantidade }, (_, i) => mov(`n${String(i)}`, { dataEfetiva: dia(numero) }));

  it('23: a rival que ficou fora das 5 ainda tira a folga', () => {
    const candidatas = [mov('m1'), ...movimentacoesEm(13, 4), parcela('p1')];
    expect(sugerir([linha()], candidatas)).toEqual([
      ['m1:80:media', 'n0:57:media', 'n1:57:media', 'n2:57:media', 'n3:57:media'],
    ]);
  });

  it('23: a linha em que a movimentação ficou fora das 5 ainda a disputa', () => {
    const linhas = [linha(), linha({ id: 'l2', data: dia(13) })];
    expect(sugerir(linhas, [mov('m1'), ...movimentacoesEm(14, 5)])).toEqual([
      ['m1:80:media'],
      ['n0:72:media', 'n1:72:media', 'n2:72:media', 'n3:72:media', 'n4:72:media'],
    ]);
  });

  it('a ordem de chegada das linhas e das candidatas não muda o resultado', () => {
    const linhas = [
      linha({ descricao: 'PADARIA BAIRRO AZUL' }),
      linha({ id: 'l2', data: dia(13) }),
      linha({ id: 'l3', valor: centavos(-500n) }),
    ];
    const candidatas = [
      parcela('p1'),
      parcela('p2'),
      mov('m2'),
      mov('m1'),
      mov('x', { estornada: true }),
      ...movimentacoesEm(12, 3),
      mov('unica', { valor: centavos(500n) }),
    ];
    const naOrdem = sugerir(linhas, candidatas);
    expect(naOrdem[2]).toEqual(['unica:80:alta']);
    expect(sugerir(linhas.toReversed(), candidatas.toReversed()).toReversed()).toEqual(naOrdem);
  });

  it('D91: ajuste de saldo não é sugerido nem conta no empate', () => {
    const ajuste = mov('aj', { tipo: 'ajuste_saldo', pessoa: null });
    expect(sugerir([linha()], [ajuste, mov('m1')])).toEqual([['m1:80:alta']]);
  });

  it.each([
    ['BAIRRO AZUL', 'Padaria do Bairro Azul Ltda', 90],
    ['AZUL', 'Padaria do Bairro Azul Ltda', 80],
    ['PADARIAS BAIRROS', 'Padaria do Bairro Azul Ltda', 80],
    ['COMPRA ACO FORTE', 'Aço Forte S/A', 100],
    ['PGTO LTDA DE', 'De Ltda', 80],
    ['PIX SILVA SANTOS REIS', 'Silva dos Santos e das Reis', 100],
  ])('22: texto "%s" para "%s": %i', (descricao, nome, pontos) => {
    const candidata = mov('m1', { pessoa: { nome, documento: null } });
    expect(sugerir([linha({ descricao })], [candidata])).toEqual([[`m1:${String(pontos)}:alta`]]);
  });

  it('22: nome parcial só ordena: não leva a alta', () => {
    const maria = { nome: 'Maria Souza', documento: null };
    const descricao = 'PIX MARIA OLIVEIRA';
    expect(sugerir([linha({ descricao })], [mov('m1', { pessoa: maria, dataEfetiva: dia(11) })])).toEqual([
      ['m1:82:media'],
    ]);
    // Sem o nome seria um empate de 80: a metade do nome não o desfaz.
    const empatadas = [mov('m1', { pessoa: null }), mov('m2', { pessoa: maria })];
    expect(sugerir([linha({ descricao })], empatadas)).toEqual([['m2:90:media', 'm1:80:media']]);
  });

  it.each([
    ['CNPJ depois de outro dígito', 'NSU 911222333000181', 80],
    ['CNPJ antes de outro dígito', 'NSU 112223330001810', 80],
    ['CNPJ com espaços', 'PIX 11 222 333 0001 81', 100],
  ])('22: %s', (_caso, descricao, pontos) => {
    expect(sugerir([linha({ descricao })], [mov('m1')])).toEqual([[`m1:${String(pontos)}:alta`]]);
  });

  it.each([
    ['sozinho', 'PIX 529.982.247-25', 100],
    ['em campo de 14 posições', 'PIX 00052998224725', 100],
    ['em campo de 14, colado ao texto', 'PIX00052998224725', 100],
    ['em campo de 14, depois de outro dígito', 'PIX 100052998224725', 80],
    ['em campo de 14, antes de outro dígito', 'PIX 000529982247251', 80],
    ['com só dois zeros', 'PIX 0052998224725', 80],
    ['depois de outro dígito', 'PIX 152998224725', 80],
    ['antes de outro dígito', 'PIX 529982247251', 80],
  ])('22: CPF %s', (_caso, descricao, pontos) => {
    const pessoa = { nome: 'Ana Teste', documento: Documento.criar('529.982.247-25') };
    expect(sugerir([linha({ descricao })], [mov('m1', { pessoa })])).toEqual([[`m1:${String(pontos)}:alta`]]);
  });

  it('a janela é configurável', () => {
    const cincoDias = new PontuadorDeConciliacao(criteriosDeConciliacao(5));
    const [resultado] = cincoDias.sugerir([linha()], [mov('m1', { dataEfetiva: dia(15) })]);
    expect(resultado?.sugestoes[0]?.pontos).toBe(55);
  });

  // Se cada par custasse uma nota completa, 10 milhões de pares passariam muito do prazo.
  it('10.000 linhas de mesmo valor e data contra 1.000 candidatas iguais', { timeout: 15_000 }, () => {
    const linhas = Array.from({ length: 10_000 }, (_, i) =>
      linha({ id: `l${String(i)}`, descricao: `PIX ENVIADO CLIENTE ${String(i)} BAIRRO AZUL` }),
    );
    const candidatas = Array.from({ length: 1_000 }, (_, i) =>
      mov(`m${String(i).padStart(4, '0')}`, {
        pessoa: { nome: `Cliente ${String(i)} Teste`, documento: null },
      }),
    );
    const resultado = pontuador.sugerir(linhas, candidatas);
    expect(resultado).toHaveLength(10_000);
    expect(resultado[7]?.sugestoes.map(({ candidata, pontos }) => [candidata.id, pontos])).toEqual([
      ['m0007', 90],
      ['m0000', 80],
      ['m0001', 80],
      ['m0002', 80],
      ['m0003', 80],
    ]);
  });
});
