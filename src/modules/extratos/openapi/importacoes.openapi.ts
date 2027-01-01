import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ConfirmarImportacaoValidator } from '../validators/confirmar-importacao.validator.js';
import { CriarImportacaoValidator } from '../validators/criar-importacao.validator.js';
import { DescartarImportacaoValidator } from '../validators/descartar-importacao.validator.js';
import { DesfazerImportacaoValidator } from '../validators/desfazer-importacao.validator.js';
import { VerPreviaValidator } from '../validators/ver-previa.validator.js';
import {
  ImportacaoConfirmadaSchema,
  ImportacaoDesfeitaSchema,
  ImportacaoSchema,
  PreviaSchema,
} from './importacoes.respostas.js';

const {
  CRIADO,
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
} = StatusHttp;

const RESUMO_DE_CRIAR = [
  'Pede a leitura de um extrato para uma conta: CSV com mapeamentoId, OFX sem ele. O arquivo já foi enviado e',
  'confirmado em /arquivos, com a categoria extrato. No CSV, a config do modelo é copiada para a importação',
  'na hora: mudar ou desativar o modelo depois não a alcança. Responde 201 na hora, com status',
  'processando: a leitura é feita pelo servidor e o',
  'resultado (pronta ou falhou) sai em GET /importacoes/{id}. Nada entra no extrato antes de confirmar. Uma',
  'importação aberta (processando ou pronta) por conta; a que passou de 7 dias dá lugar à nova. O mesmo',
  'arquivo pode ser importado de novo: as linhas que já entraram aparecem como ja_importada. Ordem das',
  'recusas: 422 arquivo_inexistente (ou de outra empresa), arquivo_nao_confirmado ou',
  'arquivo_de_outra_categoria, com detalhes.arquivoId; 422 arquivo_de_outro_formato, com detalhes.campo e',
  'detalhes.esperado (OFX: application/x-ofx ou text/plain; CSV: text/csv ou text/plain); 422',
  'conta_inexistente (ou de outra empresa),',
  'conta_inativa ou conta_nao_aceita_extrato (caixa), com detalhes.contaId; 422 mapeamento_csv_inexistente',
  '(ou de outra empresa), mapeamento_csv_de_outra_conta ou mapeamento_csv_inativo, com',
  'detalhes.mapeamentoId; 409 importacao_em_andamento com',
  'detalhes.importacaoId, a aberta; 422 limite_diario_de_importacoes, com detalhes.limite: 50 por dia por',
  'empresa, no fuso dela, também as descartadas e as que falharam (avise para tentar no dia seguinte). A resposta fica guardada por 48 h com a Idempotency-Key, inclusive a',
  'recusa 4xx: tentar de novo depois de uma recusa exige chave nova. Auditoria: importacao.criar. Limite de',
  'escritas compartilhado com os títulos (30 por minuto).',
].join(' ');

const RESUMO_DE_VER = [
  'A importação e a pré-visualização das linhas do arquivo, na ordem dele, por cursor e com filtro opcional',
  'por situacao: nova; ja_importada (já está no extrato, não entra de novo); possivel_duplicada (a pessoa',
  'decide, veja motivo); ignorada (não entra, veja motivo). Nada some calado: toda linha do arquivo aparece.',
  'Enquanto o status é processando, consulte de novo a cada poucos segundos; em falhou, falha diz o motivo.',
  'Contadores, avisos, conta e saldo são da importação inteira e vêm em todas as páginas. O saldo informado',
  'pelo banco é comparado com o que a conta teria: diferença é só aviso.',
].join(' ');

const ACESSO_NA_ESPERA =
  'Quem perde o módulo ou a permissão enquanto o pedido espera a conta recebe 403, e nada é gravado.';

const RESUMO_DE_CONFIRMAR = [
  'Leva ao extrato da conta todas as linhas novas e as possíveis duplicadas escolhidas em duplicadasAceitas',
  '(pela posicao). Não muda saldo, livro, DRE nem fluxo de caixa. As já importadas e as ignoradas não',
  'entram; sem nenhuma linha a levar, confirma com 0. Ordem das recusas: 404; 409 estado_alterado, com',
  'detalhes.versao; 409 transicao_invalida (só a pronta se confirma); 422 importacao_expirada; 422',
  'conta_divergente_nao_confirmada (contaDoArquivo.situacao diverge sem aceitarContaDivergente); 422',
  'conta_inativa ou conta_nao_aceita_extrato; 409 previa_desatualizada (a data de corte ou os dados da conta',
  'mudaram e a prévia já não vale: descarte e importe de novo); 422 duplicadas_sem_decisao, com',
  'detalhes.quantidade; 422 linha_nao_e_possivel_duplicada, com detalhes.posicoes; 422',
  'justificativa_obrigatoria. Recusada, nada é gravado. Enquanto a conta tiver linha de extrato não desfeita,',
  'tipo, saldo inicial e data de corte dela não mudam.',
  ACESSO_NA_ESPERA,
  'A resposta fica guardada por 48 h com a Idempotency-Key, inclusive a recusa 4xx: tentar de novo depois de',
  'uma recusa exige chave nova. Auditoria: importacao.confirmar.',
].join(' ');

const RESUMO_DE_DESCARTAR = [
  'Desiste de uma importação processando ou pronta, mesmo vencida ou de conta inativa, e libera a conta para',
  'outra. Nada entra no extrato. Ordem das recusas: 404; 409 estado_alterado, com detalhes.versao; 409',
  'transicao_invalida.',
  ACESSO_NA_ESPERA,
  'A resposta fica guardada por 48 h com a Idempotency-Key, inclusive a recusa 4xx: tentar de novo depois de',
  'uma recusa exige chave nova. Auditoria: importacao.descartar.',
].join(' ');

const RESUMO_DE_DESFAZER = [
  'Tira do extrato todas as linhas de uma importação confirmada, também de conta inativa. As linhas ficam no',
  'histórico, e o mesmo arquivo pode ser importado de novo. Não muda saldo, livro, DRE nem fluxo de caixa.',
  'Leia reimportar na resposta: são as importações que contavam com estas linhas. Ordem das recusas: 404;',
  '409 estado_alterado, com detalhes.versao; 409 transicao_invalida; 422 importacao_com_conciliacao',
  '(uma linha conciliada basta: desfaça a conciliação antes); 422 importacao_com_lancamento, com',
  'detalhes.quantidade e detalhes.movimentacaoIds (até 100): movimentações criadas a partir do extrato que',
  'estiveram com linhas desta importação, foram desconciliadas e continuam no livro. Reimportado o arquivo, o',
  'mesmo dinheiro poderia ser lançado duas vezes: estorne cada uma (na data dela, para as duas ficarem no',
  'mesmo mês) ou, se ela é de linha de outra importação, concilie-a de novo, com essa linha; em conta',
  'inativa, reative a conta antes, porque estornar e conciliar exigem conta ativa; nas duas',
  'recusas, desfazer também sai de acoesPermitidas; 409 importacao_em_andamento, com',
  'detalhes.importacaoId (outra processando ou pronta na conta, mesmo vencida: descarte-a antes); 422',
  'justificativa_obrigatoria.',
  ACESSO_NA_ESPERA,
  'A resposta fica guardada por 48 h com a Idempotency-Key, inclusive a recusa 4xx: tentar de novo depois de',
  'uma recusa exige chave nova. Auditoria: importacao.desfazer.',
].join(' ');

const COMUNS = {
  [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
  [LIMITE_EXCEDIDO]: ['limite_excedido'],
};
const SEM_ACESSO = ['sem_organizacao_ativa', 'modulo_inativo', 'sem_permissao'];

/** POST /importacoes (S7.3b). */
const CRIAR: RotaDocumentada = {
  metodo: 'post',
  caminho: '/importacoes',
  operacao: 'importacoes.criar',
  tag: 'Extratos',
  resumo: RESUMO_DE_CRIAR,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'extratos.importar',
  regras: ['RN-07c', 'RN-18'],
  idempotente: true,
  corpo: new CriarImportacaoValidator().paraOpenApi(),
  resposta: ImportacaoSchema,
  sucesso: CRIADO,
  erros: [
    REQUISICAO_INVALIDA,
    NAO_AUTENTICADO,
    PROIBIDO,
    CONFLITO,
    REGRA_VIOLADA,
    LIMITE_EXCEDIDO,
    INDISPONIVEL,
  ],
  codigos: {
    ...COMUNS,
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [PROIBIDO]: ['csrf_invalido', ...SEM_ACESSO],
    [CONFLITO]: ['importacao_em_andamento', 'idempotencia_conflito', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: [
      'arquivo_inexistente',
      'arquivo_nao_confirmado',
      'arquivo_de_outra_categoria',
      'arquivo_de_outro_formato',
      'conta_inexistente',
      'conta_inativa',
      'conta_nao_aceita_extrato',
      'mapeamento_csv_inexistente',
      'mapeamento_csv_de_outra_conta',
      'mapeamento_csv_inativo',
      'limite_diario_de_importacoes',
    ],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};

/** GET /importacoes/:id (S7.3b). */
const VER: RotaDocumentada = {
  metodo: 'get',
  caminho: '/importacoes/:id',
  operacao: 'importacoes.obter',
  tag: 'Extratos',
  resumo: RESUMO_DE_VER,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'extratos.importar',
  regras: ['RN-06', 'RN-07c'],
  consulta: new VerPreviaValidator().paraOpenApi(),
  paginada: true,
  resposta: PreviaSchema,
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
  codigos: {
    ...COMUNS,
    [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
    [PROIBIDO]: SEM_ACESSO,
    [NAO_ENCONTRADO]: ['nao_encontrado'],
  },
};

/** O que cada ação sobre uma importação tem de seu; o resto é igual nas três. */
interface AcaoDocumentada extends Pick<
  RotaDocumentada,
  'operacao' | 'resumo' | 'regras' | 'corpo' | 'resposta'
> {
  readonly caminho: string;
}

/** Códigos só dela, no 409 e no 422. */
interface RecusasDaAcao {
  readonly conflitos: readonly string[];
  readonly recusas: readonly string[];
}

function codigosDe({ conflitos, recusas }: RecusasDaAcao): Readonly<Record<number, readonly string[]>> {
  return {
    ...COMUNS,
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [PROIBIDO]: ['csrf_invalido', ...SEM_ACESSO],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: [
      'estado_alterado',
      'transicao_invalida',
      ...conflitos,
      'idempotencia_conflito',
      'requisicao_em_andamento',
    ],
    ...(recusas.length > 0 && { [REGRA_VIOLADA]: recusas }),
    [INDISPONIVEL]: ['limite_indisponivel'],
  };
}

function acao(propria: AcaoDocumentada, recusasDela: RecusasDaAcao): RotaDocumentada {
  const deRegra = recusasDela.recusas.length > 0 ? [REGRA_VIOLADA] : [];
  return {
    ...propria,
    metodo: 'post',
    tag: 'Extratos',
    acesso: 'sessao',
    modulo: 'bancario',
    permissao: 'extratos.importar',
    idempotente: true,
    erros: [
      ...[REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, CONFLITO],
      ...deRegra,
      ...[LIMITE_EXCEDIDO, INDISPONIVEL],
    ],
    codigos: codigosDe(recusasDela),
  };
}

const CONFIRMAR = acao(
  {
    caminho: '/importacoes/:id/confirmar',
    operacao: 'importacoes.confirmar',
    resumo: RESUMO_DE_CONFIRMAR,
    regras: ['RN-07c', 'RN-17', 'RN-18'],
    corpo: new ConfirmarImportacaoValidator().paraOpenApi(),
    resposta: ImportacaoConfirmadaSchema,
  },
  {
    conflitos: ['previa_desatualizada'],
    recusas: [
      'importacao_expirada',
      'conta_divergente_nao_confirmada',
      'conta_inativa',
      'conta_nao_aceita_extrato',
      'duplicadas_sem_decisao',
      'linha_nao_e_possivel_duplicada',
      'justificativa_obrigatoria',
    ],
  },
);

const DESCARTAR = acao(
  {
    caminho: '/importacoes/:id/descartar',
    operacao: 'importacoes.descartar',
    resumo: RESUMO_DE_DESCARTAR,
    regras: ['RN-07c', 'RN-18'],
    corpo: new DescartarImportacaoValidator().paraOpenApi(),
    resposta: ImportacaoSchema,
  },
  {
    conflitos: [],
    recusas: [],
  },
);

const DESFAZER = acao(
  {
    caminho: '/importacoes/:id/desfazer',
    operacao: 'importacoes.desfazer',
    resumo: RESUMO_DE_DESFAZER,
    regras: ['RN-07c', 'RN-17', 'RN-18'],
    corpo: new DesfazerImportacaoValidator().paraOpenApi(),
    resposta: ImportacaoDesfeitaSchema,
  },
  {
    conflitos: ['importacao_em_andamento'],
    recusas: ['importacao_com_conciliacao', 'importacao_com_lancamento', 'justificativa_obrigatoria'],
  },
);

/** Importação de extrato (S7.3b e S7.4). */
export const ROTAS_IMPORTACOES: readonly RotaDocumentada[] = [CRIAR, VER, CONFIRMAR, DESCARTAR, DESFAZER];
