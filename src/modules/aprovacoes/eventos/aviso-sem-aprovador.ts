import { nivelBloqueado } from '../../../domain/aprovacoes/nivel-bloqueado.js';
import type { SolicitacaoEmDecisao } from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import {
  chaveDoNivel,
  idsDoAviso,
  type AvisoDeAprovacao,
  type AvisoPronto,
  type ContextoDoAviso,
} from './aviso-de-aprovacao.js';
import { nomeNoAviso } from './texto-dos-avisos.js';

export const TIPO_SEM_APROVADOR = 'aprovacao_sem_aprovador';

const O_QUE_FAZER =
  'Ajuste a equipe, ou mude a regra de aprovação e a reaplique ao título. Sem isso, a aprovação não termina.';

/** O nível já parou o título ou vai parar quando a aprovação chegar nele. */
function situacaoDo(nivel: number, { nivelAtual }: SolicitacaoEmDecisao): string {
  const qual = String(nivel);
  const motivo = 'não há pessoas suficientes que possam aprovar';
  if (nivel > nivelAtual) return `O título vai parar no nível ${qual}: ${motivo}.`;
  return `O título está parado no nível ${qual}: ${motivo}.`;
}

/**
 * Um nível, atual ou futuro, que as pessoas de hoje não cumprem (D61 g): para os administradores que veem
 * títulos, também o autor da mudança, porque só eles resolvem.
 */
export class AvisoSemAprovador implements AvisoDeAprovacao {
  montar(contexto: ContextoDoAviso): AvisoPronto | null {
    const { emDecisao, titulo, administradores } = contexto;
    if (emDecisao === null) return null;
    const bloqueado = this.bloqueadoEm(emDecisao, contexto);
    if (bloqueado === null) return null;
    const nivelAtual = String(emDecisao.nivelAtual);
    return {
      usuarioIds: administradores.filter(({ podeVer }) => podeVer).map(({ usuarioId }) => usuarioId),
      aviso: {
        tipo: TIPO_SEM_APROVADOR,
        titulo: `Falta quem aprove o título ${nomeNoAviso(titulo.descricao)}`,
        corpo: `${situacaoDo(bloqueado, emDecisao)} ${O_QUE_FAZER}`,
        dados: { ...idsDoAviso(contexto), nivel: String(bloqueado), nivelAtual },
        chave: chaveDoNivel(contexto, bloqueado),
      },
    };
  }

  private bloqueadoEm(emDecisao: SolicitacaoEmDecisao, { aprovadores }: ContextoDoAviso): number | null {
    const niveis = emDecisao.niveis.map((nivel) => ({
      nivel,
      elegiveis: aprovadores.filter((pessoa) => nivel.inclui(pessoa)).map(({ usuarioId }) => usuarioId),
    }));
    return nivelBloqueado({ ...emDecisao, niveis });
  }
}
