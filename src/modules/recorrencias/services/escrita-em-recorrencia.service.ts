import type { Ator } from '../../../domain/permissoes/ator.js';
import { maquinaDaRecorrencia } from '../../../domain/recorrencias/recorrencia.maquina.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { RegistradorDeAuditoria } from '../../../infra/transicoes/portas.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ChaveDaRecorrencia, RecorrenciasRepository } from '../repositories/recorrencias.repository.js';
import type { LeituraDeRecorrencias, RecorrenciaCompleta } from './leitura-de-recorrencias.js';
import type { Retrato } from './retratos-da-recorrencia.js';

export interface DependenciasDaEscrita {
  readonly recorrencias: RecorrenciasRepository;
  readonly leitura: LeituraDeRecorrencias;
  readonly auditor: RegistradorDeAuditoria<Tx>;
}

export interface RegistroDaEscrita {
  readonly ator: Ator;
  /** Nula no worker. */
  readonly origem: OrigemRequisicao | null;
  readonly acao: string;
  readonly id: string;
  readonly antes: Retrato;
  readonly depois: Retrato;
}

/** O começo e o fim de toda mudança numa recorrência, na transação de quem chama. */
export class EscritaEmRecorrenciaService {
  constructor(private readonly deps: DependenciasDaEscrita) {}

  /** Para editar: também o status (422). */
  async travar(tx: Tx, chave: ChaveDaRecorrencia, versao: number): Promise<RecorrenciaCompleta> {
    const dados = await this.travarNaVersao(tx, chave, versao);
    const { status } = dados;
    if (maquinaDaRecorrencia.ehFinal(status)) throw new ErroRegra('recorrencia_nao_editavel', { status });
    return dados;
  }

  /** Trava (404) → versão (409) → leitura. Quem muda o estado deixa a máquina recusar. */
  async travarNaVersao(tx: Tx, chave: ChaveDaRecorrencia, versao: number): Promise<RecorrenciaCompleta> {
    const travada = await this.deps.recorrencias.travar(tx, chave);
    if (travada === null) throw new ErroNaoEncontrado('Recorrência');
    if (travada.versao !== versao) throw new ErroConflito('estado_alterado', { versao: travada.versao });
    return this.reler(tx, chave);
  }

  async reler(tx: Tx, chave: ChaveDaRecorrencia): Promise<RecorrenciaCompleta> {
    const dados = await this.deps.leitura.completa(tx, chave);
    if (dados === null) throw new Error('Recorrência travada não encontrada na mesma transação.');
    return dados;
  }

  async auditar(tx: Tx, { ator, id, ...registro }: RegistroDaEscrita): Promise<void> {
    await this.deps.auditor.registrar(tx, {
      ...registro,
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      entidadeTipo: 'recorrencia',
      entidadeId: id,
    });
  }
}
