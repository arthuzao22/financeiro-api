import { z } from 'zod';
import { TIPOS_DE_ANEXO, type TipoDeAnexo } from '../../../domain/titulos/anexos-do-titulo.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ChaveDoTitulo } from './titulos.repository.js';

/** Um anexo novo (D58 b): `vinculado_por` = usuário do contexto (RLS). */
export interface NovoAnexo {
  readonly id: string;
  readonly chave: ChaveDoTitulo;
  readonly arquivoId: string;
  readonly tipo: TipoDeAnexo;
  readonly vinculadoPor: string;
}

/** O anexo ativo travado para desvincular. */
export interface AnexoAtivo {
  readonly id: string;
  readonly arquivoId: string;
  readonly tipo: TipoDeAnexo;
}

export interface Desvinculo {
  readonly chave: ChaveDoTitulo;
  readonly anexoId: string;
  readonly desvinculadoPor: string;
}

const LinhaDoAnexoAtivo = z.object({ id: z.uuid(), arquivo_id: z.uuid(), tipo: z.enum(TIPOS_DE_ANEXO) });
const LinhaDoId = z.object({ id: z.uuid() });
const LinhaDaContagem = z.object({ total: z.number().int() });

/**
 * `titulo_anexos` (S4.8, D58 b): sempre com o título já travado pelo service. Nada é apagado (RN-05):
 * desvincular preenche `desvinculado_em`/`desvinculado_por` uma vez só; o mesmo arquivo pode voltar
 * depois de desvinculado (o único parcial `titulo_anexos_ativo_uk` só olha os ativos).
 */
export class AnexosRepository {
  /** O anexo ativo do mesmo arquivo neste título (409 `anexo_ja_vinculado`), ou `null`. */
  async ativoDoArquivo(tx: Tx, chave: ChaveDoTitulo, arquivoId: string): Promise<string | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id FROM titulo_anexos
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND titulo_id = ${chave.id}::uuid
         AND arquivo_id = ${arquivoId}::uuid AND desvinculado_em IS NULL`;
    return z.array(LinhaDoId).parse(linhas)[0]?.id ?? null;
  }

  /** Anexos ativos do título (teto da D58 i). */
  async contarAtivos(tx: Tx, chave: ChaveDoTitulo): Promise<number> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT count(*)::int AS total FROM titulo_anexos
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND titulo_id = ${chave.id}::uuid
         AND desvinculado_em IS NULL`;
    return z.array(LinhaDaContagem).parse(linhas)[0]?.total ?? 0;
  }

  async inserir(tx: Tx, novo: NovoAnexo): Promise<void> {
    const { chave } = novo;
    await tx.$executeRaw`
      INSERT INTO titulo_anexos (id, organizacao_id, titulo_id, arquivo_id, tipo, vinculado_por)
      VALUES (${novo.id}::uuid, ${chave.organizacaoId}::uuid, ${chave.id}::uuid, ${novo.arquivoId}::uuid,
              ${novo.tipo}, ${novo.vinculadoPor}::uuid)`;
  }

  /** O anexo ativo deste título, `FOR UPDATE`; `null` se não existe, é de outro título ou já saiu. */
  async travarAtivo(tx: Tx, chave: ChaveDoTitulo, anexoId: string): Promise<AnexoAtivo | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, arquivo_id, tipo FROM titulo_anexos
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND titulo_id = ${chave.id}::uuid
         AND id = ${anexoId}::uuid AND desvinculado_em IS NULL
         FOR UPDATE`;
    const [linha] = z.array(LinhaDoAnexoAtivo).parse(linhas);
    return linha === undefined ? null : { id: linha.id, arquivoId: linha.arquivo_id, tipo: linha.tipo };
  }

  /** `false` se outro pedido desvinculou antes (o `WHERE` evita o 42501 do gatilho). */
  async desvincular(tx: Tx, desvinculo: Desvinculo): Promise<boolean> {
    const { chave } = desvinculo;
    const alteradas = await tx.$executeRaw`
      UPDATE titulo_anexos
         SET desvinculado_em = now(), desvinculado_por = ${desvinculo.desvinculadoPor}::uuid,
             updated_at = now()
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND titulo_id = ${chave.id}::uuid
         AND id = ${desvinculo.anexoId}::uuid AND desvinculado_em IS NULL`;
    return alteradas === 1;
  }
}
