import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { DecidirDataValidator } from '../validators/decidir-data.validator.js';
import { GerarAtrasadasValidator } from '../validators/gerar-atrasadas.validator.js';
import { ListarTitulosGeradosValidator } from '../validators/listar-titulos-gerados.validator.js';
import { MudarEstadoValidator } from '../validators/mudar-estado.validator.js';
import { PularAtrasadasValidator } from '../validators/pular-atrasadas.validator.js';
import { codigosDaMudanca, DA_LEITURA, DA_MUDANCA } from './recorrencias.openapi.js';
import {
  AtrasadasPuladasSchema,
  RecorrenciaRetomadaSchema,
  RecorrenciaSchema,
  TituloGeradoSchema,
} from './recorrencias.respostas.js';

const { REQUISICAO_INVALIDA, CONFLITO, REGRA_VIOLADA } = StatusHttp;

const ACESSO =
  'Exige recorrencias.gerenciar e também titulos.ver, com a versao lida (409 estado_alterado com ' +
  'detalhes.versao).';
const TITULOS_FICAM = 'Os títulos já gerados não mudam.';
const DA_TRANSICAO = 'A justificativa é opcional e vai para a auditoria.';

/** Os códigos da mudança, com os conflitos e as regras próprios da rota. */
function codigosDa(conflito: string, regras: readonly string[]): NonNullable<RotaDocumentada['codigos']> {
  const comuns = codigosDaMudanca([]);
  return { ...comuns, [CONFLITO]: [conflito, ...(comuns[CONFLITO] ?? [])], [REGRA_VIOLADA]: regras };
}

const transicao = {
  ...DA_MUDANCA,
  metodo: 'post',
  regras: ['RN-11', 'RN-18'],
  corpo: new MudarEstadoValidator().paraOpenApi(),
} as const;

/** Sem regra própria, não há 422. */
const SEM_REGRA = DA_MUDANCA.erros.filter((erro) => erro !== REGRA_VIOLADA);

function codigosSemRegra(): NonNullable<RotaDocumentada['codigos']> {
  return Object.fromEntries(
    Object.entries(codigosDa('transicao_invalida', [])).filter(
      ([status]) => status !== String(REGRA_VIOLADA),
    ),
  );
}

const PAUSAR: RotaDocumentada = {
  ...transicao,
  caminho: '/recorrencias/:id/pausar',
  operacao: 'recorrencias.pausar',
  resumo: [
    'Pausa a recorrência ativa: nenhum título é gerado até retomar. proximaData continua marcada; bloqueio e',
    'confirmação de duplicidade saem. Outro estado → 409 transicao_invalida.',
    ACESSO,
    DA_TRANSICAO,
    TITULOS_FICAM,
    'Auditado em recorrencia.pausar.',
  ].join(' '),
  resposta: RecorrenciaSchema,
  erros: SEM_REGRA,
  codigos: codigosSemRegra(),
};

const RETOMAR: RotaDocumentada = {
  ...transicao,
  caminho: '/recorrencias/:id/retomar',
  operacao: 'recorrencias.retomar',
  resumo: [
    'Retoma a recorrência pausada, da primeira data válida a partir da maior entre hoje (no fuso da empresa) e a',
    'que estava marcada. O que venceu na pausa não é gerado: datasPuladas traz essas datas, da mais antiga à mais',
    'nova. Se o término não deixa nenhuma data → 422 recorrencia_sem_proxima_data: edite o término ou cancele.',
    'Outro estado → 409 transicao_invalida.',
    ACESSO,
    'A receber, pular ao menos uma data exige justificativa de 10 a 500 caracteres (422',
    'justificativa_obrigatoria com detalhes.motivos: datas_puladas); nos outros casos ela é opcional. Vai para a',
    'auditoria.',
    TITULOS_FICAM,
    'Auditado em recorrencia.retomar, com as datas puladas.',
  ].join(' '),
  regras: ['RN-11', 'RN-17', 'RN-18'],
  resposta: RecorrenciaRetomadaSchema,
  codigos: codigosDa('transicao_invalida', ['recorrencia_sem_proxima_data', 'justificativa_obrigatoria']),
};

const CANCELAR: RotaDocumentada = {
  ...transicao,
  caminho: '/recorrencias/:id/cancelar',
  operacao: 'recorrencias.cancelar',
  resumo: [
    'Cancela a recorrência ativa ou pausada. É definitivo: para voltar, crie outra. proximaData e valorAtual ficam',
    'null. Outro estado → 409 transicao_invalida.',
    ACESSO,
    DA_TRANSICAO,
    TITULOS_FICAM,
    'Auditado em recorrencia.cancelar.',
  ].join(' '),
  resposta: RecorrenciaSchema,
  erros: SEM_REGRA,
  codigos: codigosSemRegra(),
};

const decisao = {
  ...DA_MUDANCA,
  metodo: 'post',
  corpo: new DecidirDataValidator().paraOpenApi(),
  resposta: RecorrenciaSchema,
} as const;

const DA_DECISAO = [
  'data é a proximaData lida: se já é outra → 409 recorrencia_data_divergente com detalhes.proximaData.',
  'Exige justificativa de 10 a 500 caracteres (422 justificativa_obrigatoria).',
];

const PULAR: RotaDocumentada = {
  ...decisao,
  caminho: '/recorrencias/:id/pular',
  operacao: 'recorrencias.pularData',
  resumo: [
    'Pula a próxima data: o título dela não é gerado, e a recorrência segue na seguinte. Só ativa, bloqueada ou',
    'não (422 recorrencia_nao_ativa com detalhes.status).',
    ...DA_DECISAO,
    'Não conta em ocorrenciasMax. Bloqueio e confirmação de duplicidade saem. Pular a última data encerra a',
    'recorrência (status encerrada).',
    ACESSO,
    'Auditado em recorrencia.pular_data e, na última, também em recorrencia.encerrar.',
  ].join(' '),
  regras: ['RN-07b', 'RN-11', 'RN-17', 'RN-18'],
  codigos: codigosDa('recorrencia_data_divergente', ['recorrencia_nao_ativa', 'justificativa_obrigatoria']),
};

const CONFIRMAR_DUPLICIDADE: RotaDocumentada = {
  ...decisao,
  caminho: '/recorrencias/:id/confirmar-duplicidade',
  operacao: 'recorrencias.confirmarDuplicidade',
  resumo: [
    'Confirma que o título da próxima data não é repetido: o bloqueio sai, e o título é gerado em seguida,',
    'em segundo plano: a resposta não espera por ele. Só com bloqueio.codigo possivel_duplicidade (422 recorrencia_sem_duplicidade_a_confirmar).',
    ...DA_DECISAO,
    'Se a data já venceu, o atraso dela também fica liberado.',
    'Vale só para essa data, e cai se ela bloquear por outro motivo antes de o título sair. Exige também titulos.confirmar_duplicidade (403 sem_permissao).',
    ACESSO,
    'Auditado em recorrencia.confirmar_duplicidade.',
  ].join(' '),
  regras: ['RN-07b', 'RN-11', 'RN-17', 'RN-18'],
  codigos: codigosDa('recorrencia_data_divergente', [
    'recorrencia_sem_duplicidade_a_confirmar',
    'justificativa_obrigatoria',
  ]),
};

const SO_COM_ATRASO =
  'Só com bloqueio.codigo atraso_a_conferir: a próxima data venceu há mais de 30 dias, e nada é gerado até a ' +
  'pessoa escolher (422 recorrencia_sem_atraso_a_conferir).';

const GERAR_ATRASADAS: RotaDocumentada = {
  ...DA_MUDANCA,
  metodo: 'post',
  caminho: '/recorrencias/:id/gerar-atrasadas',
  operacao: 'recorrencias.gerarAtrasadas',
  resumo: [
    'Manda gerar todas as datas vencidas até hoje (no fuso da empresa), com o vencimento original. O bloqueio',
    'sai, e os títulos são gerados em seguida, em segundo plano: a resposta não espera por eles. Saem até 100',
    'datas por execução, e o resto, nas rodadas diárias seguintes. Cada título ainda',
    'passa por duplicidade, cadastro e aprovação, e pode bloquear a recorrência por outro motivo.',
    SO_COM_ATRASO,
    ACESSO,
    'Auditado em recorrencia.gerar_atrasadas.',
  ].join(' '),
  regras: ['RN-07b', 'RN-11', 'RN-18'],
  corpo: new GerarAtrasadasValidator().paraOpenApi(),
  resposta: RecorrenciaSchema,
  codigos: { ...codigosDaMudanca([]), [REGRA_VIOLADA]: ['recorrencia_sem_atraso_a_conferir'] },
};

const PULAR_ATRASADAS: RotaDocumentada = {
  ...DA_MUDANCA,
  metodo: 'post',
  caminho: '/recorrencias/:id/pular-atrasadas',
  operacao: 'recorrencias.pularAtrasadas',
  resumo: [
    'Pula as datas vencidas antes de hoje (no fuso da empresa): os títulos delas não são gerados, e a recorrência',
    'segue da primeira data de hoje em diante. datasPuladas traz essas datas, da mais antiga à mais nova. Não',
    'contam em ocorrenciasMax, e fim não anda: se não sobra data, a recorrência encerra (status encerrada).',
    SO_COM_ATRASO,
    'Exige justificativa de 10 a 500 caracteres (422 justificativa_obrigatoria).',
    ACESSO,
    TITULOS_FICAM,
    'Auditado em recorrencia.pular_atrasadas, com as datas puladas, e, se encerrou, também em',
    'recorrencia.encerrar.',
  ].join(' '),
  regras: ['RN-11', 'RN-17', 'RN-18'],
  corpo: new PularAtrasadasValidator().paraOpenApi(),
  resposta: AtrasadasPuladasSchema,
  codigos: {
    ...codigosDaMudanca([]),
    [REGRA_VIOLADA]: ['recorrencia_sem_atraso_a_conferir', 'justificativa_obrigatoria'],
  },
};

const LISTAR_TITULOS: RotaDocumentada = {
  ...DA_LEITURA,
  caminho: '/recorrencias/:id/titulos',
  operacao: 'recorrencias.listarTitulos',
  resumo:
    'Todos os títulos que a recorrência gerou, inclusive os cancelados, da data mais nova à mais antiga, por ' +
    'cursor. Recorrência de outra empresa → 404.',
  consulta: new ListarTitulosGeradosValidator().paraOpenApi(),
  paginada: true,
  resposta: TituloGeradoSchema.array(),
  codigos: { ...DA_LEITURA.codigos, [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'] },
};

export const ROTAS_ESTADOS_DA_RECORRENCIA: readonly RotaDocumentada[] = [
  PAUSAR,
  RETOMAR,
  CANCELAR,
  PULAR,
  CONFIRMAR_DUPLICIDADE,
  GERAR_ATRASADAS,
  PULAR_ATRASADAS,
  LISTAR_TITULOS,
];
