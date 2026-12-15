import type { Cifrador } from '../../../domain/autenticacao/cifrador.js';
import type { Totp } from '../../../domain/autenticacao/totp.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco } from '../../../infra/db/banco.js';
import type { SegundoFatorRepository } from '../repositories/segundo-fator.repository.js';
import type { SessoesRepository } from '../repositories/sessoes.repository.js';
import type { UsuariosRepository } from '../repositories/usuarios.repository.js';

export interface DependenciasResetDeSegundoFator {
  readonly banco: Banco;
  readonly segundoFator: SegundoFatorRepository;
  readonly sessoes: SessoesRepository;
  readonly usuarios: UsuariosRepository;
  readonly cifrador: Cifrador;
  readonly totp: Totp;
  readonly auditor: Auditor;
  /** Quem roda o script (vai para `depois.operador` da auditoria). */
  readonly operador: OperadorDoReset;
}

/** Usuário do sistema operacional e máquina de onde o reset foi feito. */
export interface OperadorDoReset {
  readonly usuario: string;
  readonly host: string;
}

/** O que aconteceu: o script escreve a mensagem de cada caso. */
export type ResultadoDoReset = 'resetado' | 'sem_cadastro' | 'usuario_inexistente';

export interface ResetFeito {
  readonly resultado: ResultadoDoReset;
  /** Sessões abertas revogadas (0 quando nada foi resetado). */
  readonly sessoesRevogadas: number;
}

/**
 * Reset do 2FA pelo operador (S2.4a, D36), só pelo script `plataforma:resetar-2fa` em `comSistema`.
 * Segredo novo cifrado (a coluna não aceita nulo), cadastro de volta a pendente, sem códigos, e
 * todas as sessões do usuário revogadas; auditoria `auth.segundo_fator.resetado` (ator: sistema;
 * `depois.operador` com o usuário do SO e a máquina de quem rodou o script).
 * O usuário refaz o cadastro no próximo login.
 */
export class ResetDeSegundoFatorService {
  constructor(private readonly deps: DependenciasResetDeSegundoFator) {}

  async resetar(email: string): Promise<ResetFeito> {
    const { banco, usuarios } = this.deps;
    return banco.comSistema(async (tx): Promise<ResetFeito> => {
      const usuarioId = await usuarios.obterIdPorEmail(tx, email);
      if (usuarioId === null) return { resultado: 'usuario_inexistente', sessoesRevogadas: 0 };
      if ((await this.deps.segundoFator.obterParaAlterar(tx, usuarioId)) === null) {
        return { resultado: 'sem_cadastro', sessoesRevogadas: 0 };
      }
      const segredoCifrado = this.deps.cifrador.cifrar(this.deps.totp.gerarSegredo(), usuarioId);
      await this.deps.segundoFator.resetar(tx, { usuarioId, segredoCifrado });
      const sessoesRevogadas = await this.deps.sessoes.revogarTodas(tx, usuarioId);
      await this.deps.auditor.registrar(tx, {
        organizacaoId: null,
        usuarioId: null,
        acao: 'auth.segundo_fator.resetado',
        entidadeTipo: 'usuario_segundo_fator',
        entidadeId: usuarioId,
        depois: { sessoesRevogadas, operador: { ...this.deps.operador } },
        origem: null,
      });
      return { resultado: 'resetado', sessoesRevogadas };
    });
  }
}
