import type { Papel } from '../permissoes/catalogo.js';
import { regraInvalida, type MotivoDaRegraInvalida } from './regra-invalida.js';

/** Quem decide: o usuário e o papel dele na empresa, lidos na hora da decisão. */
export interface Aprovador {
  readonly usuarioId: string;
  readonly papel: Papel;
}

export interface DadosDoNivel {
  /** Posição na alçada, a partir de 1. */
  readonly ordem: number;
  readonly aprovacoesMinimas: number;
  /** Pessoas nomeadas; vazio quando o nível é de um papel. */
  readonly usuarioIds: readonly string[];
  readonly papel: Papel | null;
}

type Verificacao = readonly [MotivoDaRegraInvalida, (dados: DadosDoNivel) => boolean];

/** Na ordem em que recusam: cada item é [motivo, "o nível tem este defeito"]. */
const DEFEITOS: readonly Verificacao[] = [
  [
    'minimo_invalido',
    (dados) => !Number.isSafeInteger(dados.aprovacoesMinimas) || dados.aprovacoesMinimas < 1,
  ],
  ['pessoas_e_papel_juntos', (dados) => dados.usuarioIds.length > 0 && dados.papel !== null],
  ['nenhum_aprovador', (dados) => dados.usuarioIds.length === 0 && dados.papel === null],
  ['pessoa_repetida', (dados) => new Set(dados.usuarioIds).size !== dados.usuarioIds.length],
  [
    'minimo_maior_que_pessoas',
    (dados) => dados.papel === null && dados.aprovacoesMinimas > dados.usuarioIds.length,
  ],
];

/**
 * Um nível da alçada: pessoas nomeadas OU um papel, com o mínimo de aprovações. Imutável; nasce
 * válido (422 `regra_de_aprovacao_invalida`). Guarda o papel, não quem o tem: isso muda com o tempo.
 */
export class Nivel {
  readonly ordem: number;
  readonly aprovacoesMinimas: number;
  readonly usuarioIds: readonly string[];
  readonly papel: Papel | null;

  private constructor(dados: DadosDoNivel) {
    this.ordem = dados.ordem;
    this.aprovacoesMinimas = dados.aprovacoesMinimas;
    this.usuarioIds = [...dados.usuarioIds];
    this.papel = dados.papel;
  }

  static de(dados: DadosDoNivel): Nivel {
    const defeito = DEFEITOS.find(([, temDefeito]) => temDefeito(dados));
    if (defeito !== undefined) throw regraInvalida(defeito[0]);
    return new Nivel(dados);
  }

  /** A pessoa está entre os aprovadores do nível (nomeada ou pelo papel). */
  inclui(aprovador: Aprovador): boolean {
    return this.papel === aprovador.papel || this.usuarioIds.includes(aprovador.usuarioId);
  }

  /** Quantas aprovações faltam para o mínimo; nunca negativo. */
  faltam(aprovacoes: number): number {
    return Math.max(0, this.aprovacoesMinimas - aprovacoes);
  }

  atingido(aprovacoes: number): boolean {
    return this.faltam(aprovacoes) === 0;
  }
}
