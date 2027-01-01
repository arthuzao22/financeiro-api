// S7.6 (QA) · o cursor com o extrato mudando entre as páginas, cursores que não são desta conta, os cortes de 1.000
// de cada lado, a página que para no limite de pares, pedidos simultâneos e o que a transação deixa na conexão.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { montarContasParaConciliar } from '../../../composicao/contas-financeiras.js';
import { montarLinhasPendentes } from '../../../composicao/extratos.js';
import { montarLivroAConciliar } from '../../../composicao/movimentacoes.js';
import { montarParcelasAConciliar } from '../../../composicao/titulos.js';
import { criteriosDeConciliacao } from '../../../domain/conciliacao/criterios-de-conciliacao.js';
import { PontuadorDeConciliacao } from '../../../domain/conciliacao/pontuador-de-conciliacao.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Banco, type Tx } from '../../../infra/db/banco.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type LinhaComSugestoesDto, SugestaoMapper } from '../mappers/sugestao.mapper.js';
import { AjusteDasConsultasRepository } from '../../../infra/db/ajuste-das-consultas.repository.js';
import { AvaliacaoDasSugestoes } from '../services/avaliacao-das-sugestoes.js';
import { DisputasService } from '../services/disputas.service.js';
import { type DependenciasDasSugestoes, SugestoesService } from '../services/sugestoes.service.js';
import { novaAppSemRls } from './app-sem-rls.js';
import {
  type Cena,
  conciliarPar,
  type Item,
  noExtrato,
  novaCenaDeConciliacao,
  pagina,
  pedir,
  tudo,
} from './apoio-das-sugestoes.js';
import {
  apagarTitulosDiretos,
  carregar,
  type LinhaCrua,
  type MovimentacaoCrua,
  novaLinha,
  novaMovimentacao,
  novaParcelaCrua,
  type ParcelaCrua,
  vezes,
} from './carga-direta.js';

const app = novaApp();
const semRls = novaAppSemRls();
/** Uma conexão de cada vez: a próxima transação reaproveita a anterior. */
const sozinho = new Banco(process.env.TEST_DATABASE_URL ?? '');

afterAll(async () => {
  await apagarTitulosDiretos();
  await sozinho.encerrar();
  await semRls.banco.encerrar();
  await encerrarTudo();
  await encerrarPools();
}, 60_000);

const idsDe = (itens: readonly Item[]): string[] => itens.map(({ linha }) => linha.id);

const niveis = ({ linha, sugestoes }: LinhaComSugestoesDto): [string, string[]] => [
  linha.id,
  sugestoes.map(({ confianca }) => confianca),
];

const linhasEm = (data: string, quantas: number, centavos = -10_000): LinhaCrua[] =>
  vezes(quantas, () => novaLinha({ data, centavos }));
const varias = (dados: Partial<MovimentacaoCrua>, quantas: number): MovimentacaoCrua[] =>
  vezes(quantas, () => novaMovimentacao(dados));
const iguais = (dados: Parameters<typeof novaParcelaCrua>[0], quantas: number): ParcelaCrua[] =>
  vezes(quantas, () => novaParcelaCrua(dados));

/** Tudo depois da primeira página de duas linhas, com `mudar` no meio. */
async function comMudanca(
  cena: Cena,
  mudar: (primeira: readonly string[]) => Promise<void>,
): Promise<{ readonly primeira: string[]; readonly resto: string[] }> {
  const { dados, meta } = await pagina(cena, { limite: 2 });
  const primeira = idsDe(dados);
  await mudar(primeira);
  const resto: string[] = [];
  let cursor = meta.proximoCursor;
  while (cursor !== null) {
    const lida = await pagina(cena, { limite: 2, cursor });
    resto.push(...idsDe(lida.dados));
    cursor = lida.meta.proximoCursor;
  }
  return { primeira, resto };
}

describe('o extrato muda entre duas páginas', () => {
  let cena: Cena;
  let ordem: string[];

  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
    // Seis no mesmo dia: a posição entre elas é só o id.
    const linhas = [12, 10, 10, 10, 10, 10, 10, 8].map((dia) =>
      novaLinha({ data: `2026-12-${String(dia).padStart(2, '0')}` }),
    );
    await carregar(cena, { linhas, movimentacoes: [novaMovimentacao()] });
    ordem = idsDe((await tudo(cena, 200)).itens);
  });

  it('linha importada antes do cursor não repete ninguém; depois dele, aparece uma vez', async () => {
    let velha = '';
    const { primeira, resto } = await comMudanca(cena, async () => {
      await noExtrato(cena, [{ centavos: -10_000n, dia: 20 }]);
      [velha = ''] = await noExtrato(cena, [{ centavos: -10_000n, dia: 5 }]);
    });
    expect([...primeira, ...resto]).toEqual([...ordem, velha]);
  });

  it('conciliar a linha do cursor e uma da página seguinte: só essa sai', async () => {
    const antes = idsDe((await tudo(cena, 200)).itens);
    const daSeguinte = antes[3] ?? '';
    const movimentacoes = vezes(2, () => novaMovimentacao({ data: '2026-12-01' }));
    await carregar(cena, { movimentacoes });
    const { primeira, resto } = await comMudanca(cena, async ([, doCursor = '']) => {
      await conciliarPar(cena, doCursor, movimentacoes[0]?.id ?? '');
      await conciliarPar(cena, daSeguinte, movimentacoes[1]?.id ?? '');
    });
    expect([...primeira, ...resto]).toEqual(antes.filter((id) => id !== daSeguinte));
  });

  it('anular uma linha da página seguinte: só ela sai', async () => {
    const antes = idsDe((await tudo(cena, 200)).itens);
    const anulada = antes[4] ?? '';
    const { primeira, resto } = await comMudanca(cena, async () => {
      const x = await dono.connect();
      try {
        await x.query(`set session_replication_role = 'replica'`);
        await x.query('update extrato_linhas set anulada_em = now() where id = $1', [anulada]);
      } finally {
        await x.query('reset session_replication_role');
        x.release();
      }
    });
    expect([...primeira, ...resto]).toEqual(antes.filter((id) => id !== anulada));
  });
});

describe('cursor', () => {
  let cena: Cena;
  let vizinha: Cena;

  beforeAll(async () => {
    [cena, vizinha] = [await novaCenaDeConciliacao(app), await novaCenaDeConciliacao(app)];
    const alvos = [cena, { ...cena, contaId: cena.outraContaId }, vizinha];
    for (const destino of alvos) {
      const linhas = [9, 10, 11, 12].map((dia) =>
        novaLinha({ data: `2026-12-${String(dia).padStart(2, '0')}` }),
      );
      await carregar(destino, { linhas });
    }
  });

  it('de outra conta ou de outra empresa: é só uma posição, e nunca traz linha de lá', async () => {
    const minhas = (await tudo(cena, 200)).itens;
    for (const origem of [{ ...cena, contaId: cena.outraContaId }, vizinha]) {
      const { dados, meta } = await pagina(origem, { limite: 2 });
      const posicao = dados[1]?.linha ?? { data: '', id: '' };
      const esperadas = minhas.filter(({ linha }) =>
        linha.data === posicao.data ? linha.id < posicao.id : linha.data < posicao.data,
      );
      expect(posicao.data).toBe('2026-12-11');
      for (const qual of [app, semRls.app]) {
        const lida = await pagina({ ...cena, app: qual }, { cursor: meta.proximoCursor ?? '' });
        expect(idsDe(lida.dados)).toEqual(idsDe(esperadas));
      }
    }
  });

  it('a conta de outra empresa é 404, também sem o RLS e com cursor dela', async () => {
    const { meta } = await pagina(vizinha, { limite: 1 });
    for (const qual of [app, semRls.app]) {
      const alvo = { ...cena, app: qual, contaId: vizinha.contaId };
      const resposta = await pedir(alvo, { cursor: meta.proximoCursor ?? '' });
      expect([resposta.status, erroDe(resposta).codigo]).toEqual([404, 'nao_encontrado']);
    }
  });

  it('estragado: 400 cursor_invalido; vazio, repetido ou com limite fora de 1 a 200: 400 validacao', async () => {
    const id = '0190a000-0000-7000-8000-000000000000';
    const ruins = [
      { data: '2026-12-10' },
      { id },
      { data: '2026-02-30', id },
      { data: '2026-12-10', id: `${id}' or true` },
      { data: '2026-12-10', id, contaId: vizinha.contaId },
      { data: 20_261_210, id },
      [],
      null,
    ].map((posicao) => Buffer.from(JSON.stringify(posicao)).toString('base64url'));
    for (const cursor of ruins) {
      const resposta = await pedir(cena, { cursor });
      expect([resposta.status, erroDe(resposta).codigo], cursor).toEqual([400, 'cursor_invalido']);
    }
    const bom = Buffer.from(JSON.stringify({ data: '2026-12-10', id })).toString('base64url');
    expect((await pedir(cena, { cursor: bom })).status).toBe(200);
    for (const consulta of [
      { cursor: '' },
      { cursor: [bom, bom] },
      { limite: 0 },
      { limite: 201 },
      { limite: 1.5 },
    ]) {
      const resposta = await pedir(cena, consulta);
      expect([resposta.status, erroDe(resposta).codigo], JSON.stringify(consulta)).toEqual([
        400,
        'validacao',
      ]);
    }
  });
});

describe('corte de 1.000', () => {
  let cena: Cena;

  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
  });

  /** A linha mais nova da conta, depois da carga. */
  async function topo(alvo: Cena = cena): Promise<string> {
    const [item] = (await pagina(alvo, { limite: 1 })).dados;
    return `${String(item?.candidatasDemais)} ${String(item?.sugestoes.length)}`;
  }

  /** Não contam: conciliada, ajuste, outro lado, outro valor, fora da janela e da outra conta. */
  async function ruido(data: string, centavos: number): Promise<void> {
    const muitas = vezes(5, () => ({ data, centavos }));
    await carregar(cena, {
      movimentacoes: [
        ...muitas.map((m) => novaMovimentacao({ ...m, conciliada: true })),
        ...muitas.map((m) => novaMovimentacao({ ...m, tipo: 'ajuste_saldo' })),
        ...muitas.map((m) => novaMovimentacao({ ...m, centavos: -centavos })),
        ...muitas.map((m) => novaMovimentacao({ ...m, centavos: centavos - 1 })),
        ...muitas.map((m) => novaMovimentacao({ ...m, data: '2020-01-01' })),
      ],
      linhas: vezes(5, () => novaLinha({ data: '2020-01-01', centavos, situacao: 'conciliada' })),
    });
    await carregar(
      { ...cena, contaId: cena.outraContaId },
      { movimentacoes: muitas.map((m) => novaMovimentacao(m)), linhas: muitas.map((l) => novaLinha(l)) },
    );
  }

  const CORTES = [
    [999, 'false 5'],
    [1_000, 'false 5'],
    [1_001, 'true 0'],
  ] as const;

  it('de movimentações', async () => {
    for (const [i, [quantas, esperado]] of CORTES.entries()) {
      const [data, centavos] = [`2027-01-${String(10 + i)}`, -(5_000 + i * 10)];
      await ruido(data, centavos);
      const movimentacoes = vezes(quantas, () => novaMovimentacao({ data, centavos }));
      await carregar(cena, { linhas: [novaLinha({ data, centavos })], movimentacoes });
      expect(await topo(), String(quantas)).toBe(esperado);
    }
  });

  /** Uma linha num dia só dela, com tantas candidatas no livro e tantas parcelas. */
  async function comCandidatas(caso: number, noLivro: number, parcelas: number): Promise<string> {
    const [data, centavos] = [`2027-02-${String(10 + caso)}`, -(6_000 + caso * 10)];
    const parcela = { pessoaId: cena.pessoaId, valor: -centavos, vencimento: data };
    await carregar(cena, {
      linhas: [novaLinha({ data, centavos })],
      movimentacoes: varias({ data, centavos }, noLivro),
      parcelas: iguais(parcela, parcelas),
    });
    return topo();
  }

  it('de parcelas, e das duas somadas', async () => {
    for (const [i, [quantas, esperado]] of CORTES.entries()) {
      expect(await comCandidatas(i * 2, 0, quantas), `${String(quantas)} parcelas`).toBe(esperado);
      expect(await comCandidatas(i * 2 + 1, 600, quantas - 600), `${String(quantas)} somadas`).toBe(esperado);
    }
  });

  it('de linhas em disputa, espalhadas pela janela da movimentação', async () => {
    for (const [i, [quantas, esperado]] of CORTES.entries()) {
      const centavos = -(7_000 + i * 10);
      const dia = (d: number): string => `2027-0${String(3 + i)}-${String(d).padStart(2, '0')}`;
      await ruido(dia(10), centavos);
      const linhas = vezes(quantas, (n) => novaLinha({ data: dia(n === 0 ? 13 : 7 + (n % 6)), centavos }));
      await carregar(cena, { linhas, movimentacoes: [novaMovimentacao({ data: dia(10), centavos })] });
      expect(await topo(), String(quantas)).toBe(esperado.replace('5', '1'));
    }
  });

  /** Uma linha e uma movimentação de -100,00, e tantas parcelas vencidas na véspera. */
  async function comVencidas(parcela: Partial<ParcelaCrua>, quantas: number): Promise<string> {
    const daVez = await novaCenaDeConciliacao(app);
    const vencida = { pessoaId: daVez.pessoaId, vencimento: '2026-12-09', ...parcela };
    await carregar(daVez, {
      linhas: [novaLinha()],
      movimentacoes: [novaMovimentacao()],
      parcelas: iguais(vencida, quantas),
    });
    return topo(daVez);
  }

  it('parcelas de outro valor não contam para o corte', async () => {
    expect(await comVencidas({ valor: 10_001 }, 1_000)).toBe('false 1');
    // Desconto já vencido, e desconto que a baixa parcial tirou.
    expect(await comVencidas({ valor: 10_500, desconto: 500, descontoAte: '2026-12-08' }, 1_001)).toBe(
      'false 1',
    );
    // Juros de 0,03 centavo, que arredondam para zero: a busca acha pela folga, e o domínio recusa.
    expect(await comVencidas({ valor: 9_999, juros: 1 }, 1_001)).toBe('false 1');
    // Mais do que se olha: não dá para saber, e a linha avisa.
    expect(await comVencidas({ valor: 9_999, juros: 1 }, 3_001)).toBe('true 0');
  });

  it('mil e uma linhas iguais sem candidata nenhuma: lista vazia, sem aviso', async () => {
    const daVez = await novaCenaDeConciliacao(app);
    await carregar(daVez, { linhas: linhasEm('2026-12-10', 1_001) });
    expect(await topo(daVez)).toBe('false 0');
    await carregar(daVez, { parcelas: [novaParcelaCrua({ pessoaId: daVez.pessoaId })] });
    expect(await topo(daVez)).toBe('true 0');
  });

  it('mil e uma parcelas iguais da empresa ao lado não tomam o lugar da minha, nem sem o RLS', async () => {
    const vizinha = await novaCenaDeConciliacao(app);
    const daVez = await novaCenaDeConciliacao(app);
    const parcelas = vezes(1_001, () => novaParcelaCrua({ pessoaId: vizinha.pessoaId }));
    await carregar(vizinha, { parcelas });
    await carregar(daVez, {
      linhas: [novaLinha()],
      parcelas: [novaParcelaCrua({ pessoaId: daVez.pessoaId })],
    });
    expect(await topo(daVez)).toBe('false 1');
    expect(await topo({ ...daVez, app: semRls.app })).toBe('false 1');
  });
});

describe('limite de pares', () => {
  it('a página encurta na troca de valor, sempre avança e chega ao fim com cada linha uma vez', async () => {
    const cena = await novaCenaDeConciliacao(app);
    const dias = ['2026-12-01', '2026-12-11', '2026-12-21'];
    // Cada dia são 510.000 pares: dois não cabem numa página.
    const linhas = dias.flatMap((data) => linhasEm(data, 510));
    const movimentacoes = dias.flatMap((data) => varias({ data }, 1_000));
    await carregar(cena, { linhas, movimentacoes });
    const tamanhos: number[] = [];
    const lidas: Item[] = [];
    let cursor: string | null = null;
    do {
      const lida = await pagina(cena, { limite: 200, ...(cursor !== null && { cursor }) });
      tamanhos.push(lida.dados.length);
      lidas.push(...lida.dados);
      cursor = lida.meta.proximoCursor;
    } while (cursor !== null && tamanhos.length < 20);
    expect(tamanhos).toEqual([200, 200, 110, 200, 200, 110, 200, 200, 110]);
    const ordenadas = [...linhas].sort((a, b) => (`${a.data}${a.id}` < `${b.data}${b.id}` ? 1 : -1));
    expect(idsDe(lidas)).toEqual(ordenadas.map(({ id }) => id));
    expect(
      lidas.every(({ candidatasDemais, sugestoes }) => !candidatasDemais && sugestoes.length === 5),
    ).toBe(true);
  }, 60_000);

  it('encurtada quando já não há uma página inteira adiante, o cursor ainda leva às que faltam', async () => {
    const cena = await novaCenaDeConciliacao(app);
    const valores = [-3_000, -4_000, -5_000];
    const finais = valores.map((centavos) => novaLinha({ centavos }));
    // Cada uma das três disputa mil movimentações com 510 linhas de três dias depois, que ficam antes do cursor.
    await carregar(cena, {
      linhas: [...finais, ...valores.flatMap((centavos) => linhasEm('2026-12-13', 510, centavos))],
      movimentacoes: valores.flatMap((centavos) => varias({ centavos }, 1_000)),
    });
    const inicio = { data: '2026-12-10', id: 'ffffffff-ffff-4fff-bfff-ffffffffffff' };
    let cursor: string | null = Buffer.from(JSON.stringify(inicio)).toString('base64url');
    const paginas: string[][] = [];
    while (cursor !== null && paginas.length < 5) {
      const lida = await pagina(cena, { cursor });
      paginas.push(idsDe(lida.dados));
      cursor = lida.meta.proximoCursor;
    }
    const ids = finais.map(({ id }) => id).sort();
    expect(paginas).toEqual(ids.reverse().map((id) => [id]));
  }, 60_000);
});

const Configuracao = z
  .array(z.object({ pid: z.number(), jit: z.string(), isolamento: z.string(), prazo: z.string() }))
  .length(1);

async function configuracao(tx: Tx): Promise<z.infer<typeof Configuracao>[number] | undefined> {
  const linhas = await tx.$queryRaw<unknown[]>`
    select pg_backend_pid() as pid, current_setting('jit') as jit, current_setting('statement_timeout') as prazo,
           current_setting('transaction_isolation') as isolamento`;
  return Configuracao.parse(linhas)[0];
}

function servicoCom(trocas: Partial<DependenciasDasSugestoes>): SugestoesService {
  const extrato = montarLinhasPendentes();
  const criterios = criteriosDeConciliacao();
  const disputas = new DisputasService({
    extrato,
    livro: montarLivroAConciliar(),
    parcelas: montarParcelasAConciliar(),
  });
  return new SugestoesService({
    banco: sozinho,
    ajuste: new AjusteDasConsultasRepository(),
    contas: montarContasParaConciliar(),
    extrato,
    avaliacao: new AvaliacaoDasSugestoes(disputas, new PontuadorDeConciliacao(criterios)),
    mapper: new SugestaoMapper(criterios),
    ...trocas,
  });
}

describe('ao mesmo tempo', () => {
  let cena: Cena;
  let ator: Ator;

  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
    const { usuarioId, empresa: organizacaoId } = cena;
    ator = Ator.doVinculo({ usuarioId, organizacaoId, papel: 'financeiro' }, ModulosAtivos.semAssinatura());
  });

  it('dez pedidos simultâneos: a mesma resposta', async () => {
    const linhas = vezes(60, (i) => novaLinha({ centavos: -(100 + (i % 7)) }));
    const movimentacoes = vezes(60, (i) => novaMovimentacao({ centavos: -(100 + (i % 9)) }));
    await carregar(cena, { linhas, movimentacoes });
    const sozinha = await pagina(cena, { limite: 200 });
    expect(sozinha.dados).toHaveLength(60);
    const juntas = await Promise.all(vezes(10, async () => pagina(cena, { limite: 200 })));
    for (const uma of juntas) expect(uma).toEqual(sozinha);
  });

  it('conciliação no meio do pedido: ele responde pelo retrato do começo; o seguinte já vê', async () => {
    const linhas = vezes(2, () => novaLinha({ data: '2026-12-28', centavos: -9_000 }));
    const movimentacao = novaMovimentacao({ data: '2026-12-28', centavos: -9_000 });
    await carregar(cena, { linhas, movimentacoes: [movimentacao] });
    const [uma = '', outra = ''] = linhas
      .map(({ id }) => id)
      .sort()
      .reverse();
    const extrato = montarLinhasPendentes();
    const noMeio: DependenciasDasSugestoes['extrato'] = {
      listar: async (tx, conta, posicao) => {
        const lidas = await extrato.listar(tx, conta, posicao);
        await conciliarPar(cena, uma, movimentacao.id);
        return lidas;
      },
    };
    const entrada = { contaId: cena.contaId, limite: 2 };
    const { itens } = await servicoCom({ extrato: noMeio }).listar(ator, entrada);
    expect(itens.map(niveis)).toEqual([
      [uma, ['media']],
      [outra, ['media']],
    ]);
    const [primeira] = (await servicoCom({}).listar(ator, entrada)).itens;
    expect([primeira?.linha.id, primeira?.sugestoes]).toEqual([outra, []]);
  });

  it('consulta que passa do prazo: o banco a cancela, e a conexão segue servindo', async () => {
    const extrato = montarLinhasPendentes();
    const lento: DependenciasDasSugestoes['extrato'] = {
      listar: async (tx, conta, posicao) => {
        await tx.$executeRaw`select set_config('statement_timeout', '200', true)`;
        await tx.$executeRaw`select pg_sleep(5)`;
        return extrato.listar(tx, conta, posicao);
      },
    };
    const inicio = performance.now();
    const pedido = servicoCom({ extrato: lento }).listar(ator, { contaId: cena.contaId, limite: 5 });
    await expect(pedido).rejects.toMatchObject({
      meta: { driverAdapterError: { cause: { originalCode: '57014' } } },
    });
    expect(performance.now() - inicio).toBeLessThan(4_000);
    expect(await sozinho.comTenant(ator.noBanco(), configuracao)).toMatchObject({ prazo: '0' });
  });

  it('JIT, isolamento e prazo valem só no pedido: a próxima transação da mesma conexão não herda', async () => {
    const padrao = await sozinho.comTenant(ator.noBanco(), configuracao);
    const dentro: unknown[] = [];
    const espiao: DependenciasDasSugestoes['banco'] = {
      comTenant: async (quem, operacao, opcoes) =>
        sozinho.comTenant(
          quem,
          async (tx) => {
            const resultado = await operacao(tx);
            dentro.push(await configuracao(tx));
            return resultado;
          },
          opcoes,
        ),
    };
    await servicoCom({ banco: espiao }).listar(ator, { contaId: cena.contaId, limite: 5 });
    expect(padrao).toMatchObject({ jit: 'on', isolamento: 'read committed', prazo: '0' });
    expect(dentro).toEqual([{ ...padrao, jit: 'off', isolamento: 'repeatable read', prazo: '15s' }]);
    expect(await sozinho.comTenant(ator.noBanco(), configuracao)).toEqual(padrao);

    // Também depois de uma recusa no meio da transação.
    const semConta = servicoCom({}).listar(ator, { contaId: cena.empresa, limite: 5 });
    await expect(semConta).rejects.toMatchObject({ codigo: 'nao_encontrado' });
    expect(await sozinho.comTenant(ator.noBanco(), configuracao)).toEqual(padrao);

    // O prazo de 15 s é do pedido: a transação seguinte volta aos 5 s.
    const demorada = sozinho.comTenant(ator.noBanco(), async (tx) => {
      await tx.$executeRaw`select pg_sleep(6)`;
      return tx.$queryRaw`select 1`;
    });
    await expect(demorada).rejects.toMatchObject({ code: 'P2028' });
  }, 30_000);
});
