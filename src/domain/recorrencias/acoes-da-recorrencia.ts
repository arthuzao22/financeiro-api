import type { AtorDaTransicao } from '../estados/tipos.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import {
  esperaConfirmacao,
  proximaDataAoRetomar,
  type RecorrenciaComProximaData,
  temAtrasoAConferir,
} from './decisao-da-proxima-data.js';
import { maquinaDaRecorrencia } from './recorrencia.maquina.js';
import { MAXIMO_DE_VALORES } from './valores-da-recorrencia.js';

/** O que o painel pode oferecer para a recorrência. */
export const ACOES_DA_RECORRENCIA_NO_PAINEL = [
  'editar',
  'alterar_valor',
  'pausar',
  'retomar',
  'cancelar',
  'pular_data',
  'confirmar_duplicidade',
  'gerar_atrasadas',
  'pular_atrasadas',
] as const;
export type AcaoDaRecorrenciaNoPainel = (typeof ACOES_DA_RECORRENCIA_NO_PAINEL)[number];

export interface RecorrenciaNoPainel extends RecorrenciaComProximaData {
  readonly valores: readonly unknown[];
}

/** Quem vê, e o dia de hoje na empresa: retomar depende dele. */
export interface VisaoDaRecorrencia {
  readonly ator: AtorDaTransicao;
  readonly hoje: DataDeNegocio;
}

type Criterio = (recorrencia: RecorrenciaNoPainel, ator: AtorDaTransicao) => boolean;

const editavel: Criterio = ({ status }) => !maquinaDaRecorrencia.ehFinal(status);

/** O que não muda o estado; as demais vêm da máquina. */
const FORA_DA_MAQUINA: Readonly<Partial<Record<AcaoDaRecorrenciaNoPainel, Criterio>>> = {
  editar: editavel,
  alterar_valor: (recorrencia, ator) =>
    editavel(recorrencia, ator) && recorrencia.valores.length < MAXIMO_DE_VALORES,
  pular_data: ({ status }) => status === 'ativa',
  confirmar_duplicidade: (recorrencia, ator) =>
    ator.pode('titulos.confirmar_duplicidade') && esperaConfirmacao(recorrencia),
  gerar_atrasadas: temAtrasoAConferir,
  pular_atrasadas: temAtrasoAConferir,
};

/** `acoesPermitidas`: só o que a rota aceitaria agora. Toda escrita pede as duas permissões (D119 a). */
export function acoesDaRecorrencia(
  recorrencia: RecorrenciaNoPainel,
  { ator, hoje }: VisaoDaRecorrencia,
): AcaoDaRecorrenciaNoPainel[] {
  if (!ator.pode('recorrencias.gerenciar') || !ator.pode('titulos.ver')) return [];
  const daMaquina: ReadonlySet<string> = new Set(
    maquinaDaRecorrencia.acoesPermitidas({
      estado: recorrencia.status,
      contexto: { temProximaData: proximaDataAoRetomar(recorrencia, hoje) !== null },
      ator,
      origem: 'painel',
    }),
  );
  return ACOES_DA_RECORRENCIA_NO_PAINEL.filter((acao) => {
    const criterio = FORA_DA_MAQUINA[acao];
    return criterio === undefined ? daMaquina.has(acao) : criterio(recorrencia, ator);
  });
}
