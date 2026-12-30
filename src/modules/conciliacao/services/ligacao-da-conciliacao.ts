import type { LadoDaConciliacao } from '../../../domain/conciliacao/lado-da-conciliacao.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import type { Auditor, RegistroDeAuditoria } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { ModulosDaEmpresaService } from '../../organizacoes/services/modulos-da-empresa.service.js';
import type { ConciliacaoDto, ConciliacaoMapper } from '../mappers/conciliacao.mapper.js';
import type { ConciliacoesRepository, NovaConciliacao } from '../repositories/conciliacoes.repository.js';
import type { EntradaAceitarSugestoes } from '../validators/aceitar-sugestoes.validator.js';
import type { EntradaConciliar } from '../validators/conciliar.validator.js';
import type { ConferenciaDaConciliacao, LadosConferidos } from './conferencia-da-conciliacao.js';
import type { ConferenciaDosPares } from './conferencia-dos-pares.js';

export interface DependenciasDaLigacao {
  readonly conferencia: Pick<ConferenciaDaConciliacao, 'conferir'>;
  readonly pares: Pick<ConferenciaDosPares, 'conferir'>;
  readonly conciliacoes: Pick<ConciliacoesRepository, 'criar' | 'criarVarias'>;
  readonly modulos: Pick<ModulosDaEmpresaService, 'exigirContratado'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'exigirDoProprio'>;
  readonly auditor: Pick<Auditor, 'registrar' | 'registrarLote'>;
  readonly mapper: ConciliacaoMapper;
  readonly novoId: () => string;
}

export interface PedidoDeConciliacao {
  readonly ator: Ator;
  readonly entrada: EntradaConciliar;
  readonly origem: OrigemRequisicao;
}

export interface PedidoDePares {
  readonly ator: Ator;
  readonly entrada: EntradaAceitarSugestoes;
  readonly origem: OrigemRequisicao;
}

const retratoDoLado = ({ entradas, saidas }: LadoDaConciliacao): Record<string, string> => ({
  entradas: entradas.paraDecimal(),
  saidas: saidas.paraDecimal(),
});

/** A do pedido e, no lote, as que o `GET` das sugestões também exige. */
const PERMISSAO_DE_CONCILIAR = ['conciliacao.operar'] as const;
const PERMISSOES_DO_LOTE = [...PERMISSAO_DE_CONCILIAR, 'titulos.ver', 'cadastros.ver'] as const;

interface NovaConferida {
  readonly nova: NovaConciliacao;
  readonly lados: LadosConferidos;
}

/** Entradas e saídas de cada lado: a soma igual pode esconder valores diferentes. Sem descrição do extrato. */
function registroDa({ nova, lados }: NovaConferida, origem: OrigemRequisicao): RegistroDeAuditoria {
  const { id, organizacaoId, contaId, linhaIds, movimentacaoIds, criadaPor: usuarioId } = nova;
  return {
    organizacaoId,
    usuarioId,
    acao: 'conciliacao.conciliar',
    entidadeTipo: 'conciliacao',
    entidadeId: id,
    depois: {
      contaId,
      linhaIds,
      movimentacaoIds,
      total: lados.extrato.total.paraDecimal(),
      extrato: retratoDoLado(lados.extrato),
      livro: retratoDoLado(lados.livro),
    },
    origem,
  };
}

function doLote(registro: RegistroDeAuditoria): RegistroDeAuditoria {
  return { ...registro, depois: { ...registro.depois, aceiteEmLote: true } };
}

/**
 * Conciliações novas, na transação de quem chama: trava a conta e confere → relê módulo e próprio vínculo, a
 * última trava (quem perdeu o acesso na espera recebe 403) → grava → audita. Quem abre a transação chama
 * `ConciliacoesRepository.conferir` uma vez, no fim: depois dele, a conciliação seguinte seria conferida ainda
 * sem itens.
 */
export class LigacaoDaConciliacao {
  constructor(private readonly deps: DependenciasDaLigacao) {}

  async ligar(tx: Tx, { ator, entrada, origem }: PedidoDeConciliacao): Promise<ConciliacaoDto> {
    const { conferencia, conciliacoes, auditor } = this.deps;
    const lados = await conferencia.conferir(tx, ator.organizacaoId, entrada);
    await this.relerAcesso(tx, ator, PERMISSAO_DE_CONCILIAR);
    const conferida = { nova: this.nova(ator, entrada), lados };
    await conciliacoes.criar(tx, conferida.nova);
    await auditor.registrar(tx, registroDa(conferida, origem));
    return this.responder(ator, conferida);
  }

  /** Uma conciliação e uma auditoria por par, na ordem deles, com as mesmas travas de uma só. */
  async ligarPares(tx: Tx, { ator, entrada, origem }: PedidoDePares): Promise<ConciliacaoDto[]> {
    const { pares, conciliacoes, auditor } = this.deps;
    const conferidos = await pares.conferir(tx, ator.organizacaoId, entrada);
    await this.relerAcesso(tx, ator, PERMISSOES_DO_LOTE);
    const conferidas = conferidos.map(({ par, lados }): NovaConferida => {
      const { linhaId, movimentacaoId } = par;
      const doPar = { contaId: entrada.contaId, linhaIds: [linhaId], movimentacaoIds: [movimentacaoId] };
      return { nova: this.nova(ator, doPar), lados };
    });
    await conciliacoes.criarVarias(
      tx,
      conferidas.map(({ nova }) => nova),
    );
    await auditor.registrarLote(
      tx,
      conferidas.map((conferida) => doLote(registroDa(conferida, origem))),
    );
    return conferidas.map((conferida) => this.responder(ator, conferida));
  }

  private async relerAcesso(tx: Tx, ator: Ator, permissoes: readonly PermissaoDaEmpresa[]): Promise<void> {
    await this.deps.modulos.exigirContratado(tx, ator.organizacaoId, 'bancario');
    await this.deps.vinculos.exigirDoProprio(tx, ator, permissoes);
  }

  private nova(ator: Ator, { contaId, linhaIds, movimentacaoIds }: EntradaConciliar): NovaConciliacao {
    const { organizacaoId, usuarioId: criadaPor } = ator.noBanco();
    return { id: this.deps.novoId(), organizacaoId, contaId, linhaIds, movimentacaoIds, criadaPor };
  }

  private responder(ator: Ator, { nova, lados }: NovaConferida): ConciliacaoDto {
    const { id, contaId, linhaIds, movimentacaoIds } = nova;
    const total = lados.extrato.total;
    return this.deps.mapper.recemCriada({ id, contaId, linhaIds, movimentacaoIds, total }, ator);
  }
}
