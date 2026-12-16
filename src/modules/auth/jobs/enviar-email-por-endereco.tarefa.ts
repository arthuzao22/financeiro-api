import type { Email, EnviadorDeEmail } from '../../../infra/email/enviador-de-email.js';
import type { PoliticaDeRetentativa, TarefaDaFila } from '../../../infra/jobs/tarefa-da-fila.js';
import {
  FILA_DE_EMAIL_POR_ENDERECO,
  PedidoDeEmailPorEndereco,
  type TipoDeEmailPorEndereco,
} from '../eventos/eventos-de-auth.js';

/**
 * Monta o e-mail de um tipo para um endereço (sem usuário a reler); null quando não há o que
 * enviar (ex.: teto diário do destinatário).
 */
export type CartaPorEndereco = (email: string) => Email | null | Promise<Email | null>;

/**
 * Job `auth.enviar-email-por-endereco` (S2.5): e-mails para um endereço que pode não ter conta
 * (o aviso de documento já cadastrado do autocadastro). Sem token; a carta pode consultar o teto
 * diário e não devolver nada (conclui sem erro). Falha no SMTP lança erro e o pg-boss refaz (pelo
 * menos uma vez).
 */
export class EnviarEmailPorEndereco implements TarefaDaFila {
  readonly fila = FILA_DE_EMAIL_POR_ENDERECO;

  constructor(
    private readonly cartas: ReadonlyMap<TipoDeEmailPorEndereco, CartaPorEndereco>,
    private readonly enviador: EnviadorDeEmail,
    readonly retentativa: PoliticaDeRetentativa,
  ) {}

  async executar(dados: unknown): Promise<void> {
    const { tipo, email } = PedidoDeEmailPorEndereco.parse(dados);
    const carta = this.cartas.get(tipo);
    if (carta === undefined) return;
    const pronto = await carta(email);
    if (pronto !== null) await this.enviador.enviar(pronto);
  }
}
