import {
  adminComoAtor,
  maquinaDaOrganizacao,
  type AcaoDaOrganizacao,
  type StatusDaOrganizacao,
} from '../../../domain/organizacoes/maquina-da-organizacao.js';
import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import { Cursor, type Pagina } from '../../../shared/http/cursor.js';
import type { AdminDaPlataforma } from '../../../shared/http/leitor-de-admin.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type {
  ConviteDeMembro,
  ConviteGravado,
  ConvidadorDeMembro,
} from '../../equipe/services/convidador-de-membro.js';
import type {
  OrganizacaoDaPlataformaDto,
  OrganizacaoDaPlataformaMapper,
} from '../mappers/organizacao-da-plataforma.mapper.js';
import type {
  DadosDaOrganizacaoNaPlataforma,
  NovaOrganizacao,
  OrganizacoesDaPlataformaRepository,
} from '../repositories/organizacoes-da-plataforma.repository.js';
import type { EntradaCriarOrganizacao } from '../validators/criar-organizacao.validator.js';
import type { EntradaListarOrganizacoes } from '../validators/listar-organizacoes.validator.js';
import type { EntradaVersaoDaOrganizacao } from '../validators/versao-da-organizacao.validator.js';
import type { PedidoDaPlataforma } from './planos.service.js';

/** O que a plataforma usa do módulo auth (pelo service dele): derrubar as sessões da empresa. */
export interface RevogadorDeSessoesDaEmpresa {
  revogarDaEmpresa(tx: Tx, organizacaoId: string): Promise<number>;
}

/**
 * O que a plataforma usa do módulo plano-de-contas (pelo service dele, S3.3): copiar o modelo para
 * a empresa que passa a existir, na mesma transação. Modelo vazio: 422 `modelo_plano_de_contas_vazio`.
 */
export interface CopiadorDoPlanoDeContas {
  copiarPara(
    tx: Tx,
    pedido: {
      readonly organizacaoId: string;
      readonly usuarioId: string | null;
      readonly origem: OrigemRequisicao | null;
    },
  ): Promise<unknown>;
}

export interface DependenciasOrganizacoesDaPlataforma {
  readonly banco: Banco;
  readonly organizacoes: OrganizacoesDaPlataformaRepository;
  /** Convite do primeiro admin (módulo equipe, S2.4b). */
  readonly convidador: ConvidadorDeMembro;
  readonly sessoes: RevogadorDeSessoesDaEmpresa;
  readonly planoDeContas: CopiadorDoPlanoDeContas;
  readonly mapper: OrganizacaoDaPlataformaMapper;
  readonly auditor: Auditor;
}

/** Ação sobre uma empresa (`:id`). */
export interface PedidoSobreOrganizacao<E> extends PedidoDaPlataforma<E> {
  readonly id: string;
}

/** O que cada ação da máquina faz além de trocar o status. */
interface EfeitosDaTransicao {
  /** Sufixo do verbo da auditoria (`plataforma.organizacao.<evento>`). */
  readonly evento: string;
  /** Grava `aprovado_por` e `aprovado_em` no mesmo UPDATE. */
  readonly aprova: boolean;
  /** Revoga as sessões abertas na empresa (suspensão em massa, S1 ressalva). */
  readonly revogaSessoes: boolean;
  /** Autocadastro sem o e-mail do admin verificado: 422 `cadastro_nao_confirmado` (S2.5, D38). */
  readonly exigeCadastroConfirmado: boolean;
  /** A empresa passa a existir: recebe a cópia do plano de contas e da DRE (S3.3). */
  readonly copiaPlanoDeContas: boolean;
}

const EFEITOS: Readonly<Record<AcaoDaOrganizacao, EfeitosDaTransicao>> = {
  aprovar: {
    evento: 'aprovada',
    aprova: true,
    revogaSessoes: false,
    exigeCadastroConfirmado: true,
    copiaPlanoDeContas: true,
  },
  rejeitar: {
    evento: 'rejeitada',
    aprova: false,
    revogaSessoes: false,
    exigeCadastroConfirmado: false,
    copiaPlanoDeContas: false,
  },
  suspender: {
    evento: 'suspensa',
    aprova: false,
    revogaSessoes: true,
    exigeCadastroConfirmado: false,
    copiaPlanoDeContas: false,
  },
  reativar: {
    evento: 'reativada',
    aprova: false,
    revogaSessoes: false,
    exigeCadastroConfirmado: false,
    copiaPlanoDeContas: false,
  },
};

interface Registro {
  readonly acao: string;
  readonly organizacaoId: string;
  readonly antes?: Readonly<Record<string, DadoAuditado>>;
  readonly depois: Readonly<Record<string, DadoAuditado>>;
}

interface Transicao {
  readonly pedido: PedidoSobreOrganizacao<EntradaVersaoDaOrganizacao>;
  readonly acao: AcaoDaOrganizacao;
}

/** O destino dado pela máquina e, se a ação exige, a justificativa já conferida. */
interface Decisao {
  readonly para: StatusDaOrganizacao;
  readonly justificativa: Readonly<Record<string, string>>;
}

interface Aplicacao {
  readonly transicao: Transicao;
  readonly atual: DadosDaOrganizacaoNaPlataforma;
  readonly para: StatusDaOrganizacao;
}

const ENTIDADE = 'organizacao';
const ACAO_CRIADA = 'plataforma.organizacao.criada';
const ACAO_CONVITE_REENVIADO = 'plataforma.organizacao.convite_reenviado';
/** O primeiro admin nasce `admin_empresa`, sem extras nem negadas. */
const ACESSO_DO_PRIMEIRO_ADMIN = {
  papel: 'admin_empresa',
  permissoesExtra: [],
  permissoesNegadas: [],
} as const;
/** Na plataforma não há teto de concessão nem ritmo (são da equipe, D32 k e l). */
const SEM_CONFERENCIA = { conferir: async (): Promise<void> => Promise.resolve() };

const estadoAlterado = (versao?: number): ErroConflito =>
  new ErroConflito('estado_alterado', versao === undefined ? {} : { versao });

function existente(dados: DadosDaOrganizacaoNaPlataforma | null): DadosDaOrganizacaoNaPlataforma {
  if (dados === null) throw new ErroNaoEncontrado('Organização');
  return dados;
}

function novaOrganizacao(id: string, pedido: PedidoDaPlataforma<EntradaCriarOrganizacao>): NovaOrganizacao {
  const { entrada } = pedido;
  return {
    id,
    razaoSocial: entrada.razaoSocial,
    nomeFantasia: entrada.nomeFantasia,
    documento: entrada.documento.valor,
    email: entrada.email,
    telefone: entrada.telefone,
    cep: entrada.cep,
    logradouro: entrada.logradouro,
    numero: entrada.numero,
    complemento: entrada.complemento,
    bairro: entrada.bairro,
    cidade: entrada.cidade,
    uf: entrada.uf,
    fuso: entrada.fuso,
    aprovadoPor: pedido.admin.usuarioId,
  };
}

function conviteDoPrimeiroAdmin(organizacaoId: string, entrada: EntradaCriarOrganizacao): ConviteDeMembro {
  return {
    organizacaoId,
    email: entrada.adminEmail,
    nome: entrada.adminNome,
    acesso: ACESSO_DO_PRIMEIRO_ADMIN,
    conferencia: SEM_CONFERENCIA,
  };
}

/** Destino pela máquina (409 `transicao_invalida`) e justificativa (422, RN-17) se a ação pede. */
function decidir(transicao: Transicao, atual: DadosDaOrganizacaoNaPlataforma): Decisao {
  const { pedido, acao } = transicao;
  const ator = adminComoAtor(pedido.admin.usuarioId);
  const para = maquinaDaOrganizacao.destino({
    acao,
    estado: atual.status,
    contexto: null,
    ator,
    origem: 'painel',
  });
  if (!maquinaDaOrganizacao.exigeJustificativa(acao)) return { para, justificativa: {} };
  return { para, justificativa: { justificativa: exigirJustificativa(pedido.entrada.justificativa) } };
}

/** Aprovar um autocadastro exige o e-mail do admin de origem verificado (S2.5, D38). */
function exigirCadastroConfirmado(acao: AcaoDaOrganizacao, atual: DadosDaOrganizacaoNaPlataforma): void {
  if (!EFEITOS[acao].exigeCadastroConfirmado || atual.cadastroConfirmado) return;
  throw new ErroRegra('cadastro_nao_confirmado');
}

/** O que a auditoria da criação guarda (o documento fica de fora: é dado pessoal no CPF). */
function retratoDaCriacao(
  criada: DadosDaOrganizacaoNaPlataforma,
  convite: ConviteGravado,
): Readonly<Record<string, DadoAuditado>> {
  return {
    razaoSocial: criada.razaoSocial,
    nomeFantasia: criada.nomeFantasia,
    status: criada.status,
    origemCadastro: criada.origemCadastro,
    fuso: criada.fuso,
    versao: criada.versao,
    primeiroAdmin: {
      vinculoId: convite.membro.id,
      usuarioId: convite.membro.usuarioId,
      conviteEnviado: convite.enviado,
    },
  };
}

/**
 * Empresas da plataforma (`docs/03` S2.4b, D36 j). Uma transação `comAdmin` por ação; auditoria
 * `plataforma.organizacao.*` com a própria empresa em `organizacao_id`, na mesma transação. O
 * status muda pela máquina da empresa e por `UPDATE ... WHERE status = :de AND versao = :lida`
 * (como a equipe; `organizacoes` não está em `TABELAS_COM_ESTADO`).
 */
export class OrganizacoesDaPlataformaService {
  constructor(private readonly deps: DependenciasOrganizacoesDaPlataforma) {}

  /** Todas as empresas, mais recentes primeiro, por cursor; filtros de status e busca. */
  async listar(
    admin: AdminDaPlataforma,
    entrada: EntradaListarOrganizacoes,
  ): Promise<Pagina<OrganizacaoDaPlataformaDto>> {
    const apos = entrada.cursor === undefined ? null : Cursor.decodificar(entrada.cursor);
    const { status, busca } = entrada;
    const consulta = { quantos: entrada.limite + 1, apos, status, busca };
    const linhas = await this.deps.banco.comAdmin(admin, async (tx) =>
      this.deps.organizacoes.listar(tx, consulta),
    );
    const pagina = linhas.slice(0, entrada.limite);
    const ultimo = pagina.at(-1);
    const temMais = linhas.length > entrada.limite && ultimo !== undefined;
    return {
      itens: pagina.map((dados) => this.deps.mapper.paraDto(dados, admin)),
      proximoCursor: temMais ? Cursor.codificar({ criadoEm: ultimo.criadoEm, id: ultimo.id }) : null,
    };
  }

  async obter(admin: AdminDaPlataforma, id: string): Promise<OrganizacaoDaPlataformaDto> {
    const dados = await this.deps.banco.comAdmin(admin, async (tx) => this.deps.organizacoes.obter(tx, id));
    return this.deps.mapper.paraDto(existente(dados), admin);
  }

  /**
   * A empresa nasce `ativa`, `origem_cadastro = 'plataforma'` e aprovada pelo admin; o primeiro
   * admin vira vínculo `convidado` (`admin_empresa`) com o e-mail do convite pelo outbox; o plano
   * de contas e a DRE do modelo são copiados na mesma transação (S3.3). Documento repetido: 409
   * `organizacao_documento_existente`; modelo vazio: 422 `modelo_plano_de_contas_vazio`.
   */
  async criar(pedido: PedidoDaPlataforma<EntradaCriarOrganizacao>): Promise<OrganizacaoDaPlataformaDto> {
    const { admin, entrada } = pedido;
    return this.deps.banco.comAdmin(admin, async (tx) => {
      const id = novoUuidV7();
      if (!(await this.deps.organizacoes.criar(tx, novaOrganizacao(id, pedido)))) {
        throw new ErroConflito('organizacao_documento_existente');
      }
      const convite = await this.deps.convidador.convidar(tx, conviteDoPrimeiroAdmin(id, entrada));
      await this.copiarPlanoDeContas(tx, pedido, id);
      const criada = existente(await this.deps.organizacoes.obter(tx, id));
      await this.auditar(tx, pedido, {
        acao: ACAO_CRIADA,
        organizacaoId: id,
        depois: retratoDaCriacao(criada, convite),
      });
      return this.deps.mapper.paraDto(criada, admin);
    });
  }

  /**
   * `pendente` → `ativa`, gravando quem aprovou e quando, e copia o plano de contas e a DRE do
   * modelo (S3.3). Autocadastro ainda não confirmado (e-mail do admin de origem sem verificação):
   * 422 `cadastro_nao_confirmado`; modelo vazio: 422 `modelo_plano_de_contas_vazio`.
   */
  async aprovar(
    pedido: PedidoSobreOrganizacao<EntradaVersaoDaOrganizacao>,
  ): Promise<OrganizacaoDaPlataformaDto> {
    return this.transicionar({ pedido, acao: 'aprovar' });
  }

  /** `pendente` → `rejeitada` (terminal), com justificativa (RN-17). */
  async rejeitar(
    pedido: PedidoSobreOrganizacao<EntradaVersaoDaOrganizacao>,
  ): Promise<OrganizacaoDaPlataformaDto> {
    return this.transicionar({ pedido, acao: 'rejeitar' });
  }

  /** `ativa` → `suspensa`, com justificativa; revoga as sessões abertas na empresa. */
  async suspender(
    pedido: PedidoSobreOrganizacao<EntradaVersaoDaOrganizacao>,
  ): Promise<OrganizacaoDaPlataformaDto> {
    return this.transicionar({ pedido, acao: 'suspender' });
  }

  /** `suspensa` → `ativa`. Não recria sessão: cada usuário entra de novo. */
  async reativar(
    pedido: PedidoSobreOrganizacao<EntradaVersaoDaOrganizacao>,
  ): Promise<OrganizacaoDaPlataformaDto> {
    return this.transicionar({ pedido, acao: 'reativar' });
  }

  /**
   * Publica de novo o e-mail do primeiro admin ainda `convidado` (o worker emite outro link e anula
   * o anterior). Empresa fora de `ativa`: 409 `organizacao_nao_ativa` (o worker não enviaria). Sem
   * admin convidado: 409 `sem_convite_pendente`. Conta inativa: audita sem enviar.
   */
  async reenviarConvite(pedido: PedidoSobreOrganizacao<null>): Promise<OrganizacaoDaPlataformaDto> {
    const { admin, id } = pedido;
    return this.deps.banco.comAdmin(admin, async (tx) => {
      const atual = existente(await this.deps.organizacoes.travar(tx, id));
      if (atual.status !== 'ativa') throw new ErroConflito('organizacao_nao_ativa', { status: atual.status });
      const convidado = await this.deps.organizacoes.primeiroAdminConvidado(tx, id);
      if (convidado === null) throw new ErroConflito('sem_convite_pendente');
      const { vinculoId, usuarioId, ativo } = convidado;
      if (ativo) await this.deps.convidador.enviar(tx, { organizacaoId: id, usuarioId }, vinculoId);
      const depois = { vinculoId, usuarioId, conviteEnviado: ativo };
      await this.auditar(tx, pedido, { acao: ACAO_CONVITE_REENVIADO, organizacaoId: id, depois });
      return this.deps.mapper.paraDto(atual, admin);
    });
  }

  /**
   * Trava a empresa, confere a versão (409 `estado_alterado`), pede o destino à máquina (409
   * `transicao_invalida`), exige a justificativa quando a ação pede (422
   * `justificativa_obrigatoria`), grava e audita.
   */
  private async transicionar(transicao: Transicao): Promise<OrganizacaoDaPlataformaDto> {
    const { pedido } = transicao;
    return this.deps.banco.comAdmin(pedido.admin, async (tx) => {
      const atual = existente(await this.deps.organizacoes.travar(tx, pedido.id));
      if (atual.versao !== pedido.entrada.versao) throw estadoAlterado(atual.versao);
      const decisao = decidir(transicao, atual);
      exigirCadastroConfirmado(transicao.acao, atual);
      const sessoes = await this.aplicar(tx, { transicao, atual, para: decisao.para });
      const depois = existente(await this.deps.organizacoes.obter(tx, pedido.id));
      await this.auditar(tx, pedido, {
        acao: `plataforma.organizacao.${EFEITOS[transicao.acao].evento}`,
        organizacaoId: pedido.id,
        antes: { status: atual.status, versao: atual.versao },
        depois: { status: depois.status, versao: depois.versao, ...sessoes, ...decisao.justificativa },
      });
      return this.deps.mapper.paraDto(depois, pedido.admin);
    });
  }

  /** O UPDATE do status (409 `estado_alterado` se a linha mudou) e, ao suspender, as sessões. */
  private async aplicar(tx: Tx, alvo: Aplicacao): Promise<Readonly<Record<string, number>>> {
    const { transicao, atual, para } = alvo;
    const { admin, id } = transicao.pedido;
    const efeitos = EFEITOS[transicao.acao];
    const aprovadoPor = efeitos.aprova ? admin.usuarioId : null;
    const mudanca = { id, versao: atual.versao, de: atual.status, para, aprovadoPor };
    if (!(await this.deps.organizacoes.mudarStatus(tx, mudanca))) throw estadoAlterado();
    if (efeitos.copiaPlanoDeContas) await this.copiarPlanoDeContas(tx, transicao.pedido, id);
    return this.revogarSessoes(tx, id, efeitos);
  }

  /** A cópia do modelo é idempotente: empresa que já tem plano fica como está. */
  private async copiarPlanoDeContas(
    tx: Tx,
    pedido: PedidoDaPlataforma<unknown>,
    organizacaoId: string,
  ): Promise<void> {
    const { admin, origem } = pedido;
    await this.deps.planoDeContas.copiarPara(tx, { organizacaoId, usuarioId: admin.usuarioId, origem });
  }

  private async revogarSessoes(
    tx: Tx,
    organizacaoId: string,
    efeitos: EfeitosDaTransicao,
  ): Promise<Readonly<Record<string, number>>> {
    if (!efeitos.revogaSessoes) return {};
    return { sessoesRevogadas: await this.deps.sessoes.revogarDaEmpresa(tx, organizacaoId) };
  }

  private async auditar(tx: Tx, pedido: PedidoDaPlataforma<unknown>, registro: Registro): Promise<void> {
    await this.deps.auditor.registrar(tx, {
      organizacaoId: registro.organizacaoId,
      usuarioId: pedido.admin.usuarioId,
      acao: registro.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: registro.organizacaoId,
      ...(registro.antes === undefined ? {} : { antes: registro.antes }),
      depois: registro.depois,
      origem: pedido.origem,
    });
  }
}
