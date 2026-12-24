import type { AssinaturaDatada, Fechamento } from '../../../domain/assinaturas/assinatura-datada.js';
import type { EncerramentoPorGrupo } from '../../../domain/assinaturas/encerramento-por-grupo.js';
import type { Encerramento } from '../../../domain/assinaturas/encerramento.js';
import type { AplicadorDeVigencia, NovaVigencia } from '../../../domain/assinaturas/nova-vigencia.js';
import { DataDeNegocio, FUSO_PADRAO } from '../../../domain/valores/data-de-negocio.js';
import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { convertendoExclusao } from '../../../infra/sqlstate/violacao-de-exclusao.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { AdminDaPlataforma } from '../../../shared/http/leitor-de-admin.js';
import type { RetiradaDoModuloService } from '../../aprovacoes/services/retirada-do-modulo.service.js';
import type { PedidoDaPlataforma } from '../../plataforma/services/planos.service.js';
import type {
  AssinaturaDaPlataformaDto,
  AssinaturaDaPlataformaMapper,
  AssinaturasDoTitularDto,
} from '../mappers/assinatura-da-plataforma.mapper.js';
import type {
  AssinaturaGravada,
  AssinaturasDaPlataformaRepository,
  ChaveDoTitular,
  CondicoesDaAssinatura,
  EmpresaMembro,
  PlanoTravado,
} from '../repositories/assinaturas-da-plataforma.repository.js';
import type { EntradaEncerrarAssinatura } from '../validators/encerrar-assinatura.validator.js';
import type { EntradaNovaAssinatura } from '../validators/nova-assinatura.validator.js';

export interface DependenciasAssinaturasDaPlataforma {
  readonly banco: Banco;
  readonly assinaturas: AssinaturasDaPlataformaRepository;
  readonly novaVigencia: NovaVigencia;
  readonly encerramento: Encerramento;
  readonly encerramentoPorGrupo: EncerramentoPorGrupo;
  readonly retirada: Pick<RetiradaDoModuloService, 'protegendo'>;
  readonly mapper: AssinaturaDaPlataformaMapper;
  readonly auditor: Auditor;
  /** Relógio do servidor (trocável nos testes). */
  readonly agora: () => Date;
}

/** Ação sobre as assinaturas de um titular (`:id` da empresa ou do grupo). */
export interface PedidoSobreTitular<E> extends PedidoDaPlataforma<E> {
  readonly titular: ChaveDoTitular;
}

/** P-16 dentro da transação de quem chama (`GruposDaPlataformaService.incluirEmpresa`). */
export interface EntradaNoGrupo {
  readonly grupoId: string;
  /** Empresas que entram (ou estão) no grupo, já travadas por quem chama. */
  readonly organizacaoIds: readonly string[];
}

/** O titular travado, pronto para gravar. */
interface TitularTravado {
  readonly fuso: string;
  /** Assinaturas do grupo da empresa (T2); vazio no grupo e na empresa sem grupo. */
  readonly assinaturasDoGrupo: readonly AssinaturaDatada[];
}

interface Registro {
  readonly acao: string;
  readonly assinaturaId: string;
  readonly titular: ChaveDoTitular;
  readonly antes?: Readonly<Record<string, DadoAuditado>>;
  readonly depois: Readonly<Record<string, DadoAuditado>>;
}

const ENTIDADE = 'assinatura';
const ACAO_CRIADA = 'plataforma.assinatura.criada';
const ACAO_ALTERADA = 'plataforma.assinatura.alterada';
const ACAO_ENCERRADA = 'plataforma.assinatura.encerrada';
const MOTIVO_ENTRADA_NO_GRUPO = 'entrada_no_grupo';
const DIA_DE_VENCIMENTO_PADRAO = 10;
/** UTC+14, o primeiro a virar o dia: data maior que o hoje dele ainda não é hoje em fuso nenhum. */
const FUSO_MAIS_ADIANTADO = 'Pacific/Kiritimati';

const sobreposta = (): ErroConflito => new ErroConflito('vigencia_sobreposta');

function existente<T>(valor: T | null, recurso: string): T {
  if (valor === null) throw new ErroNaoEncontrado(recurso);
  return valor;
}

/** O retrato que a auditoria guarda. `observacoes` é interna da plataforma e não entra: o log da empresa titular é lido pela empresa. */
function retrato(dados: AssinaturaGravada): Readonly<Record<string, DadoAuditado>> {
  return {
    planoId: dados.plano.id,
    mensalidade: dados.mensalidade.paraDecimal(),
    diaVencimento: dados.diaVencimento,
    modulosExtra: [...dados.modulosExtra],
    vigenteDe: dados.vigencia.de.paraTexto(),
    vigenteAte: dados.vigencia.ate?.paraTexto() ?? null,
    temObservacoes: dados.observacoes !== null && dados.observacoes !== '',
    versao: dados.versao,
  };
}

/** Os extras não repetem módulo que o plano já tem (L5). */
function condicoes(entrada: EntradaNovaAssinatura, plano: PlanoTravado): CondicoesDaAssinatura {
  const repetidos = entrada.modulosExtra.filter((modulo) => plano.modulos.listar().includes(modulo));
  if (repetidos.length > 0) throw new ErroRegra('modulo_ja_no_plano', { modulos: repetidos });
  return {
    planoId: plano.id,
    mensalidade: entrada.mensalidade ?? plano.mensalidade,
    diaVencimento: entrada.diaVencimento ?? DIA_DE_VENCIMENTO_PADRAO,
    modulosExtra: entrada.modulosExtra,
    observacoes: entrada.observacoes,
  };
}

/**
 * Assinaturas da plataforma por empresa ou grupo (`docs/03` S2.6, D39). Uma transação `comAdmin`
 * por ação; travas em ordem fixa: titular (grupo antes de empresa; membros por id) → assinaturas do
 * titular → `planos FOR SHARE` → assinaturas próprias dos membros (P-16). Auditoria
 * `plataforma.assinatura.*` na mesma transação: `organizacao_id` é a empresa titular (nulo no
 * grupo, que vai em `depois.grupoId`). Assinatura nova que vale hoje e tira `aprovacoes` de empresa com
 * solicitação de aprovação pendente: 409 `titulos_aguardando_aprovacao` (D64), com a trava do módulo
 * antes das outras.
 */
export class AssinaturasDaPlataformaService {
  constructor(private readonly deps: DependenciasAssinaturasDaPlataforma) {}

  /** A que cobre hoje (no fuso do titular) e o histórico inteiro. */
  async listar(admin: AdminDaPlataforma, titular: ChaveDoTitular): Promise<AssinaturasDoTitularDto> {
    return this.deps.banco.comAdmin(admin, async (tx) => {
      const fuso = await this.fusoDo(tx, titular);
      const todas = await this.deps.assinaturas.listar(tx, titular);
      const hoje = this.hoje(fuso);
      const vigente = todas.find((dados) => dados.vigencia.cobre(hoje)) ?? null;
      return this.deps.mapper.paraHistorico(vigente, todas);
    });
  }

  /** Nova vigência ou troca das condições do mesmo dia (D39 1); no grupo, aplica a P-16 aos membros. */
  async criar(pedido: PedidoSobreTitular<EntradaNovaAssinatura>): Promise<AssinaturaDaPlataformaDto> {
    return this.deps.banco.comAdmin(pedido.admin, async (tx) => {
      const criar = async (): Promise<AssinaturaDaPlataformaDto> => this.criarNa(tx, pedido);
      if (!this.podeRetirarAprovacoes(pedido.entrada)) return criar();
      return this.deps.retirada.protegendo(tx, pedido.titular, criar);
    });
  }

  private async criarNa(
    tx: Tx,
    pedido: PedidoSobreTitular<EntradaNovaAssinatura>,
  ): Promise<AssinaturaDaPlataformaDto> {
    if (pedido.titular.tipo === 'empresa') {
      return this.gravar(tx, pedido, await this.travarEmpresa(tx, pedido.titular.id));
    }
    const { travado, membros } = await this.travarGrupo(tx, pedido.titular.id);
    const resultado = await this.gravar(tx, pedido, travado);
    const ids = membros.map((membro) => membro.id);
    await this.encerrarPorEntradaNoGrupo(tx, pedido, { grupoId: pedido.titular.id, organizacaoIds: ids });
    return resultado;
  }

  /**
   * Só a que pode começar hoje e não traz `aprovacoes` nos extras. Decidido só pela entrada, sem ler o
   * fuso nem o plano: a trava do módulo vem antes de qualquer leitura.
   */
  private podeRetirarAprovacoes({ vigenteDe, modulosExtra }: EntradaNovaAssinatura): boolean {
    if (modulosExtra.includes('aprovacoes')) return false;
    if (vigenteDe === undefined) return true;
    return !DataDeNegocio.deTexto(vigenteDe).maiorQue(this.hoje(FUSO_MAIS_ADIANTADO));
  }

  /** Encerra a assinatura que vale em `ate` (padrão: hoje). */
  async encerrar(pedido: PedidoSobreTitular<EntradaEncerrarAssinatura>): Promise<AssinaturaDaPlataformaDto> {
    const { titular, entrada } = pedido;
    return this.deps.banco.comAdmin(pedido.admin, async (tx) => {
      const fuso = await this.fusoDo(tx, titular, true);
      const assinaturas = await this.deps.assinaturas.datadas(tx, titular, true);
      const hoje = this.hoje(fuso);
      const ate = entrada.ate === undefined ? hoje : DataDeNegocio.deTexto(entrada.ate);
      const fechamento = this.deps.encerramento.planejar({ hoje, ate, assinaturas });
      await this.fechar(tx, pedido, { titular, fechamento, motivo: 'manual' });
      return this.deps.mapper.paraDto(
        existente(await this.deps.assinaturas.obter(tx, fechamento.id), 'Assinatura'),
      );
    });
  }

  /**
   * P-16: encerra as assinaturas próprias das empresas do grupo no "fim do mês pago", quando o
   * grupo tem assinatura vigente ou agendada. Roda na transação de quem chama, com o grupo e as
   * empresas já travados. Agendada depois do fim → 409 `assinatura_propria_agendada` (desfaz tudo).
   */
  async encerrarPorEntradaNoGrupo(
    tx: Tx,
    pedido: PedidoDaPlataforma<unknown>,
    alvo: EntradaNoGrupo,
  ): Promise<void> {
    const { assinaturas } = this.deps;
    const doGrupo = await assinaturas.datadas(tx, { tipo: 'grupo', id: alvo.grupoId }, false);
    if (doGrupo.length === 0) return;
    for (const membro of await assinaturas.membros(tx, alvo.organizacaoIds)) {
      await this.encerrarMembro(tx, pedido, { membro, grupoId: alvo.grupoId, doGrupo });
    }
  }

  private async encerrarMembro(
    tx: Tx,
    pedido: PedidoDaPlataforma<unknown>,
    alvo: {
      readonly membro: EmpresaMembro;
      readonly grupoId: string;
      readonly doGrupo: readonly AssinaturaDatada[];
    },
  ): Promise<void> {
    const titular: ChaveDoTitular = { tipo: 'empresa', id: alvo.membro.id };
    const proprias = await this.deps.assinaturas.datadas(tx, titular, true);
    const hoje = this.hoje(alvo.membro.fuso);
    const plano = this.deps.encerramentoPorGrupo.planejar({
      hoje,
      proprias,
      assinaturasDoGrupo: alvo.doGrupo,
    });
    for (const fechamento of plano?.fechamentos ?? []) {
      const motivo = { motivo: MOTIVO_ENTRADA_NO_GRUPO, grupoId: alvo.grupoId };
      await this.fechar(tx, pedido, { titular, fechamento, motivo });
    }
  }

  /** Define o fim e audita `plataforma.assinatura.encerrada`. */
  private async fechar(
    tx: Tx,
    pedido: PedidoDaPlataforma<unknown>,
    fim: {
      readonly titular: ChaveDoTitular;
      readonly fechamento: Fechamento;
      readonly motivo: string | Readonly<Record<string, DadoAuditado>>;
    },
  ): Promise<void> {
    const { fechamento } = fim;
    await this.deps.assinaturas.definirFim(tx, fechamento.id, fechamento.vigenteAte);
    const motivo = typeof fim.motivo === 'string' ? { motivo: fim.motivo } : fim.motivo;
    await this.auditar(tx, pedido, {
      acao: ACAO_ENCERRADA,
      assinaturaId: fechamento.id,
      titular: fim.titular,
      antes: { vigenteAte: fechamento.vigenteAteAnterior?.paraTexto() ?? null },
      depois: { vigenteAte: fechamento.vigenteAte.paraTexto(), ...motivo },
    });
  }

  /**
   * T2 (D39): grupo antes da empresa (ordem da D37 d). O grupo é lido sem trava, travado e a empresa
   * relida travada; se o grupo dela mudou entre as duas leituras, 409 `estado_alterado`.
   */
  private async travarEmpresa(tx: Tx, id: string): Promise<TitularTravado> {
    const { assinaturas } = this.deps;
    const antes = existente(await assinaturas.empresa(tx, id, false), 'Organização');
    const grupo = antes.grupoId === null ? null : await assinaturas.grupo(tx, antes.grupoId, true);
    const empresa = existente(await assinaturas.empresa(tx, id, true), 'Organização');
    if (empresa.grupoId !== antes.grupoId) throw new ErroConflito('estado_alterado');
    if (empresa.status !== 'ativa') {
      throw new ErroConflito('organizacao_nao_ativa', { status: empresa.status });
    }
    if (grupo?.ativo !== true) return { fuso: empresa.fuso, assinaturasDoGrupo: [] };
    const doGrupo = await assinaturas.datadas(tx, { tipo: 'grupo', id: grupo.id }, false);
    return { fuso: empresa.fuso, assinaturasDoGrupo: doGrupo };
  }

  /** O grupo e depois as empresas membros (por id); grupo inativo → 409 `grupo_inativo`. */
  private async travarGrupo(
    tx: Tx,
    id: string,
  ): Promise<{ readonly travado: TitularTravado; readonly membros: readonly EmpresaMembro[] }> {
    const grupo = existente(await this.deps.assinaturas.grupo(tx, id, true), 'Grupo');
    if (!grupo.ativo) throw new ErroConflito('grupo_inativo');
    const membros = await this.deps.assinaturas.travarMembros(tx, id);
    return { travado: { fuso: grupo.fuso ?? FUSO_PADRAO, assinaturasDoGrupo: [] }, membros };
  }

  /** Assinaturas do titular travadas → plano `FOR SHARE` → decisão do domínio → gravação. */
  private async gravar(
    tx: Tx,
    pedido: PedidoSobreTitular<EntradaNovaAssinatura>,
    travado: TitularTravado,
  ): Promise<AssinaturaDaPlataformaDto> {
    const { assinaturas, novaVigencia } = this.deps;
    const { entrada, titular } = pedido;
    const atuais = await assinaturas.datadas(tx, titular, true);
    const plano = existente(await assinaturas.travarPlano(tx, entrada.planoId), 'Plano');
    const novas = condicoes(entrada, plano);
    const hoje = this.hoje(travado.fuso);
    const vigenteDe = entrada.vigenteDe === undefined ? hoje : DataDeNegocio.deTexto(entrada.vigenteDe);
    const decisao = novaVigencia.decidir({
      vigenteDe,
      hoje,
      planoId: plano.id,
      planoAtivo: plano.ativo,
      ultima: atuais[0] ?? null,
      assinaturasDoGrupo: travado.assinaturasDoGrupo,
    });
    const id = await decisao.aplicar(this.aplicador(tx, pedido, { condicoes: novas, vigenteDe }));
    return this.deps.mapper.paraDto(existente(await assinaturas.obter(tx, id), 'Assinatura'));
  }

  private aplicador(
    tx: Tx,
    pedido: PedidoSobreTitular<unknown>,
    nova: { readonly condicoes: CondicoesDaAssinatura; readonly vigenteDe: DataDeNegocio },
  ): AplicadorDeVigencia<Promise<string>> {
    return {
      criar: async (anterior) => this.inserir(tx, pedido, { ...nova, anterior }),
      alterar: async (id) => this.alterar(tx, pedido, { id, condicoes: nova.condicoes }),
    };
  }

  /** Fecha a anterior na véspera (se houver) e insere a versão nova. */
  private async inserir(
    tx: Tx,
    pedido: PedidoSobreTitular<unknown>,
    nova: {
      readonly condicoes: CondicoesDaAssinatura;
      readonly vigenteDe: DataDeNegocio;
      readonly anterior: Fechamento | null;
    },
  ): Promise<string> {
    const { assinaturas } = this.deps;
    const { anterior } = nova;
    if (anterior !== null) await assinaturas.definirFim(tx, anterior.id, anterior.vigenteAte);
    const id = novoUuidV7();
    const gravar = async (): Promise<void> =>
      assinaturas.inserir(tx, {
        ...nova.condicoes,
        id,
        titular: pedido.titular,
        vigenteDe: nova.vigenteDe,
        criadaPor: pedido.admin.usuarioId,
      });
    await convertendoExclusao(gravar, sobreposta);
    const criada = existente(await assinaturas.obter(tx, id), 'Assinatura');
    const depoisDaAnterior =
      anterior === null ? {} : { anterior: { id: anterior.id, vigenteAte: anterior.vigenteAte.paraTexto() } };
    const depois = { ...retrato(criada), ...depoisDaAnterior };
    await this.auditar(tx, pedido, { acao: ACAO_CRIADA, assinaturaId: id, titular: pedido.titular, depois });
    return id;
  }

  /** Troca as condições da versão que começa no mesmo dia (`versao + 1`), com antes e depois. */
  private async alterar(
    tx: Tx,
    pedido: PedidoSobreTitular<unknown>,
    mudanca: { readonly id: string; readonly condicoes: CondicoesDaAssinatura },
  ): Promise<string> {
    const { assinaturas } = this.deps;
    const antes = existente(await assinaturas.obter(tx, mudanca.id), 'Assinatura');
    await convertendoExclusao(
      async () => assinaturas.alterarCondicoes(tx, mudanca.id, mudanca.condicoes),
      sobreposta,
    );
    const depois = existente(await assinaturas.obter(tx, mudanca.id), 'Assinatura');
    await this.auditar(tx, pedido, {
      acao: ACAO_ALTERADA,
      assinaturaId: mudanca.id,
      titular: pedido.titular,
      antes: retrato(antes),
      depois: retrato(depois),
    });
    return mudanca.id;
  }

  /** O fuso do titular (404 se não existe): o da empresa ou o da titular do grupo. */
  private async fusoDo(tx: Tx, titular: ChaveDoTitular, travar = false): Promise<string> {
    const { assinaturas } = this.deps;
    if (titular.tipo === 'empresa') {
      return existente(await assinaturas.empresa(tx, titular.id, travar), 'Organização').fuso;
    }
    return existente(await assinaturas.grupo(tx, titular.id, travar), 'Grupo').fuso ?? FUSO_PADRAO;
  }

  private hoje(fuso: string): DataDeNegocio {
    return DataDeNegocio.hoje(this.deps.agora(), fuso);
  }

  private async auditar(tx: Tx, pedido: PedidoDaPlataforma<unknown>, registro: Registro): Promise<void> {
    const { titular } = registro;
    const empresa = titular.tipo === 'empresa' ? titular.id : null;
    const grupo = titular.tipo === 'grupo' ? { grupoId: titular.id } : {};
    await this.deps.auditor.registrar(tx, {
      organizacaoId: empresa,
      usuarioId: pedido.admin.usuarioId,
      acao: registro.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: registro.assinaturaId,
      ...(registro.antes === undefined ? {} : { antes: registro.antes }),
      depois: { ...grupo, ...registro.depois },
      origem: pedido.origem,
    });
  }
}
