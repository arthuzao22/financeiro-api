import {
  PERMISSOES,
  PERMISSOES_POR_PAPEL,
  PERMISSOES_POR_PAPEL_DO_GRUPO,
  ehPermissaoDaEmpresa,
  ehPermissaoDoGrupo,
  type Papel,
  type PapelDoGrupo,
  type Permissao,
  type PermissaoDaEmpresa,
  type PermissaoDoGrupo,
} from './catalogo.js';
import { ModulosAtivos } from './modulos-ativos.js';
import type { Modulo } from './modulos.js';

/** Vínculo com o grupo econômico da empresa ativa (`grupo_usuarios`), quando o usuário tem. */
export interface DadosDoVinculoDeGrupo {
  readonly grupoId: string;
  readonly papel: PapelDoGrupo;
  readonly permissoesExtra?: readonly PermissaoDoGrupo[];
  readonly permissoesNegadas?: readonly PermissaoDoGrupo[];
}

/** Vínculo ativo do usuário com a empresa (`organizacao_usuarios`). */
export interface DadosAtor {
  readonly usuarioId: string;
  readonly organizacaoId: string;
  readonly papel: Papel;
  readonly permissoesExtra?: readonly PermissaoDaEmpresa[];
  readonly permissoesNegadas?: readonly PermissaoDaEmpresa[];
  readonly grupo?: DadosDoVinculoDeGrupo;
}

/**
 * Quem age numa transação de empresa (`banco.comTenant`): forma estrutural compatível com o
 * `AtorNoBanco` da infra, sem o domínio importar a infra.
 */
export interface AtorDoTenant {
  readonly usuarioId: string;
  readonly organizacaoId: string;
}

interface EstadoAtor {
  readonly usuarioId: string | null;
  readonly organizacaoId: string;
  readonly papel: Papel | 'sistema';
  readonly grupoId: string | null;
  /** Papel + extras − negadas dos vínculos, antes do filtro de módulos. */
  readonly doVinculo: Iterable<Permissao>;
  readonly modulos: ModulosAtivos;
}

interface Ajustes<P extends Permissao> {
  /** Escopo do vínculo: o que não passa aqui é descartado em tempo de execução. */
  readonly doEscopo: (valor: string) => valor is P;
  readonly doPapel: readonly P[];
  readonly extras?: readonly P[] | undefined;
  readonly negadas?: readonly P[] | undefined;
}

/**
 * Quem está agindo, em qual empresa e com quais permissões (`docs/02` §6).
 * Permissões efetivas = (papel + extras − negadas) de cada vínculo; a negada vence a extra.
 * O vínculo com a empresa só concede permissões de empresa e o do grupo só as de grupo: além do
 * tipo, extras e negadas são filtradas pelo escopo em tempo de execução (defesa em profundidade).
 * Por fim, a interseção com os módulos ativos da empresa (S2.2, `docs/01` §4): permissão de
 * módulo desligado não entra, nem a de grupo sem o módulo `grupos`. As do vínculo, antes desse
 * filtro, ficam à parte (`podePeloVinculo`) só para o teto de concessão (D32 k, D34).
 */
export class Ator {
  readonly usuarioId: string | null;
  readonly organizacaoId: string;
  readonly papel: Papel | 'sistema';
  /**
   * Grupo econômico em que o ator tem vínculo (`grupo_usuarios`); null sem vínculo de grupo.
   * Indica só o vínculo, não a permissão: com `grupo.consolidado.ver` negada o `grupoId` continua
   * preenchido. Quem decide o acesso é sempre `pode(...)`.
   */
  readonly grupoId: string | null;
  private readonly doVinculo: ReadonlySet<Permissao>;
  private readonly permissoes: ReadonlySet<Permissao>;
  private readonly modulos: ModulosAtivos;

  private constructor(estado: EstadoAtor) {
    this.usuarioId = estado.usuarioId;
    this.organizacaoId = estado.organizacaoId;
    this.papel = estado.papel;
    this.grupoId = estado.grupoId;
    this.modulos = estado.modulos;
    this.doVinculo = new Set(estado.doVinculo);
    this.permissoes = new Set([...this.doVinculo].filter((permissao) => estado.modulos.permite(permissao)));
  }

  /**
   * O ator de um vínculo de empresa, com os módulos ativos dela (lidos da assinatura vigente,
   * RN-23). Os módulos são obrigatórios: não há ator de vínculo sem filtro de plano (D34).
   */
  static doVinculo(dados: DadosAtor, modulos: ModulosAtivos): Ator {
    const daEmpresa = Ator.resolver({
      doEscopo: ehPermissaoDaEmpresa,
      doPapel: PERMISSOES_POR_PAPEL[dados.papel],
      extras: dados.permissoesExtra,
      negadas: dados.permissoesNegadas,
    });
    return new Ator({
      usuarioId: dados.usuarioId,
      organizacaoId: dados.organizacaoId,
      papel: dados.papel,
      grupoId: dados.grupo?.grupoId ?? null,
      doVinculo: [...daEmpresa, ...Ator.doGrupo(dados.grupo)],
      modulos,
    });
  }

  /**
   * Worker e jobs: age na empresa sem usuário e sem permissão de papel (origem `sistema`). Não
   * passa por `exigirModulo` nem por `pode`: o que o sistema grava (auditoria, livro) não depende
   * do plano. Fica com os sempre ativos, o mínimo de qualquer empresa (falha fechada).
   */
  static sistema(organizacaoId: string): Ator {
    const modulos = ModulosAtivos.semAssinatura();
    return new Ator({
      usuarioId: null,
      organizacaoId,
      papel: 'sistema',
      grupoId: null,
      doVinculo: [],
      modulos,
    });
  }

  private static doGrupo(grupo: DadosDoVinculoDeGrupo | undefined): PermissaoDoGrupo[] {
    if (grupo === undefined) return [];
    return Ator.resolver({
      doEscopo: ehPermissaoDoGrupo,
      doPapel: PERMISSOES_POR_PAPEL_DO_GRUPO[grupo.papel],
      extras: grupo.permissoesExtra,
      negadas: grupo.permissoesNegadas,
    });
  }

  private static resolver<P extends Permissao>(ajustes: Ajustes<P>): P[] {
    const negadas: ReadonlySet<string> = new Set((ajustes.negadas ?? []).filter(ajustes.doEscopo));
    const extras = (ajustes.extras ?? []).filter(ajustes.doEscopo);
    return [...ajustes.doPapel, ...extras].filter((permissao) => !negadas.has(permissao));
  }

  /**
   * Usuário e empresa para `banco.comTenant(ator.noBanco(), ...)`. O ator de sistema não tem
   * usuário e nunca abre transação de requisição (o worker usa `comSistema`): chamar aqui é erro
   * de programação e lança.
   */
  noBanco(): AtorDoTenant {
    if (this.usuarioId === null || this.ehSistema()) {
      throw new Error('ator de sistema não abre transação de empresa: use comSistema');
    }
    if (this.organizacaoId === '') throw new Error('ator sem empresa não abre transação de empresa');
    return { usuarioId: this.usuarioId, organizacaoId: this.organizacaoId };
  }

  pode(permissao: Permissao): boolean {
    return this.permissoes.has(permissao);
  }

  /**
   * Permissão do vínculo (papel + extras − negadas), **antes** do filtro de módulos. Só para o teto
   * de concessão (D32 k, D34): o admin pode pré-configurar extras de módulo desligado. Para
   * autorizar uma ação, use sempre `pode`.
   */
  podePeloVinculo(permissao: Permissao): boolean {
    return this.doVinculo.has(permissao);
  }

  /** O módulo está ativo na empresa do ator (`exigirModulo`). */
  temModulo(modulo: Modulo): boolean {
    return this.modulos.tem(modulo);
  }

  /** Módulos ativos da empresa, na ordem do catálogo (`/auth/me`). */
  listarModulos(): Modulo[] {
    return this.modulos.listar();
  }

  ehSistema(): boolean {
    return this.papel === 'sistema';
  }

  /** Permissões efetivas, sem repetição e na ordem do catálogo. */
  listarPermissoes(): Permissao[] {
    return PERMISSOES.filter((permissao) => this.permissoes.has(permissao));
  }
}
