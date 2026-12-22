import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel, PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { Tx } from '../../../infra/db/banco.js';
import type {
  VinculoDaEmpresa,
  VinculosDaEmpresaRepository,
} from '../repositories/vinculos-da-empresa.repository.js';

/** Quem tem vínculo com a empresa e se a permissão perguntada vale para ele agora. */
export interface PessoaDaEmpresa {
  readonly usuarioId: string;
  /** null no convidado (o RLS o esconde da empresa). */
  readonly nome: string | null;
  readonly papel: Papel;
  readonly pode: boolean;
}

/** `pode` = vínculo e usuário ativos e a permissão que o próprio `Ator` da pessoa teria na empresa de `ator`. */
export function pessoaDaEmpresa(
  vinculo: VinculoDaEmpresa,
  ator: Ator,
  permissao: PermissaoDaEmpresa,
): PessoaDaEmpresa {
  const { usuarioId, nome, papel, ativo } = vinculo;
  const modulos = ModulosAtivos.daAssinatura(ator.listarModulos());
  const daPessoa = Ator.doVinculo({ ...vinculo, organizacaoId: ator.organizacaoId }, modulos);
  return { usuarioId, nome, papel, pode: ativo && daPessoa.pode(permissao) };
}

/**
 * Os vínculos da empresa para os outros módulos (S5.3: aprovadores da regra), na transação de quem
 * chama.
 */
export class VinculosDaEmpresaService {
  constructor(private readonly vinculos: VinculosDaEmpresaRepository) {}

  /** Todos os vínculos, também o convidado e o suspenso (com `pode: false`). */
  async comPermissao(tx: Tx, ator: Ator, permissao: PermissaoDaEmpresa): Promise<PessoaDaEmpresa[]> {
    const vinculos = await this.vinculos.listar(tx, ator.organizacaoId);
    return vinculos.map((vinculo) => pessoaDaEmpresa(vinculo, ator, permissao));
  }

  /**
   * O próprio ator como está agora, com o vínculo travado até o fim da transação (S5.5b): ninguém o
   * suspende nem troca o papel no meio de uma decisão. `null` sem vínculo. É a última trava de quem chama.
   */
  async travarProprio(tx: Tx, ator: Ator, permissao: PermissaoDaEmpresa): Promise<PessoaDaEmpresa | null> {
    const { organizacaoId, usuarioId } = ator;
    if (usuarioId === null) return null;
    await this.vinculos.travar(tx, { organizacaoId, usuarioId });
    const vinculo = await this.vinculos.obter(tx, { organizacaoId, usuarioId });
    return vinculo === null ? null : pessoaDaEmpresa(vinculo, ator, permissao);
  }
}
