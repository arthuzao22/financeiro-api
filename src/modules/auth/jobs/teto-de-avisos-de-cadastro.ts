import type { PoliticaDeAvisoDeCadastro } from '../../../domain/autenticacao/politica-de-aviso-de-cadastro.js';
import type { Banco } from '../../../infra/db/banco.js';
import type { Logger } from '../../../infra/logger.js';
import { EVENTO_DOCUMENTO_EXISTENTE, EVENTOS_DE_AUTH } from '../eventos/eventos-de-auth.js';
import type { AvisosDeCadastroRepository } from '../repositories/avisos-de-cadastro.repository.js';

export interface DependenciasDoTetoDeAvisos {
  readonly banco: Banco;
  readonly avisos: AvisosDeCadastroRepository;
  readonly politica: PoliticaDeAvisoDeCadastro;
  readonly logger: Logger;
}

const MENSAGEM_DE_DESCARTE = 'aviso do autocadastro descartado: teto diário do destinatário';

/**
 * Teto diário por destinatário dos avisos do autocadastro (S2.5, revisão de segurança), como o
 * teto do convite (D32 (l)): passou de 5 pedidos em 24 h, o worker descarta sem erro (o job conclui)
 * e registra no log só o tipo e, se houver, o id do usuário; nunca o e-mail.
 */
export class TetoDeAvisosDeCadastro {
  constructor(private readonly deps: DependenciasDoTetoDeAvisos) {}

  async permiteUsuario(usuarioId: string): Promise<boolean> {
    const tipo = EVENTOS_DE_AUTH.cadastroContaExistente;
    const desde = this.deps.politica.inicioDaJanela(new Date());
    const quantos = await this.deps.banco.comSistema(async (tx) =>
      this.deps.avisos.contarParaUsuario(tx, { tipo, desde, usuarioId }),
    );
    return this.decidir(quantos, { tipo, usuarioId });
  }

  async permiteEndereco(email: string): Promise<boolean> {
    const tipo = EVENTO_DOCUMENTO_EXISTENTE;
    const desde = this.deps.politica.inicioDaJanela(new Date());
    const quantos = await this.deps.banco.comSistema(async (tx) =>
      this.deps.avisos.contarParaEndereco(tx, { tipo, desde, email }),
    );
    return this.decidir(quantos, { tipo });
  }

  private decidir(quantos: number, contexto: Readonly<Record<string, string>>): boolean {
    if (this.deps.politica.podeEnviar(quantos)) return true;
    this.deps.logger.warn({ ...contexto, pedidosNaJanela: quantos }, MENSAGEM_DE_DESCARTE);
    return false;
  }
}
