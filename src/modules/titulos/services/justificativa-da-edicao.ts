import type { CampoSensivel } from '../../../domain/titulos/campos-sensiveis.js';
import { descontoCriadoOuAumentado } from '../../../domain/titulos/desconto-na-edicao.js';
import type { PlanoDeEdicao } from '../../../domain/titulos/edicao-do-titulo.js';
import type { DetalhesErro } from '../../../shared/errors/index.js';
import { apararJustificativa, exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type { DadosDoTitulo } from '../repositories/titulos.repository.js';

const MOTIVO_DO_DESCONTO = 'desconto_criado_ou_aumentado';

export interface EdicaoAJustificar {
  readonly antes: DadosDoTitulo;
  readonly plano: PlanoDeEdicao;
  readonly camposSensiveis: readonly CampoSensivel[];
}

/** O que torna a justificativa obrigatória; vazio = nada. */
function motivosDa({ antes, plano, camposSensiveis }: EdicaoAJustificar): DetalhesErro {
  return {
    ...(antes.aprovadoEm !== null && camposSensiveis.length > 0 && { camposSensiveis }),
    ...(descontoCriadoOuAumentado(antes, plano) && { motivo: MOTIVO_DO_DESCONTO }),
  };
}

/**
 * RN-17: mudar campo sensível de título aprovado (D64 b) e criar ou aumentar o desconto de título a receber,
 * aprovado ou não (D94), exigem justificativa → 422 com `detalhes.camposSensiveis` e `detalhes.motivo`, cada
 * um só no seu caso. Enviada sem ser exigida, vai para a auditoria do mesmo jeito.
 */
export function justificativaDaEdicao(edicao: EdicaoAJustificar, texto: string | undefined): string | null {
  const motivos = motivosDa(edicao);
  if (Object.keys(motivos).length > 0) return exigirJustificativa(texto, motivos);
  const aparada = apararJustificativa(texto);
  return aparada === '' ? null : aparada;
}
