import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { PoliticaDeRetentativa, TarefaDaFila } from '../../../infra/jobs/tarefa-da-fila.js';
import type { NotificacoesService } from '../../notificacoes/services/notificacoes.service.js';
import {
  FILA_NOTIFICAR_PLATAFORMA_CADASTRO,
  PedidoDeNotificacaoDeCadastro,
  TIPO_NOTIFICACAO_CADASTRO,
} from '../eventos/eventos-de-cadastro.js';
import type { CadastroRepository } from '../repositories/cadastro.repository.js';

export interface DependenciasDaNotificacaoDeCadastro {
  readonly banco: Banco;
  readonly cadastros: CadastroRepository;
  readonly notificacoes: NotificacoesService;
  readonly retentativa: PoliticaDeRetentativa;
}

interface Confirmado {
  readonly organizacaoId: string;
  readonly usuarioId: string;
}

/** Teto do nome da empresa no título (o nome veio de um formulário público). */
const TAMANHO_MAXIMO_NOME = 80;

/**
 * Job `notificar-plataforma-cadastro` (S2.5, D38): um cadastro `auto` foi confirmado; grava, em
 * `comSistema`, uma notificação sem empresa para cada admin da plataforma ativo. Empresa que não
 * está mais pendente: nada. A entrega é pelo menos uma vez: se já há notificação desse cadastro,
 * não grava de novo.
 */
export class NotificarPlataformaCadastro implements TarefaDaFila {
  readonly fila = FILA_NOTIFICAR_PLATAFORMA_CADASTRO;
  readonly retentativa: PoliticaDeRetentativa;

  constructor(private readonly deps: DependenciasDaNotificacaoDeCadastro) {
    this.retentativa = deps.retentativa;
  }

  async executar(dados: unknown): Promise<void> {
    const confirmado = PedidoDeNotificacaoDeCadastro.parse(dados);
    await this.deps.banco.comSistema(async (tx) => this.notificar(tx, confirmado));
  }

  private async notificar(tx: Tx, confirmado: Confirmado): Promise<void> {
    const { cadastros, notificacoes } = this.deps;
    const nome = await cadastros.nomeDoCadastroPendente(tx, confirmado.organizacaoId);
    if (nome === null) return;
    await notificacoes.avisarSemEmpresa(tx, {
      usuarioIds: await cadastros.adminsDaPlataforma(tx),
      tipo: TIPO_NOTIFICACAO_CADASTRO,
      titulo: 'Novo cadastro aguardando aprovação',
      corpo: `${nome.slice(0, TAMANHO_MAXIMO_NOME)} confirmou o e-mail e aguarda a análise da Zanart.`,
      dados: { organizacaoId: confirmado.organizacaoId, usuarioId: confirmado.usuarioId },
      chave: confirmado.organizacaoId,
    });
  }
}
