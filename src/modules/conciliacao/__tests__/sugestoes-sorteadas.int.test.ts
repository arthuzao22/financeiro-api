// S7.6 (QA) · a rota contra a conta ingênua de `referencia-das-sugestoes.ts`: extrato, livro e parcelas sorteados com
// semente fixa, com poucos valores e dias (muito empate e disputa), virando o ano, em qualquer limite de página,
// com a conta e a empresa ao lado cheias dos mesmos dados, e também sem o RLS.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirPessoa } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Sorteio, sorteioDe } from '../../baixas/__tests__/conta-do-limite.js';
import { type Cena, novaCenaDeConciliacao, tudo } from './apoio-das-sugestoes.js';
import { novaAppSemRls } from './app-sem-rls.js';
import {
  apagarTitulosDiretos,
  carregar,
  type Carga,
  copiaDa,
  type LinhaCrua,
  type MovimentacaoCrua,
  type ParcelaCrua,
  vezes,
} from './carga-direta.js';
import {
  daRota,
  dataDe,
  diaDe,
  type LinhaEsperada,
  type PontosDoTexto,
  referencia,
  valorNaData,
} from './referencia-das-sugestoes.js';

const app = novaApp();
const semRls = novaAppSemRls();
const SEMENTES = [7, 2_026, 90_210];
/** De sexta, 18/12/2026, a 08/01/2027. */
const PRIMEIRO_DIA = diaDe('2026-12-18');
const DIAS = 21;

/** Descrição → pontos com a padaria (com CNPJ), o José e o mercado, contados à mão pela D100 (i). */
const TEXTOS: Readonly<Record<string, readonly [number, number, number]>> = {
  PIX: [0, 0, 0],
  'Pix enviado - Padaria do Bairro Azul': [20, 0, 0],
  'PIX PADARIA AZUL': [10, 0, 0],
  'DOC 11.222.333/0001-81': [20, 0, 0],
  'TED JOSE CONCEICAO': [0, 20, 0],
  'TED José': [0, 10, 0],
  'MERCADO TRES IRMAOS': [0, 0, 20],
  'Irmãos, três': [0, 0, 10],
  'PADARIA MERCADO CONCEIÇÃO': [0, 10, 0],
  'PADARIAS JOSEFA MERCADOS': [0, 0, 0],
};
const DESCRICOES = Object.keys(TEXTOS);

async function pessoasDa(cena: Cena): Promise<[string, string, string]> {
  const outras = [
    ['José Conceição', null],
    ['Mercado Três Irmãos S/A', '99888777000100'],
  ] as const;
  const ids: string[] = [];
  for (const [nome, documento] of outras) {
    const id = await inserirPessoa({ organizacaoId: cena.empresa });
    await dono.query('update pessoas set nome = $2, documento = $3 where id = $1', [id, nome, documento]);
    ids.push(id);
  }
  return [cena.pessoaId, ids[0] ?? '', ids[1] ?? ''];
}

const textoCom =
  (pessoas: readonly string[]): PontosDoTexto =>
  (descricao, pessoaId) =>
    pessoaId === null ? 0 : (TEXTOS[descricao]?.[pessoas.indexOf(pessoaId)] ?? 0);

interface Mesa {
  readonly s: Sorteio;
  readonly pessoas: [string, string, string];
  /** Poucos, para repetir. */
  readonly valores: [number, ...number[]];
}

function idDe({ entre }: Sorteio): string {
  const hex = vezes(8, () => entre(0, 65_535).toString(16).padStart(4, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20),
  ].join('-');
}

const diaSorteado = (s: Sorteio): string => dataDe(PRIMEIRO_DIA + s.entre(0, DIAS));

function sortearMovimentacoes({ s, pessoas, valores }: Mesa): MovimentacaoCrua[] {
  const saida = s.chance(60);
  const tipo = s.um([saida ? 'pagamento' : 'recebimento', saida ? 'tarifa' : 'rendimento', 'transferencia']);
  const ajuste = s.chance(8);
  const deBaixa = !ajuste && ['pagamento', 'recebimento'].includes(tipo);
  const original: MovimentacaoCrua = {
    id: idDe(s),
    data: diaSorteado(s),
    centavos: (saida ? -1 : 1) * s.um(valores),
    tipo: ajuste ? 'ajuste_saldo' : tipo,
    pessoaId: deBaixa ? s.um(pessoas) : null,
    estornoDe: null,
    conciliada: s.chance(12),
  };
  if (!s.chance(20)) return [original];
  const estorno = {
    ...original,
    id: idDe(s),
    data: dataDe(diaDe(original.data) + s.entre(0, 2)),
    centavos: -original.centavos,
    tipo: 'estorno',
    estornoDe: original.id,
    conciliada: s.chance(12),
  };
  return [original, estorno];
}

const ESTADOS = [
  ['aberta', 'aberto'],
  ['aberta', 'aberto'],
  ['aberta', 'aberto'],
  ['parcial', 'aberto'],
  ['parcial', 'aberto'],
  ['liquidada', 'aberto'],
  ['liquidada', 'liquidado'],
  ['cancelada', 'aberto'],
  ['cancelada', 'cancelado'],
  ['aberta', 'aguardando_aprovacao'],
  ['aberta', 'rejeitado'],
] satisfies [string, string][];

function baixadoDe(s: Sorteio, status: string, valor: number): number {
  if (status === 'liquidada') return valor;
  return status === 'parcial' ? s.entre(1, valor - 1) : 0;
}

function sortearParcela({ s, pessoas, valores }: Mesa): ParcelaCrua {
  const [status, statusDoTitulo] = s.um([['aberta', 'aberto'], ...ESTADOS]);
  const valor = s.um(valores);
  const vencimento = diaSorteado(s);
  const comDesconto = s.chance(35);
  return {
    id: idDe(s),
    tituloId: idDe(s),
    tipo: s.um(['pagar', 'receber']),
    valor,
    baixado: baixadoDe(s, status, valor),
    vencimento,
    agendada: s.chance(25) ? diaSorteado(s) : null,
    multa: s.um([0, 200, 1_000, 333]),
    juros: s.um([0, 100, 250, 10_000]),
    desconto: comDesconto ? s.entre(1, 300) : 0,
    descontoAte: comDesconto ? dataDe(diaDe(vencimento) - s.entre(0, 3)) : null,
    status,
    statusDoTitulo,
    pessoaId: s.um(pessoas),
  };
}

/** Metade com um valor da mesa; a outra, com o de uma parcela num dia perto dela, às vezes a um centavo. */
function sortearLinha({ s, valores }: Mesa, parcelas: readonly ParcelaCrua[]): LinhaCrua {
  const parcela = parcelas[s.entre(0, parcelas.length - 1)];
  const comum = { id: idDe(s), descricao: s.um(['PIX', ...DESCRICOES]) };
  const situacao = s.um<LinhaCrua['situacao']>([
    'pendente',
    'pendente',
    'pendente',
    'pendente',
    'pendente',
    'conciliada',
    'anulada',
  ]);
  if (parcela === undefined || s.chance(50)) {
    return { ...comum, situacao, data: diaSorteado(s), centavos: s.um([-1, -1, 1]) * s.um(valores) };
  }
  const dia =
    diaDe(s.chance(50) ? (parcela.agendada ?? parcela.vencimento) : parcela.vencimento) + s.entre(-4, 4);
  const centavos = Math.max(valorNaData(parcela, dia), 2) + s.um([0, 0, 0, 0, 1, -1]);
  return { ...comum, situacao, data: dataDe(dia), centavos: parcela.tipo === 'pagar' ? -centavos : centavos };
}

function sortear(semente: number, pessoas: [string, string, string]): Carga {
  const s = sorteioDe(semente);
  const valores: [number, ...number[]] = [1_000, 1_001, 2_550, ...vezes(9, () => s.entre(1_000, 90_000))];
  const mesa = { s, pessoas, valores };
  const parcelas = vezes(90, () => sortearParcela(mesa));
  return {
    parcelas,
    movimentacoes: vezes(100, () => sortearMovimentacoes(mesa)).flat(),
    linhas: vezes(140, () => sortearLinha(mesa, parcelas)),
  };
}

/** O que o sorteio precisa ter alcançado para a comparação valer alguma coisa. */
function alcancado(esperadas: readonly LinhaEsperada[]): Record<string, number> {
  const sugestoes = esperadas.flatMap((linha) => linha.sugestoes);
  const quantas = (qual: (uma: (typeof sugestoes)[number]) => boolean): number =>
    sugestoes.filter(qual).length;
  return {
    alta: quantas(({ confianca }) => confianca === 'alta'),
    media: quantas(({ confianca }) => confianca === 'media'),
    estornada: quantas(({ estornada }) => estornada === true),
    parcela: quantas(({ tipo }) => tipo === 'parcela'),
    comEncargos: quantas(({ saldo, valorNaData: noDia }) => (noDia ?? 0) > (saldo ?? 0)),
    comDesconto: quantas(({ saldo, valorNaData: noDia }) => (noDia ?? 0) < (saldo ?? 0)),
    textoParcial: quantas(({ motivos }) => motivos.texto === 10),
    textoCompleto: quantas(({ motivos }) => motivos.texto === 20),
    semSugestao: esperadas.filter((linha) => linha.sugestoes.length === 0).length,
    cheia: esperadas.filter((linha) => linha.sugestoes.length === 5).length,
  };
}

let cena: Cena;
let vizinha: Cena;
let pessoas: [string, string, string];
let daVizinha: ReadonlyMap<string, string>;

beforeAll(async () => {
  cena = await novaCenaDeConciliacao(app);
  vizinha = await novaCenaDeConciliacao(app);
  pessoas = await pessoasDa(cena);
  const outras = await pessoasDa(vizinha);
  daVizinha = new Map(pessoas.map((id, indice) => [id, outras[indice] ?? '']));
}, 60_000);

afterAll(async () => {
  await apagarTitulosDiretos();
  await semRls.banco.encerrar();
  await encerrarTudo();
  await encerrarPools();
}, 60_000);

describe('a rota contra a conta ingênua', () => {
  const total: Record<string, number> = {};

  it.each(SEMENTES)(
    'semente %i: as mesmas sugestões, pontos e nível, com qualquer limite, com ou sem RLS',
    async (semente) => {
      const daVez = await novaCenaDeConciliacao(app);
      const minhas = await pessoasDa(daVez);
      const carga = sortear(semente, minhas);
      await carregar(daVez, carga);
      const esperado = referencia(carga, textoCom(minhas));
      for (const [nome, quantas] of Object.entries(alcancado(esperado))) {
        total[nome] = (total[nome] ?? 0) + quantas;
      }
      for (const limite of [200, 50, 7, 1]) {
        const { itens } = await tudo(daVez, limite);
        expect(daRota(itens), `limite ${String(limite)}`).toEqual(esperado);
      }
      const { itens } = await tudo({ ...daVez, app: semRls.app }, 50);
      expect(daRota(itens), 'sem RLS').toEqual(esperado);
    },
    120_000,
  );

  it('o sorteio alcançou cada tipo de resultado', () => {
    process.stdout.write(`sorteio: ${JSON.stringify(total)}\n`);
    for (const [nome, quantas] of Object.entries(total)) expect(quantas, nome).toBeGreaterThan(4);
    expect(Object.keys(total)).toHaveLength(10);
  });

  it('RN-01: a conta e a empresa ao lado com os mesmos dados não mudam nada, nem sem o RLS', async () => {
    const carga = sortear(31_337, pessoas);
    await carregar(cena, carga);
    const esperado = referencia(carga, textoCom(pessoas));
    // As parcelas são da empresa, não da conta: na outra conta entram só o extrato e o livro.
    await carregar({ ...cena, contaId: cena.outraContaId }, { ...copiaDa(carga), parcelas: [] });
    for (const contaId of [vizinha.contaId, vizinha.outraContaId]) {
      await carregar({ ...vizinha, contaId }, copiaDa(carga, daVizinha));
    }
    for (const qual of [app, semRls.app]) {
      for (const limite of [200, 13]) {
        expect(daRota((await tudo({ ...cena, app: qual }, limite)).itens)).toEqual(esperado);
      }
    }
  }, 120_000);
});
