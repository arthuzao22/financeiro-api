// S6.2b · migration 08c titulos_pagos_no_livro (docs/04 P11 e P13; RN-05, RN-13; D71): com alocação viva
// (movimentação sem estorno) no livro, o título não aceita edição, cancelamento nem volta à aprovação, mesmo
// que a transação tente zerar valor_baixado antes e devolvê-lo depois. Também: quem muda de título deixa a origem
// coerente, e o Prisma grava o livro sem enviar created_at.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco, type Tx } from '../banco.js';
import type { Prisma } from '../generated/client.js';
import { baixarTodas, estornarTodas, lancarAte, parcelaAcompanhaOLivro } from './cenario-de-baixas.js';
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

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');

afterAll(async () => {
  await banco.encerrar();
  await encerrarPools();
});

type Escrita = (x: Executor) => Promise<unknown>;

const recusado = (message: string): object => ({ code: '42501', message });
const naoFecha = (message: string): object => ({ code: '23514', message });
const RECUSA = {
  total: recusado('titulos: valor_total só muda em título que aceita edição'),
  quem: recusado('titulos: pessoa_id e linha_digitavel só mudam em título que aceita edição'),
  parcela: recusado('parcelas: valor, vencimento, número e encargos só mudam em título que aceita edição'),
  parcelaNova: recusado('parcelas: o título não aceita parcela nova'),
  rateio: recusado('titulo_rateios: o título não aceita edição do rateio'),
  cancelar: recusado('titulos: título com baixa não pode ser cancelado'),
  aprovacao: recusado('titulos: título com baixa não vai a aguardando_aprovacao nem a rejeitado'),
  livro: naoFecha('parcelas: valor_baixado diferente do principal das baixas não estornadas'),
  somaDasParcelas: naoFecha('titulos: as parcelas não canceladas não somam o valor_total'),
  somaDoRateio: naoFecha('titulos: o rateio não soma o valor_total'),
} as const;

interface Cena extends EmpresaDeTitulos {
  readonly tituloId: string;
  /** R$ 40,00 e R$ 60,00. */
  readonly parcelas: readonly [string, string];
  readonly rateioId: string;
  readonly outraPessoaId: string;
  readonly outraCategoriaId: string;
}

async function cena(): Promise<Cena> {
  const empresa = await criarEmpresaDeTitulos();
  const { organizacaoId } = empresa;
  const { id, parcelas, rateios } = await completoDa(empresa, {
    parcelas: [{ valor: '40.00' }, { valor: '60.00', vencimento: '2027-01-10' }],
    linhaDigitavel: linhaDeTeste(),
  });
  const [a = '', b = ''] = parcelas;
  return {
    ...empresa,
    tituloId: id,
    parcelas: [a, b],
    rateioId: rateios[0] ?? '',
    outraPessoaId: await inserirPessoa({ organizacaoId, ehFornecedor: true }),
    outraCategoriaId: await inserirAnalitica({ organizacaoId }),
  };
}

const noApp = async (c: EmpresaDeTitulos, escrever: Escrita): Promise<unknown> =>
  comoApp({ organizacaoId: c.organizacaoId, usuarioId: c.usuarioId }, escrever);

const noDono = async (escrever: Escrita): Promise<void> => {
  await comoDonoEmTransacao(async (x) => {
    await escrever(x);
  });
};

async function recusaNosDois(c: Cena, escrever: Escrita, recusa: object): Promise<void> {
  await expect(noApp(c, escrever)).rejects.toMatchObject(recusa);
  await expect(noDono(escrever)).rejects.toMatchObject(recusa);
}

const titulo =
  (c: Cena, sets: string): Escrita =>
  async (x) =>
    x.query(`update titulos set ${sets} where id = $1`, [c.tituloId]);
const parcela =
  (id: string, sets: string): Escrita =>
  async (x) =>
    x.query(`update parcelas set ${sets} where id = $1`, [id]);
const rateio =
  (c: Cena, sets: string): Escrita =>
  async (x) =>
    x.query(`update titulo_rateios set ${sets} where id = $1`, [c.rateioId]);
const emOrdem =
  (...passos: Escrita[]): Escrita =>
  async (x) => {
    for (const passo of passos) await passo(x);
  };

/** Zera a baixa das parcelas sem tocar o livro (o que só a transação de quem frauda enxerga). */
const zerar =
  (c: Cena): Escrita =>
  async (x) => {
    await titulo(c, `status = 'aberto'`)(x);
    for (const id of c.parcelas) await parcela(id, `valor_baixado = 0, status = 'aberta'`)(x);
  };
/** Devolve a baixa às parcelas e, se tudo voltou a estar pago, liquida o título. */
const devolver =
  (c: Cena, liquidado: boolean): Escrita =>
  async (x) => {
    for (const id of c.parcelas) await parcelaAcompanhaOLivro(id, x);
    if (liquidado) await titulo(c, `status = 'liquidado'`)(x);
  };

async function pagar(c: Cena, situacao: string): Promise<void> {
  if (situacao === 'liquidado') await levarTituloA(c.tituloId, 'liquidado');
  else await baixarParcela(c.parcelas[0], '10.00');
}

async function retratoDe(c: Cena): Promise<unknown> {
  const { rows } = await dono.query(
    `select t.status, t.pessoa_id, t.linha_digitavel, t.valor_total, t.versao,
            (select jsonb_agg(to_jsonb(p) order by p.id) from parcelas p where p.titulo_id = t.id) as parcelas,
            (select jsonb_agg(to_jsonb(r) order by r.id) from titulo_rateios r where r.titulo_id = t.id) as rateio
       from titulos t where t.id = $1`,
    [c.tituloId],
  );
  return rows[0];
}

const cancelar = (c: Cena): Escrita =>
  emOrdem(titulo(c, `status = 'cancelado', cancelado_motivo = 'Em duplicidade'`), async (x) =>
    x.query(`update parcelas set status = 'cancelada' where titulo_id = $1`, [c.tituloId]),
  );

/** Cada troca que mantém as somas: sozinha, fecharia no COMMIT depois de devolver a baixa. */
const TROCAS: readonly (readonly [string, (c: Cena) => Escrita, object])[] = [
  ['pessoa', (c) => titulo(c, `pessoa_id = '${c.outraPessoaId}'`), RECUSA.quem],
  ['linha digitável', (c) => titulo(c, `linha_digitavel = '${linhaDeTeste()}'`), RECUSA.quem],
  ['linha digitável removida', (c) => titulo(c, 'linha_digitavel = null'), RECUSA.quem],
  [
    'valor total, com parcela e rateio juntos',
    (c) =>
      emOrdem(titulo(c, 'valor_total = 90'), parcela(c.parcelas[1], 'valor = 50'), rateio(c, 'valor = 90')),
    RECUSA.total,
  ],
  ['categoria do rateio', (c) => rateio(c, `categoria_id = '${c.outraCategoriaId}'`), RECUSA.rateio],
  [
    'rateio apagado e refeito',
    (c) => async (x) => {
      await x.query(`delete from titulo_rateios where id = $1`, [c.rateioId]);
      const { organizacaoId, tituloId, outraCategoriaId: categoriaId } = c;
      await inserirRateio({ organizacaoId, tituloId, categoriaId, valor: '100.00' }, x);
    },
    RECUSA.rateio,
  ],
  [
    'linha nova no rateio',
    ({ organizacaoId, tituloId, outraCategoriaId: categoriaId }) =>
      async (x) =>
        inserirRateio({ organizacaoId, tituloId, categoriaId, valor: '1.00' }, x),
    RECUSA.rateio,
  ],
  ['vencimento da parcela paga', (c) => parcela(c.parcelas[0], `vencimento = '2027-02-01'`), RECUSA.parcela],
  ['vencimento da outra parcela', (c) => parcela(c.parcelas[1], `vencimento = '2027-02-01'`), RECUSA.parcela],
  [
    'valor entre as parcelas',
    (c) => emOrdem(parcela(c.parcelas[0], 'valor = 41'), parcela(c.parcelas[1], 'valor = 59')),
    RECUSA.parcela,
  ],
  ['encargos', (c) => parcela(c.parcelas[1], 'multa_pct = 2'), RECUSA.parcela],
  [
    'parcela nova',
    ({ organizacaoId, tituloId }) =>
      async (x) =>
        inserirParcela({ organizacaoId, tituloId, numero: 3, valor: '1.00' }, x),
    RECUSA.parcelaNova,
  ],
];

describe.each(['aberto', 'liquidado'])('zerar, editar e devolver em título %s', (situacao) => {
  it.each(TROCAS)('%s → recusada, sem efeito', async (_caso, trocar) => {
    const c = await cena();
    await pagar(c, situacao);
    const antes = await retratoDe(c);
    const fraude = emOrdem(zerar(c), trocar(c), devolver(c, situacao === 'liquidado'));
    await recusaNosDois(c, fraude, RECUSA.livro);
    expect(await retratoDe(c)).toEqual(antes);
  });

  it('cancelar pela mesma via → recusado na hora', async () => {
    const c = await cena();
    await pagar(c, situacao);
    const antes = await retratoDe(c);
    await recusaNosDois(c, emOrdem(zerar(c), cancelar(c)), RECUSA.livro);
    expect(await retratoDe(c)).toEqual(antes);
  });

  it('mandar para aprovação pela mesma via → recusado na hora', async () => {
    const c = await cena();
    await pagar(c, situacao);
    await recusaNosDois(c, emOrdem(zerar(c), titulo(c, `status = 'rejeitado'`)), RECUSA.livro);
    // Só como dono: o apoio que abre a solicitação cria a regra e o aprovador.
    const reenviar = emOrdem(
      zerar(c),
      async (x) => abrirProximaSolicitacao(c.tituloId, x),
      titulo(c, `status = 'aguardando_aprovacao'`),
    );
    await expect(noDono(reenviar)).rejects.toMatchObject(RECUSA.livro);
  });
});

describe('com valor_baixado zerado, o livro basta para recusar', () => {
  /** Pagou no livro e ainda não atualizou a parcela: valor_baixado = 0 com alocação viva. */
  const soNoLivro =
    (c: Cena, depois: Escrita): Escrita =>
    async (x) => {
      await lancarAte(c.parcelas[0], '10.00', x);
      await depois(x);
    };

  it.each(TROCAS.filter(([, , recusa]) => recusa !== RECUSA.parcela && recusa !== RECUSA.parcelaNova))(
    '%s → recusada na hora',
    async (_caso, trocar, recusa) => {
      const c = await cena();
      await recusaNosDois(c, soNoLivro(c, trocar(c)), recusa);
    },
  );

  it('cancelar e rejeitar → recusados na hora', async () => {
    const c = await cena();
    await recusaNosDois(c, soNoLivro(c, cancelar(c)), RECUSA.cancelar);
    await recusaNosDois(c, soNoLivro(c, titulo(c, `status = 'rejeitado'`)), RECUSA.aprovacao);
  });

  it('baixar valor_baixado sem estorno, mesmo para um valor maior que zero → recusado na hora', async () => {
    const c = await cena();
    await pagar(c, 'aberto');
    const aNaHora = emOrdem(parcela(c.parcelas[0], 'valor_baixado = 9.99'), async () =>
      Promise.reject(new Error('chegou ao passo seguinte')),
    );
    await recusaNosDois(c, aNaHora, RECUSA.livro);
  });
});

describe('caminho legítimo', () => {
  it.each(TROCAS.filter(([caso]) => !caso.includes('nov')))(
    '%s: sem baixa passa; estornar → editar → pagar de novo, num COMMIT, também',
    async (_caso, trocar) => {
      const c = await cena();
      await noApp(c, trocar(c));
      const outro = await cena();
      await pagar(outro, 'liquidado');
      const refazer = emOrdem(
        titulo(outro, `status = 'aberto'`),
        async (x) => estornarTodas(outro.tituloId, x),
        trocar(outro),
        async (x) => baixarTodas(outro.tituloId, x),
        titulo(outro, `status = 'liquidado'`),
      );
      await noApp(outro, refazer);
      expect(await retratoDe(outro)).toMatchObject({ status: 'liquidado' });
    },
  );

  it('estorno na ordem do service (estorno → reabrir → parcela) e, depois, cancelar', async () => {
    const c = await cena();
    await pagar(c, 'liquidado');
    await noApp(c, async (x) => {
      for (const id of c.parcelas) await lancarAte(id, '0', x);
      await titulo(c, `status = 'aberto'`)(x);
      for (const id of c.parcelas) await parcelaAcompanhaOLivro(id, x);
    });
    await noApp(c, cancelar(c));
    expect(await retratoDe(c)).toMatchObject({ status: 'cancelado' });
  });

  it('estorno de só uma das duas baixas: a outra continua travando', async () => {
    const c = await cena();
    await pagar(c, 'liquidado');
    await baixarParcela(c.parcelas[0], '0');
    const trocar = emOrdem(zerar(c), titulo(c, `pessoa_id = '${c.outraPessoaId}'`), devolver(c, false));
    await recusaNosDois(c, trocar, RECUSA.livro);
  });
});

describe('parcela ou rateio que muda de título (só o dono pode)', () => {
  const mover =
    (tabela: string, id: string, destino: string): Escrita =>
    async (x) =>
      x.query(`update ${tabela} set titulo_id = $2 where id = $1`, [id, destino]);

  it('parcela: a origem que não fecha é recusada; fechando os dois, passa', async () => {
    const de = await cena();
    const { id: destino, rateios } = await completoDa(de);
    const noDestino = emOrdem(
      parcela(de.parcelas[0], 'numero = 9'),
      mover('parcelas', de.parcelas[0], destino),
      async (x) => x.query(`update titulos set valor_total = 140 where id = $1`, [destino]),
      async (x) => x.query(`update titulo_rateios set valor = 140 where id = $1`, [rateios[0]]),
    );
    await expect(noDono(noDestino)).rejects.toMatchObject(RECUSA.somaDasParcelas);
    await noDono(emOrdem(noDestino, titulo(de, 'valor_total = 60'), rateio(de, 'valor = 60')));
    expect(await retratoDe(de)).toMatchObject({ status: 'aberto', valor_total: '60.00' });
  });

  it('rateio: idem', async () => {
    const de = await cena();
    const { organizacaoId, tituloId, outraCategoriaId: categoriaId } = de;
    let linha = '';
    await noDono(async (x) => {
      await rateio(de, 'valor = 70')(x);
      linha = await inserirRateio({ organizacaoId, tituloId, categoriaId, valor: '30.00' }, x);
    });
    const { id: destino, parcelas } = await completoDa(de);
    const noDestino = emOrdem(
      mover('titulo_rateios', linha, destino),
      async (x) => x.query(`update titulos set valor_total = 130 where id = $1`, [destino]),
      async (x) => x.query(`update parcelas set valor = 130 where id = $1`, [parcelas[0]]),
    );
    await expect(noDono(noDestino)).rejects.toMatchObject(RECUSA.somaDoRateio);
    const naOrigem = [titulo(de, 'valor_total = 70'), parcela(de.parcelas[1], 'valor = 30')];
    await expect(noDono(emOrdem(noDestino, ...naOrigem))).resolves.toBeUndefined();
  });
});

const movimentacao = (
  c: Cena,
  tipo: string,
  valor: string,
): Prisma.MovimentacaoUncheckedCreateInput & { readonly id: string } => {
  const id = randomUUID();
  return {
    id,
    organizacaoId: c.organizacaoId,
    contaId: c.contaId,
    dataEfetiva: new Date('2026-12-10'),
    valor,
    sentido: 'saida',
    tipo,
    descricao: 'Pelo Prisma',
    pessoaId: tipo === 'pagamento' ? c.pessoaId : null,
    origem: 'manual',
    chaveIdempotencia: id,
    criadoPor: c.usuarioId,
  };
};
const doLivro = (
  c: Cena,
  movimentacaoId: string,
): { readonly id: string; readonly organizacaoId: string; readonly movimentacaoId: string } => ({
  id: randomUUID(),
  organizacaoId: c.organizacaoId,
  movimentacaoId,
});
const naEmpresa = async (c: Cena, escrever: (tx: Tx) => Promise<unknown>): Promise<unknown> =>
  banco.comTenant({ organizacaoId: c.organizacaoId, usuarioId: c.usuarioId }, escrever);
const datasDe = async (c: Cena): Promise<unknown> => {
  const { rows } = await dono.query(
    `select count(*)::int as linhas, bool_and(created_at > now() - interval '5 minutes') as agora
       from (select created_at from movimentacoes where organizacao_id = $1
             union all select created_at from movimentacao_alocacoes where organizacao_id = $1
             union all select created_at from movimentacao_classificacoes where organizacao_id = $1) l`,
    [c.organizacaoId],
  );
  return rows[0];
};

describe('o livro pelo cliente Prisma, como zflow_app', () => {
  it('create nas três tabelas: created_at vem do banco', async () => {
    const c = await cena();
    const [parcelaId] = c.parcelas;
    await naEmpresa(c, async (tx) => {
      const paga = await tx.movimentacao.create({ data: movimentacao(c, 'pagamento', '10.50') });
      const alocacao = { ...doLivro(c, paga.id), parcelaId, principal: '10.00', juros: '0.50' };
      await tx.movimentacaoAlocacao.create({ data: alocacao });
      const juros = {
        ...doLivro(c, paga.id),
        componente: 'juros',
        categoriaId: c.categoriaId,
        valor: '0.50',
      };
      await tx.movimentacaoClassificacao.create({ data: juros });
      const baixa = { valorBaixado: '10.00', status: 'parcial' };
      await tx.parcela.update({ where: { id: parcelaId }, data: baixa });
    });
    expect(await datasDe(c)).toEqual({ linhas: 3, agora: true });
  });

  it('createMany nas três tabelas: idem', async () => {
    const c = await cena();
    await naEmpresa(c, async (tx) => {
      const paga = movimentacao(c, 'pagamento', '30.00');
      const tarifa = movimentacao(c, 'tarifa', '5.00');
      await tx.movimentacao.createMany({ data: [paga, tarifa] });
      const [a, b] = c.parcelas;
      const metade = { principal: '15.00' };
      const alocacoes = [
        { ...doLivro(c, paga.id), ...metade, parcelaId: a },
        { ...doLivro(c, paga.id), ...metade, parcelaId: b },
      ];
      await tx.movimentacaoAlocacao.createMany({ data: alocacoes });
      const parte = { componente: 'valor', valor: '2.50' };
      const partes = [
        { ...doLivro(c, tarifa.id), ...parte, categoriaId: c.categoriaId },
        { ...doLivro(c, tarifa.id), ...parte, categoriaId: c.outraCategoriaId },
      ];
      await tx.movimentacaoClassificacao.createMany({ data: partes });
      const baixa = { valorBaixado: '15.00', status: 'parcial' };
      await tx.parcela.updateMany({ where: { id: { in: [...c.parcelas] } }, data: baixa });
    });
    expect(await datasDe(c)).toEqual({ linhas: 6, agora: true });
  });
});
