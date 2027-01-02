import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel, PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroPermissao } from '../../../shared/errors/index.js';
import type {
  VinculoDaEmpresa,
  VinculosDaEmpresaRepository,
} from '../repositories/vinculos-da-empresa.repository.js';

const PAPEL_ADMINISTRADOR: Papel = 'admin_empresa';

/** Quem tem vínculo com a empresa e se a permissão perguntada vale para ele agora. */
export interface PessoaDaEmpresa {
  readonly usuarioId: string;
  /** null no convidado (o RLS o esconde da empresa). */
  readonly nome: string | null;
  readonly papel: Papel;
  readonly pode: boolean;
}

/** A empresa e os módulos com que se calculam as permissões: quem não tem `Ator` (o worker) dá os próprios. */
export interface EscopoDasPermissoes {
  readonly organizacaoId: string;
  readonly modulos: ModulosAtivos;
}

/** Quem tem vínculo com a empresa, para perguntar várias permissões sobre a mesma leitura. */
export interface PessoaNaEmpresa {
  readonly usuarioId: string;
  readonly papel: Papel;
  readonly administrador: boolean;
  /** Vínculo e conta ativos e a permissão. */
  readonly pode: (permissao: PermissaoDaEmpresa) => boolean;
  /** Como `pode`, contando também quem está com o vínculo suspenso. */
  readonly poderiaSeReativado: (permissao: PermissaoDaEmpresa) => boolean;
}

function ehAdministrador({ papel }: VinculoDaEmpresa): boolean {
  return papel === PAPEL_ADMINISTRADOR;
}

/** A permissão que o próprio `Ator` da pessoa teria, sem olhar se o vínculo está ativo. */
function permissoesDe(
  vinculo: VinculoDaEmpresa,
  { organizacaoId, modulos }: EscopoDasPermissoes,
): (permissao: PermissaoDaEmpresa) => boolean {
  const daPessoa = Ator.doVinculo({ ...vinculo, organizacaoId }, modulos);
  return (permissao) => daPessoa.pode(permissao);
}

/** `pode` = vínculo e usuário ativos e a permissão que o próprio `Ator` da pessoa teria na empresa de `ator`. */
export function pessoaDaEmpresa(
  vinculo: VinculoDaEmpresa,
  ator: Ator,
  permissao: PermissaoDaEmpresa,
): PessoaDaEmpresa {
  const { usuarioId, nome, papel, ativo } = vinculo;
  const modulos = ModulosAtivos.daAssinatura(ator.listarModulos());
  const tem = permissoesDe(vinculo, { organizacaoId: ator.organizacaoId, modulos });
  return { usuarioId, nome, papel, pode: ativo && tem(permissao) };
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

  /** Todos os vínculos, sem `Ator`: serve ao worker (S5.6c), em `comSistema`, com a empresa do evento. */
  async naEmpresa(tx: Tx, escopo: EscopoDasPermissoes): Promise<PessoaNaEmpresa[]> {
    const vinculos = await this.vinculos.listar(tx, escopo.organizacaoId);
    return vinculos.map((vinculo) => {
      const { usuarioId, papel, ativo, suspenso } = vinculo;
      const tem = permissoesDe(vinculo, escopo);
      return {
        usuarioId,
        papel,
        administrador: ehAdministrador(vinculo),
        pode: (permissao) => ativo && tem(permissao),
        poderiaSeReativado: (permissao) => (ativo || suspenso) && tem(permissao),
      };
    });
  }

  /**
   * Os administradores pelo papel, com conta ativa e vínculo ativo ou suspenso. Sem `Ator`: serve ao worker
   * (S5.6b), em `comSistema`, com a empresa do evento. O suspenso entra porque suspendê-lo por um instante
   * esconderia dele a mudança; ele só lê se voltar.
   */
  async administradoresComSuspensos(tx: Tx, organizacaoId: string): Promise<string[]> {
    const vinculos = await this.vinculos.listar(tx, organizacaoId);
    return vinculos.filter((v) => ehAdministrador(v) && (v.ativo || v.suspenso)).map((v) => v.usuarioId);
  }

  /** A empresa estava `ativa` na leitura: sem trava, para decidir cedo. Confira com `empresaAtiva` no fim. */
  async empresaAtivaSemTrava(tx: Tx, organizacaoId: string): Promise<boolean> {
    return this.vinculos.empresaAtivaSemTrava(tx, organizacaoId);
  }

  /**
   * A empresa está `ativa` agora, e segue assim até o fim da transação; serve ao worker (S8.4). É a última trava
   * de quem chama: quem tira o módulo `aprovacoes` trava o módulo e depois a empresa, e a ordem inversa dá
   * impasse.
   */
  async empresaAtiva(tx: Tx, organizacaoId: string): Promise<boolean> {
    return this.vinculos.empresaAtiva(tx, organizacaoId);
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

  /**
   * Como `travarProprio`, para várias permissões numa trava só e conferindo também se a empresa segue ativa
   * (S6.4b: quem paga). Falta alguma, o vínculo ou a empresa → 403 `sem_permissao`.
   */
  async exigirDoProprio(tx: Tx, ator: Ator, permissoes: readonly PermissaoDaEmpresa[]): Promise<void> {
    const { organizacaoId, usuarioId } = ator;
    if (usuarioId === null) throw new ErroPermissao('sem_permissao');
    await this.vinculos.travar(tx, { organizacaoId, usuarioId });
    const vinculo = await this.vinculos.obter(tx, { organizacaoId, usuarioId });
    if (vinculo === null || !(await this.vinculos.empresaAtiva(tx, organizacaoId))) {
      throw new ErroPermissao('sem_permissao');
    }
    const falta = permissoes.find((permissao) => !pessoaDaEmpresa(vinculo, ator, permissao).pode);
    if (falta !== undefined) throw new ErroPermissao('sem_permissao', { permissao: falta });
  }
}
