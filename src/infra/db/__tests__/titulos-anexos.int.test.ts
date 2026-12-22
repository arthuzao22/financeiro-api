// S4.8 · migration titulos_anexos (docs/04 P11, D58; RN-05): CHECKs de titulo_anexos e
// notas_fiscais; FKs compostas (arquivo e título só da mesma empresa); único do anexo ativo
// (revínculo depois de desvincular) e uma nota por título; gatilhos (anexo nasce vinculado, só o
// desvínculo muda e uma vez só, a nota não troca de título, título cancelado não aceita anexo nem
// nota); RLS (outra empresa, somente leitura, admin, sistema; vinculado_por, desvinculado_por e
// registrada_por = usuário do contexto) e GRANT sem DELETE nem UPDATE fora das colunas que mudam.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { comoApp, type ContextoApp, dono, encerrarPools, type Executor } from './cenario-de-cadastros.js';
import {
  cancelarTitulo,
  criarEmpresaDeTitulos,
  criarUsuario,
  type EmpresaDeTitulos,
  inserirTituloDa,
  levarTituloA,
} from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const recusa = (constraint: string): object => ({ code: '23514', constraint });
const FK = (constraint: string): object => ({ code: '23503', constraint });
const UNICO = (constraint: string): object => ({ code: '23505', constraint });
const SEM_PERMISSAO = { code: '42501' };
const gatilho = (message: string): object => ({ code: '42501', message });

const NASCE_VINCULADO = 'titulo_anexos: anexo nasce vinculado';
const DESVINCULADO_NAO_MUDA = 'titulo_anexos: anexo desvinculado não muda';
const SO_O_DESVINCULO = 'titulo_anexos: só o desvínculo muda';
const ANEXO_EM_CANCELADO = 'titulo_anexos: título cancelado não aceita anexo';
const NOTA_NAO_MUDA_DE_TITULO = 'notas_fiscais: a nota não muda de título';
const NOTA_EM_CANCELADO = 'notas_fiscais: título cancelado não aceita nota fiscal';

interface ComTitulo extends EmpresaDeTitulos {
  readonly tituloId: string;
}

async function empresaComTitulo(): Promise<ComTitulo> {
  const empresa = await criarEmpresaDeTitulos();
  return { ...empresa, tituloId: await inserirTituloDa(empresa) };
}

const daEmpresa = (empresa: EmpresaDeTitulos, extra: ContextoApp = {}): ContextoApp => ({
  organizacaoId: empresa.organizacaoId,
  usuarioId: empresa.usuarioId,
  ...extra,
});

/** Arquivo confirmado da empresa (gravado pelo dono; a categoria é conferida no service). */
async function inserirArquivo(organizacaoId: string, categoria = 'anexo_titulo'): Promise<string> {
  const id = randomUUID();
  await dono.query(
    `insert into arquivos (id, organizacao_id, chave_storage, mime, tamanho_bytes, categoria, confirmado_em)
     values ($1, $2, $3, 'application/pdf', 1024, $4, now())`,
    [id, organizacaoId, `org/${organizacaoId}/${id}`, categoria],
  );
  return id;
}

interface NovoAnexo {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly arquivoId: string;
  readonly vinculadoPor: string;
  readonly tipo?: string;
  readonly desvinculadoEm?: string | null;
  readonly desvinculadoPor?: string | null;
}

async function inserirAnexo(dados: NovoAnexo, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  await executor.query(
    `insert into titulo_anexos (id, organizacao_id, titulo_id, arquivo_id, tipo, vinculado_por,
                                desvinculado_em, desvinculado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      dados.organizacaoId,
      dados.tituloId,
      dados.arquivoId,
      dados.tipo ?? 'nf',
      dados.vinculadoPor,
      dados.desvinculadoEm ?? null,
      dados.desvinculadoPor ?? null,
    ],
  );
  return id;
}

/** Anexo novo da empresa no título do cenário (arquivo próprio, se não vier um). */
async function anexoDe(
  base: ComTitulo,
  dados: Partial<NovoAnexo> = {},
  executor?: Executor,
): Promise<string> {
  const arquivoId = dados.arquivoId ?? (await inserirArquivo(base.organizacaoId));
  const linha = {
    organizacaoId: base.organizacaoId,
    tituloId: base.tituloId,
    vinculadoPor: base.usuarioId,
    ...dados,
    arquivoId,
  };
  return inserirAnexo(linha, executor);
}

async function desvincular(id: string, usuarioId: string, executor: Executor = dono): Promise<number> {
  const r = await executor.query(
    `update titulo_anexos set desvinculado_em = now(), desvinculado_por = $2, updated_at = now()
      where id = $1`,
    [id, usuarioId],
  );
  return r.rowCount ?? 0;
}

interface NovaNota {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly registradaPor: string;
  readonly numero?: string;
  readonly emitidaEm?: string;
  readonly codigoVerificacao?: string | null;
  readonly link?: string | null;
  readonly pdfArquivoId?: string | null;
  readonly xmlArquivoId?: string | null;
  readonly versao?: number;
}

const PADRAO_DA_NOTA = {
  numero: '12345',
  emitidaEm: '2026-12-10',
  codigoVerificacao: null,
  link: null,
  pdfArquivoId: null,
  xmlArquivoId: null,
  versao: 1,
} as const;

async function inserirNota(dados: NovaNota, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  const n = { ...PADRAO_DA_NOTA, ...dados };
  await executor.query(
    `insert into notas_fiscais (id, organizacao_id, titulo_id, numero, emitida_em, codigo_verificacao, link,
                                pdf_arquivo_id, xml_arquivo_id, registrada_por, versao)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      id,
      n.organizacaoId,
      n.tituloId,
      n.numero,
      n.emitidaEm,
      n.codigoVerificacao,
      n.link,
      n.pdfArquivoId,
      n.xmlArquivoId,
      n.registradaPor,
      n.versao,
    ],
  );
  return id;
}

async function notaDe(base: ComTitulo, dados: Partial<NovaNota> = {}, executor?: Executor): Promise<string> {
  const linha = {
    organizacaoId: base.organizacaoId,
    tituloId: base.tituloId,
    registradaPor: base.usuarioId,
    ...dados,
  };
  return inserirNota(linha, executor);
}

async function contarComo(contexto: ContextoApp, tabela: string, organizacaoId: string): Promise<number> {
  const { rows } = await comoApp(contexto, async (c) =>
    c.query<{ n: number }>(`select count(*)::int as n from ${tabela} where organizacao_id = $1`, [
      organizacaoId,
    ]),
  );
  return rows[0]?.n ?? -1;
}

describe('titulo_anexos e notas_fiscais: CHECKs', () => {
  it('tipo do anexo só nf, boleto, comprovante ou outro', async () => {
    const base = await empresaComTitulo();
    for (const tipo of ['NF', 'recibo', '']) {
      await expect(anexoDe(base, { tipo })).rejects.toMatchObject(recusa('titulo_anexos_tipo_ck'));
    }
    for (const tipo of ['nf', 'boleto', 'comprovante', 'outro']) {
      await expect(anexoDe(base, { tipo })).resolves.toBeTypeOf('string');
    }
  });

  it('desvinculado_em e desvinculado_por andam juntos', async () => {
    const base = await empresaComTitulo();
    const anexo = await anexoDe(base);
    await expect(
      dono.query(`update titulo_anexos set desvinculado_em = now() where id = $1`, [anexo]),
    ).rejects.toMatchObject(recusa('titulo_anexos_desvinculo_ck'));
    await expect(
      dono.query(`update titulo_anexos set desvinculado_por = $2 where id = $1`, [anexo, base.usuarioId]),
    ).rejects.toMatchObject(recusa('titulo_anexos_desvinculo_ck'));
    expect(await desvincular(anexo, base.usuarioId)).toBe(1);
  });

  it('nota: número e código de verificação não vazios; link só http(s); versão >= 1', async () => {
    const base = await empresaComTitulo();
    for (const numero of ['', '  ', '\t']) {
      await expect(notaDe(base, { numero })).rejects.toMatchObject(recusa('notas_fiscais_numero_ck'));
      await expect(notaDe(base, { codigoVerificacao: numero })).rejects.toMatchObject(
        recusa('notas_fiscais_codigo_verificacao_ck'),
      );
    }
    for (const link of ['javascript:alert(1)', 'ftp://x.gov.br', 'www.nfse.gov.br', ' https://x', '']) {
      await expect(notaDe(base, { link })).rejects.toMatchObject(recusa('notas_fiscais_link_ck'));
    }
    await expect(notaDe(base, { versao: 0 })).rejects.toMatchObject(recusa('notas_fiscais_versao_ck'));
    await expect(
      notaDe(base, { link: 'https://nfse.prefeitura.gov.br/consulta?n=1', codigoVerificacao: 'AB12' }),
    ).resolves.toBeTypeOf('string');
    const outra = await empresaComTitulo();
    await expect(notaDe(outra, { link: 'http://nfse.local/1' })).resolves.toBeTypeOf('string');
  });
});

describe('FKs compostas: nada de outra empresa (23503)', () => {
  it('anexo com arquivo ou título de outra empresa é recusado', async () => {
    const a = await empresaComTitulo();
    const b = await empresaComTitulo();
    const arquivoDeB = await inserirArquivo(b.organizacaoId);
    await expect(anexoDe(a, { arquivoId: arquivoDeB })).rejects.toMatchObject(FK('titulo_anexos_arquivo_fk'));
    await expect(anexoDe(a, { tituloId: b.tituloId })).rejects.toMatchObject(FK('titulo_anexos_titulo_fk'));
  });

  it('nota com título, PDF ou XML de outra empresa é recusada; sem arquivos é aceita', async () => {
    const a = await empresaComTitulo();
    const b = await empresaComTitulo();
    const arquivoDeB = await inserirArquivo(b.organizacaoId, 'nota_fiscal');
    await expect(notaDe(a, { tituloId: b.tituloId })).rejects.toMatchObject(FK('notas_fiscais_titulo_fk'));
    await expect(notaDe(a, { pdfArquivoId: arquivoDeB })).rejects.toMatchObject(
      FK('notas_fiscais_pdf_arquivo_fk'),
    );
    await expect(notaDe(a, { xmlArquivoId: arquivoDeB })).rejects.toMatchObject(
      FK('notas_fiscais_xml_arquivo_fk'),
    );
    const pdf = await inserirArquivo(a.organizacaoId, 'nota_fiscal');
    const xml = await inserirArquivo(a.organizacaoId, 'nota_fiscal');
    await expect(notaDe(a, { pdfArquivoId: pdf, xmlArquivoId: xml })).resolves.toBeTypeOf('string');
    const nota = await dono.query<{ id: string }>(`select id from notas_fiscais where titulo_id = $1`, [
      a.tituloId,
    ]);
    await expect(
      dono.query(`update notas_fiscais set pdf_arquivo_id = $2 where id = $1`, [
        nota.rows[0]?.id,
        arquivoDeB,
      ]),
    ).rejects.toMatchObject(FK('notas_fiscais_pdf_arquivo_fk'));
  });
});

describe('únicos', () => {
  it('o mesmo arquivo uma vez só entre os anexos ativos; revínculo depois de desvincular', async () => {
    const base = await empresaComTitulo();
    const arquivoId = await inserirArquivo(base.organizacaoId);
    const primeiro = await anexoDe(base, { arquivoId });
    await expect(anexoDe(base, { arquivoId, tipo: 'outro' })).rejects.toMatchObject(
      UNICO('titulo_anexos_ativo_uk'),
    );
    const outroTitulo = { ...base, tituloId: await inserirTituloDa(base) };
    await expect(anexoDe(outroTitulo, { arquivoId })).resolves.toBeTypeOf('string');

    expect(await desvincular(primeiro, base.usuarioId)).toBe(1);
    const segundo = await anexoDe(base, { arquivoId });
    await expect(anexoDe(base, { arquivoId })).rejects.toMatchObject(UNICO('titulo_anexos_ativo_uk'));
    expect(await desvincular(segundo, base.usuarioId)).toBe(1);
    await expect(anexoDe(base, { arquivoId })).resolves.toBeTypeOf('string');
    const { rows } = await dono.query<{ n: number }>(
      `select count(*)::int as n from titulo_anexos where titulo_id = $1 and arquivo_id = $2`,
      [base.tituloId, arquivoId],
    );
    expect(rows[0]?.n).toBe(3);
  });

  it('uma nota por título', async () => {
    const base = await empresaComTitulo();
    await notaDe(base);
    await expect(notaDe(base, { numero: '999' })).rejects.toMatchObject(UNICO('notas_fiscais_titulo_uk'));
  });
});

describe('gatilhos', () => {
  it('anexo nasce vinculado (42501, até para o dono e o sistema)', async () => {
    const base = await empresaComTitulo();
    const desvinculado = { desvinculadoEm: '2026-12-19T12:00:00Z', desvinculadoPor: base.usuarioId };
    await expect(anexoDe(base, desvinculado)).rejects.toMatchObject(gatilho(NASCE_VINCULADO));
    await expect(
      comoApp({ sistema: true }, async (c) => anexoDe(base, desvinculado, c)),
    ).rejects.toMatchObject(gatilho(NASCE_VINCULADO));
  });

  it('do anexo só o desvínculo muda (o dono também é recusado)', async () => {
    const base = await empresaComTitulo();
    const anexo = await anexoDe(base);
    const outroArquivo = await inserirArquivo(base.organizacaoId);
    const outroTitulo = await inserirTituloDa(base);
    const mudancas: readonly (readonly [string, unknown])[] = [
      ['tipo', 'boleto'],
      ['arquivo_id', outroArquivo],
      ['titulo_id', outroTitulo],
      ['vinculado_por', await criarUsuario()],
      ['created_at', '2020-01-01T00:00:00Z'],
    ];
    for (const [coluna, valor] of mudancas) {
      await expect(
        dono.query(`update titulo_anexos set ${coluna} = $2 where id = $1`, [anexo, valor]),
      ).rejects.toMatchObject(gatilho(SO_O_DESVINCULO));
    }
    const r = await dono.query(`update titulo_anexos set updated_at = now() where id = $1`, [anexo]);
    expect(r.rowCount).toBe(1);
  });

  it('desvincular duas vezes é recusado (42501), para a empresa e para o dono', async () => {
    const base = await empresaComTitulo();
    const anexo = await anexoDe(base);
    await comoApp(daEmpresa(base), async (c) => {
      expect(await desvincular(anexo, base.usuarioId, c)).toBe(1);
    });
    await expect(
      comoApp(daEmpresa(base), async (c) => desvincular(anexo, base.usuarioId, c)),
    ).rejects.toMatchObject(gatilho(DESVINCULADO_NAO_MUDA));
    await expect(desvincular(anexo, base.usuarioId)).rejects.toMatchObject(gatilho(DESVINCULADO_NAO_MUDA));
    await expect(
      dono.query(`update titulo_anexos set updated_at = now() where id = $1`, [anexo]),
    ).rejects.toMatchObject(gatilho(DESVINCULADO_NAO_MUDA));
  });

  it('a nota não muda de título nem de empresa', async () => {
    const base = await empresaComTitulo();
    const nota = await notaDe(base);
    const outroTitulo = await inserirTituloDa(base);
    await expect(
      dono.query(`update notas_fiscais set titulo_id = $2 where id = $1`, [nota, outroTitulo]),
    ).rejects.toMatchObject(gatilho(NOTA_NAO_MUDA_DE_TITULO));
    await expect(
      dono.query(`update notas_fiscais set created_at = '2020-01-01' where id = $1`, [nota]),
    ).rejects.toMatchObject(gatilho(NOTA_NAO_MUDA_DE_TITULO));
    const r = await dono.query(
      `update notas_fiscais set numero = '777', versao = versao + 1, updated_at = now() where id = $1`,
      [nota],
    );
    expect(r.rowCount).toBe(1);
  });

  it('RN-05: título cancelado não aceita anexo nem nota (INSERT e UPDATE; app, sistema e dono)', async () => {
    const base = await empresaComTitulo();
    const anexo = await anexoDe(base);
    const nota = await notaDe(base);
    await cancelarTitulo(base.tituloId);

    for (const contexto of [daEmpresa(base), { sistema: true }]) {
      await expect(comoApp(contexto, async (c) => anexoDe(base, {}, c))).rejects.toMatchObject(
        gatilho(ANEXO_EM_CANCELADO),
      );
      await expect(
        comoApp(contexto, async (c) => desvincular(anexo, base.usuarioId, c)),
      ).rejects.toMatchObject(gatilho(ANEXO_EM_CANCELADO));
      await expect(
        comoApp(contexto, async (c) =>
          c.query(`update notas_fiscais set numero = '2', versao = versao + 1 where id = $1`, [nota]),
        ),
      ).rejects.toMatchObject(gatilho(NOTA_EM_CANCELADO));
    }
    await expect(anexoDe(base)).rejects.toMatchObject(gatilho(ANEXO_EM_CANCELADO));

    const outro = await empresaComTitulo();
    await cancelarTitulo(outro.tituloId);
    await expect(comoApp(daEmpresa(outro), async (c) => notaDe(outro, {}, c))).rejects.toMatchObject(
      gatilho(NOTA_EM_CANCELADO),
    );
    await expect(notaDe(outro)).rejects.toMatchObject(gatilho(NOTA_EM_CANCELADO));
  });

  it('em título liquidado, rejeitado ou aguardando aprovação anexo e nota seguem aceitos', async () => {
    const empresa = await criarEmpresaDeTitulos();
    for (const status of ['aguardando_aprovacao', 'rejeitado', 'liquidado']) {
      const tituloId = await inserirTituloDa(empresa, { status: 'aguardando_aprovacao' });
      if (status === 'rejeitado') await levarTituloA(tituloId, 'rejeitado');
      if (status === 'liquidado') {
        await levarTituloA(tituloId, 'aberto', '2026-12-16T12:00:00Z');
        await levarTituloA(tituloId, 'liquidado', '2026-12-16T12:00:00Z');
      }
      const base = { ...empresa, tituloId };
      await comoApp(daEmpresa(empresa), async (c) => {
        const anexo = await anexoDe(base, {}, c);
        await notaDe(base, {}, c);
        expect(await desvincular(anexo, empresa.usuarioId, c)).toBe(1);
      });
    }
  });
});

describe('RLS e GRANTs (zflow_app)', () => {
  const TABELAS = ['titulo_anexos', 'notas_fiscais'] as const;

  async function completa(): Promise<ComTitulo & { anexoId: string; notaId: string }> {
    const base = await empresaComTitulo();
    return { ...base, anexoId: await anexoDe(base), notaId: await notaDe(base) };
  }

  it('Núcleo: a empresa A não lê, não grava nem altera anexo ou nota de B', async () => {
    const a = await completa();
    const b = await completa();
    const comoA = daEmpresa(a);
    for (const tabela of TABELAS) {
      expect(await contarComo(comoA, tabela, a.organizacaoId)).toBe(1);
      expect(await contarComo(comoA, tabela, b.organizacaoId)).toBe(0);
    }
    const arquivoDeB = await inserirArquivo(b.organizacaoId);
    await expect(
      comoApp(comoA, async (c) => anexoDe(b, { arquivoId: arquivoDeB, vinculadoPor: a.usuarioId }, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    const outroTituloDeB = { ...b, tituloId: await inserirTituloDa(b) };
    await expect(
      comoApp(comoA, async (c) => notaDe(outroTituloDeB, { registradaPor: a.usuarioId }, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    const alterados = await comoApp(comoA, async (c) => desvincular(b.anexoId, a.usuarioId, c));
    expect(alterados).toBe(0);
    const notas = await comoApp(comoA, async (c) =>
      c.query(`update notas_fiscais set numero = 'X', registrada_por = $2 where id = $1`, [
        b.notaId,
        a.usuarioId,
      ]),
    );
    expect(notas.rowCount).toBe(0);
  });

  it('a própria empresa vincula, desvincula, registra e corrige a nota', async () => {
    const base = await empresaComTitulo();
    await comoApp(daEmpresa(base), async (c) => {
      const anexo = await anexoDe(base, {}, c);
      const nota = await notaDe(base, {}, c);
      expect(await desvincular(anexo, base.usuarioId, c)).toBe(1);
      const r = await c.query(
        `update notas_fiscais
            set numero = '2', emitida_em = '2026-12-11', codigo_verificacao = 'Z9', link = 'https://x.gov.br',
                registrada_por = $2, versao = versao + 1, updated_at = now()
          where id = $1`,
        [nota, base.usuarioId],
      );
      expect(r.rowCount).toBe(1);
    });
  });

  it('vinculado_por, desvinculado_por e registrada_por = usuário do contexto; outro só pelo sistema', async () => {
    const base = await completa();
    const outroUsuario = await criarUsuario();
    const comoEmpresa = daEmpresa(base);
    await expect(
      comoApp(comoEmpresa, async (c) => anexoDe(base, { vinculadoPor: outroUsuario }, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp({ organizacaoId: base.organizacaoId }, async (c) => anexoDe(base, {}, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp(comoEmpresa, async (c) => desvincular(base.anexoId, outroUsuario, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp(comoEmpresa, async (c) =>
        c.query(`update notas_fiscais set registrada_por = $2 where id = $1`, [base.notaId, outroUsuario]),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    const semNota = { ...base, tituloId: await inserirTituloDa(base) };
    await expect(
      comoApp(comoEmpresa, async (c) => notaDe(semNota, { registradaPor: outroUsuario }, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);

    await comoApp({ sistema: true }, async (c) => {
      await anexoDe(base, { vinculadoPor: outroUsuario }, c);
      await notaDe(semNota, { registradaPor: outroUsuario }, c);
      expect(await desvincular(base.anexoId, outroUsuario, c)).toBe(1);
    });
  });

  it('DELETE é recusado pelo GRANT (42501), inclusive para o sistema', async () => {
    const base = await completa();
    for (const contexto of [daEmpresa(base), { sistema: true }]) {
      for (const [tabela, id] of [
        ['titulo_anexos', base.anexoId],
        ['notas_fiscais', base.notaId],
      ] as const) {
        await expect(
          comoApp(contexto, async (c) => c.query(`delete from ${tabela} where id = $1`, [id])),
        ).rejects.toMatchObject(SEM_PERMISSAO);
      }
    }
  });

  it('UPDATE fora das colunas permitidas é recusado pelo GRANT (42501)', async () => {
    const base = await completa();
    const outroArquivo = await inserirArquivo(base.organizacaoId);
    const outroTitulo = await inserirTituloDa(base);
    const proibidas: readonly (readonly ['titulo_anexos' | 'notas_fiscais', string, unknown])[] = [
      ['titulo_anexos', 'tipo', 'boleto'],
      ['titulo_anexos', 'arquivo_id', outroArquivo],
      ['titulo_anexos', 'titulo_id', outroTitulo],
      ['titulo_anexos', 'vinculado_por', base.usuarioId],
      ['titulo_anexos', 'organizacao_id', base.organizacaoId],
      ['titulo_anexos', 'created_at', '2020-01-01'],
      ['titulo_anexos', 'id', randomUUID()],
      ['notas_fiscais', 'titulo_id', outroTitulo],
      ['notas_fiscais', 'organizacao_id', base.organizacaoId],
      ['notas_fiscais', 'created_at', '2020-01-01'],
      ['notas_fiscais', 'id', randomUUID()],
    ];
    const ids = { titulo_anexos: base.anexoId, notas_fiscais: base.notaId } as const;
    for (const [tabela, coluna, valor] of proibidas) {
      await expect(
        comoApp(daEmpresa(base), async (c) =>
          c.query(`update ${tabela} set ${coluna} = $2 where id = $1`, [ids[tabela], valor]),
        ),
      ).rejects.toMatchObject(SEM_PERMISSAO);
    }
  });

  it('sem empresa no contexto devolve 0 linhas e recusa INSERT', async () => {
    const base = await completa();
    for (const tabela of TABELAS) {
      expect(await contarComo({ usuarioId: base.usuarioId }, tabela, base.organizacaoId)).toBe(0);
    }
    await expect(
      comoApp({ usuarioId: base.usuarioId }, async (c) => anexoDe(base, {}, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it.each<ContextoApp>([{ somenteLeitura: true }, { sistema: true, somenteLeitura: true }])(
    'somente leitura (%o, com a empresa) lê, mas não grava nem altera',
    async (extra) => {
      const base = await completa();
      const leitura = daEmpresa(base, extra);
      for (const tabela of TABELAS) {
        expect(await contarComo(leitura, tabela, base.organizacaoId)).toBe(1);
      }
      await expect(comoApp(leitura, async (c) => anexoDe(base, {}, c))).rejects.toMatchObject(SEM_PERMISSAO);
      const semNota = { ...base, tituloId: await inserirTituloDa(base) };
      await expect(comoApp(leitura, async (c) => notaDe(semNota, {}, c))).rejects.toMatchObject(
        SEM_PERMISSAO,
      );
      await expect(
        comoApp(leitura, async (c) => desvincular(base.anexoId, base.usuarioId, c)),
      ).rejects.toMatchObject(SEM_PERMISSAO);
      await expect(
        comoApp(leitura, async (c) =>
          c.query(`update notas_fiscais set numero = 'X', registrada_por = $2 where id = $1`, [
            base.notaId,
            base.usuarioId,
          ]),
        ),
      ).rejects.toMatchObject(SEM_PERMISSAO);
    },
  );

  it('admin (suporte) lê as duas tabelas, mas não grava nem altera', async () => {
    const base = await completa();
    const admin = { admin: true, usuarioId: base.usuarioId };
    for (const tabela of TABELAS) {
      expect(await contarComo(admin, tabela, base.organizacaoId)).toBe(1);
    }
    await expect(comoApp(admin, async (c) => anexoDe(base, {}, c))).rejects.toMatchObject(SEM_PERMISSAO);
    const semNota = { ...base, tituloId: await inserirTituloDa(base) };
    await expect(comoApp(admin, async (c) => notaDe(semNota, {}, c))).rejects.toMatchObject(SEM_PERMISSAO);
    expect(await comoApp(admin, async (c) => desvincular(base.anexoId, base.usuarioId, c))).toBe(0);
    const notas = await comoApp(admin, async (c) =>
      c.query(`update notas_fiscais set numero = 'X' where id = $1`, [base.notaId]),
    );
    expect(notas.rowCount).toBe(0);
  });

  it('sistema lê, grava e altera em qualquer empresa', async () => {
    const base = await completa();
    const sistema = { sistema: true };
    const semNota = { ...base, tituloId: await inserirTituloDa(base) };
    await comoApp(sistema, async (c) => {
      await anexoDe(base, {}, c);
      await notaDe(semNota, {}, c);
    });
    for (const tabela of TABELAS) {
      expect(await contarComo(sistema, tabela, base.organizacaoId)).toBe(2);
    }
  });
});

describe('titulos_anexos: catálogo', () => {
  it('as funções são SECURITY DEFINER e zflow_app não as executa direto', async () => {
    const { rows } = await dono.query<{ nome: string; definer: boolean; app: boolean }>(
      `select proname as nome, prosecdef as definer,
              has_function_privilege('zflow_app', oid, 'EXECUTE') as app
         from pg_proc
        where proname in ('titulo_esta_cancelado', 'titulo_anexos_proteger', 'notas_fiscais_proteger')
        order by proname`,
    );
    expect(rows).toEqual([
      { nome: 'notas_fiscais_proteger', definer: true, app: false },
      { nome: 'titulo_anexos_proteger', definer: true, app: false },
      { nome: 'titulo_esta_cancelado', definer: true, app: false },
    ]);
  });
});
