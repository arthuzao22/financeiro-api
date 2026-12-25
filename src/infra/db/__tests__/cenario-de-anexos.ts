// Cenário dos testes de banco de titulo_anexos (S4.8; comprovante da baixa, S6.4f1): empresa com um título,
// arquivo confirmado, anexo e desvínculo.
import { randomUUID } from 'node:crypto';
import { type ContextoApp, dono, type Executor } from './cenario-de-cadastros.js';
import { criarEmpresaDeTitulos, type EmpresaDeTitulos, inserirTituloDa } from './cenario-de-titulos.js';

export interface ComTitulo extends EmpresaDeTitulos {
  readonly tituloId: string;
}

export async function empresaComTitulo(): Promise<ComTitulo> {
  const empresa = await criarEmpresaDeTitulos();
  return { ...empresa, tituloId: await inserirTituloDa(empresa) };
}

export const daEmpresa = (empresa: EmpresaDeTitulos, extra: ContextoApp = {}): ContextoApp => ({
  organizacaoId: empresa.organizacaoId,
  usuarioId: empresa.usuarioId,
  ...extra,
});

/** Arquivo confirmado da empresa (gravado pelo dono; a categoria é conferida no service). */
export async function inserirArquivo(organizacaoId: string, categoria = 'anexo_titulo'): Promise<string> {
  const id = randomUUID();
  await dono.query(
    `insert into arquivos (id, organizacao_id, chave_storage, mime, tamanho_bytes, categoria, confirmado_em)
     values ($1, $2, $3, 'application/pdf', 1024, $4, now())`,
    [id, organizacaoId, `org/${organizacaoId}/${id}`, categoria],
  );
  return id;
}

export interface NovoAnexo {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly arquivoId: string;
  readonly vinculadoPor: string;
  readonly tipo?: string;
  readonly movimentacaoId?: string | null;
  /** Colunas que a aplicação não envia (datas e desvínculo), pelo nome no banco. */
  readonly outras?: Readonly<Record<string, string>>;
}

/** Só as colunas que zflow_app grava; as outras, só quando o teste as envia. */
export async function inserirAnexo(dados: NovoAnexo, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  const { organizacaoId, tituloId, arquivoId, vinculadoPor, tipo = 'nf', movimentacaoId = null } = dados;
  const linha = {
    id,
    organizacao_id: organizacaoId,
    titulo_id: tituloId,
    arquivo_id: arquivoId,
    tipo,
    vinculado_por: vinculadoPor,
    movimentacao_id: movimentacaoId,
    ...dados.outras,
  };
  const colunas = Object.keys(linha);
  await executor.query(
    `insert into titulo_anexos (${colunas.join(', ')})
     values (${colunas.map((_, i) => `$${String(i + 1)}`).join(', ')})`,
    Object.values(linha),
  );
  return id;
}

/** Anexo novo da empresa no título do cenário (arquivo próprio, se não vier um). */
export async function anexoDe(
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

export async function desvincular(id: string, usuarioId: string, executor: Executor = dono): Promise<number> {
  const r = await executor.query(
    `update titulo_anexos set desvinculado_em = now(), desvinculado_por = $2, updated_at = now()
      where id = $1`,
    [id, usuarioId],
  );
  return r.rowCount ?? 0;
}
