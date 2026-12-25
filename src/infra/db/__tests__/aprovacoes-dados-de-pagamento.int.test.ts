// S6.4g1 · migration 08f aprovacoes_dados_de_pagamento (docs/04 P13; D60 g, D74 j): o banco reconhece o título
// aprovado cujo fornecedor teve nome, documento, dados bancários ou Pix trocados depois da primeira aprovação.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ABERTO,
  APROVADO,
  cancelarNa,
  carlaAprova,
  type Cena,
  cenaAprovada,
  cenaDeAprovacao,
  editadoPor,
  EM_APROVACAO,
  irAoNivelDois,
  LIQUIDADO,
  mudarTitulo,
  na,
  RECUSA,
  RLS,
  SEM_GRANT,
  sessaoDe,
} from './cena-de-aprovacao.js';
import {
  aprovarEAbrir,
  cifrado,
  deUmNivel,
  marcaDo,
  mudarPessoa,
  novoCiclo,
  rejeitar,
  SEM_MARCA,
  trocarPix,
  versaoDaPessoa,
} from './cena-de-dados-de-pagamento.js';
import { aprovarNaConexao, comTituloAprovado, pedir, semPedido } from './cena-de-excesso.js';
import {
  decidir,
  inserirDispensa,
  inserirExcesso,
  inserirSolicitacao,
  mudarSolicitacao,
} from './cenario-de-aprovacoes.js';
import { baixarTodas, estornarTodas } from './cenario-de-baixas.js';
import {
  app,
  comoApp,
  comoDonoEmTransacao,
  dono,
  encerrarPools,
  type Executor,
  iniciarComo,
  inserirPessoa,
} from './cenario-de-cadastros.js';
import { criarEmpresaDeTitulos, inserirTituloDa, levarTituloA } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

async function versoesDasDecisoes(solicitacaoId: string): Promise<unknown[]> {
  const { rows } = await dono.query<{ versao: number | null }>(
    `select pessoa_versao_pagamento as versao from aprovacao_decisoes where solicitacao_id = $1
      order by created_at, id`,
    [solicitacaoId],
  );
  return rows.map(({ versao }) => versao);
}

/** Uma transação sempre desfeita; padrão, do dono. */
async function desfazendo(
  operacao: (x: Executor) => Promise<void>,
  transacao: (operacao: (x: Executor) => Promise<void>) => Promise<void> = comoDonoEmTransacao,
): Promise<void> {
  const desfazer = new Error('desfazer');
  const tentativa = transacao(async (x) => {
    await operacao(x);
    throw desfazer;
  });
  await expect(tentativa).rejects.toBe(desfazer);
}

describe('a versão dos dados de pagamento da pessoa', () => {
  it('recifragem em massa (docs/02 §15.2): com o gatilho desligado não sobe; religado, volta a subir', async () => {
    const e = await criarEmpresaDeTitulos();
    const regravar = async (x: Executor): Promise<unknown> => {
      await x.query(
        `update pessoas set dados_bancarios_cifrados = 'v1:' || repeat('A', 16) || ':' || repeat('A', 22) || ':'
                || md5(random()::text) where id = $1`,
        [e.pessoaId],
      );
      return versaoDaPessoa(e.pessoaId, x);
    };
    await desfazendo(async (x) => {
      await x.query('ALTER TABLE pessoas DISABLE TRIGGER pessoas_versao_pagamento');
      expect(await regravar(x)).toBe(1);
      await x.query('ALTER TABLE pessoas ENABLE TRIGGER pessoas_versao_pagamento');
      expect(await regravar(x)).toBe(2);
    });
  });

  it.each([
    ['nome', `nome = 'Outro nome'`],
    ['nome, só a caixa', `nome = upper(nome)`],
    ['documento', `documento = '12345678000195'`],
    ['banco ou Pix', `dados_bancarios_cifrados = '${cifrado('B')}'`],
    [
      'os três de uma vez',
      `nome = 'X', documento = '12345678000195', dados_bancarios_cifrados = '${cifrado('B')}'`,
    ],
  ])('%s → sobe 1', async (_campo, mudanca) => {
    const e = await criarEmpresaDeTitulos();
    expect(await versaoDaPessoa(e.pessoaId)).toBe(1);
    await mudarPessoa(e, mudanca);
    expect(await versaoDaPessoa(e.pessoaId)).toBe(2);
  });

  it.each([
    `telefone = '31999990000'`,
    `email = 'x@teste.local'`,
    `nome_fantasia = 'Fantasia'`,
    `cep = '30110000', logradouro = 'Rua', numero = '1', bairro = 'B', cidade = 'C', uf = 'MG'`,
    `observacoes = 'nota'`,
    `eh_cliente = not eh_cliente`,
    `ativo = false`,
    `nome = nome, documento = documento, dados_bancarios_cifrados = dados_bancarios_cifrados`,
  ])('%s → não sobe', async (mudanca) => {
    const e = await criarEmpresaDeTitulos();
    await trocarPix(e, 'B');
    await mudarPessoa(e, mudanca);
    expect(await versaoDaPessoa(e.pessoaId)).toBe(2);
  });

  it('A → B → A e apagar os dados contam cada um; a pessoa ao lado fica como estava', async () => {
    const e = await criarEmpresaDeTitulos();
    const outra = await inserirPessoa({ organizacaoId: e.organizacaoId, dadosBancarios: cifrado('A') });
    const c = { ...e, pessoaId: outra };
    await trocarPix(c, 'B');
    await trocarPix(c, 'A');
    expect(await versaoDaPessoa(outra)).toBe(3);
    await mudarPessoa(c, 'dados_bancarios_cifrados = null');
    expect(await versaoDaPessoa(outra)).toBe(4);
    expect(await versaoDaPessoa(e.pessoaId)).toBe(1);
  });
});

describe('os três valores são só do banco', () => {
  it('INSERT forjado → vale o do gatilho, para a aplicação e para o dono', async () => {
    const c = await deUmNivel();
    await trocarPix(c, 'B');
    const pessoa = async (x: Executor): Promise<void> => {
      const id = randomUUID();
      await x.query(
        `insert into pessoas (id, organizacao_id, tipo_pessoa, nome, eh_fornecedor, versao_pagamento)
         values ($1, $2, 'pj', 'Forjada', true, 99)`,
        [id, c.organizacaoId],
      );
      expect(await versaoDaPessoa(id, x)).toBe(1);
    };
    const titulo = async (x: Executor): Promise<void> => {
      const { rows } = await x.query(
        `insert into titulos (id, organizacao_id, tipo, pessoa_id, descricao, competencia, valor_total, status,
                              criado_por, pessoa_versao_aprovada)
         values ($1, $2, 'pagar', $3, 'Forjado', '2026-12-01', 1, 'aberto', $4, 99)
         returning pessoa_versao_aprovada as marca`,
        [randomUUID(), c.organizacaoId, c.pessoaId, c.usuarioId],
      );
      expect(rows).toEqual([{ marca: null }]);
    };
    // Desfeito nos dois casos: sem parcelas, o COMMIT recusaria o título.
    for (const forjar of [pessoa, titulo]) {
      await desfazendo(forjar);
      await desfazendo(forjar, async (operacao) => na(c, c.usuarioId, operacao));
    }

    for (const versao of [99, null]) {
      const decisao = async (x: Executor): Promise<void> => {
        const { rows } = await x.query(
          `insert into aprovacao_decisoes (id, organizacao_id, solicitacao_id, nivel, usuario_id, decisao,
                                           pessoa_versao_pagamento)
           values ($1, $2, $3, 1, $4, 'aprovar', $5) returning pessoa_versao_pagamento as versao`,
          [randomUUID(), c.organizacaoId, c.solicitacaoId, versao === null ? c.bia : c.ana, versao],
        );
        expect(rows).toEqual([{ versao: 2 }]);
      };
      await desfazendo(decisao);
      await na(c, versao === null ? c.bia : c.ana, decisao);
    }
  });

  it('UPDATE direto → 42501 para a aplicação; o dono não muda o valor', async () => {
    const c = await deUmNivel();
    await aprovarEAbrir(c, c.ana);
    const forjar = [
      ['update pessoas set versao_pagamento = 99 where id = $1', c.pessoaId],
      ['update titulos set pessoa_versao_aprovada = 99 where id = $1', c.tituloId],
      [
        'update aprovacao_decisoes set pessoa_versao_pagamento = 99 where solicitacao_id = $1',
        c.solicitacaoId,
      ],
    ] as const;
    for (const [sql, id] of forjar) {
      await expect(na(c, c.usuarioId, async (x) => x.query(sql, [id]))).rejects.toThrow(SEM_GRANT);
      await expect(comoApp({ sistema: true }, async (x) => x.query(sql, [id]))).rejects.toThrow(SEM_GRANT);
    }
    await dono.query(forjar[0][0], [c.pessoaId]);
    await dono.query(forjar[1][0], [c.tituloId]);
    await expect(dono.query(forjar[2][0], [c.solicitacaoId])).rejects.toThrow(
      /aprovacao_decisoes é imutável/,
    );
    expect(await versaoDaPessoa(c.pessoaId)).toBe(1);
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 1, avisa: false });
    expect(await versoesDasDecisoes(c.solicitacaoId)).toEqual([1]);
  });

  it('os três gatilhos estão ligados', async () => {
    const { rows } = await dono.query(
      `select tgrelid::regclass::text as tabela, tgname, tgenabled from pg_trigger
        where tgname in ('pessoas_versao_pagamento', 'aprovacao_decisoes_dados_de_pagamento',
                         'titulos_dados_de_pagamento')
        order by tgname`,
    );
    expect(rows).toEqual([
      { tabela: 'aprovacao_decisoes', tgname: 'aprovacao_decisoes_dados_de_pagamento', tgenabled: 'O' },
      { tabela: 'pessoas', tgname: 'pessoas_versao_pagamento', tgenabled: 'O' },
      { tabela: 'titulos', tgname: 'titulos_dados_de_pagamento', tgenabled: 'O' },
    ]);
  });

  it('as funções dos gatilhos não são executáveis por PUBLIC nem pela aplicação', async () => {
    const { rows } = await dono.query(
      `select proname, has_function_privilege('public', oid, 'execute')
                       or has_function_privilege('zflow_app', oid, 'execute') as executavel,
              exists (select 1 from unnest(proconfig) as c(v) where c.v like 'search_path=%') as fixo
         from pg_proc
        where proname in ('pessoas_versao_pagamento', 'aprovacao_decisoes_dados_de_pagamento',
                          'titulos_dados_de_pagamento')
        order by proname`,
    );
    expect(rows).toEqual([
      { proname: 'aprovacao_decisoes_dados_de_pagamento', executavel: false, fixo: true },
      { proname: 'pessoas_versao_pagamento', executavel: false, fixo: true },
      { proname: 'titulos_dados_de_pagamento', executavel: false, fixo: true },
    ]);
  });

  it('outra empresa: decidir pela solicitação alheia → recusado; trocar o cadastro de uma não marca a outra', async () => {
    const c = await deUmNivel();
    const outra = await deUmNivel();
    const comOrgDela = na(c, c.ana, async (x) => decidir({ ...outra, usuarioId: c.ana }, x));
    await expect(comOrgDela).rejects.toThrow(RLS);
    const comAMinha = na(c, c.ana, async (x) =>
      decidir({ ...c, solicitacaoId: outra.solicitacaoId, usuarioId: c.ana }, x),
    );
    await expect(comAMinha).rejects.toMatchObject({
      code: '23503',
      constraint: 'aprovacao_decisoes_solicitacao_fk',
    });

    await aprovarEAbrir(c, c.ana);
    await aprovarEAbrir(outra, outra.ana);
    await na(c, c.usuarioId, async (x) =>
      x.query(`update pessoas set nome = 'Invasora' where id = $1`, [outra.pessoaId]),
    );
    await trocarPix(c, 'B');
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 1, avisa: true });
    expect(await marcaDo(outra.tituloId)).toEqual({ marca: 1, avisa: false });
  });
});

describe('a marca é a da primeira aprovação do ciclo', () => {
  it('um nível: troca durante a espera não avisa; depois de aprovado, avisa, mesmo desfeita', async () => {
    const c = await deUmNivel();
    await trocarPix(c, 'B');
    await aprovarEAbrir(c, c.ana);
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 2, avisa: false });
    await mudarPessoa(c, `telefone = '31999990000'`);
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 2, avisa: false });
    await trocarPix(c, 'C');
    await trocarPix(c, 'B');
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 2, avisa: true });
  });

  it('dois níveis, troca entre eles → vale a do primeiro, e avisa', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    await trocarPix(c, 'B');
    await na(c, c.carla, async (x) => {
      await carlaAprova(c, x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    expect((await versoesDasDecisoes(c.solicitacaoId)).sort()).toEqual([1, 1, 2]);
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 1, avisa: true });
  });

  it('troca entre as duas pessoas do mesmo nível → vale a da primeira', async () => {
    const c = await cenaDeAprovacao();
    await na(c, c.ana, async (x) => decidir({ ...c, usuarioId: c.ana }, x));
    await trocarPix(c, 'B');
    await na(c, c.bia, async (x) => {
      await decidir({ ...c, usuarioId: c.bia }, x);
      await mudarSolicitacao(c.solicitacaoId, 'nivel_atual = 2', x);
    });
    await na(c, c.carla, async (x) => {
      await carlaAprova(c, x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 1, avisa: true });
  });

  it('decisão de antes da 08f (nula) vale 1: a troca depois dela avisa', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    await comoDonoEmTransacao(async (x) => {
      await x.query(`set local session_replication_role = 'replica'`);
      await x.query(
        `update aprovacao_decisoes set pessoa_versao_pagamento = null where solicitacao_id = $1`,
        [c.solicitacaoId],
      );
    });
    await trocarPix(c, 'B');
    await na(c, c.carla, async (x) => {
      await carlaAprova(c, x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 1, avisa: true });
  });

  it('aprovado num nível, reprovado no outro e reenviado com o Pix trocado → vale só o ciclo novo', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    await na(c, c.carla, async (x) => {
      await decidir({ ...c, usuarioId: c.carla, nivel: 2, decisao: 'rejeitar' }, x);
      await mudarSolicitacao(c.solicitacaoId, `status = 'rejeitada'`, x);
      await mudarTitulo(c.tituloId, `status = 'rejeitado'`, x);
    });
    expect(await marcaDo(c.tituloId)).toEqual(SEM_MARCA);
    await trocarPix(c, 'B');
    const novo = await novoCiclo(c, { numero: 2, motivo: 'reenvio' });
    await irAoNivelDois(novo);
    await na(novo, c.carla, async (x) => {
      await carlaAprova(novo, x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 2, avisa: false });
  });

  it('edição sensível apaga a marca; a reaprovação usa só o ciclo novo', async () => {
    const c = await deUmNivel();
    await aprovarEAbrir(c, c.ana);
    await trocarPix(c, 'B');
    const novo = await novoCiclo(c, { numero: 2, motivo: 'alteracao' });
    expect(await marcaDo(c.tituloId)).toEqual(SEM_MARCA);
    await aprovarEAbrir(novo, c.ana);
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 2, avisa: false });
  });

  it('regra reaplicada no meio: as aprovações da substituída não contam', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    await trocarPix(c, 'B');
    let solicitacaoId = '';
    await na(c, c.usuarioId, async (x) => {
      await mudarSolicitacao(c.solicitacaoId, `status = 'substituida'`, x);
      solicitacaoId = await inserirSolicitacao({ ...c, numero: 2, motivo: 'reaplicacao' }, x);
    });
    const novo = { ...c, solicitacaoId };
    await irAoNivelDois(novo);
    await na(c, c.carla, async (x) => {
      await carlaAprova(novo, x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 2, avisa: false });
  });

  it('outra pessoa no título: a marca é a versão da nova', async () => {
    const c = await deUmNivel();
    await trocarPix(c, 'B');
    await aprovarEAbrir(c, c.ana);
    const pessoaId = await inserirPessoa({ organizacaoId: c.organizacaoId, ehFornecedor: true });
    // Quem pede e quem edita é o criador; o título já aparece pendente quando a pessoa muda.
    await na(c, c.usuarioId, async (x) => {
      await mudarTitulo(
        c.tituloId,
        `pessoa_id = '${pessoaId}', aprovado_em = null, ${editadoPor(c.usuarioId)}`,
        x,
      );
    });
    expect(await marcaDo(c.tituloId)).toEqual(SEM_MARCA);
    await aprovarEAbrir(await novoCiclo(c, { numero: 2, motivo: 'alteracao' }), c.ana);
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 1, avisa: false });
  });

  it('sem aprovação (aberto direto, dispensado, a receber) → nula, e a troca não avisa', async () => {
    const c = await deUmNivel();
    await rejeitar(c, c.ana);
    await na(c, c.usuarioId, async (x) => {
      await inserirDispensa({ ...c, numero: 2 }, x);
      await mudarTitulo(c.tituloId, ABERTO, x);
    });
    const ids = [c.tituloId, await inserirTituloDa(c), await inserirTituloDa(c, { tipo: 'receber' })];
    await trocarPix(c, 'B');
    for (const id of ids) expect(await marcaDo(id)).toEqual(SEM_MARCA);
  });
});

describe('o que não mexe na marca', () => {
  it('pedido de excesso aprovado depois da troca', async () => {
    const c = await comTituloAprovado(await semPedido());
    await trocarPix(c, 'B');
    const solicitacaoId = await pedir(c, c.davi, { numero: 2 });
    await na(c, c.ana, async (x) => aprovarNaConexao({ ...c, solicitacaoId }, c.ana, x));
    expect(await versoesDasDecisoes(solicitacaoId)).toEqual([2]);
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 1, avisa: true });
  });

  it('excesso com o maior número não se passa pela última solicitação do título', async () => {
    const c = await semPedido();
    let normal = '';
    await na(c, c.davi, async (x) => {
      normal = await inserirSolicitacao({ ...c, motivo: 'alteracao' }, x);
      const excesso = await inserirExcesso({ ...c, numero: 2, solicitantes: [c.davi] }, x);
      await mudarSolicitacao(excesso, `status = 'cancelada'`, x);
      await x.query(`update titulos set ${EM_APROVACAO} where id = $1`, [c.tituloId]);
    });
    await aprovarEAbrir({ ...c, solicitacaoId: normal }, c.ana);
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 1, avisa: false });
  });

  it('editar o que não é sensível, liquidar, estornar e cancelar mantêm a marca', async () => {
    const c = await cenaAprovada();
    await trocarPix(c, 'B');
    const mantida = { marca: 1, avisa: true };
    const passos: readonly ((x: Executor) => Promise<void>)[] = [
      async (x) => mudarTitulo(c.tituloId, `descricao = 'Outra', aprovado_em = aprovado_em`, x),
      async (x) => {
        await baixarTodas(c.tituloId, x);
        await mudarTitulo(c.tituloId, LIQUIDADO, x);
      },
      async (x) => {
        await estornarTodas(c.tituloId, x);
        await mudarTitulo(c.tituloId, ABERTO, x);
      },
      async (x) => cancelarNa(c.tituloId, x),
    ];
    for (const passo of passos) {
      await na(c, c.usuarioId, passo);
      expect(await marcaDo(c.tituloId)).toEqual(mantida);
    }
  });

  it('cancelar tirando o aprovado_em apaga a marca junto; aprovado_em forjado segue recusado', async () => {
    const c = await cenaAprovada();
    await expect(
      mudarTitulo(c.tituloId, `aprovado_em = '2020-01-01', pessoa_versao_aprovada = 9`, dono),
    ).rejects.toMatchObject(RECUSA.aprovadoEm);
    await na(c, c.usuarioId, async (x) => cancelarNa(c.tituloId, x, ', aprovado_em = null'));
    expect(await marcaDo(c.tituloId)).toEqual(SEM_MARCA);
  });
});

describe('ao mesmo tempo: a pessoa não é travada', () => {
  type Passo = (c: Cena, x: Executor) => Promise<unknown>;
  const editarPix: Passo = async (c, x) =>
    x.query(`update pessoas set dados_bancarios_cifrados = $2 where id = $1`, [c.pessoaId, cifrado('B')]);
  const aprovar: Passo = async (c, x) => {
    await aprovarNaConexao(c, c.ana, x);
    await mudarTitulo(c.tituloId, APROVADO, x);
  };

  /** O primeiro executa e segura as travas; o segundo confirma sem esperar; só então o primeiro confirma. */
  async function semEsperar(c: Cena, primeiro: Passo, segundo: Passo): Promise<void> {
    const quem = (passo: Passo): string => (passo === aprovar ? c.ana : c.usuarioId);
    const conexao = await app.connect();
    try {
      await iniciarComo(conexao, sessaoDe(c, quem(primeiro)));
      await primeiro(c, conexao);
      await na(c, quem(segundo), async (x) => {
        await x.query(`set local lock_timeout = '1s'`);
        await segundo(c, x);
      });
      await conexao.query('commit');
    } finally {
      conexao.release(true);
    }
  }

  it.each([
    ['cadastro em edição enquanto Ana aprova', editarPix, aprovar],
    ['Ana aprovando enquanto o cadastro muda', aprovar, editarPix],
  ])('%s → ninguém espera, e o título avisa', async (_caso, primeiro, segundo) => {
    const c = await deUmNivel();
    await semEsperar(c, primeiro, segundo);
    expect(await marcaDo(c.tituloId)).toEqual({ marca: 1, avisa: true });
  });
});

describe('a migration sobre o que já existe', () => {
  const migration = readFileSync(
    new URL(
      '../../../../prisma/migrations/20261225141812_aprovacoes_dados_de_pagamento/migration.sql',
      import.meta.url,
    ),
    'utf8',
  );
  const semTransacao = (sql: string): string => sql.replace(/^(BEGIN|COMMIT);$/gm, '');
  /**
   * O rollback do cabeçalho, menos a linha de _prisma_migrations. Se uma migration posterior passar a depender
   * das três colunas, o DROP COLUMN falha aqui sem defeito na 08f: desfaça a posterior antes, no próprio teste.
   */
  const rollback = /--\s+BEGIN;\r?\n([\s\S]*?)--\s+DELETE FROM _prisma/
    .exec(migration)?.[1]
    ?.replace(/^--/gm, '');

  it('rollback do cabeçalho e publicação de novo: aprovado aberto e liquidado recebem 1; o resto, nulo', async () => {
    const e = await criarEmpresaDeTitulos();
    const agora = '2026-12-16T12:00:00Z';
    const [aberto, liquidado, cancelado, semAprovacao, emAprovacao] = [
      await inserirTituloDa(e),
      await inserirTituloDa(e),
      await inserirTituloDa(e),
      await inserirTituloDa(e),
      await inserirTituloDa(e),
    ];
    for (const id of [aberto, liquidado, cancelado]) await levarTituloA(id, 'aberto', agora);
    await levarTituloA(liquidado, 'liquidado', agora);
    await comoDonoEmTransacao(async (x) => cancelarNa(cancelado, x));
    await levarTituloA(emAprovacao, 'aguardando_aprovacao');
    await trocarPix(e, 'B');
    const ids = [aberto, liquidado, cancelado, semAprovacao, emAprovacao];
    const linhas = async (x: Executor): Promise<unknown[]> =>
      (
        await x.query(
          `select versao, updated_at from titulos where id = any($1) order by array_position($1, id)`,
          [ids],
        )
      ).rows;

    expect(rollback).toContain('DROP COLUMN versao_pagamento');
    await desfazendo(async (x) => {
      const antes = await linhas(x);
      await x.query(rollback ?? '');
      await x.query(semTransacao(migration));
      const marcas: unknown[] = [];
      for (const id of ids) marcas.push(await marcaDo(id, x));
      expect(marcas).toEqual([
        { marca: 1, avisa: false },
        { marca: 1, avisa: false },
        // Cancelado: nula com aprovado_em; a S6.4g2 só olha o aberto.
        { marca: null, avisa: true },
        SEM_MARCA,
        SEM_MARCA,
      ]);
      expect(await versaoDaPessoa(e.pessoaId, x)).toBe(1);
      expect(await linhas(x)).toEqual(antes);
    });
  });
});
