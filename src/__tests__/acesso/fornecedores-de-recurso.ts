import {
  auditoriasDoVinculo,
  criarMembro,
  linhaDoVinculo,
  type StatusDoVinculo,
} from '../../modules/equipe/__tests__/cenario-de-equipe.js';
import type { RotaDoContrato } from './matriz-de-acesso.js';

/**
 * S1.9 · "fornecedores de recurso de B" para a suíte de 404 entre empresas. Toda rota do contrato
 * com `{param}` no caminho precisa de um: ele cria, na empresa dada (a B), o recurso cujo id vai na
 * URL, devolve um retrato para provar que nada mudou e o corpo válido da chamada (para o 404 vir
 * da busca pelo tenant, não da validação). Rota nova com `:id` sem fornecedor faz a suíte falhar.
 */

export interface RecursoDeOutraEmpresa {
  /** Valor de cada `{param}` do caminho. */
  readonly parametros: Readonly<Record<string, string>>;
  /** Estado do recurso (linha e auditoria) para comparar antes e depois. */
  retrato(): Promise<unknown>;
}

export interface FornecedorDeRecurso {
  /** Casa com `MÉTODO /caminho` do contrato (ex.: `POST /equipe/{id}/suspender`). */
  readonly padrao: RegExp;
  /** Corpo válido da escrita (a ação daria certo se o recurso fosse da empresa do ator). */
  readonly corpo?: object;
  criar(organizacaoId: string): Promise<RecursoDeOutraEmpresa>;
}

/** Vínculo de equipe (`/equipe/{id}`) no estado em que a ação seria válida. */
function vinculoDeEquipe(status: StatusDoVinculo): FornecedorDeRecurso['criar'] {
  return async (organizacaoId) => {
    const membro = await criarMembro(organizacaoId, { papel: 'operador', status });
    return {
      parametros: { id: membro.vinculoId },
      retrato: async () => ({
        vinculo: await linhaDoVinculo(membro.vinculoId),
        auditoria: await auditoriasDoVinculo(membro.vinculoId),
      }),
    };
  };
}

export const FORNECEDORES: readonly FornecedorDeRecurso[] = [
  {
    padrao: /^PATCH \/equipe\/\{id\}$/,
    corpo: { versao: 1, papel: 'leitura' },
    criar: vinculoDeEquipe('ativo'),
  },
  {
    padrao: /^POST \/equipe\/\{id\}\/suspender$/,
    corpo: { versao: 1 },
    criar: vinculoDeEquipe('ativo'),
  },
  {
    padrao: /^POST \/equipe\/\{id\}\/reativar$/,
    corpo: { versao: 1 },
    criar: vinculoDeEquipe('suspenso'),
  },
];

/** O fornecedor da rota; sem ele, erro dizendo o que cadastrar. */
export function fornecedorPara(rota: RotaDoContrato): FornecedorDeRecurso {
  const achado = FORNECEDORES.find((fornecedor) => fornecedor.padrao.test(rota.nome));
  if (achado === undefined) {
    throw new Error(
      `${rota.nome} (${rota.operacao}) tem parâmetro de caminho e nenhum fornecedor de recurso de outra ` +
        'empresa: cadastre um em src/__tests__/acesso/fornecedores-de-recurso.ts (FORNECEDORES)',
    );
  }
  return achado;
}
