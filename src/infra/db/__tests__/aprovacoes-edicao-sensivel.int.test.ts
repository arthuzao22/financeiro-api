// S5.4b · migration 07c aprovacoes_edicao_sensivel (docs/04 P12; D60, D64; RN-08, RN-10): título
// aprovado ou com solicitação pendente não muda valor, pessoa, linha digitável, parcela nem rateio sem
// reiniciar a aprovação. Edição não sensível, agendamento, baixa e cancelamento seguem livres.
import { afterAll, describe, expect, it } from 'vitest';
import {
  ABERTO,
  CANCELADO,
  carlaAprova,
  cenaDeAprovacao,
  editadoPor,
  EM_APROVACAO,
  irAoNivelDois,
  mudarTitulo,
  na,
  RLS,
  semReiniciar,
  sessaoDe,
  situacaoDe,
} from './cena-de-aprovacao.js';
import { mudarSolicitacao, pendenteDe } from './cenario-de-aprovacoes.js';
import {
  comoApp,
  comoDonoEmTransacao,
  dono,
  encerrarPools,
  type Executor,
  inserirAnalitica,
  inserirPessoa,
} from './cenario-de-cadastros.js';
import {
  abrirProximaSolicitacao,
  baixarParcela,
  completoDa,
  criarEmpresaDeTitulos,
  type EmpresaDeTitulos,
  inserirParcela,
  inserirRateio,
  levarTituloA,
  linhaDeTeste,
} from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

type Tabela = 'titulos' | 'parcelas' | 'titulo_rateios';

interface Cena extends EmpresaDeTitulos {
  readonly tituloId: string;
  /** Duas de R$ 50,00; só a segunda tem desconto. */
  readonly parcelas: readonly [string, string];
  readonly rateioId: string;
  readonly outraPessoaId: string;
  readonly outraCategoriaId: string;
}

const APROVADO_EM = '2026-12-16T12:00:00Z';
/** Os dois jeitos de estar sob aprovação. */
const SOB_APROVACAO = ['pendente', 'aprovado'] as const;
type Aprovacao = (typeof SOB_APROVACAO)[number];

/** Título completo de R$ 100,00: nasce aberto, recebe parcelas e rateio e só então entra em aprovação. */
async function cena(aprovacao: Aprovacao | 'nenhuma' | 'rejeitado'): Promise<Cena> {
  const empresa = await criarEmpresaDeTitulos();
  const { organizacaoId } = empresa;
  const comDesconto = { vencimento: '2027-01-10', descontoValor: '1.00', descontoAte: '2027-01-05' };
  const gravado = await completoDa(empresa, {
    parcelas: [{ valor: '50.00' }, { valor: '50.00', ...comDesconto }],
  });
  const tituloId = gravado.id;
  const [primeira = '', segunda = ''] = gravado.parcelas;
  if (aprovacao === 'pendente') await levarTituloA(tituloId, 'aguardando_aprovacao');
  if (aprovacao === 'aprovado') await levarTituloA(tituloId, 'aberto', APROVADO_EM);
  if (aprovacao === 'rejeitado') await levarTituloA(tituloId, 'rejeitado');
  return {
    ...empresa,
    tituloId,
    parcelas: [primeira, segunda],
    rateioId: gravado.rateios[0] ?? '',
    outraPessoaId: await inserirPessoa({ organizacaoId, ehFornecedor: true }),
    outraCategoriaId: await inserirAnalitica({ organizacaoId }),
  };
}

type Escrita = (c: Cena, x: Executor) => Promise<unknown>;

const noTitulo =
  (mudanca: (c: Cena) => string): Escrita =>
  async (c, x) =>
    mudarTitulo(c.tituloId, mudanca(c), x);

const naParcela =
  (mudanca: string): Escrita =>
  async (c, x) =>
    x.query(`update parcelas set ${mudanca}, versao = versao + 1 where id = $1`, [c.parcelas[0]]);

const noRateio =
  (sql: string): Escrita =>
  async (c, x) =>
    x.query(sql, [c.rateioId]);

const novaParcela: Escrita = async (c, x) =>
  inserirParcela({ organizacaoId: c.organizacaoId, tituloId: c.tituloId, numero: 3 }, x);
const novoRateio =
  (dados: { readonly valor?: string } = {}): Escrita =>
  async (c, x) =>
    inserirRateio(
      { organizacaoId: c.organizacaoId, tituloId: c.tituloId, categoriaId: c.outraCategoriaId, ...dados },
      x,
    );

const SENSIVEIS: readonly (readonly [string, Tabela, Escrita])[] = [
  ['valor_total', 'titulos', noTitulo(() => `valor_total = 900.00`)],
  ['pessoa', 'titulos', noTitulo((c) => `pessoa_id = '${c.outraPessoaId}'`)],
  ['linha digitável incluída', 'titulos', noTitulo(() => `linha_digitavel = '${linhaDeTeste()}'`)],
  ['valor da parcela', 'parcelas', naParcela('valor = 60.00')],
  ['vencimento', 'parcelas', naParcela(`vencimento = date '2026-12-20'`)],
  ['multa', 'parcelas', naParcela('multa_pct = 2')],
  ['juros', 'parcelas', naParcela('juros_mes_pct = 1')],
  ['desconto', 'parcelas', naParcela(`desconto_valor = 1.00, desconto_ate = date '2026-12-05'`)],
  [
    'só a data do desconto',
    'parcelas',
    async (c, x) =>
      x.query(`update parcelas set desconto_ate = date '2027-01-08' where id = $1`, [c.parcelas[1]]),
  ],
  ['parcela cancelada', 'parcelas', naParcela(`status = 'cancelada'`)],
  ['parcela nova', 'parcelas', novaParcela],
  ['linha nova no rateio', 'titulo_rateios', novoRateio()],
  ['rateio alterado', 'titulo_rateios', noRateio(`update titulo_rateios set valor = 90.00 where id = $1`)],
  ['linha do rateio apagada', 'titulo_rateios', noRateio(`delete from titulo_rateios where id = $1`)],
];

const LIVRES: readonly (readonly [string, Escrita])[] = [
  [
    'descrição, documento e competência',
    noTitulo(
      () => `descricao = 'Aluguel de dezembro', documento_numero = '7', competencia = date '2027-01-01'`,
    ),
  ],
  [
    'campos sensíveis regravados com o mesmo valor',
    noTitulo((c) => `valor_total = 100, pessoa_id = '${c.pessoaId}', linha_digitavel = null`),
  ],
  [
    'parcela regravada com o mesmo valor, só o número muda',
    naParcela(
      `numero = 3, valor = 50, vencimento = date '2026-12-10', multa_pct = 0, juros_mes_pct = 0,
       desconto_valor = 0, desconto_ate = null`,
    ),
  ],
  [
    'agendamento (data programada e conta prevista)',
    async (c, x) =>
      x.query(
        `update parcelas set data_programada = date '2026-12-08', conta_prevista_id = $2 where id = $1`,
        [c.parcelas[0], c.contaId],
      ),
  ],
];

/** Só o título aberto recebe baixa: em aprovação, a 08b recusa (titulos-sob-baixa.int.test.ts). */
const BAIXAS: readonly (readonly [string, Escrita])[] = [
  ['baixa parcial', async (c, x) => baixarParcela(c.parcelas[0], '10.00', x)],
  [
    'baixa total e estorno',
    async (c, x) => {
      await baixarParcela(c.parcelas[0], '50.00', x);
      await baixarParcela(c.parcelas[0], '0.00', x);
    },
  ],
];

/** O que o banco guarda do título, para provar que a recusa não deixou nada. */
async function retrato(c: Cena): Promise<unknown> {
  const { rows } = await dono.query(
    `select to_jsonb(t) as titulo,
            (select jsonb_agg(to_jsonb(p) order by p.id) from parcelas p where p.titulo_id = t.id) as parcelas,
            (select jsonb_agg(to_jsonb(r) order by r.id) from titulo_rateios r where r.titulo_id = t.id) as rateio
       from titulos t where t.id = $1`,
    [c.tituloId],
  );
  return rows[0];
}

describe.each(SOB_APROVACAO)('RN-10: título %s', (aprovacao) => {
  it.each(SENSIVEIS)(
    '%s sem reiniciar → 42501 de %s (app, sistema e dono), sem efeito',
    async (_n, tabela, escrever) => {
      const c = await cena(aprovacao);
      const antes = await retrato(c);
      const escrevendo = async (x: Executor): Promise<unknown> => escrever(c, x);
      for (const contexto of [sessaoDe(c, c.usuarioId), { sistema: true }]) {
        await expect(comoApp(contexto, escrevendo)).rejects.toMatchObject(semReiniciar(tabela));
      }
      await expect(
        comoDonoEmTransacao(async (x) => {
          await escrever(c, x);
        }),
      ).rejects.toMatchObject(semReiniciar(tabela));
      expect(await retrato(c)).toEqual(antes);
    },
  );

  it.each(aprovacao === 'aprovado' ? [...LIVRES, ...BAIXAS] : LIVRES)(
    '%s → passa e não mexe na aprovação',
    async (_n, escrever) => {
      const c = await cena(aprovacao);
      const antes = await situacaoDe(c.tituloId);
      await na(c, c.usuarioId, async (x) => escrever(c, x));
      expect(await situacaoDe(c.tituloId)).toEqual(antes);
    },
  );

  it('RN-05: cancelar título, parcelas e solicitação, nessa ordem → passa', async () => {
    const c = await cena(aprovacao);
    await na(c, c.usuarioId, async (x) => {
      await mudarTitulo(c.tituloId, CANCELADO, x);
      await x.query(`update parcelas set status = 'cancelada' where titulo_id = $1`, [c.tituloId]);
      if (aprovacao === 'pendente') {
        await mudarSolicitacao((await pendenteDe(c.tituloId, x)).id, `status = 'cancelada'`, x);
      }
    });
    expect((await situacaoDe(c.tituloId)).titulo).toBe('cancelado');
  });
});

/** Tudo o que a edição sensível grava entre encerrar a aprovação e abrir a nova. */
const editarTudo: Escrita = async (c, x) => {
  const mudanca = `valor_total = 900.00, pessoa_id = '${c.outraPessoaId}', linha_digitavel = '${linhaDeTeste()}'`;
  await mudarTitulo(c.tituloId, `${mudanca}, aprovado_em = null, ${editadoPor(c.usuarioId)}`, x);
  await x.query(`update parcelas set status = 'cancelada' where id = $1`, [c.parcelas[1]]);
  await naParcela(`valor = 400.00, multa_pct = 2`)(c, x);
  await inserirParcela(
    { organizacaoId: c.organizacaoId, tituloId: c.tituloId, numero: 2, valor: '500.00' },
    x,
  );
  await x.query(`delete from titulo_rateios where titulo_id = $1`, [c.tituloId]);
  await novoRateio({ valor: '900.00' })(c, x);
};

const encerrar = async (c: Cena, status: string, x: Executor): Promise<void> =>
  mudarSolicitacao((await pendenteDe(c.tituloId, x)).id, `status = '${status}'`, x);

/** Só para o dono: o apoio que abre a solicitação cria regra e aprovador. */
const comoDono = async (c: Cena, passos: Escrita): Promise<void> => {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`select set_config('app.sistema', 'on', true), set_config('app.usuario_id', $1, true)`, [
      c.usuarioId,
    ]);
    await passos(c, x);
  });
};

describe('RN-10, D60: a edição que reinicia a aprovação passa', () => {
  it('pendente → substituída, edita, nova pendente (o status não muda)', async () => {
    const c = await cena('pendente');
    await comoDono(c, async (_c, x) => {
      await encerrar(c, 'substituida', x);
      await editarTudo(c, x);
      await abrirProximaSolicitacao(c.tituloId, x);
    });
    expect(await situacaoDe(c.tituloId)).toMatchObject({
      titulo: 'aguardando_aprovacao',
      numero: 2,
      solicitacao: 'pendente',
      nivel: 1,
    });
  });

  it('pendente → dispensada, edita, título aberto; depois edita de novo livremente', async () => {
    const c = await cena('pendente');
    await na(c, c.usuarioId, async (x) => {
      await encerrar(c, 'dispensada', x);
      await editarTudo(c, x);
      await mudarTitulo(c.tituloId, ABERTO, x);
    });
    expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'aberto', solicitacao: 'dispensada' });
    await na(c, c.usuarioId, async (x) => {
      await mudarTitulo(c.tituloId, 'valor_total = 800.00', x);
      await naParcela('valor = 300.00')(c, x);
      await x.query(`update titulo_rateios set valor = 800.00 where titulo_id = $1`, [c.tituloId]);
    });
  });

  it('aprovado → aprovado_em nulo no mesmo UPDATE, edita, nova pendente, em aprovação', async () => {
    const c = await cena('aprovado');
    await comoDono(c, async (_c, x) => {
      await editarTudo(c, x);
      await abrirProximaSolicitacao(c.tituloId, x);
      await mudarTitulo(c.tituloId, EM_APROVACAO, x);
    });
    expect(await situacaoDe(c.tituloId)).toMatchObject({
      titulo: 'aguardando_aprovacao',
      aprovado: false,
      numero: 2,
      solicitacao: 'pendente',
    });
  });

  it('D64 c: aprovado que sai de toda regra → aberto, sem aprovado_em', async () => {
    const c = await cena('aprovado');
    await na(c, c.usuarioId, async (x) => editarTudo(c, x));
    expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'aberto', aprovado: false, numero: 1 });
  });

  it.each(['nenhuma', 'rejeitado'] as const)('título fora da aprovação (%s) edita livremente', async (a) => {
    const c = await cena(a);
    const { titulo } = await situacaoDe(c.tituloId);
    await na(c, c.usuarioId, async (x) => editarTudo(c, x));
    expect((await situacaoDe(c.tituloId)).titulo).toBe(titulo);
  });
});

describe('fora de ordem → recusado', () => {
  it('entre a solicitação aprovada e o título aberto, nada sensível muda', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    const { organizacaoId, tituloId } = c;
    const categoriaId = await inserirAnalitica({ organizacaoId });
    const escritas: readonly (readonly [Tabela, (x: Executor) => Promise<unknown>])[] = [
      ['titulos', async (x) => mudarTitulo(tituloId, 'valor_total = 900.00', x)],
      ['parcelas', async (x) => inserirParcela({ organizacaoId, tituloId }, x)],
      ['titulo_rateios', async (x) => inserirRateio({ organizacaoId, tituloId, categoriaId }, x)],
    ];
    for (const [tabela, escrever] of escritas) {
      await expect(
        na(c, c.carla, async (x) => {
          await carlaAprova(c, x);
          await escrever(x);
        }),
      ).rejects.toMatchObject(semReiniciar(tabela));
    }
    expect((await situacaoDe(tituloId)).solicitacao).toBe('pendente');
  });

  it('com a solicitação nova já aberta, nem zerar aprovado_em no mesmo UPDATE deixa mudar o valor', async () => {
    const c = await cena('aprovado');
    await expect(
      comoDono(c, async (_c, x) => {
        await abrirProximaSolicitacao(c.tituloId, x);
        const mudanca = `aprovado_em = null, valor_total = 900.00, ${editadoPor(c.usuarioId)}`;
        await mudarTitulo(c.tituloId, mudanca, x);
      }),
    ).rejects.toMatchObject(semReiniciar('titulos'));
  });

  it('parcela cancelada antes do título → recusada', async () => {
    const c = await cena('pendente');
    await expect(
      na(c, c.usuarioId, async (x) => {
        await naParcela(`status = 'cancelada'`)(c, x);
        await mudarTitulo(c.tituloId, CANCELADO, x);
      }),
    ).rejects.toMatchObject(semReiniciar('parcelas'));
  });

  it('parcela levada de título sob aprovação para outro, ou do outro para ele → recusada (dono)', async () => {
    const c = await cena('aprovado');
    const livre = await completoDa(c);
    const mover = `update parcelas set titulo_id = $2, numero = 9 where id = $1`;
    await expect(dono.query(mover, [c.parcelas[0], livre.id])).rejects.toMatchObject(
      semReiniciar('parcelas'),
    );
    await expect(dono.query(mover, [livre.parcelas[0], c.tituloId])).rejects.toMatchObject(
      semReiniciar('parcelas'),
    );
  });
});

describe('o que não vaza nem muda de texto', () => {
  it('parcela e rateio em título de outra empresa → RLS, não a mensagem da aprovação', async () => {
    const c = await cena('pendente');
    const intrusa = await criarEmpresaDeTitulos();
    for (const escrever of [novaParcela, novoRateio()]) {
      await expect(na(intrusa, intrusa.usuarioId, async (x) => escrever(c, x))).rejects.toThrow(RLS);
    }
  });

  it('aprovado e liquidado: saem os textos que o service já traduz (corrida → 409)', async () => {
    const c = await cena('aprovado');
    await levarTituloA(c.tituloId, 'liquidado', APROVADO_EM);
    const casos: readonly (readonly [Escrita, string])[] = [
      [noTitulo(() => 'valor_total = 1'), 'titulos: valor_total só muda em título que aceita edição'],
      [novaParcela, 'parcelas: o título não aceita parcela nova'],
      [novoRateio(), 'titulo_rateios: o título não aceita edição do rateio'],
      [
        naParcela('valor = 1'),
        'parcelas: valor, vencimento, número e encargos só mudam em título que aceita edição',
      ],
    ];
    for (const [escrever, message] of casos) {
      await expect(na(c, c.usuarioId, async (x) => escrever(c, x))).rejects.toMatchObject({
        code: '42501',
        message,
      });
    }
  });

  it('as funções são SECURITY DEFINER, com search_path fixo, e zflow_app não as executa direto', async () => {
    const { rows } = await dono.query(
      `select proname as nome, prosecdef as definer, proconfig as config,
              has_function_privilege('zflow_app', oid, 'EXECUTE') as app
         from pg_proc
        where proname in ('titulo_sob_aprovacao', 'titulos_edicao_sensivel', 'partes_do_titulo_edicao_sensivel')
        order by proname`,
    );
    const config = ['search_path=pg_catalog, public, pg_temp'];
    expect(rows).toEqual(
      ['partes_do_titulo_edicao_sensivel', 'titulo_sob_aprovacao', 'titulos_edicao_sensivel'].map((nome) => ({
        nome,
        definer: true,
        config,
        app: false,
      })),
    );
  });
});
