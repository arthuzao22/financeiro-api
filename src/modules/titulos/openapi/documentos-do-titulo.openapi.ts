import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AnexarArquivoValidator } from '../validators/anexar-arquivo.validator.js';
import { RegistrarNotaFiscalValidator } from '../validators/registrar-nota-fiscal.validator.js';
import { TituloSchema } from './titulos.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
  CRIADO,
  OK,
} = StatusHttp;

const TAG = 'Títulos';
const ERROS = [
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
];
const COMUNS = {
  [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
  [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
  [PROIBIDO]: ['csrf_invalido', 'sem_organizacao_ativa', 'sem_permissao'],
  [NAO_ENCONTRADO]: ['nao_encontrado'],
  [LIMITE_EXCEDIDO]: ['limite_excedido'],
  [INDISPONIVEL]: ['limite_indisponivel'],
};
const IDEMPOTENCIA = ['idempotencia_conflito', 'requisicao_em_andamento'];
const DO_ARQUIVO = ['arquivo_inexistente', 'arquivo_nao_confirmado', 'arquivo_de_outra_categoria'];
const QUANDO =
  'Vale em título aguardando aprovação, aberto, rejeitado e liquidado; cancelado → 422 titulo_cancelado ' +
  '(RN-05). Não muda a versão do título. Limite de escritas de títulos compartilhado (30 por minuto).';

const ANEXAR: RotaDocumentada = {
  metodo: 'post',
  caminho: '/titulos/:id/anexos',
  operacao: 'titulos.anexar',
  tag: TAG,
  resumo: [
    'Exige titulos.editar e também titulos.ver (devolve o título completo). Liga ao título um arquivo já',
    'enviado e confirmado (POST /arquivos/envios e /arquivos/{id}/confirmar) da categoria anexo_titulo,',
    'com o tipo (nf, boleto, comprovante, outro). Com movimentacaoId (o baixa.id de uma baixa deste título),',
    'é o comprovante dela: exige também baixas.registrar (403 sem_permissao, antes de procurar o título), o',
    'tipo tem de ser comprovante (400 validacao) e o arquivo, da categoria anexo_baixa; baixa estornada',
    'aceita; movimentação que não pagou este título, seja qual for o motivo → 422 baixa_inexistente',
    '(detalhes.movimentacaoId). Um anexo já posto sem movimentacaoId não é ligado a uma baixa depois.',
    'Arquivo inexistente ou de outra empresa → 422 arquivo_inexistente (detalhes.arquivoId); pendente →',
    '422 arquivo_nao_confirmado (detalhes.arquivoId); outra categoria →',
    '422 arquivo_de_outra_categoria (detalhes.arquivoId, detalhes.esperada). O mesmo arquivo já anexado e',
    'ativo, mesmo que em outra baixa do título → 409 anexo_ja_vinculado (detalhes.anexoId); depois de',
    'desvinculado, pode voltar. Até 50 anexos ativos sem baixa por título (422 titulo_com_anexos_demais) e',
    'até 5 comprovantes ativos por baixa (422 baixa_com_comprovantes_demais), os dois com detalhes.limite e',
    'detalhes.total. Refazer depois de uma recusa exige Idempotency-Key nova.',
    QUANDO,
    'Auditado em titulo.anexar (depois: anexoId, arquivoId, tipo e, no comprovante de baixa,',
    'movimentacaoId), na mesma transação (RN-18).',
  ].join(' '),
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.editar',
  regras: ['RN-05', 'RN-18'],
  idempotente: true,
  corpo: new AnexarArquivoValidator().paraOpenApi(),
  resposta: TituloSchema,
  sucesso: CRIADO,
  erros: ERROS,
  codigos: {
    ...COMUNS,
    [CONFLITO]: ['anexo_ja_vinculado', ...IDEMPOTENCIA],
    [REGRA_VIOLADA]: [
      'titulo_cancelado',
      'baixa_inexistente',
      ...DO_ARQUIVO,
      'titulo_com_anexos_demais',
      'baixa_com_comprovantes_demais',
    ],
  },
};

const DESVINCULAR: RotaDocumentada = {
  metodo: 'delete',
  caminho: '/titulos/:id/anexos/:anexoId',
  operacao: 'titulos.desvincularAnexo',
  tag: TAG,
  resumo: [
    'Exige titulos.editar e também titulos.ver. Tira o anexo do título sem apagar nada (RN-05): o vínculo',
    'fica registrado como desvinculado e o arquivo continua guardado. Sem corpo. Anexo inexistente, de outro',
    'título ou já desvinculado → 404 nao_encontrado. Comprovante de baixa (anexos[].movimentacaoId',
    'preenchido) exige também baixas.registrar: sem ela, 403 sem_permissao, depois do 404. Refazer depois',
    'de uma recusa exige Idempotency-Key nova.',
    QUANDO,
    'Auditado em titulo.desvincular_anexo (antes: anexoId, arquivoId, tipo e, no comprovante de baixa,',
    'movimentacaoId), na mesma transação (RN-18).',
  ].join(' '),
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.editar',
  regras: ['RN-05', 'RN-18'],
  idempotente: true,
  resposta: TituloSchema,
  sucesso: OK,
  erros: ERROS,
  codigos: { ...COMUNS, [CONFLITO]: IDEMPOTENCIA, [REGRA_VIOLADA]: ['titulo_cancelado'] },
};

const REGISTRAR_NOTA: RotaDocumentada = {
  metodo: 'put',
  caminho: '/titulos/:id/nota-fiscal',
  operacao: 'titulos.registrarNotaFiscal',
  tag: TAG,
  resumo: [
    'Módulo fiscal; exige fiscal.registrar e também titulos.ver. Registra ou corrige a nota fiscal emitida',
    'fora do ZFlow: uma por título, substituída inteira a cada PUT (opcional ausente = nulo). Sem versao =',
    '"ainda não há nota" (já existe → 409 estado_alterado com detalhes.versao); com versao, a lida da nota',
    '(diferente → 409 estado_alterado com a atual). O link é http:// ou https:// em minúsculas, sem caractere de controle ou invisível (400 validacao). Emissão depois de hoje (fuso da empresa) → 422',
    'nota_fiscal_data_invalida (detalhes.hoje). Nota igual à gravada → 200 sem gravar nem auditar. Os',
    'arquivos que entram ou mudam precisam ser da empresa, confirmados e da categoria nota_fiscal (422 como',
    'no anexo); pdfArquivoId só application/pdf e xmlArquivoId só application/xml (422',
    'arquivo_de_outro_formato, detalhes.campo e detalhes.esperado). A nota aparece no GET /titulos/{id} a',
    'quem tem titulos.ver, mesmo sem o módulo fiscal.',
    QUANDO,
    'Auditado em titulo.registrar_nota_fiscal (antes a nota anterior, depois a nova com a versão).',
  ].join(' '),
  acesso: 'sessao',
  modulo: 'fiscal',
  permissao: 'fiscal.registrar',
  regras: ['RN-05', 'RN-18'],
  idempotente: true,
  corpo: new RegistrarNotaFiscalValidator().paraOpenApi(),
  resposta: TituloSchema,
  sucesso: OK,
  erros: ERROS,
  codigos: {
    ...COMUNS,
    [CONFLITO]: ['estado_alterado', ...IDEMPOTENCIA],
    [REGRA_VIOLADA]: [
      'titulo_cancelado',
      'nota_fiscal_data_invalida',
      ...DO_ARQUIVO,
      'arquivo_de_outro_formato',
    ],
  },
};

/** Anexos e nota fiscal do título (S4.8, D58). */
export const ROTAS_DOCUMENTOS_DO_TITULO: readonly RotaDocumentada[] = [ANEXAR, DESVINCULAR, REGISTRAR_NOTA];
