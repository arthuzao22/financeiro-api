// S4.2 · migrations 06 titulos e 06b titulos_protecoes (docs/04 P11, D50, D51; RN-05, RN-06, RN-07a,
// RN-07b, RN-08, RN-13): CHECKs dos estados (máquinas titulo e parcela), valores, competência, linha
// digitável, encargos e situação da parcela pelo principal baixado; RN-07a pelo índice único
// parcial; gatilhos de proteção (estado inicial, cancelado é final, edição só sem baixa); número da
// parcela único entre as ativas (exclusion constraint adiável); par categoria + centro único no
// rateio; FKs compostas (nada de outra empresa); RLS (a plataforma lê, mas não grava; criado_por é o
// usuário do contexto) e GRANT sem DELETE (só o rateio apaga) nem UPDATE das colunas fixas.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { semReiniciar } from './cena-de-aprovacao.js';
import {
  comoApp,
  comoDonoEmTransacao,
  type ContextoApp,
  dono,
  encerrarPools,
  inserirAnalitica,
  inserirCentro,
  inserirConta,
  inserirPessoa,
} from './cenario-de-cadastros.js';
import {
  baixarParcela,
  cancelarTitulo,
  criarEmpresaDeTitulos,
  criarUsuario,
  type EmpresaDeTitulos,
  inserirParcela,
  inserirRateio,
  inserirTituloDa,
  levarTituloA,
  linhaDeTeste,
  type NovaParcela,
} from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const recusa = (constraint: string): object => ({ code: '23514', constraint });
/**
 * Quando a linha fere mais de um CHECK, o Postgres acusa o primeiro pelo nome. Alguns CHECKs da
 * parcela são cobertos também por outro (ex.: status desconhecido também fere parcelas_situacao_ck).
 */
async function recusadaPorUmDe(operacao: Promise<unknown>, ...constraints: string[]): Promise<void> {
  const erro = await operacao.then(
    () => null,
    (e: unknown) => e,
  );
  expect(erro).toMatchObject({ code: '23514' });
  const nome = typeof erro === 'object' && erro !== null && 'constraint' in erro ? erro.constraint : null;
  expect(constraints).toContain(nome);
}
const SEM_PERMISSAO = { code: '42501' };
const FK = (constraint: string): object => ({ code: '23503', constraint });
const UNICO = (constraint: string): object => ({ code: '23505', constraint });
const NUMERO_REPETIDO = { code: '23P01', constraint: 'parcelas_numero_ativo_ex' };
const APROVADO_EM = '2026-12-16T12:00:00Z';

interface ComTitulo extends EmpresaDeTitulos {
  readonly tituloId: string;
}

/** Empresa com um título aberto de R$ 100,00 (sem parcelas). */
async function empresaComTitulo(): Promise<ComTitulo> {
  const empresa = await criarEmpresaDeTitulos();
  return { ...empresa, tituloId: await inserirTituloDa(empresa) };
}

async function parcelaDe(
  base: { readonly organizacaoId: string; readonly tituloId: string },
  dados: Partial<NovaParcela> = {},
): Promise<string> {
  return inserirParcela({ organizacaoId: base.organizacaoId, tituloId: base.tituloId, ...dados });
}

async function rateioDe(base: ComTitulo, executor?: Parameters<typeof inserirRateio>[1]): Promise<string> {
  const linha = { organizacaoId: base.organizacaoId, tituloId: base.tituloId, categoriaId: base.categoriaId };
  return inserirRateio(linha, executor);
}

async function contarComo(contexto: ContextoApp, tabela: string, organizacaoId: string): Promise<number> {
  const { rows } = await comoApp(contexto, async (c) =>
    c.query<{ n: number }>(`select count(*)::int as n from ${tabela} where organizacao_id = $1`, [
      organizacaoId,
    ]),
  );
  return rows[0]?.n ?? -1;
}

async function existe(tabela: string, id: string): Promise<boolean> {
  const { rowCount } = await dono.query(`select 1 from ${tabela} where id = $1`, [id]);
  return rowCount === 1;
}

/** Contexto da empresa com o usuário criador (exigido no INSERT de título). */
const daEmpresa = (empresa: EmpresaDeTitulos, extra: ContextoApp = {}): ContextoApp => ({
  organizacaoId: empresa.organizacaoId,
  usuarioId: empresa.usuarioId,
  ...extra,
});

describe('titulos: CHECKs', () => {
  it('tipo só pagar ou receber; status só os da maquinaDoTitulo', async () => {
    const empresa = await criarEmpresaDeTitulos();
    for (const tipo of ['PAGAR', 'transferencia', '']) {
      await expect(inserirTituloDa(empresa, { tipo })).rejects.toMatchObject(recusa('titulos_tipo_ck'));
    }
    const id = await inserirTituloDa(empresa);
    for (const status of ['aberta', 'pendente', 'vencido', '']) {
      await expect(levarTituloA(id, status)).rejects.toMatchObject(recusa('titulos_status_ck'));
    }
    await expect(inserirTituloDa(empresa, { status: 'aguardando_aprovacao' })).resolves.toBeTypeOf('string');
    for (const status of ['rejeitado', 'aguardando_aprovacao', 'aberto', 'liquidado']) {
      await expect(levarTituloA(id, status)).resolves.toBeUndefined();
    }
  });

  it('descrição e número do documento não podem ser vazios nem só espaços', async () => {
    const empresa = await criarEmpresaDeTitulos();
    for (const descricao of ['', '   ', '\t']) {
      await expect(inserirTituloDa(empresa, { descricao })).rejects.toMatchObject(
        recusa('titulos_descricao_ck'),
      );
      await expect(inserirTituloDa(empresa, { documentoNumero: descricao })).rejects.toMatchObject(
        recusa('titulos_documento_numero_ck'),
      );
    }
    await expect(inserirTituloDa(empresa, { documentoNumero: 'NF 123' })).resolves.toBeTypeOf('string');
  });

  it('D50 d: linha digitável só na forma canônica (47 ou 48 dígitos)', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const invalidas = [
      linhaDeTeste(46),
      `${linhaDeTeste(48)}1`,
      `${linhaDeTeste(46)}a`,
      `${linhaDeTeste(23)}.${linhaDeTeste(23)}`,
      ` ${linhaDeTeste(47)}`,
      '',
    ];
    for (const linhaDigitavel of invalidas) {
      await expect(inserirTituloDa(empresa, { linhaDigitavel })).rejects.toMatchObject(
        recusa('titulos_linha_digitavel_ck'),
      );
    }
    for (const linhaDigitavel of [linhaDeTeste(47), linhaDeTeste(48)]) {
      await expect(inserirTituloDa(empresa, { linhaDigitavel })).resolves.toBeTypeOf('string');
    }
  });

  it('competência é o 1º dia do mês', async () => {
    const empresa = await criarEmpresaDeTitulos();
    for (const competencia of ['2026-12-02', '2026-12-31', '2024-02-29']) {
      await expect(inserirTituloDa(empresa, { competencia })).rejects.toMatchObject(
        recusa('titulos_competencia_ck'),
      );
    }
    await expect(inserirTituloDa(empresa, { competencia: '2024-02-01' })).resolves.toBeTypeOf('string');
  });

  it('RN-06: valor total > 0; numeric(15,2) exato até 9.999.999.999.999,99', async () => {
    const empresa = await criarEmpresaDeTitulos();
    for (const valorTotal of ['0.00', '-0.01']) {
      await expect(inserirTituloDa(empresa, { valorTotal })).rejects.toMatchObject(
        recusa('titulos_valor_total_ck'),
      );
    }
    await expect(inserirTituloDa(empresa, { valorTotal: '10000000000000.00' })).rejects.toMatchObject({
      code: '22003',
    });
    for (const valorTotal of ['0.01', '9999999999999.99', '1234.56']) {
      const id = await inserirTituloDa(empresa, { valorTotal });
      const { rows } = await dono.query<{ v: string }>(
        `select valor_total::text as v from titulos where id = $1`,
        [id],
      );
      expect(rows[0]?.v).toBe(valorTotal);
    }
  });

  it('RN-05: cancelado exige motivo; só o cancelado tem motivo', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const id = await inserirTituloDa(empresa);
    for (const motivo of [null, '', '  ']) {
      await expect(
        dono.query(`update titulos set status = 'cancelado', cancelado_motivo = $2 where id = $1`, [
          id,
          motivo,
        ]),
      ).rejects.toMatchObject(recusa('titulos_cancelado_motivo_ck'));
    }
    await expect(
      dono.query(`update titulos set cancelado_motivo = 'Motivo' where id = $1`, [id]),
    ).rejects.toMatchObject(recusa('titulos_cancelado_motivo_ck'));
    await expect(cancelarTitulo(id)).resolves.toBeUndefined();
  });

  it('aprovado_em só em aberto, liquidado ou cancelado', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const aguardando = await inserirTituloDa(empresa, { status: 'aguardando_aprovacao' });
    await expect(levarTituloA(aguardando, 'aguardando_aprovacao', APROVADO_EM)).rejects.toMatchObject(
      recusa('titulos_aprovado_em_ck'),
    );
    await expect(levarTituloA(aguardando, 'rejeitado', APROVADO_EM)).rejects.toMatchObject(
      recusa('titulos_aprovado_em_ck'),
    );
    await levarTituloA(aguardando, 'aberto', APROVADO_EM);
    await levarTituloA(aguardando, 'liquidado', APROVADO_EM);
    await levarTituloA(aguardando, 'aberto', APROVADO_EM);
    await expect(cancelarTitulo(aguardando)).resolves.toBeUndefined();
    await expect(inserirTituloDa(empresa, { versao: 0 })).rejects.toMatchObject(recusa('titulos_versao_ck'));
  });
});

describe('titulos: proteções (D51)', () => {
  it('título nasce aberto ou aguardando_aprovacao, sem aprovado_em (42501, até para o dono)', async () => {
    const empresa = await criarEmpresaDeTitulos();
    for (const status of ['rejeitado', 'liquidado', 'cancelado']) {
      await expect(
        inserirTituloDa(empresa, { status, canceladoMotivo: status === 'cancelado' ? 'Erro' : null }),
      ).rejects.toMatchObject(SEM_PERMISSAO);
    }
    await expect(inserirTituloDa(empresa, { aprovadoEm: APROVADO_EM })).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp({ sistema: true }, async (c) => inserirTituloDa(empresa, { status: 'liquidado' }, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it('RN-05: título cancelado não muda mais, nem para reabrir (42501)', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const id = await inserirTituloDa(empresa);
    await cancelarTitulo(id);
    const mudancas = [
      `update titulos set descricao = 'Outra' where id = $1`,
      `update titulos set status = 'aberto', cancelado_motivo = null where id = $1`,
      `update titulos set cancelado_motivo = 'Outro motivo' where id = $1`,
    ];
    for (const sql of mudancas) {
      await expect(dono.query(sql, [id])).rejects.toMatchObject(SEM_PERMISSAO);
    }
    await expect(
      comoApp({ sistema: true }, async (c) =>
        c.query(`update titulos set versao = versao + 1 where id = $1`, [id]),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it('RN-08: a empresa só grava título com criado_por = usuário do contexto; o sistema grava qualquer um', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const outroUsuario = await criarUsuario();
    await expect(
      comoApp(daEmpresa(empresa), async (c) => inserirTituloDa(empresa, { criadoPor: outroUsuario }, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp({ organizacaoId: empresa.organizacaoId }, async (c) => inserirTituloDa(empresa, {}, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp(daEmpresa(empresa), async (c) => inserirTituloDa(empresa, {}, c)),
    ).resolves.toBeTypeOf('string');
    await expect(
      comoApp({ sistema: true }, async (c) => inserirTituloDa(empresa, { criadoPor: outroUsuario }, c)),
    ).resolves.toBeTypeOf('string');
  });
});

describe('parcelas: CHECKs', () => {
  it('status só os da maquinaDaParcela; número de 1 a 360', async () => {
    const base = await empresaComTitulo();
    const id = await parcelaDe(base, { numero: 1 });
    for (const status of ['aberto', 'vencida', 'paga', '']) {
      await recusadaPorUmDe(
        dono.query(`update parcelas set status = $2 where id = $1`, [id, status]),
        'parcelas_status_ck',
        'parcelas_situacao_ck',
      );
    }
    for (const numero of [0, -1, 361]) {
      await expect(parcelaDe(base, { numero })).rejects.toMatchObject(recusa('parcelas_numero_ck'));
    }
    await expect(parcelaDe(base, { numero: 360 })).resolves.toBeTypeOf('string');
  });

  it('RN-06: valor > 0; versão >= 1', async () => {
    const base = await empresaComTitulo();
    for (const valor of ['0.00', '-1.00']) {
      await recusadaPorUmDe(parcelaDe(base, { valor }), 'parcelas_valor_ck', 'parcelas_desconto_valor_ck');
    }
    await expect(parcelaDe(base, { versao: 0 })).rejects.toMatchObject(recusa('parcelas_versao_ck'));
  });

  it('RN-13: principal baixado de 0 ao valor da parcela', async () => {
    const base = await empresaComTitulo();
    const id = await parcelaDe(base, { valor: '100.00' });
    await recusadaPorUmDe(baixarParcela(id, '-0.01'), 'parcelas_valor_baixado_ck', 'parcelas_situacao_ck');
    await recusadaPorUmDe(baixarParcela(id, '100.01'), 'parcelas_valor_baixado_ck', 'parcelas_situacao_ck');
  });

  it('RN-13: o status segue o principal baixado (situacaoApos), em centavos exatos', async () => {
    const base = await empresaComTitulo();
    const id = await parcelaDe(base, { valor: '100.00' });
    const recusadas: [string, string][] = [
      ['aberta', '0.01'],
      ['parcial', '0.00'],
      ['parcial', '100.00'],
      ['liquidada', '99.99'],
      ['liquidada', '0.00'],
      ['cancelada', '0.01'],
    ];
    for (const [status, valorBaixado] of recusadas) {
      await expect(
        dono.query(`update parcelas set status = $2, valor_baixado = $3 where id = $1`, [
          id,
          status,
          valorBaixado,
        ]),
      ).rejects.toMatchObject(recusa('parcelas_situacao_ck'));
    }
    for (const valorBaixado of ['0.01', '99.99', '100.00', '0.00']) {
      await baixarParcela(id, valorBaixado);
    }
    const { rows } = await dono.query<{ v: string; s: string }>(
      `select valor_baixado::text as v, status as s from parcelas where id = $1`,
      [id],
    );
    expect(rows[0]).toEqual({ v: '0.00', s: 'aberta' });
  });

  it('RN-13: a baixa muda principal e status no mesmo UPDATE; status sem o principal é recusado', async () => {
    const base = await empresaComTitulo();
    const id = await parcelaDe(base, { valor: '100.00' });
    await expect(
      dono.query(`update parcelas set status = 'liquidada' where id = $1`, [id]),
    ).rejects.toMatchObject(recusa('parcelas_situacao_ck'));
    await baixarParcela(id, '30.00');
    await baixarParcela(id, '100.00');
    const { rows } = await dono.query<{ v: string; s: string }>(
      `select valor_baixado::text as v, status as s from parcelas where id = $1`,
      [id],
    );
    expect(rows[0]).toEqual({ v: '100.00', s: 'liquidada' });
  });

  it('D50 c: multa e juros ao mês de 0 a 100%, com 4 casas', async () => {
    const base = await empresaComTitulo();
    for (const multaPct of ['-0.0001', '100.0001']) {
      await expect(parcelaDe(base, { multaPct })).rejects.toMatchObject(recusa('parcelas_multa_pct_ck'));
    }
    for (const jurosMesPct of ['-0.0001', '100.0001']) {
      await expect(parcelaDe(base, { jurosMesPct })).rejects.toMatchObject(
        recusa('parcelas_juros_mes_pct_ck'),
      );
    }
    const id = await parcelaDe(base, { multaPct: '100', jurosMesPct: '0.0333' });
    const { rows } = await dono.query<{ m: string; j: string }>(
      `select multa_pct::text as m, juros_mes_pct::text as j from parcelas where id = $1`,
      [id],
    );
    expect(rows[0]).toEqual({ m: '100.0000', j: '0.0333' });
  });

  it('D50 c: desconto >= 0 e menor que o valor da parcela', async () => {
    const base = await empresaComTitulo();
    for (const descontoValor of ['-0.01', '100.00', '100.01']) {
      await expect(
        parcelaDe(base, { valor: '100.00', descontoValor, descontoAte: '2026-12-10' }),
      ).rejects.toMatchObject(recusa('parcelas_desconto_valor_ck'));
    }
    await expect(
      parcelaDe(base, { valor: '100.00', descontoValor: '99.99', descontoAte: '2026-12-10' }),
    ).resolves.toBeTypeOf('string');
  });

  it('D50 c: desconto e data andam juntos; a data não passa do vencimento', async () => {
    const base = await empresaComTitulo();
    await expect(parcelaDe(base, { descontoValor: '5.00', descontoAte: null })).rejects.toMatchObject(
      recusa('parcelas_desconto_ate_ck'),
    );
    await expect(parcelaDe(base, { descontoValor: '0.00', descontoAte: '2026-12-01' })).rejects.toMatchObject(
      recusa('parcelas_desconto_ate_ck'),
    );
    await expect(
      parcelaDe(base, { vencimento: '2026-12-10', descontoValor: '5.00', descontoAte: '2026-12-11' }),
    ).rejects.toMatchObject(recusa('parcelas_desconto_ate_vencimento_ck'));
    await expect(
      parcelaDe(base, {
        numero: 1,
        vencimento: '2026-12-10',
        descontoValor: '5.00',
        descontoAte: '2026-12-10',
      }),
    ).resolves.toBeTypeOf('string');
    await expect(
      parcelaDe(base, { numero: 2, descontoValor: '0.00', descontoAte: null }),
    ).resolves.toBeTypeOf('string');
  });
});

describe('parcelas: proteções (D51)', () => {
  it('parcela nasce aberta e sem baixa (42501, até para o dono e o sistema)', async () => {
    const base = await empresaComTitulo();
    const iniciais: Partial<NovaParcela>[] = [
      { status: 'parcial', valorBaixado: '10.00' },
      { status: 'liquidada', valorBaixado: '100.00' },
      { status: 'cancelada' },
    ];
    for (const dados of iniciais) {
      await expect(parcelaDe(base, dados)).rejects.toMatchObject(SEM_PERMISSAO);
    }
    await expect(
      comoApp({ sistema: true }, async (c) =>
        inserirParcela(
          { organizacaoId: base.organizacaoId, tituloId: base.tituloId, status: 'cancelada' },
          c,
        ),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it('parcela nova é recusada em título cancelado, liquidado ou com baixa; aceita em rejeitado', async () => {
    const cancelado = await empresaComTitulo();
    await cancelarTitulo(cancelado.tituloId);
    await expect(parcelaDe(cancelado)).rejects.toMatchObject(SEM_PERMISSAO);

    const liquidado = await empresaComTitulo();
    await levarTituloA(liquidado.tituloId, 'liquidado');
    await expect(parcelaDe(liquidado)).rejects.toMatchObject(SEM_PERMISSAO);

    const comBaixa = await empresaComTitulo();
    await baixarParcela(await parcelaDe(comBaixa, { numero: 1 }), '0.01');
    await expect(parcelaDe(comBaixa, { numero: 2 })).rejects.toMatchObject(SEM_PERMISSAO);

    const rejeitado = await empresaComTitulo();
    await levarTituloA(rejeitado.tituloId, 'aguardando_aprovacao');
    await levarTituloA(rejeitado.tituloId, 'rejeitado');
    await expect(parcelaDe(rejeitado)).resolves.toBeTypeOf('string');
  });

  it('RN-05: parcela cancelada não muda mais (42501)', async () => {
    const base = await empresaComTitulo();
    const id = await parcelaDe(base);
    await dono.query(`update parcelas set status = 'cancelada' where id = $1`, [id]);
    for (const sql of [
      `update parcelas set status = 'aberta' where id = $1`,
      `update parcelas set vencimento = date '2027-01-10' where id = $1`,
      `update parcelas set numero = 2 where id = $1`,
    ]) {
      await expect(dono.query(sql, [id])).rejects.toMatchObject(SEM_PERMISSAO);
    }
  });

  it('D51: número único entre as ativas, conferido no COMMIT (23P01); a cancelada libera o número', async () => {
    const base = await empresaComTitulo();
    await parcelaDe(base, { numero: 1 });
    await expect(parcelaDe(base, { numero: 1 })).rejects.toMatchObject(NUMERO_REPETIDO);
    await expect(
      comoDonoEmTransacao(async (c) => {
        await inserirParcela({ organizacaoId: base.organizacaoId, tituloId: base.tituloId, numero: 2 }, c);
        await inserirParcela({ organizacaoId: base.organizacaoId, tituloId: base.tituloId, numero: 2 }, c);
      }),
    ).rejects.toMatchObject(NUMERO_REPETIDO);
    const outro = await inserirTituloDa(base);
    await expect(
      parcelaDe({ organizacaoId: base.organizacaoId, tituloId: outro }, { numero: 1 }),
    ).resolves.toBeTypeOf('string');
  });

  it('D51: edição sem baixa 3 → 2 → 3 parcelas, cancelando e renumerando na mesma transação', async () => {
    const base = await empresaComTitulo();
    const linha = { organizacaoId: base.organizacaoId, tituloId: base.tituloId };
    const p1 = await parcelaDe(base, { numero: 1, valor: '33.33', vencimento: '2026-12-10' });
    const p2 = await parcelaDe(base, { numero: 2, valor: '33.33', vencimento: '2027-01-10' });
    const p3 = await parcelaDe(base, { numero: 3, valor: '33.34', vencimento: '2027-02-10' });

    await comoDonoEmTransacao(async (c) => {
      await c.query(`update parcelas set status = 'cancelada' where id = $1`, [p2]);
      await c.query(`update parcelas set numero = 2, valor = 50.00 where id = $1`, [p3]);
      await c.query(`update parcelas set valor = 50.00 where id = $1`, [p1]);
    });

    let p4 = '';
    await comoDonoEmTransacao(async (c) => {
      p4 = await inserirParcela({ ...linha, numero: 1, valor: '30.00', vencimento: '2026-11-10' }, c);
      await c.query(`update parcelas set numero = 2, valor = 35.00 where id = $1`, [p1]);
      await c.query(`update parcelas set numero = 3, valor = 35.00 where id = $1`, [p3]);
    });

    const { rows } = await dono.query<{ id: string; numero: number; valor: string; status: string }>(
      `select id, numero, valor::text as valor, status from parcelas where titulo_id = $1
        order by status, numero`,
      [base.tituloId],
    );
    expect(rows).toEqual([
      { id: p4, numero: 1, valor: '30.00', status: 'aberta' },
      { id: p1, numero: 2, valor: '35.00', status: 'aberta' },
      { id: p3, numero: 3, valor: '35.00', status: 'aberta' },
      { id: p2, numero: 2, valor: '33.33', status: 'cancelada' },
    ]);
  });
});

// S4.5 · migration 06d titulos_campos_protegidos (D54 n; RN-05, RN-13): valor, prazo, número e
// encargos da parcela e valor_total do título só mudam enquanto o título aceita edição.
const CAMPOS_PROTEGIDOS_DA_PARCELA = [
  `update parcelas set valor = 90.00 where id = $1`,
  `update parcelas set vencimento = date '2027-01-10' where id = $1`,
  `update parcelas set numero = 3 where id = $1`,
  `update parcelas set multa_pct = 2 where id = $1`,
  `update parcelas set juros_mes_pct = 1 where id = $1`,
  `update parcelas set desconto_valor = 1.00, desconto_ate = date '2026-12-05' where id = $1`,
] as const;

interface TituloComBaixa extends ComTitulo {
  readonly semBaixa: string;
  readonly comBaixa: string;
}

/** Título de R$ 200,00 em duas parcelas; a 2ª com R$ 10,00 de principal baixado. */
async function tituloComBaixa(): Promise<TituloComBaixa> {
  const empresa = await criarEmpresaDeTitulos();
  const base = { ...empresa, tituloId: await inserirTituloDa(empresa, { valorTotal: '200.00' }) };
  const semBaixa = await parcelaDe(base, { numero: 1 });
  const comBaixa = await parcelaDe(base, { numero: 2, vencimento: '2027-02-10' });
  await baixarParcela(comBaixa, '10.00');
  return { ...base, semBaixa, comBaixa };
}

describe('parcelas e títulos: campos protegidos depois da baixa (S4.5, D54 n)', () => {
  it('RN-13: com baixa no título, valor, vencimento, número e encargos de qualquer parcela são recusados (42501)', async () => {
    const base = await tituloComBaixa();
    for (const sql of CAMPOS_PROTEGIDOS_DA_PARCELA) {
      await expect(dono.query(sql, [base.semBaixa])).rejects.toMatchObject(SEM_PERMISSAO);
      await expect(dono.query(sql, [base.comBaixa])).rejects.toMatchObject(SEM_PERMISSAO);
    }
    await expect(
      comoApp(daEmpresa(base), async (c) =>
        c.query(`update parcelas set valor = 90.00 where id = $1`, [base.semBaixa]),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp({ sistema: true }, async (c) =>
        c.query(`update parcelas set vencimento = date '2027-03-10' where id = $1`, [base.semBaixa]),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it('RN-05: em título liquidado, os campos protegidos da parcela são recusados (42501)', async () => {
    const base = await empresaComTitulo();
    const parcela = await parcelaDe(base);
    await baixarParcela(parcela, '100.00');
    await levarTituloA(base.tituloId, 'liquidado');
    for (const sql of CAMPOS_PROTEGIDOS_DA_PARCELA) {
      await expect(dono.query(sql, [parcela])).rejects.toMatchObject(SEM_PERMISSAO);
    }
  });

  it('a baixa no mesmo UPDATE que muda o valor é recusada (42501)', async () => {
    const base = await empresaComTitulo();
    const parcela = await parcelaDe(base);
    await expect(
      dono.query(
        `update parcelas set valor_baixado = 10.00, status = 'parcial', valor = 90.00 where id = $1`,
        [parcela],
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it('com baixa, data programada, conta prevista, principal baixado e status seguem livres', async () => {
    const base = await tituloComBaixa();
    await dono.query(
      `update parcelas set data_programada = date '2026-12-08', conta_prevista_id = $2 where id = $1`,
      [base.semBaixa, base.contaId],
    );
    await comoApp(daEmpresa(base), async (c) => {
      await c.query(`update parcelas set data_programada = null, conta_prevista_id = null where id = $1`, [
        base.semBaixa,
      ]);
      await baixarParcela(base.semBaixa, '40.00', c);
      await baixarParcela(base.comBaixa, '100.00', c);
    });
    const { rows } = await dono.query<{ id: string; status: string; baixado: string }>(
      `select id, status, valor_baixado::text as baixado from parcelas where titulo_id = $1 order by numero`,
      [base.tituloId],
    );
    expect(rows).toEqual([
      { id: base.semBaixa, status: 'parcial', baixado: '40.00' },
      { id: base.comBaixa, status: 'liquidada', baixado: '100.00' },
    ]);
  });

  it('RN-13: valor_total de título com baixa ou liquidado é recusado (42501); descrição e status passam', async () => {
    const base = await tituloComBaixa();
    const mudarTotal = `update titulos set valor_total = 190.00 where id = $1`;
    await expect(dono.query(mudarTotal, [base.tituloId])).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp(daEmpresa(base), async (c) => c.query(mudarTotal, [base.tituloId])),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await dono.query(`update titulos set descricao = 'Aluguel de dezembro' where id = $1`, [base.tituloId]);
    await levarTituloA(base.tituloId, 'liquidado');
    await expect(dono.query(mudarTotal, [base.tituloId])).rejects.toMatchObject(SEM_PERMISSAO);

    const semBaixa = await empresaComTitulo();
    await expect(
      dono.query(`update titulos set status = 'liquidado', valor_total = 90.00 where id = $1`, [
        semBaixa.tituloId,
      ]),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it('em título editável fora da aprovação (aberto, rejeitado sem baixa) tudo passa', async () => {
    for (const status of ['aberto', 'rejeitado']) {
      const base = await empresaComTitulo();
      const parcela = await parcelaDe(base, { numero: 2 });
      if (status === 'rejeitado') await levarTituloA(base.tituloId, 'rejeitado');
      for (const sql of CAMPOS_PROTEGIDOS_DA_PARCELA) {
        await expect(dono.query(sql, [parcela])).resolves.toMatchObject({ rowCount: 1 });
      }
      await comoApp(daEmpresa(base), async (c) => {
        const t = await c.query(`update titulos set valor_total = 90.00 where id = $1`, [base.tituloId]);
        expect(t.rowCount).toBe(1);
      });
    }
  });

  it('RN-10: em aguardando_aprovacao só o número muda; valor, vencimento, encargos e total não (07c)', async () => {
    const base = await empresaComTitulo();
    const parcela = await parcelaDe(base, { numero: 2 });
    await levarTituloA(base.tituloId, 'aguardando_aprovacao');
    const numero = `update parcelas set numero = 3 where id = $1`;
    await expect(dono.query(numero, [parcela])).resolves.toMatchObject({ rowCount: 1 });
    const sensiveis = CAMPOS_PROTEGIDOS_DA_PARCELA.filter((sql) => sql !== numero);
    expect(sensiveis).toHaveLength(5);
    for (const sql of sensiveis) {
      await expect(dono.query(sql, [parcela])).rejects.toMatchObject(semReiniciar('parcelas'));
    }
    await expect(
      comoApp(daEmpresa(base), async (c) =>
        c.query(`update titulos set valor_total = 90.00 where id = $1`, [base.tituloId]),
      ),
    ).rejects.toMatchObject(semReiniciar('titulos'));
  });
});

describe('titulo_rateios: CHECKs', () => {
  it('D50 b: valor > 0; percentual nulo (por valor) ou 0 < p <= 100', async () => {
    const base = await empresaComTitulo();
    const linha = { organizacaoId: base.organizacaoId, tituloId: base.tituloId };
    for (const valor of ['0.00', '-0.01']) {
      await expect(inserirRateio({ ...linha, categoriaId: base.categoriaId, valor })).rejects.toMatchObject(
        recusa('titulo_rateios_valor_ck'),
      );
    }
    for (const percentual of ['0', '-1', '100.0001']) {
      await expect(
        inserirRateio({ ...linha, categoriaId: base.categoriaId, percentual }),
      ).rejects.toMatchObject(recusa('titulo_rateios_percentual_ck'));
    }
    await expect(
      inserirRateio({ ...linha, categoriaId: base.categoriaId, percentual: '100' }),
    ).resolves.toBeTypeOf('string');
    const outra = await inserirAnalitica({ organizacaoId: base.organizacaoId });
    await expect(inserirRateio({ ...linha, categoriaId: outra, percentual: null })).resolves.toBeTypeOf(
      'string',
    );
  });

  it('D23: percentual com 4 casas volta exato (33,3333%)', async () => {
    const base = await empresaComTitulo();
    const id = await inserirRateio({
      organizacaoId: base.organizacaoId,
      tituloId: base.tituloId,
      categoriaId: base.categoriaId,
      valor: '33.33',
      percentual: '33.3333',
    });
    const { rows } = await dono.query<{ p: string; v: string }>(
      `select percentual::text as p, valor::text as v from titulo_rateios where id = $1`,
      [id],
    );
    expect(rows[0]).toEqual({ p: '33.3333', v: '33.33' });
  });
});

describe('titulo_rateios: edição só enquanto o título aceita (D51)', () => {
  it('a empresa apaga linha do rateio de título aberto sem baixa', async () => {
    const base = await empresaComTitulo();
    await parcelaDe(base);
    const rateio = await rateioDe(base);
    const apagados = await comoApp(daEmpresa(base), async (c) =>
      c.query(`delete from titulo_rateios where id = $1`, [rateio]),
    );
    expect(apagados.rowCount).toBe(1);
    expect(await existe('titulo_rateios', rateio)).toBe(false);
  });

  it('com parcela com principal baixado, DELETE, INSERT e UPDATE do rateio são recusados (42501)', async () => {
    const base = await empresaComTitulo();
    const rateio = await rateioDe(base);
    await baixarParcela(await parcelaDe(base), '0.01');
    const contexto = daEmpresa(base);
    await expect(
      comoApp(contexto, async (c) => c.query(`delete from titulo_rateios where id = $1`, [rateio])),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp(contexto, async (c) =>
        c.query(`update titulo_rateios set valor = 1.00 where id = $1`, [rateio]),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    const outraCategoria = await inserirAnalitica({ organizacaoId: base.organizacaoId });
    await expect(
      inserirRateio({
        organizacaoId: base.organizacaoId,
        tituloId: base.tituloId,
        categoriaId: outraCategoria,
      }),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    expect(await existe('titulo_rateios', rateio)).toBe(true);
  });

  it('em título liquidado ou cancelado, DELETE do rateio é recusado (42501), inclusive para o sistema', async () => {
    const liquidado = await empresaComTitulo();
    const rateioLiquidado = await rateioDe(liquidado);
    await levarTituloA(liquidado.tituloId, 'liquidado');
    const cancelado = await empresaComTitulo();
    const rateioCancelado = await rateioDe(cancelado);
    await cancelarTitulo(cancelado.tituloId);
    for (const [empresa, rateio] of [
      [liquidado, rateioLiquidado],
      [cancelado, rateioCancelado],
    ] as const) {
      for (const contexto of [daEmpresa(empresa), { sistema: true }]) {
        await expect(
          comoApp(contexto, async (c) => c.query(`delete from titulo_rateios where id = $1`, [rateio])),
        ).rejects.toMatchObject(SEM_PERMISSAO);
      }
      expect(await existe('titulo_rateios', rateio)).toBe(true);
    }
  });

  it('somente leitura, admin e outra empresa não apagam linha do rateio (0 linhas)', async () => {
    const base = await empresaComTitulo();
    const outra = await criarEmpresaDeTitulos();
    const rateio = await rateioDe(base);
    const contextos: ContextoApp[] = [
      daEmpresa(base, { somenteLeitura: true }),
      { sistema: true, somenteLeitura: true },
      { admin: true },
      daEmpresa(outra),
    ];
    for (const contexto of contextos) {
      const apagados = await comoApp(contexto, async (c) =>
        c.query(`delete from titulo_rateios where id = $1`, [rateio]),
      );
      expect(apagados.rowCount).toBe(0);
    }
    expect(await existe('titulo_rateios', rateio)).toBe(true);
  });
});

describe('índices únicos', () => {
  it('RN-07a: segunda linha digitável igual entre não cancelados da empresa é recusada pelo banco', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const linhaDigitavel = linhaDeTeste();
    const primeiro = await inserirTituloDa(empresa, { linhaDigitavel, status: 'aguardando_aprovacao' });
    await levarTituloA(primeiro, 'rejeitado');
    for (const status of ['aberto', 'aguardando_aprovacao']) {
      await expect(inserirTituloDa(empresa, { linhaDigitavel, status })).rejects.toMatchObject(
        UNICO('titulos_linha_digitavel_uk'),
      );
    }
    await levarTituloA(primeiro, 'aguardando_aprovacao');
    await levarTituloA(primeiro, 'aberto');
    await levarTituloA(primeiro, 'liquidado');
    await expect(inserirTituloDa(empresa, { linhaDigitavel, tipo: 'receber' })).rejects.toMatchObject(
      UNICO('titulos_linha_digitavel_uk'),
    );
  });

  it('RN-07a: o cancelado libera a linha; outra empresa e títulos sem linha não conflitam', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const linhaDigitavel = linhaDeTeste(48);
    const primeiro = await inserirTituloDa(empresa, { linhaDigitavel });
    await cancelarTitulo(primeiro);
    const segundo = await inserirTituloDa(empresa, { linhaDigitavel });
    await cancelarTitulo(segundo);
    await expect(inserirTituloDa(empresa, { linhaDigitavel })).resolves.toBeTypeOf('string');
    const outraEmpresa = await criarEmpresaDeTitulos();
    await expect(inserirTituloDa(outraEmpresa, { linhaDigitavel })).resolves.toBeTypeOf('string');
    await expect(inserirTituloDa(empresa)).resolves.toBeTypeOf('string');
    await expect(inserirTituloDa(empresa)).resolves.toBeTypeOf('string');
  });

  it('RN-07a: trocar a linha para uma já em uso é recusado', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const linhaDigitavel = linhaDeTeste();
    await inserirTituloDa(empresa, { linhaDigitavel });
    const outro = await inserirTituloDa(empresa);
    await expect(
      dono.query(`update titulos set linha_digitavel = $2 where id = $1`, [outro, linhaDigitavel]),
    ).rejects.toMatchObject(UNICO('titulos_linha_digitavel_uk'));
  });

  it('D50 b: o par categoria + centro não se repete no título (sem centro também conflita)', async () => {
    const base = await empresaComTitulo();
    const linha = {
      organizacaoId: base.organizacaoId,
      tituloId: base.tituloId,
      categoriaId: base.categoriaId,
    };
    const centro = await inserirCentro({ organizacaoId: base.organizacaoId });
    await inserirRateio(linha);
    await expect(inserirRateio(linha)).rejects.toMatchObject(UNICO('titulo_rateios_destino_uk'));
    await inserirRateio({ ...linha, centroCustoId: centro });
    await expect(inserirRateio({ ...linha, centroCustoId: centro })).rejects.toMatchObject(
      UNICO('titulo_rateios_destino_uk'),
    );
    const outroTitulo = await inserirTituloDa(base);
    await expect(inserirRateio({ ...linha, tituloId: outroTitulo })).resolves.toBeTypeOf('string');
  });
});

describe('FKs compostas: nada de outra empresa', () => {
  it('título com pessoa de outra empresa ou criador inexistente é recusado (23503)', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const outra = await criarEmpresaDeTitulos();
    await expect(inserirTituloDa(empresa, { pessoaId: outra.pessoaId })).rejects.toMatchObject(
      FK('titulos_pessoa_fk'),
    );
    await expect(inserirTituloDa(empresa, { criadoPor: randomUUID() })).rejects.toMatchObject(
      FK('titulos_criado_por_fk'),
    );
    const titulo = await inserirTituloDa(empresa);
    await expect(
      dono.query(`update titulos set pessoa_id = $2 where id = $1`, [titulo, outra.pessoaId]),
    ).rejects.toMatchObject(FK('titulos_pessoa_fk'));
    const outraPessoaDaEmpresa = await inserirPessoa({ organizacaoId: empresa.organizacaoId });
    await expect(
      dono.query(`update titulos set pessoa_id = $2 where id = $1`, [titulo, outraPessoaDaEmpresa]),
    ).resolves.toMatchObject({ rowCount: 1 });
  });

  it('parcela de título ou conta prevista de outra empresa é recusada (23503)', async () => {
    const base = await empresaComTitulo();
    const outra = await empresaComTitulo();
    await expect(
      inserirParcela({ organizacaoId: base.organizacaoId, tituloId: outra.tituloId }),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(parcelaDe(base, { contaPrevistaId: outra.contaId })).rejects.toMatchObject(
      FK('parcelas_conta_prevista_fk'),
    );
    const id = await parcelaDe(base, { contaPrevistaId: base.contaId, dataProgramada: '2026-12-09' });
    await expect(
      dono.query(`update parcelas set conta_prevista_id = $2 where id = $1`, [id, outra.contaId]),
    ).rejects.toMatchObject(FK('parcelas_conta_prevista_fk'));
    const outraConta = await inserirConta({ organizacaoId: base.organizacaoId });
    await expect(
      dono.query(`update parcelas set conta_prevista_id = $2 where id = $1`, [id, outraConta]),
    ).resolves.toMatchObject({ rowCount: 1 });
  });

  it('rateio com categoria ou centro de outra empresa é recusado (23503); título de outra (42501)', async () => {
    const base = await empresaComTitulo();
    const outra = await empresaComTitulo();
    const centroDeFora = await inserirCentro({ organizacaoId: outra.organizacaoId });
    const linha = {
      organizacaoId: base.organizacaoId,
      tituloId: base.tituloId,
      categoriaId: base.categoriaId,
    };
    await expect(inserirRateio({ ...linha, tituloId: outra.tituloId })).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(inserirRateio({ ...linha, categoriaId: outra.categoriaId })).rejects.toMatchObject(
      FK('titulo_rateios_categoria_fk'),
    );
    await expect(inserirRateio({ ...linha, centroCustoId: centroDeFora })).rejects.toMatchObject(
      FK('titulo_rateios_centro_custo_fk'),
    );
  });
});

interface Completa extends ComTitulo {
  readonly parcelaId: string;
  readonly rateioId: string;
}

/** Empresa com título, parcela e rateio, para os testes de RLS. */
async function empresaCompleta(): Promise<Completa> {
  const base = await empresaComTitulo();
  return { ...base, parcelaId: await parcelaDe(base), rateioId: await rateioDe(base) };
}

const TABELAS = ['titulos', 'parcelas', 'titulo_rateios'] as const;

const alvosDe = (e: Completa): readonly (readonly [string, string])[] => [
  ['titulos', e.tituloId],
  ['parcelas', e.parcelaId],
  ['titulo_rateios', e.rateioId],
];

describe('RLS e GRANTs (zflow_app)', () => {
  it('Núcleo: usuário da empresa A não lê, não grava nem altera título, parcela ou rateio de B', async () => {
    const a = await empresaCompleta();
    const b = await empresaCompleta();
    const comoA = daEmpresa(a);
    for (const tabela of TABELAS) {
      expect(await contarComo(comoA, tabela, b.organizacaoId)).toBe(0);
      expect(await contarComo(comoA, tabela, a.organizacaoId)).toBe(1);
    }
    await expect(
      comoApp(comoA, async (c) => inserirTituloDa(b, { criadoPor: a.usuarioId }, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp(comoA, async (c) =>
        inserirParcela({ organizacaoId: b.organizacaoId, tituloId: b.tituloId, numero: 2 }, c),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp(comoA, async (c) =>
        inserirRateio({ organizacaoId: b.organizacaoId, tituloId: b.tituloId, categoriaId: randomUUID() }, c),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    for (const [tabela, id] of alvosDe(b)) {
      const alterados = await comoApp(comoA, async (c) =>
        c.query(`update ${tabela} set updated_at = now() where id = $1`, [id]),
      );
      expect(alterados.rowCount).toBe(0);
    }
  });

  it('a própria empresa grava e altera as três tabelas', async () => {
    const a = await empresaCompleta();
    const comoA = daEmpresa(a);
    await comoApp(comoA, async (c) => {
      const titulo = await inserirTituloDa(a, {}, c);
      await inserirParcela({ organizacaoId: a.organizacaoId, tituloId: titulo }, c);
      await inserirRateio(
        { organizacaoId: a.organizacaoId, tituloId: titulo, categoriaId: a.categoriaId },
        c,
      );
      const t = await c.query(
        `update titulos set descricao = 'Nova', versao = versao + 1, updated_at = now() where id = $1`,
        [titulo],
      );
      expect(t.rowCount).toBe(1);
      await baixarParcela(a.parcelaId, '10.00', c);
    });
    const { rows } = await dono.query<{ s: string }>(`select status as s from parcelas where id = $1`, [
      a.parcelaId,
    ]);
    expect(rows[0]?.s).toBe('parcial');
  });

  it('sem empresa no contexto devolve 0 linhas e recusa INSERT', async () => {
    const a = await empresaCompleta();
    for (const tabela of TABELAS) {
      expect(await contarComo({}, tabela, a.organizacaoId)).toBe(0);
    }
    await expect(
      comoApp({ usuarioId: a.usuarioId }, async (c) => inserirTituloDa(a, {}, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it('admin (suporte) lê as três tabelas da empresa, mas não grava nem altera', async () => {
    const a = await empresaCompleta();
    const admin = { admin: true, usuarioId: a.usuarioId };
    for (const tabela of TABELAS) {
      expect(await contarComo(admin, tabela, a.organizacaoId)).toBe(1);
    }
    await expect(comoApp(admin, async (c) => inserirTituloDa(a, {}, c))).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp(admin, async (c) =>
        inserirParcela({ organizacaoId: a.organizacaoId, tituloId: a.tituloId, numero: 2 }, c),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    const alterados = await comoApp(admin, async (c) =>
      c.query(`update titulos set versao = versao + 1 where id = $1`, [a.tituloId]),
    );
    expect(alterados.rowCount).toBe(0);
  });

  it('sistema lê, grava e altera em qualquer empresa', async () => {
    const a = await empresaCompleta();
    const sistema = { sistema: true };
    await comoApp(sistema, async (c) => {
      const titulo = await inserirTituloDa(a, {}, c);
      await inserirParcela({ organizacaoId: a.organizacaoId, tituloId: titulo }, c);
      await inserirRateio(
        { organizacaoId: a.organizacaoId, tituloId: titulo, categoriaId: a.categoriaId },
        c,
      );
    });
    for (const tabela of TABELAS) {
      expect(await contarComo(sistema, tabela, a.organizacaoId)).toBe(2);
    }
    const alterados = await comoApp(sistema, async (c) =>
      c.query(`update parcelas set versao = versao + 1 where id = $1`, [a.parcelaId]),
    );
    expect(alterados.rowCount).toBe(1);
  });

  it.each<ContextoApp>([{ somenteLeitura: true }, { sistema: true, somenteLeitura: true }])(
    'somente leitura (%o, com a empresa) lê, mas não grava nem altera',
    async (extra) => {
      const a = await empresaCompleta();
      const leitura = daEmpresa(a, extra);
      for (const tabela of TABELAS) {
        expect(await contarComo(leitura, tabela, a.organizacaoId)).toBe(1);
      }
      await expect(comoApp(leitura, async (c) => inserirTituloDa(a, {}, c))).rejects.toMatchObject(
        SEM_PERMISSAO,
      );
      await expect(
        comoApp(leitura, async (c) =>
          inserirRateio(
            { organizacaoId: a.organizacaoId, tituloId: a.tituloId, categoriaId: randomUUID() },
            c,
          ),
        ),
      ).rejects.toMatchObject(SEM_PERMISSAO);
      for (const [tabela, id] of alvosDe(a)) {
        await expect(
          comoApp(leitura, async (c) =>
            c.query(`update ${tabela} set updated_at = now() where id = $1`, [id]),
          ),
        ).rejects.toMatchObject(SEM_PERMISSAO);
      }
    },
  );

  it('RN-05: DELETE de título e parcela como zflow_app é recusado (42501) em todos os contextos', async () => {
    const a = await empresaCompleta();
    const contextos: ContextoApp[] = [
      daEmpresa(a),
      { admin: true },
      { sistema: true },
      { organizacaoId: a.organizacaoId, admin: true, sistema: true },
    ];
    for (const contexto of contextos) {
      for (const [tabela, id] of [
        ['parcelas', a.parcelaId],
        ['titulos', a.tituloId],
      ] as const) {
        await expect(
          comoApp(contexto, async (c) => c.query(`delete from ${tabela} where id = $1`, [id])),
        ).rejects.toMatchObject(SEM_PERMISSAO);
      }
    }
    for (const tabela of TABELAS) {
      expect(await contarComo({ sistema: true }, tabela, a.organizacaoId)).toBe(1);
    }
  });

  it.each([
    ['titulos', 'id = id'],
    ['titulos', 'organizacao_id = organizacao_id'],
    ['titulos', 'created_at = now()'],
    ['titulos', "tipo = 'receber'"],
    ['titulos', 'criado_por = criado_por'],
    ['parcelas', 'id = id'],
    ['parcelas', 'organizacao_id = organizacao_id'],
    ['parcelas', 'titulo_id = titulo_id'],
    ['parcelas', 'created_at = now()'],
    ['titulo_rateios', 'id = id'],
    ['titulo_rateios', 'organizacao_id = organizacao_id'],
    ['titulo_rateios', 'titulo_id = titulo_id'],
    ['titulo_rateios', 'created_at = now()'],
  ])('sem GRANT de UPDATE em %s: %s (42501), nem para o sistema', async (tabela, atribuicao) => {
    const a = await empresaCompleta();
    const ids = new Map(alvosDe(a));
    for (const contexto of [daEmpresa(a), { sistema: true }]) {
      await expect(
        comoApp(contexto, async (c) =>
          c.query(`update ${tabela} set ${atribuicao} where id = $1`, [ids.get(tabela)]),
        ),
      ).rejects.toMatchObject(SEM_PERMISSAO);
    }
  });
});
