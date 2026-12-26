import type { CampoSensivel } from '../../../domain/titulos/campos-sensiveis.js';
import { descontoCriadoOuAumentado } from '../../../domain/titulos/desconto-na-edicao.js';
import type { PlanoDeEdicao } from '../../../domain/titulos/edicao-do-titulo.js';
import { valorReduzido } from '../../../domain/titulos/reducao-na-edicao.js';
import type { DetalhesErro } from '../../../shared/errors/index.js';
import { apararJustificativa, exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type { DadosDoTitulo } from '../repositories/titulos.repository.js';

export interface EdicaoAJustificar {
  readonly antes: DadosDoTitulo;
  readonly plano: PlanoDeEdicao;
  readonly camposSensiveis: readonly CampoSensivel[];
}

type Motivo = 'desconto_criado_ou_aumentado' | 'valor_reduzido';

/** O que diminui o que o cliente deve, na ordem de `detalhes.motivos` (D94, D96). */
const MOTIVOS: readonly (readonly [Motivo, (antes: DadosDoTitulo, plano: PlanoDeEdicao) => boolean])[] = [
  ['desconto_criado_ou_aumentado', descontoCriadoOuAumentado],
  ['valor_reduzido', valorReduzido],
];

/** O que torna a justificativa obrigatória; vazio = nada. */
function exigenciasDa({ antes, plano, camposSensiveis }: EdicaoAJustificar): DetalhesErro {
  const motivos = MOTIVOS.filter(([, vale]) => vale(antes, plano)).map(([motivo]) => motivo);
  return {
    ...(antes.aprovadoEm !== null && camposSensiveis.length > 0 && { camposSensiveis }),
    ...(motivos.length > 0 && { motivos }),
  };
}

/**
 * RN-17: exigem justificativa mudar campo sensível de título aprovado (D64 b) e, no título a receber,
 * aprovado ou não, criar ou aumentar o desconto (D94) ou reduzir o valor (D96) → 422 com
 * `detalhes.camposSensiveis` e `detalhes.motivos`, cada um só no seu caso. Enviada sem ser exigida, vai para
 * a auditoria do mesmo jeito.
 */
export function justificativaDaEdicao(edicao: EdicaoAJustificar, texto: string | undefined): string | null {
  const exigencias = exigenciasDa(edicao);
  if (Object.keys(exigencias).length > 0) return exigirJustificativa(texto, exigencias);
  const aparada = apararJustificativa(texto);
  return aparada === '' ? null : aparada;
}
