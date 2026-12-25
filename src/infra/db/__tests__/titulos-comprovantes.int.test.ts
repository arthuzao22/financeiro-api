// S6.4f1 · migration 08e titulos_comprovantes (docs/04 P13; D74 i, D78; RN-05): o comprovante só se liga à
// movimentação que pagou o mesmo título, a ligação não muda depois do INSERT, e as datas são do banco.
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import {
  anexoDe,
  type ComTitulo,
  daEmpresa,
  desvincular,
  empresaComTitulo,
  inserirArquivo,
  type NovoAnexo,
} from './cenario-de-anexos.js';
import { comoApp, dono, encerrarPools } from './cenario-de-cadastros.js';
import {
  classificado,
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  estornoDe,
  lancar,
  lancarUm,
  type NovoLancamento,
  transferencia,
} from './cenario-do-livro.js';
import { completoDa } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const NAO_PAGOU = { code: '23514', message: 'titulo_anexos: a movimentação não pagou este título' };
const SO_O_DESVINCULO = { code: '42501', message: 'titulo_anexos: só o desvínculo muda' };
const SEM_GRANT = { code: '42501', message: 'permission denied for table titulo_anexos' };
const DE_OUTRA_EMPRESA = { code: '23503', constraint: 'titulo_anexos_movimentacao_fk' };

interface Cena extends EmpresaDoLivro, ComTitulo {
  readonly parcelas: readonly string[];
  readonly baixa: NovoLancamento & { readonly id: string };
}

const pagamento = (...parcelas: string[]): NovoLancamento => ({
  tipo: 'pagamento',
  valor: `${String(parcelas.length * 10)}.00`,
  alocacoes: parcelas.map((parcelaId) => ({ parcelaId, principal: '10.00' })),
});

/** Título a pagar com duas parcelas de R$ 50,00 e uma baixa de R$ 10,00 na segunda. */
async function comBaixa(): Promise<Cena> {
  const empresa = await criarEmpresaDoLivro();
  const { id: tituloId, parcelas } = await completoDa(empresa, {
    parcelas: [
      { numero: 1, valor: '50.00' },
      { numero: 2, valor: '50.00' },
    ],
  });
  const lancamento = pagamento(parcelas[1] ?? '');
  const id = await lancarUm(empresa, lancamento);
  return { ...empresa, tituloId, parcelas, baixa: { ...lancamento, id } };
}

/** O comprovante gravado como a aplicação grava. */
async function comprovar(
  c: ComTitulo,
  movimentacaoId: string,
  dados: Partial<NovoAnexo> = {},
): Promise<string> {
  const anexo = { tipo: 'comprovante', movimentacaoId, ...dados };
  return comoApp(daEmpresa(c), async (x) => anexoDe(c, anexo, x));
}

/** A recusa vale para a aplicação e para o dono do schema. */
async function recusado(c: ComTitulo, movimentacaoId: string, recusa: object): Promise<void> {
  await expect(comprovar(c, movimentacaoId)).rejects.toMatchObject(recusa);
  await expect(anexoDe(c, { tipo: 'comprovante', movimentacaoId })).rejects.toMatchObject(recusa);
}

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

/** O que a recusa conta a quem tentou, com os UUIDs mascarados. */
async function textoDaRecusa(tentativa: Promise<unknown>): Promise<object> {
  const erro: unknown = await tentativa.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(erro instanceof pg.DatabaseError)) throw new Error('esperava a recusa do banco');
  const mascarar = (texto = ''): string => texto.replace(UUID, '<uuid>');
  return { message: mascarar(erro.message), detail: mascarar(erro.detail) };
}

async function ligacaoDe(id: string): Promise<string | null | undefined> {
  const { rows } = await dono.query<{ ligacao: string | null }>(
    `select movimentacao_id as ligacao from titulo_anexos where id = $1`,
    [id],
  );
  return rows[0]?.ligacao;
}

describe('a movimentação tem de ter pago o título', () => {
  it('a baixa do título aceita mais de um comprovante', async () => {
    const c = await comBaixa();
    const anexos = [await comprovar(c, c.baixa.id), await comprovar(c, c.baixa.id)];
    for (const anexo of anexos) expect(await ligacaoDe(anexo)).toBe(c.baixa.id);
  });

  it('título a receber aceita o comprovante do recebimento', async () => {
    const c = await comBaixa();
    const { id: tituloId, parcelas } = await completoDa(c, { tipo: 'receber' });
    const recebimento = { ...pagamento(parcelas[0] ?? ''), tipo: 'recebimento', sentido: 'entrada' };
    const id = await lancarUm(c, recebimento);
    expect(await ligacaoDe(await comprovar({ ...c, tituloId }, id))).toBe(id);
  });

  it('uma baixa que pagou dois títulos serve aos dois', async () => {
    const c = await comBaixa();
    const outro = await completoDa(c);
    const id = await lancarUm(c, pagamento(c.parcelas[0] ?? '', outro.parcelas[0] ?? ''));
    await expect(comprovar(c, id)).resolves.toBeTypeOf('string');
    await expect(comprovar({ ...c, tituloId: outro.id }, id)).resolves.toBeTypeOf('string');
  });

  it('baixa de outro título da mesma empresa → recusada', async () => {
    const c = await comBaixa();
    const outro = await completoDa(c);
    await recusado({ ...c, tituloId: outro.id }, c.baixa.id, NAO_PAGOU);
    await recusado(c, await lancarUm(c, pagamento(outro.parcelas[0] ?? '')), NAO_PAGOU);
  });

  it('baixa de outra empresa → recusada pela FK, igual à que não existe', async () => {
    const [a, b] = [await comBaixa(), await comBaixa()];
    await recusado(a, b.baixa.id, DE_OUTRA_EMPRESA);
    await recusado(a, a.tituloId, DE_OUTRA_EMPRESA);
    const deOutra = await textoDaRecusa(comprovar(a, b.baixa.id));
    expect(deOutra).toEqual({
      message:
        'insert or update on table "titulo_anexos" violates foreign key constraint "titulo_anexos_movimentacao_fk"',
      detail: 'Key is not present in table "movimentacoes".',
    });
    expect(await textoDaRecusa(comprovar(a, a.tituloId))).toEqual(deOutra);
  });

  it('a empresa A não anexa no título de B, nem com a baixa de B', async () => {
    const [a, b] = [await comBaixa(), await comBaixa()];
    const anexo = { tipo: 'comprovante', movimentacaoId: b.baixa.id, vinculadoPor: a.usuarioId };
    await expect(comoApp(daEmpresa(a), async (x) => anexoDe(b, anexo, x))).rejects.toMatchObject({
      code: '42501',
      message: 'new row violates row-level security policy for table "titulo_anexos"',
    });
  });

  it('D78 b: a baixa estornada ainda aceita; o estorno, não', async () => {
    const c = await comBaixa();
    const estorno = await lancarUm(c, estornoDe(c.baixa));
    await expect(comprovar(c, c.baixa.id)).resolves.toBeTypeOf('string');
    await recusado(c, estorno, NAO_PAGOU);
  });

  it('a parcela paga, estornada e depois cancelada ainda conta', async () => {
    const c = await comBaixa();
    await lancar(c, estornoDe(c.baixa));
    const [fica, sai] = c.parcelas;
    const { organizacaoId, usuarioId } = c;
    await comoApp({ organizacaoId, usuarioId }, async (x) => {
      await x.query(`update parcelas set status = 'cancelada', versao = versao + 1 where id = $1`, [sai]);
      await x.query(`update parcelas set valor = 100.00, versao = versao + 1 where id = $1`, [fica]);
    });
    await expect(comprovar(c, c.baixa.id)).resolves.toBeTypeOf('string');
  });

  it('transferência, tarifa, rendimento e ajuste → recusados', async () => {
    const c = await comBaixa();
    const semAlocacao = await lancar(
      c,
      ...transferencia(c),
      classificado({}),
      classificado({ tipo: 'rendimento', sentido: 'entrada' }),
      classificado({ tipo: 'ajuste_saldo' }),
    );
    expect(semAlocacao).toHaveLength(5);
    for (const id of semAlocacao) await recusado(c, id, NAO_PAGOU);
  });
});

describe('titulo_anexos_comprovante_ck', () => {
  it.each(['nf', 'boleto', 'outro'])('%s ligado à baixa → recusado; sem ligação, aceito', async (tipo) => {
    const c = await comBaixa();
    await expect(comprovar(c, c.baixa.id, { tipo })).rejects.toMatchObject({
      code: '23514',
      constraint: 'titulo_anexos_comprovante_ck',
    });
    await expect(comoApp(daEmpresa(c), async (x) => anexoDe(c, { tipo }, x))).resolves.toBeTypeOf('string');
  });
});

describe('a ligação não muda', () => {
  it('ligar depois, trocar ou soltar → recusado para a aplicação, o sistema e o dono', async () => {
    const c = await comBaixa();
    const outraBaixa = await lancarUm(c, pagamento(c.parcelas[0] ?? ''));
    const ligado = await comprovar(c, c.baixa.id);
    const solto = await comoApp(daEmpresa(c), async (x) => anexoDe(c, { tipo: 'comprovante' }, x));
    const mudancas = [
      [ligado, outraBaixa],
      [ligado, null],
      [solto, c.baixa.id],
    ];
    const mudar = `update titulo_anexos set movimentacao_id = $2 where id = $1`;
    for (const mudanca of mudancas) {
      for (const contexto of [daEmpresa(c), { sistema: true }]) {
        await expect(comoApp(contexto, async (x) => x.query(mudar, mudanca))).rejects.toMatchObject(
          SEM_GRANT,
        );
      }
      await expect(dono.query(mudar, mudanca)).rejects.toMatchObject(SO_O_DESVINCULO);
    }
    expect(await ligacaoDe(ligado)).toBe(c.baixa.id);
    expect(await ligacaoDe(solto)).toBeNull();
  });

  it('desvincular mantém a ligação antiga, e o arquivo pode voltar na mesma baixa', async () => {
    const c = await comBaixa();
    const arquivoId = await inserirArquivo(c.organizacaoId);
    const anexo = await comprovar(c, c.baixa.id, { arquivoId });
    // D78 f: o mesmo arquivo não serve a duas baixas do título.
    const outraBaixa = await lancarUm(c, pagamento(c.parcelas[0] ?? ''));
    await expect(comprovar(c, outraBaixa, { arquivoId })).rejects.toMatchObject({
      code: '23505',
      constraint: 'titulo_anexos_ativo_uk',
    });
    expect(await comoApp(daEmpresa(c), async (x) => desvincular(anexo, c.usuarioId, x))).toBe(1);
    expect(await ligacaoDe(anexo)).toBe(c.baixa.id);
    await expect(comprovar(c, c.baixa.id, { arquivoId })).resolves.toBeTypeOf('string');
  });
});

describe('datas do banco', () => {
  const FALSAS = ['2000-01-01T00:00:00Z', '2999-01-01T00:00:00Z', 'infinity'];

  it('zflow_app envia todas as colunas no INSERT, menos as datas e o desvínculo', async () => {
    const { rows } = await dono.query(
      `select column_name as coluna from information_schema.columns
        where table_schema = 'public' and table_name = 'titulo_anexos'
          and not has_column_privilege('zflow_app', 'public.titulo_anexos', column_name, 'INSERT')
        order by 1`,
    );
    expect(rows).toEqual([
      { coluna: 'created_at' },
      { coluna: 'desvinculado_em' },
      { coluna: 'desvinculado_por' },
      { coluna: 'updated_at' },
    ]);
  });

  it.each(['created_at', 'updated_at'])('%s escolhida no INSERT → recusada', async (coluna) => {
    const base = await empresaComTitulo();
    const outras = { [coluna]: '2000-01-01T00:00:00Z' };
    for (const contexto of [daEmpresa(base), { sistema: true }]) {
      await expect(comoApp(contexto, async (x) => anexoDe(base, { outras }, x))).rejects.toMatchObject(
        SEM_GRANT,
      );
    }
  });

  it.each(FALSAS)('desvincular com a data %s grava a hora do banco', async (data) => {
    const base = await empresaComTitulo();
    const anexo = await anexoDe(base);
    const { rows } = await comoApp(daEmpresa(base), async (x) =>
      x.query(
        `update titulo_anexos set desvinculado_em = $2, desvinculado_por = $3, updated_at = $2 where id = $1
         returning desvinculado_em = now() as desvinculado, updated_at = now() as atualizado`,
        [anexo, data, base.usuarioId],
      ),
    );
    expect(rows).toEqual([{ desvinculado: true, atualizado: true }]);
  });

  it.each(FALSAS)('mudar só updated_at para %s grava a hora do banco', async (data) => {
    const base = await empresaComTitulo();
    const anexo = await anexoDe(base);
    const { rows } = await comoApp(daEmpresa(base), async (x) =>
      x.query(
        `update titulo_anexos set updated_at = $2 where id = $1
         returning updated_at = now() as atualizado, desvinculado_em`,
        [anexo, data],
      ),
    );
    expect(rows).toEqual([{ atualizado: true, desvinculado_em: null }]);
  });
});
