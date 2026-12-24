import { nivelBloqueado } from '../../../domain/aprovacoes/nivel-bloqueado.js';
import type { SolicitacaoEmDecisao } from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import {
  chaveDoNivel,
  idsDoAviso,
  type AvisoDeAprovacao,
  type AvisoPronto,
  type ContextoDoAviso,
} from './aviso-de-aprovacao.js';
import type { TextosDaAprovacao } from './textos-da-aprovacao.js';

export const TIPO_SEM_APROVADOR = 'aprovacao_sem_aprovador';

/**
 * Um nível, atual ou futuro, que as pessoas de hoje não cumprem (D61 g): para os administradores que veem
 * títulos, também o autor da mudança, porque só eles resolvem. No excesso, quem pediu também não conta.
 */
export class AvisoSemAprovador implements AvisoDeAprovacao {
  constructor(private readonly textos: Omit<TextosDaAprovacao, 'pendente'>) {}

  montar(contexto: ContextoDoAviso): AvisoPronto | null {
    const { emDecisao, administradores } = contexto;
    if (emDecisao === null) return null;
    const bloqueado = this.bloqueadoEm(emDecisao, contexto);
    if (bloqueado === null) return null;
    const nivelAtual = String(emDecisao.nivelAtual);
    return {
      usuarioIds: administradores.filter(({ podeVer }) => podeVer).map(({ usuarioId }) => usuarioId),
      aviso: {
        tipo: TIPO_SEM_APROVADOR,
        titulo: this.textos.semAprovador(contexto.alvo),
        corpo: `${this.situacaoDo(bloqueado, emDecisao)} ${this.textos.oQueFazer}`,
        dados: { ...idsDoAviso(contexto), nivel: String(bloqueado), nivelAtual },
        chave: chaveDoNivel(contexto, bloqueado),
      },
    };
  }

  /** O nível já parou a aprovação ou vai parar quando ela chegar nele. */
  private situacaoDo(nivel: number, { nivelAtual }: SolicitacaoEmDecisao): string {
    const como = nivel > nivelAtual ? 'vai parar' : 'está parado';
    const motivo = 'não há pessoas suficientes que possam aprovar';
    return `${this.textos.oQuePara} ${como} no nível ${String(nivel)}: ${motivo}.`;
  }

  private bloqueadoEm(emDecisao: SolicitacaoEmDecisao, { aprovadores }: ContextoDoAviso): number | null {
    const niveis = emDecisao.niveis.map((nivel) => ({
      nivel,
      elegiveis: aprovadores.filter((pessoa) => nivel.inclui(pessoa)).map(({ usuarioId }) => usuarioId),
    }));
    return nivelBloqueado({ ...emDecisao, niveis });
  }
}
