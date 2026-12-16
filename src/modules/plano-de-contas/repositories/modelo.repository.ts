import { z } from 'zod';
import {
  type CategoriaDoModelo,
  type EntradaDoModelo,
  SINAIS_DE_LINHA_DRE,
  TIPOS_DE_LINHA_DRE,
} from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import { FUNCOES_DE_CATEGORIA } from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import type { ModeloDoPlanoDeContas } from '../../../domain/plano-de-contas/modelo-do-plano-de-contas.js';
import { NATUREZAS } from '../../../domain/plano-de-contas/natureza.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';

/**
 * Chave da trava do modelo: `pg_advisory_xact_lock(hashtext(TRAVA_DO_MODELO), 0)`. A troca (S3.2)
 * pega a exclusiva; a cópia para a empresa (S3.3) pega a compartilhada com a MESMA chave.
 */
export const TRAVA_DO_MODELO = 'modelo_plano_de_contas';

const ModeloGravado = z.object({
  linhas: z.array(
    z.object({
      codigo: z.string(),
      nome: z.string(),
      ordem: z.number().int(),
      tipo: z.enum(TIPOS_DE_LINHA_DRE),
      sinal: z.enum(SINAIS_DE_LINHA_DRE).nullable(),
    }),
  ),
  categorias: z.array(
    z.object({
      codigo: z.string(),
      nome: z.string(),
      paiCodigo: z.string().nullable(),
      natureza: z.enum(NATUREZAS),
      analitica: z.boolean(),
      linhaDreCodigo: z.string().nullable(),
      funcao: z.enum(FUNCOES_DE_CATEGORIA).nullable(),
    }),
  ),
});
const Linhas = z.array(z.object({ modelo: ModeloGravado }));

function idDe(ids: ReadonlyMap<string, string>, codigo: string | null): string | null {
  return codigo === null ? null : (ids.get(codigo) ?? null);
}

/** O id gerado para a categoria; sem ele, o mapa e a ordem de gravação divergiram (erro interno). */
function idObrigatorio(ids: ReadonlyMap<string, string>, codigo: string): string {
  const id = ids.get(codigo);
  if (id === undefined) throw new Error(`Categoria ${codigo} sem id gerado para gravar o modelo`);
  return id;
}

function categoriaParaGravar(
  categoria: CategoriaDoModelo,
  ids: { readonly categorias: ReadonlyMap<string, string>; readonly linhas: ReadonlyMap<string, string> },
): {
  id: string;
  codigo: string;
  nome: string;
  paiId: string | null;
  natureza: string;
  linhaDreId: string | null;
  analitica: boolean;
  funcao: string | null;
} {
  return {
    id: idObrigatorio(ids.categorias, categoria.codigo),
    codigo: categoria.codigo,
    nome: categoria.nome,
    paiId: idDe(ids.categorias, categoria.paiCodigo),
    natureza: categoria.natureza,
    linhaDreId: idDe(ids.linhas, categoria.linhaDreCodigo),
    analitica: categoria.analitica,
    funcao: categoria.funcao,
  };
}

/**
 * `modelo_linhas_dre` e `modelo_categorias`, sempre em `comAdmin` (o RLS só deixa a plataforma e o
 * sistema lerem e gravarem). Sem UPDATE: trocar o modelo é apagar e inserir (GRANT sem UPDATE).
 */
export class ModeloRepository {
  /** Trava exclusiva do modelo até o fim da transação. */
  async travar(tx: Tx): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DO_MODELO}), 0)`;
  }

  /**
   * Linhas e categorias num único comando (um instantâneo só, sem misturar duas versões do modelo
   * em READ COMMITTED). Pai e linha da DRE pelo código.
   */
  async ler(tx: Tx): Promise<EntradaDoModelo> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT json_build_object(
        'linhas', COALESCE((
          SELECT json_agg(json_build_object('codigo', l.codigo, 'nome', l.nome, 'ordem', l.ordem,
                                            'tipo', l.tipo, 'sinal', l.sinal) ORDER BY l.ordem)
            FROM modelo_linhas_dre l), '[]'::json),
        'categorias', COALESCE((
          SELECT json_agg(json_build_object('codigo', c.codigo, 'nome', c.nome, 'paiCodigo', p.codigo,
                                            'natureza', c.natureza, 'analitica', c.analitica,
                                            'linhaDreCodigo', l.codigo, 'funcao', c.funcao)
                          ORDER BY c.codigo COLLATE "C")
            FROM modelo_categorias c
            LEFT JOIN modelo_categorias p ON p.id = c.pai_id
            LEFT JOIN modelo_linhas_dre l ON l.id = c.linha_dre_id), '[]'::json)
      ) AS modelo`;
    const [linha] = Linhas.parse(linhas);
    return linha?.modelo ?? { linhas: [], categorias: [] };
  }

  /**
   * Apaga o modelo e grava o novo (com a trava já tomada): categorias antes das linhas ao apagar;
   * linhas antes das categorias ao inserir, categorias com os pais antes das filhas. Ids novos.
   */
  async substituir(tx: Tx, modelo: ModeloDoPlanoDeContas): Promise<void> {
    await tx.modeloCategoria.deleteMany({});
    await tx.modeloLinhaDre.deleteMany({});
    const linhas = modelo.linhas().map((linha) => ({ id: novoUuidV7(), ...linha }));
    await tx.modeloLinhaDre.createMany({ data: linhas });
    const ordem = modelo.categoriasEmOrdemTopologica();
    const ids = {
      linhas: new Map(linhas.map((linha) => [linha.codigo, linha.id])),
      categorias: new Map(ordem.map((categoria) => [categoria.codigo, novoUuidV7()])),
    };
    await tx.modeloCategoria.createMany({ data: ordem.map((c) => categoriaParaGravar(c, ids)) });
  }
}
