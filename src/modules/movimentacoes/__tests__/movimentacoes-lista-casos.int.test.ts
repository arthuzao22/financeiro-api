// S6.9 (QA) · GET /movimentacoes nas bordas (D85): páginas com lançamentos ao mesmo tempo, 200 linhas, a baixa de 50
// títulos, conta inativa, dados da pessoa, a pessoa que muda depois do estorno, busca, cursor e a empresa no WHERE.
import { afterAll, describe, expect, it } from 'vitest';
import { Periodo } from '../../../domain/valores/periodo.js';
import { dono, encerrarPools, inserirPessoa } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  classificado,
  lancar as gravarNoLivro,
  type NovoLancamento,
} from '../../../infra/db/__tests__/cenario-do-livro.js';
import { banco, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import {
  type Cena,
  lancarOk,
  novaCena,
  saldos as saldosNoBanco,
  transferirOk,
} from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { livroDa } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { baixarOk } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { estornarOk, estornoRecusado, noBanco } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagando } from '../../baixas/__tests__/apoio-do-lote.js';
import { novoTitulo, pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { agir } from '../../contas-financeiras/__tests__/cenario-de-contas.js';
import { alterar } from '../../pessoas/__tests__/cenario-de-pessoas.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar } from '../../titulos/__tests__/apoio-de-edicao.js';
import { ExtratoRepository } from '../repositories/extrato.repository.js';
import { ListagemDeMovimentacoesRepository } from '../repositories/listagem-de-movimentacoes.repository.js';
import { SaldosRepository } from '../repositories/saldos.repository.js';
import {
  extratoDe,
  ler,
  type Linha,
  linhaDe,
  linhasDe,
  paginaDe,
  recusaDa,
  saldosDe,
} from './apoio-das-consultas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const CAMINHO = '/movimentacoes';

/** Tarifas direto no livro, com ids sem ordem: o que chega depois cai em qualquer ponto do dia. */
const gravarVarias = async (
  cena: Cena,
  quantas: number,
  dados: (n: number) => NovoLancamento,
): Promise<string[]> =>
  gravarNoLivro(livroDa(cena), ...Array.from({ length: quantas }, (_, n) => classificado(dados(n))));

const posicaoDe = ({ dataEfetiva, id }: Linha): string => `${dataEfetiva} ${id}`;

describe('páginas', () => {
  it('conta e período, com outra conta no meio e lançamentos ao mesmo tempo: cada linha uma vez, em ordem', async () => {
    const cena = await novaCena(app);
    const { contaId, outraContaId } = cena;
    const dia = (n: number): string => `2026-12-0${String(3 + (n % 5))}`;
    const intercaladas = await gravarVarias(cena, 60, (n) => ({
      data: dia(n),
      contaId: n % 2 === 0 ? contaId : outraContaId,
    }));
    const daConta = intercaladas.filter((_, n) => n % 2 === 0);
    const consulta = { contaId, inicio: '2026-12-04', fim: '2026-12-06', limite: 4 };
    const esperadas = daConta.filter((_, n) => ['04', '05', '06'].includes(dia(n * 2).slice(-2)));

    const lidas: Linha[] = [];
    const novas: string[] = [];
    let cursor: string | null = null;
    do {
      const daPagina: object = { ...consulta, ...(cursor !== null && { cursor }) };
      const [pagina, ...gravadas] = await Promise.all([
        paginaDe(cena, daPagina),
        gravarVarias(cena, 5, (n) => ({ data: dia(n), contaId })),
        gravarVarias(cena, 5, (n) => ({ data: dia(n), contaId: outraContaId })),
      ]);
      lidas.push(...pagina.dados);
      novas.push(...gravadas.flat());
      cursor = pagina.meta.proximoCursor;
    } while (cursor !== null && lidas.length < 500);

    const ids = lidas.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => !novas.includes(id)).sort()).toEqual([...esperadas].sort());
    const posicoes = lidas.map(posicaoDe);
    expect(posicoes).toEqual([...posicoes].sort().reverse());
    expect(lidas.every(({ conta }) => conta.id === contaId)).toBe(true);
    expect(posicoes.every((posicao) => posicao >= '2026-12-04' && posicao < '2026-12-07')).toBe(true);
  });

  it('limite de 200: a página cheia, o resto na outra; com exatas 200, sem próxima', async () => {
    const cena = await novaCena(app);
    const primeiras = await gravarVarias(cena, 200, () => ({}));
    const exata = await paginaDe(cena, { limite: 200 });
    expect(exata.dados).toHaveLength(200);
    expect(exata.meta.proximoCursor).toBeNull();

    const ultimas = await gravarVarias(cena, 3, () => ({}));
    const cheia = await paginaDe(cena, { limite: 200 });
    expect(cheia.dados).toHaveLength(200);
    const resto = await paginaDe(cena, { limite: 200, cursor: cheia.meta.proximoCursor });
    expect(resto.meta.proximoCursor).toBeNull();
    const lidas = [...cheia.dados, ...resto.dados].map(({ id }) => id);
    expect(lidas.sort()).toEqual([...primeiras, ...ultimas].sort());
  });

  it('cursor adulterado → 400 cursor_invalido, nunca 500', async () => {
    const cena = await novaCena(app);
    const { id } = await lancarOk(cena);
    const de = (posicao: unknown): string => Buffer.from(JSON.stringify(posicao)).toString('base64url');
    const valido = de({ data: '2026-12-31', id });
    expect(await linhasDe(cena, { cursor: valido })).toHaveLength(1);
    const adulterados = [
      valido.slice(0, -5),
      `x${valido}`,
      de({ data: '2026-12-31' }),
      de({ id }),
      de({ data: '2026-12-31', id, organizacaoId: cena.empresa }),
      de({ data: '2026-12-31', id: `${id}' or 1=1 --` }),
      de({ data: '2026-12-31T00:00:00Z', id }),
      de({ data: '0000-00-00', id }),
      de({ data: 20261231, id }),
      de([['2026-12-31', id]]),
      de(null),
      de('2026-12-31'),
    ];
    for (const cursor of adulterados) {
      const resposta = await ler(cena, { caminho: CAMINHO, consulta: { cursor } });
      expect(recusaDa(resposta), cursor).toBe('400 cursor_invalido');
    }
    const longo = await ler(cena, { caminho: CAMINHO, consulta: { cursor: 'a'.repeat(513) } });
    expect(recusaDa(longo)).toBe('400 validacao');
  });
});

it('busca: %, _, \\ e emoji são texto, não curinga', async () => {
  const cena = await novaCena(app);
  const descricoes = [
    'Taxa 100% paga',
    'Taxa 1000 paga',
    'nota_fiscal',
    'notaXfiscal',
    'C:\\banco',
    'Café ☕🧾 pago',
  ];
  for (const descricao of descricoes) await lancarOk(cena, { descricao });
  const achadas = async (busca: string): Promise<string[]> =>
    (await linhasDe(cena, { busca })).map(({ descricao }) => descricao);
  const casos: [string, string[]][] = [
    ['100%', ['Taxa 100% paga']],
    ['0% p', ['Taxa 100% paga']],
    ['a_f', ['nota_fiscal']],
    ['\\', ['C:\\banco']],
    [':\\b', ['C:\\banco']],
    ['\\%', []],
    ['\\_', []],
    ['🧾', ['Café ☕🧾 pago']],
    ['CAFÉ ☕', ['Café ☕🧾 pago']],
    ['🧾🧾', []],
  ];
  for (const [busca, esperadas] of casos) expect(await achadas(busca), busca).toEqual(esperadas);
});

describe('títulos e pessoa', () => {
  it('D82 d: a baixa de 50 títulos é uma linha com os 50, e o estorno traz os mesmos', async () => {
    const cena = await novaCena(app);
    const titulos = [];
    for (let n = 0; n < 50; n += 1) titulos.push(await novoTitulo(cena));
    const { baixa } = await baixarOk(
      cena,
      titulos.map((titulo) => pagando(titulo, 0, [1_001n])),
    );
    const linhas = await linhasDe(cena, { limite: 1 });
    expect(linhas).toMatchObject([{ id: baixa.id, valor: '500.50', pessoa: { id: cena.pessoaId } }]);
    const ids = linhas[0]?.titulos.map(({ id }) => id);
    expect(ids).toEqual(titulos.map(({ tituloId }) => tituloId).sort());

    const { estorno } = await estornarOk(cena, baixa.id);
    const depois = await linhasDe(cena);
    expect(depois.map(({ id }) => id).sort()).toEqual([baixa.id, estorno.id].sort());
    for (const { titulos: pagos } of depois) expect(pagos.map(({ id }) => id)).toEqual(ids);
  }, 60_000);

  it('documento, Pix, banco e contato da pessoa não saem em nenhuma das três rotas', async () => {
    const base = await novaCena(app);
    const documento = '11222333000181';
    const pessoaId = await inserirPessoa({ organizacaoId: base.empresa, ehFornecedor: true, documento });
    const cena = { ...base, pessoaId };
    const segredos = ['pix-secreto@fornecedor.test', 'contato@fornecedor.test', documento];
    const [chavePix, email] = segredos;
    const dados = { versao: 1, email, dadosBancarios: { tipoChavePix: 'email', chavePix } };
    statusDe(await alterar(app, cena.sessao, pessoaId).send(dados), 200);
    const { rows } = await dono.query<{ cifrado: string }>(
      'select dados_bancarios_cifrados as cifrado from pessoas where id = $1',
      [pessoaId],
    );
    const cifrado = rows[0]?.cifrado ?? '';
    expect(cifrado).not.toBe('');

    const pago = await pagarOk(cena, await novoTitulo(cena), { valorPago: '10.00' });
    await estornarOk(cena, pago.baixa.id);
    const periodo = { inicio: '2026-12-01', fim: '2026-12-31' };
    const respostas = [
      await ler(cena, { caminho: CAMINHO }),
      await ler(cena, { caminho: `/contas/${cena.contaId}/extrato`, consulta: periodo }),
      await ler(cena, { caminho: '/contas/saldos' }),
    ];
    expect(respostas.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(respostas[0]?.text).toContain(pessoaId);
    for (const { text } of respostas) {
      for (const segredo of [...segredos, cifrado]) expect(text).not.toContain(segredo);
    }
  });

  /** O título, já sem baixa viva, muda para outra pessoa pela rota. */
  async function trocarPessoa(cena: Cena, tituloId: string): Promise<string> {
    const pessoaId = await inserirPessoa({ organizacaoId: cena.empresa, ehFornecedor: true });
    const { versao } = await noBanco(tituloId);
    const corpo = { versao, pessoaId, justificativa: 'Fornecedor errado no lançamento' };
    statusDe(await editar(app, cena.sessao, { id: tituloId, corpo }), 200);
    return pessoaId;
  }

  it('o título que muda de pessoa depois do estorno mostra a atual, na original e no estorno', async () => {
    const cena = await novaCena(app);
    const titulo = await novoTitulo(cena);
    const { baixa } = await pagarOk(cena, titulo, { valorPago: '1000.00' });
    const { estorno } = await estornarOk(cena, baixa.id);
    const nova = await trocarPessoa(cena, titulo.tituloId);
    expect(nova).not.toBe(cena.pessoaId);
    for (const id of [baixa.id, estorno.id]) expect((await linhaDe(cena, id)).pessoa?.id).toBe(nova);
  });

  it('na múltipla estornada, vale sempre a pessoa do primeiro título por id', async () => {
    const cena = await novaCena(app);
    const titulos = [await novoTitulo(cena), await novoTitulo(cena), await novoTitulo(cena)];
    const itens = titulos.map((titulo) => pagando(titulo, 0, [10_000n]));
    const { baixa } = await baixarOk(cena, itens);
    const { estorno } = await estornarOk(cena, baixa.id);
    const [primeiro = '', segundo = '', terceiro = ''] = titulos.map(({ tituloId }) => tituloId).sort();
    const pessoas = async (): Promise<unknown[]> => {
      const vistas: unknown[] = [];
      for (const id of [baixa.id, estorno.id, baixa.id]) vistas.push((await linhaDe(cena, id)).pessoa?.id);
      return vistas;
    };

    await trocarPessoa(cena, terceiro);
    await trocarPessoa(cena, segundo);
    expect(await pessoas()).toEqual(Array(3).fill(cena.pessoaId));
    const doPrimeiro = await trocarPessoa(cena, primeiro);
    expect(await pessoas()).toEqual(Array(3).fill(doPrimeiro));
    expect((await linhaDe(cena, estorno.id)).titulos.map(({ id }) => id)).toEqual([
      primeiro,
      segundo,
      terceiro,
    ]);
  });
});

it('D85 j, m: conta inativa com movimento segue na lista com a ação, e o POST responde 422', async () => {
  const cena = await novaCena(app);
  const { contaId, outraContaId } = cena;
  const tarifa = await lancarOk(cena);
  await transferirOk(cena, { valor: '9989.10' });
  expect(await saldosNoBanco(cena)).toEqual([0n, 1_048_910n]);
  statusDe(await agir(app, cena.sessao, { id: contaId, acao: 'desativar', versao: 1 }), 200);

  expect((await linhasDe(cena, { contaId })).map(({ acoesPermitidas }) => acoesPermitidas)).toEqual([
    ['estornar'],
    ['estornar'],
  ]);
  const recusa = await estornoRecusado(cena, { id: tarifa.id });
  expect(recusa).toMatchObject({ status: 422, codigo: 'conta_inativa' });
  expect(await extratoDe(cena, ['2026-12-01', '2026-12-31'])).toMatchObject({
    conta: { ativo: false },
    saldoAnterior: '10000.00',
    saldoFinal: '0.00',
  });
  const { contas, total } = await saldosDe(cena);
  expect(contas).toContainEqual(expect.objectContaining({ id: contaId, ativo: false, saldoAtual: '0.00' }));
  expect(contas).toContainEqual(expect.objectContaining({ id: outraContaId, saldoAtual: '10489.10' }));
  expect(total).toBe('10489.10');
});

it('a empresa está no WHERE: mesmo num contexto que lê todas, cada consulta só traz a pedida', async () => {
  const [a, b] = [await novaCena(app), await novaCena(app)];
  const daA = await lancarOk(a);
  await lancarOk(b);
  const { empresa: organizacaoId } = a;
  await banco.comSistema(async (tx) => {
    const consulta = { organizacaoId, filtros: {}, apos: null, quantos: 200 };
    const linhas = await new ListagemDeMovimentacoesRepository().listar(tx, consulta);
    expect(linhas.map(({ id }) => id)).toEqual([daA.id]);

    const contas = await new SaldosRepository().listar(tx, organizacaoId);
    expect(contas.map(({ id }) => id).sort()).toEqual([a.contaId, a.outraContaId].sort());

    const periodo = Periodo.deTextos('2026-12-01', '2026-12-31');
    const extrato = new ExtratoRepository();
    const daB = { organizacaoId, contaId: b.contaId, periodo };
    expect(await extrato.conta(tx, daB)).toBeNull();
    expect(await extrato.dias(tx, daB)).toEqual([]);
    expect(await extrato.dias(tx, { ...daB, contaId: a.contaId })).toHaveLength(1);
  });
});
