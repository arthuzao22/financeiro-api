import type { EnviadorDeEmail } from '../../../infra/email/enviador-de-email.js';
import type { PoliticaDeRetentativa, TarefaDaFila } from '../../../infra/jobs/tarefa-da-fila.js';
import {
  FILA_DE_EMAIL_DE_AUTH,
  PedidoDeEmailDeAuth,
  type TipoDeEmailDeAuth,
} from '../eventos/eventos-de-auth.js';
import type { PreparadorDeEmail } from './preparador-de-email.js';

/**
 * Job `auth.enviar-email`: monta o e-mail pelo tipo (um `PreparadorDeEmail` por tipo) e envia.
 * Falha no SMTP lança erro e o pg-boss refaz (pelo menos uma vez); cada nova tentativa de
 * redefinição emite outro link, que anula o anterior. Sem nada a enviar, conclui sem erro.
 */
export class EnviarEmailDeAuth implements TarefaDaFila {
  readonly fila = FILA_DE_EMAIL_DE_AUTH;

  constructor(
    private readonly preparadores: ReadonlyMap<TipoDeEmailDeAuth, PreparadorDeEmail>,
    private readonly enviador: EnviadorDeEmail,
    readonly retentativa: PoliticaDeRetentativa,
  ) {}

  async executar(dados: unknown): Promise<void> {
    const { tipo, usuarioId, organizacaoId } = PedidoDeEmailDeAuth.parse(dados);
    const preparador = this.preparadores.get(tipo);
    if (preparador === undefined) return;
    const email = await preparador.preparar(usuarioId, organizacaoId);
    if (email !== null) await this.enviador.enviar(email);
  }
}
