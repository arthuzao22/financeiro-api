// S7.F3 · as leituras do livro, do título, da agenda, da duplicidade e das sugestões numa empresa com 200.000
// movimentações (baixas com pessoa e título, avulsas classificadas e estornos), 50.000 parcelas em aberto e um título
// de 360 parcelas pagas. Duas vezes: com a estatística do Postgres que só conhece as outras empresas, como fica quando
// uma nova entra e cresce antes do próximo `analyze` (o pior caso), e com a certa.
// O limite é folgado: pega plano que explode com o volume, não máquina lenta.
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { postarEm } from '../../baixas/__tests__/apoio-do-teto.js';
import { type Cena, novaCenaDeConciliacao } from '../../conciliacao/__tests__/apoio-das-sugestoes.js';
import { apagarTitulosDiretos, encherDeParcelas } from '../../conciliacao/__tests__/carga-direta.js';
import { ler, recusaDa } from './apoio-das-consultas.js';
import { encherOLivro, limparOLivro, type LivroCheio } from './carga-do-livro.js';

const VOLUME = 200_000;
const PARCELAS = 50_000;
const OUTRAS = 3;
const VOLUME_DAS_OUTRAS = 1_000;
const LIMITE_MS = 3_000;
/** As que leem a empresa ou a conta inteira. */
const LIMITE_DAS_PESADAS_MS = 5_000;
const PESADAS = ['livro, pendentes', 'livro, conciliadas', 'totais', 'pendentes por conta'];
const TABELAS = [
  'extrato_linhas',
  'movimentacoes',
  'movimentacao_alocacoes',
  'movimentacao_classificacoes',
  'conciliacoes',
  'conciliacao_itens',
  'titulos',
  'titulo_rateios',
  'parcelas',
  'pessoas',
];
const app = novaApp();
let livro: LivroCheio;
/** Todas as criadas, para limpar mesmo se o preparo parar no meio. */
const cenas: Cena[] = [];
let cena: Cena;

async function encher(dona: Cena, quantas: number, emAberto: number): Promise<LivroCheio> {
  const { empresa, pessoaId, usuarioId } = dona;
  const gravados: LivroCheio[] = [];
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await encherDeParcelas(x, { empresa, pessoaId, usuarioId }, emAberto);
    gravados.push(await encherOLivro(x, dona, quantas));
  });
  const [gravado] = gravados;
  if (gravado === undefined) throw new Error('livro não gravado');
  return gravado;
}

async function novaCena(): Promise<Cena> {
  const criada = await novaCenaDeConciliacao(app);
  cenas.push(criada);
  return criada;
}

beforeAll(async () => {
  for (const tabela of TABELAS) await dono.query(`alter table ${tabela} set (autovacuum_enabled = false)`);
  for (let i = 0; i < OUTRAS; i += 1) {
    await encher(await novaCena(), VOLUME_DAS_OUTRAS, VOLUME_DAS_OUTRAS);
  }
  cena = await novaCena();
  await dono.query(`analyze ${TABELAS.join(', ')}`);
  livro = await encher(cena, VOLUME, PARCELAS);
  // A carga ainda indo para o disco faria a primeira leitura esperar por ela, e não pela consulta.
  await dono.query('checkpoint');
}, 180_000);

afterAll(async () => {
  try {
    await dono.query(`analyze ${TABELAS.join(', ')}`);
    for (const criada of cenas) await limparOLivro(criada);
    await apagarTitulosDiretos();
  } finally {
    for (const tabela of TABELAS) await dono.query(`alter table ${tabela} reset (autovacuum_enabled)`);
    await dono.query(`analyze ${TABELAS.join(', ')}`);
    await encerrarTudo();
    await encerrarPools();
  }
}, 120_000);

type Leitura = readonly [string, string, object];

/** A lista e os totais com cada filtro que olha outra tabela. */
const leiturasDosTitulos = (): Leitura[] => {
  const filtros: readonly (readonly [string, object])[] = [
    ['todos', {}],
    ['vencidos', { vencidos: 'true' }],
    ['sem vencidos', { vencidos: 'false' }],
    ['do período', { vencimentoDe: '2026-06-01', vencimentoAte: '2026-06-30' }],
    ['da categoria', { categoriaId: cena.categoriaId }],
    ['da pessoa', { pessoaId: cena.pessoaId }],
    ['com busca', { busca: 'Compra 77' }],
  ];
  return filtros.flatMap(([nome, filtro]): Leitura[] => [
    [`títulos, ${nome}`, '/titulos', { limite: 200, situacao: 'todos', ...filtro }],
    [`totais, ${nome}`, '/titulos/totais', { situacao: 'todos', ...filtro }],
  ]);
};

/** As rotas que só leem, com a pior página de cada uma. */
const leituras = (): readonly Leitura[] => {
  const { contaId } = cena;
  const limite = 200;
  const pendente = { situacaoConciliacao: 'pendente' };
  return [
    ['livro', '/movimentacoes', { limite }],
    ['livro, só estornos', '/movimentacoes', { limite, tipo: 'estorno' }],
    ['livro, só tarifas', '/movimentacoes', { limite, tipo: 'tarifa' }],
    ['livro, só baixas', '/movimentacoes', { limite, tipo: 'pagamento' }],
    ['livro, pendentes', '/movimentacoes', { limite, ...pendente }],
    ['livro, pendentes da conta', '/movimentacoes', { limite, contaId, ...pendente }],
    ['livro, conciliadas da conta', '/movimentacoes', { limite, contaId, situacaoConciliacao: 'conciliada' }],
    ['título de 360 baixas', `/titulos/${livro.tituloGrande}`, {}],
    ['título da baixa múltipla', `/titulos/${livro.tituloDaMultipla}`, {}],
    ...leiturasDosTitulos(),
    ['agenda', '/parcelas', { limite }],
    ['agenda, vencidas', '/parcelas', { limite, janela: 'vencidas' }],
    ['agenda, semana', '/parcelas', { limite, janela: 'semana' }],
    ['agenda, liquidadas', '/parcelas', { limite, situacao: 'liquidada' }],
    ['agenda, da pessoa', '/parcelas', { limite, pessoaId: livro.pessoaRara }],
    ['agenda, da pessoa cheia', '/parcelas', { limite, pessoaId: cena.pessoaId }],
    ['agenda, a receber', '/parcelas', { limite, tipo: 'receber' }],
    ['sugestões', '/conciliacao/sugestoes', { limite, contaId }],
    ['pendentes por conta', '/conciliacao/pendentes/livro', {}],
    ['saldos', '/contas/saldos', {}],
    ['extrato do mês', `/contas/${contaId}/extrato`, { inicio: '2026-06-01', fim: '2026-06-30' }],
  ];
};

/** 360 parcelas, com valor e vencimento que já existem em outras da mesma pessoa, no maior número de dias. */
async function duplicidade(): Promise<void> {
  const { rows } = await dono.query<{ valor: string; vencimento: string }>(
    `select valor::text, vencimento::text
       from (select p.valor, p.vencimento, row_number() over (partition by p.vencimento order by p.valor) as vez
               from parcelas p join titulos t on t.id = p.titulo_id
              where p.organizacao_id = $1 and t.pessoa_id = $2 and p.status = 'aberta'
              group by p.valor, p.vencimento) pares
      order by vez, vencimento limit 360`,
    [cena.empresa, cena.pessoaId],
  );
  const corpo = {
    tipo: 'pagar',
    pessoaId: cena.pessoaId,
    descricao: 'Repetido',
    competencia: '2026-12',
    parcelamento: { modo: 'manual', parcelas: rows },
    rateio: { modo: 'percentual', linhas: [{ categoriaId: cena.categoriaId, percentual: '100' }] },
  };
  expect(recusaDa(await postarEm(cena, cena.sessao, { caminho: '/titulos', corpo }))).toBe(
    '422 possivel_duplicidade',
  );
}

/** A melhor de duas: a máquina ocupada atrasa uma medida, o plano ruim atrasa as duas. */
async function medir(nome: string, acao: () => Promise<void>): Promise<number> {
  const medidas: number[] = [];
  for (let i = 0; i < 2; i += 1) {
    const inicio = performance.now();
    await acao();
    medidas.push(performance.now() - inicio);
  }
  const melhor = Math.round(Math.min(...medidas));
  process.stdout.write(`${nome}: ${String(melhor)} ms\n`);
  return melhor;
}

const limiteDe = (nome: string): number =>
  PESADAS.some((pesada) => nome.startsWith(pesada)) ? LIMITE_DAS_PESADAS_MS : LIMITE_MS;

async function medirTodas(estatistica: string): Promise<void> {
  process.stdout.write(`estatística ${estatistica}\n`);
  const medidas: Record<string, number> = {};
  for (const [nome, caminho, consulta] of leituras()) {
    medidas[nome] = await medir(nome, async () => {
      expect((await ler(cena, { caminho, consulta })).status, nome).toBe(200);
    });
  }
  medidas['duplicidade de 360'] = await medir('duplicidade de 360', duplicidade);
  expect(Object.entries(medidas).filter(([nome, ms]) => ms >= limiteDe(nome))).toEqual([]);
}

it('com a estatística velha', async () => medirTodas('velha'), 300_000);

it('com a estatística certa', async () => {
  await dono.query(`analyze ${TABELAS.join(', ')}`);
  await medirTodas('certa');
}, 300_000);
