import type { CadastroDoSegundoFator } from '../repositories/segundo-fator.repository.js';

/** GET /auth/segundo-fator: nunca o segredo nem os códigos. */
export interface SituacaoDoSegundoFatorDto {
  /** O 2FA está ativado (cadastro pendente conta como não cadastrado). */
  readonly cadastrado: boolean;
  readonly ativadoEm: string | null;
  /** Códigos de recuperação ainda não usados (0 sem cadastro ativo). */
  readonly codigosRestantes: number;
  readonly sessaoConfirmada: boolean;
}

/** Segredo e URI do QR code: devolvidos uma única vez, no início do cadastro. */
export interface CadastroIniciadoDto {
  readonly segredo: string;
  readonly otpauthUri: string;
}

/** Os 10 códigos em claro: devolvidos uma única vez (ativação ou regeneração). */
export interface CodigosDeRecuperacaoDto {
  readonly codigosRecuperacao: readonly string[];
}

export interface CadastroConfirmadoDto extends CodigosDeRecuperacaoDto {
  readonly sessaoConfirmada: true;
}

export interface SessaoConfirmadaDto {
  readonly sessaoConfirmada: true;
  readonly codigosRestantes: number;
}

/** DTOs do 2FA do próprio usuário (S2.4a). */
export class SegundoFatorMapper {
  situacao(cadastro: CadastroDoSegundoFator | null, sessaoConfirmada: boolean): SituacaoDoSegundoFatorDto {
    const ativadoEm = cadastro?.ativadoEm ?? null;
    if (ativadoEm === null) {
      return { cadastrado: false, ativadoEm: null, codigosRestantes: 0, sessaoConfirmada };
    }
    const codigosRestantes = cadastro?.quantidadeDeCodigos ?? 0;
    return { cadastrado: true, ativadoEm: ativadoEm.toISOString(), codigosRestantes, sessaoConfirmada };
  }
}
