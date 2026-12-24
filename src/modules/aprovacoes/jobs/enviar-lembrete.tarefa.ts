import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Email, EnviadorDeEmail } from '../../../infra/email/enviador-de-email.js';
import type { PoliticaDeRetentativa, TarefaDaFila } from '../../../infra/jobs/tarefa-da-fila.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { CartaDeLembrete } from '../emails/carta-de-lembrete.js';
import type { CentralDeAprovacoesRepository } from '../repositories/central-de-aprovacoes.repository.js';
import type { LembretesRepository, PessoaDoLembrete } from '../repositories/lembretes.repository.js';
import { MODULOS_COM_PENDENTE, PERMISSAO_DE_APROVAR } from '../services/situacao-da-solicitacao.js';
import { FILA_DE_LEMBRETE, PedidoDeLembrete } from './pedido-de-lembrete.js';

export interface DependenciasDoEnvioDeLembrete {
  readonly banco: Banco;
  readonly central: Pick<CentralDeAprovacoesRepository, 'resumir'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'naEmpresa'>;
  readonly lembretes: Pick<LembretesRepository, 'destinatario'>;
  readonly carta: CartaDeLembrete;
  readonly enviador: EnviadorDeEmail;
  readonly retentativa: PoliticaDeRetentativa;
  readonly agora: () => Date;
}

/**
 * Tarefa `aprovacoes.enviar-lembrete` (S5.6e): relê tudo e envia o resumo do dia a uma pessoa de uma empresa.
 * Conclui sem enviar quando não há mais o que decidir, a pessoa não pode aprovar agora, a empresa não está
 * `ativa` ou o pedido é de outro dia (o de hoje já cobre). O envio fica fora da transação e é pelo menos uma
 * vez.
 */
export class EnviarLembrete implements TarefaDaFila {
  readonly fila = FILA_DE_LEMBRETE;
  readonly retentativa: PoliticaDeRetentativa;

  constructor(private readonly deps: DependenciasDoEnvioDeLembrete) {
    this.retentativa = deps.retentativa;
  }

  async executar(dados: unknown): Promise<void> {
    const { data, ...pessoa } = PedidoDeLembrete.parse(dados);
    if (data !== DataDeNegocio.hoje(this.deps.agora()).paraTexto()) return;
    const email = await this.deps.banco.comSistema(async (tx) => this.preparar(tx, pessoa));
    if (email !== null) await this.deps.enviador.enviar(email);
  }

  private async preparar(tx: Tx, pessoa: PessoaDoLembrete): Promise<Email | null> {
    const { lembretes, vinculos, central, carta } = this.deps;
    const { organizacaoId, usuarioId } = pessoa;
    const destinatario = await lembretes.destinatario(tx, pessoa);
    if (destinatario === null) return null;
    const pessoas = await vinculos.naEmpresa(tx, { organizacaoId, modulos: MODULOS_COM_PENDENTE });
    const leitor = pessoas.find((candidata) => candidata.usuarioId === usuarioId);
    if (leitor?.pode(PERMISSAO_DE_APROVAR) !== true) return null;
    const { porAssunto, maisAntiga } = await central.resumir(tx, { organizacaoId, leitor });
    return maisAntiga === null ? null : carta.escrever({ ...destinatario, porAssunto, maisAntiga });
  }
}
