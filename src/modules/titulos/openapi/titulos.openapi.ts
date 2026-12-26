import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { CancelarTituloValidator } from '../validators/cancelar-titulo.validator.js';
import { CriarTituloValidator } from '../validators/criar-titulo.validator.js';
import { EditarTituloValidator } from '../validators/editar-titulo.validator.js';
import { LerLinhaDigitavelValidator } from '../validators/ler-linha-digitavel.validator.js';
import { ListarTitulosValidator } from '../validators/listar-titulos.validator.js';
import { TotaisDosTitulosValidator } from '../validators/totais-dos-titulos.validator.js';
import { ROTAS_DOCUMENTOS_DO_TITULO } from './documentos-do-titulo.openapi.js';
import { REAPLICAR_APROVACAO } from './reaplicar-aprovacao.openapi.js';
import { REENVIAR_APROVACAO } from './reenviar-aprovacao.openapi.js';
import {
  LeituraDeLinhaSchema,
  ResumoDoTituloSchema,
  TituloSchema,
  TotaisDosTitulosSchema,
} from './titulos.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
  CRIADO,
  NAO_ENCONTRADO,
  OK,
} = StatusHttp;

const TAG = 'Títulos';
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const SEM_ACESSO = ['sem_organizacao_ativa', 'sem_permissao'];
const LIMITE = ['limite_excedido'];
const ERROS_DA_LEITURA = [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO];

const REGRAS_DA_CRIACAO = [
  'parcelamento_invalido',
  'rateio_nao_fecha',
  'rateio_linha_sem_valor',
  'rateio_linha_repetida',
  'encargos_invalidos',
  'linha_digitavel_invalida',
  'linha_digitavel_divergente',
  'pessoa_inexistente',
  'pessoa_inativa',
  'categoria_inexistente',
  'categoria_inativa',
  'categoria_sintetica',
  'centro_custo_inexistente',
  'centro_custo_inativo',
  'conta_inexistente',
  'conta_inativa',
  'justificativa_obrigatoria',
  'possivel_duplicidade',
];

const RESUMO = [
  'Cria um título a pagar ou a receber (contas_a_pagar e contas_a_receber, os dois sempre ativos).',
  'Título a pagar que se encaixa numa regra de aprovação ativa (módulo aprovacoes contratado) nasce',
  'aguardando_aprovacao, com a aprovação no campo aprovacao; os demais nascem aberto (RN-09). A faixa da regra',
  'compara a soma das parcelas, sem multa, juros nem desconto.',
  'Parcelas em partes_iguais (a API divide o total; a última leva o resto) ou manual (numeradas pela ordem',
  'do vencimento); rateio por percentual (soma 100) ou por valor (soma o total), em categorias analíticas',
  'e ativas e centros de custo ativos da empresa. Encargos (multa, juros ao mês, desconto em valor fixo por',
  'parcela) iguais em todas as parcelas; contaPrevistaId copiada para cada parcela.',
  'Linha digitável: uma parcela só (400), DVs conferidos (422 linha_digitavel_invalida), valor e vencimento',
  'lidos iguais aos da parcela (422 linha_digitavel_divergente, detalhes.campos); repetida num título não',
  'cancelado da empresa → 409 linha_digitavel_duplicada (RN-07a).',
  'RN-07b: parcela não cancelada de título não cancelado do mesmo tipo, mesma pessoa, mesmo valor e',
  'vencimento → 422 possivel_duplicidade com detalhes.existentes (até 20: tituloId, parcelaId, numero, valor,',
  'vencimento, statusDoTitulo, criadoEm; descricao e documentoNumero com titulos.ver) e detalhes.haMais.',
  'Para seguir, reenvie com outra Idempotency-Key, confirmarDuplicidade: true (exige',
  'titulos.confirmar_duplicidade, senão 403 sem_permissao) e justificativa de 10 a 500 caracteres.',
  'Auditado em titulo.criar e, conforme o caso, aprovacao.abrir e titulo.confirmar_duplicidade.',
  'Limite próprio: 30 escritas de títulos por minuto por usuário na empresa ativa (429 limite_excedido).',
].join(' ');

const CRIAR: RotaDocumentada = {
  metodo: 'post',
  caminho: '/titulos',
  operacao: 'titulos.criar',
  tag: 'Títulos',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.criar',
  regras: ['RN-06', 'RN-07a', 'RN-07b', 'RN-09', 'RN-17', 'RN-18'],
  idempotente: true,
  corpo: new CriarTituloValidator().paraOpenApi(),
  resposta: TituloSchema,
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
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
    [PROIBIDO]: ['csrf_invalido', 'sem_organizacao_ativa', 'sem_permissao'],
    [CONFLITO]: ['linha_digitavel_duplicada', 'idempotencia_conflito', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: REGRAS_DA_CRIACAO,
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};

const FILTROS = [
  'Filtros combinados com E: tipo; situacao (padrão nao_cancelados; um status ou todos); vencidos',
  '(true: alguma parcela aberta ou parcial vencida antes de hoje no fuso da empresa; false: nenhuma,',
  'inclui liquidados); vencimentoDe/vencimentoAte (alguma parcela não cancelada vence no intervalo,',
  'inclusivo; no título cancelado, qualquer parcela); competenciaDe/competenciaAte ("AAAA-MM", inclusivos);',
  'pessoaId; categoriaId e centroDeCustoId (alguma linha do rateio, id exato, sem as filhas); busca',
  '(literal, sem curingas, na descrição, no número do documento e no nome ou nome fantasia da pessoa).',
  'Os valores são sempre do título inteiro: o período escolhe títulos, não recorta valores (para "quanto',
  'vence em X", use GET /parcelas). valorBaixado é o principal baixado, não o valor pago; são obrigações,',
  'não caixa (RN-01, RN-03). Títulos aguardando aprovação e rejeitados entram (ainda são obrigação).',
].join(' ');

const LISTAR: RotaDocumentada = {
  metodo: 'get',
  caminho: '/titulos',
  operacao: 'titulos.listar',
  tag: TAG,
  resumo: [
    'Títulos a pagar e a receber da empresa ativa, do mais novo ao mais antigo (pelo id), por cursor.',
    FILTROS,
    'Cada título traz valor, baixado, saldo, parcelas (não canceladas) e liquidadas, próximo vencimento',
    '(o menor entre as abertas e parciais, pode ser passado), vencido, cadastroAlterado e acoesPermitidas.',
  ].join(' '),
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.ver',
  regras: ['RN-01', 'RN-06'],
  consulta: new ListarTitulosValidator().paraOpenApi(),
  paginada: true,
  resposta: ResumoDoTituloSchema.array(),
  erros: ERROS_DA_LEITURA,
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: SEM_ACESSO,
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

const TOTAIS: RotaDocumentada = {
  metodo: 'get',
  caminho: '/titulos/totais',
  operacao: 'titulos.totais',
  tag: TAG,
  resumo: [
    'Totais dos títulos que passam nos mesmos filtros de GET /titulos (sem cursor nem limite), a pagar e a',
    'receber separados: quantidade, valorTotal, valorBaixado, saldo (das parcelas não canceladas) e',
    'saldoVencido (só das parcelas abertas e parciais vencidas antes de hoje, fuso da empresa). Centavos',
    'exatos, sem limite de dígitos; o tipo sem título vem zerado. Cancelados só entram com situacao',
    'cancelado ou todos (somam no valorTotal, saldo zero): sem cancelados, valorTotal = valorBaixado + saldo.',
    FILTROS,
  ].join(' '),
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.ver',
  regras: ['RN-01', 'RN-06'],
  consulta: new TotaisDosTitulosValidator().paraOpenApi(),
  resposta: TotaisDosTitulosSchema,
  erros: ERROS_DA_LEITURA,
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: SEM_ACESSO,
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

const OBTER: RotaDocumentada = {
  metodo: 'get',
  caminho: '/titulos/:id',
  operacao: 'titulos.obter',
  tag: TAG,
  resumo:
    'Um título da empresa ativa com parcelas (canceladas inclusive, por número), baixas, rateio, ' +
    'anexos ativos, notaFiscal (mesmo sem o módulo fiscal), aprovacao e acoesPermitidas: ' +
    'o mesmo formato da criação. Título de outra empresa → 404 nao_encontrado.',
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.ver',
  regras: ['RN-06'],
  resposta: TituloSchema,
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: SEM_ACESSO,
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

const RESUMO_DA_EDICAO = [
  'Exige titulos.editar e também titulos.ver (devolve o título completo): sem uma delas, 403 sem_permissao.',
  'Edita o título com a versao lida: ausente mantém; null tira documentoNumero, linhaDigitavel, contaPrevistaId',
  'e encargos. tipo, status, valorTotal e aprovação nunca mudam aqui. Só edita título aguardando aprovação,',
  'aberto ou rejeitado (422 titulo_nao_editavel) e sem nenhuma baixa (422 titulo_com_baixas).',
  'Parcelas: manual é a lista completa das não canceladas; o painel reenvia o id de cada parcela que fica',
  '(com id altera; sem id entra nova; a ativa que não vier é cancelada, nunca apagada; id que não é parcela',
  'não cancelada deste título → 422 parcela_inexistente). partes_iguais redivide o total e reaproveita as',
  'parcelas pela ordem do número. As ativas são renumeradas 1..n pelo vencimento (empate: ordem do corpo);',
  'as canceladas mantêm o número. valorTotal = soma das parcelas não canceladas. Um título guarda até 1000',
  'parcelas, canceladas inclusive: a edição que cria parcela e passa disso → 422 titulo_com_parcelas_demais',
  '(detalhes.limite e detalhes.total).',
  'Rateio enviado substitui o inteiro; ausente com total novo: percentual é reaplicado (resto na última),',
  'por valor precisa fechar (422 rateio_nao_fecha). Encargos ausentes ficam os atuais (as novas recebem os',
  'mesmos) e são reconferidos em todas as parcelas. contaPrevistaId enviado vai para todas as parcelas;',
  'ausente, as mantidas conservam a sua e a nova herda a conta comum a todas as ativas (divergentes: sem conta).',
  'Só referência nova é conferida (pessoa trocada, categoria, centro, conta): a já vinculada e desativada não',
  'trava a edição. Linha digitável relida e conferida com a parcela única quando ela ou a parcela muda; título',
  'com linha tem uma parcela só (no corpo 400; contra o gravado 422 parcelamento_invalido); linha em outro',
  'título → 409 linha_digitavel_duplicada. RN-07b nas parcelas novas ou com valor/vencimento alterado (todas,',
  'se a pessoa mudou), fora o próprio título, com a mesma confirmação da criação.',
  'Aprovação (RN-10): são sensíveis pessoa, valor, vencimento, rateio (categorias, centros e ordem das linhas),',
  'encargos e linhaDigitavel; parcela reenviada sem id conta como parcela nova. Em título com aprovadoEm, mudar',
  'um deles exige justificativa de 10 a 500 caracteres (422 justificativa_obrigatoria, detalhes.camposSensiveis)',
  'e desfaz a aprovação. Se o título a pagar, como fica, cai numa regra ativa, vai para (ou continua)',
  'aguardando_aprovacao, desde o 1º nível; fora de toda regra, fica aberto. Título rejeitado continua rejeitado.',
  'Título a receber, aprovado ou não: criar ou aumentar o desconto de uma parcela e reduzir o valor do',
  'título também exigem justificativa (422 justificativa_obrigatoria, detalhes.motivos: lista com',
  'desconto_criado_ou_aumentado e valor_reduzido, os que valerem, junto de camposSensiveis se for o caso).',
  'No desconto conta valor maior, prazo (descontoAte) mais longo e parcela nova com desconto; diminuir,',
  'tirar ou encurtar, não. No valor conta o valorTotal menor que o de antes, também ao tirar parcela;',
  'redividir o mesmo total ou aumentar, não.',
  'Mudar um campo sensível também encerra os pedidos de excesso de multa e juros pendentes do título (ficam',
  'cancelada no histórico), com ou sem aprovação anterior; os demais campos os mantêm.',
  'A justificativa sozinha não confirma duplicidade. A versao pode subir 2: use sempre a da resposta.',
  'Sem mudança real: devolve o atual sem gravar. Auditado em titulo.editar (só o que mudou, antes e depois),',
  'parcela.cancelar (uma por parcela que sai) e, conforme o caso, titulo.confirmar_duplicidade,',
  'aprovacao.substituir, aprovacao.dispensar, aprovacao.abrir, titulo.voltar_para_aprovacao e',
  'titulo.dispensar_aprovacao e aprovacao.cancelar (um por pedido de excesso encerrado).',
  'Limite de escritas de títulos compartilhado com a criação (30 por minuto).',
  'Agendar uma parcela (PATCH /parcelas/{id}/agendamento) também sobe a versão do título: releia antes de editar.',
].join(' ');

const EDITAR: RotaDocumentada = {
  metodo: 'patch',
  caminho: '/titulos/:id',
  operacao: 'titulos.editar',
  tag: TAG,
  resumo: RESUMO_DA_EDICAO,
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.editar',
  regras: ['RN-05', 'RN-06', 'RN-07a', 'RN-07b', 'RN-08', 'RN-09', 'RN-10', 'RN-17', 'RN-18'],
  idempotente: true,
  corpo: new EditarTituloValidator().paraOpenApi(),
  resposta: TituloSchema,
  sucesso: OK,
  erros: [
    REQUISICAO_INVALIDA,
    NAO_AUTENTICADO,
    PROIBIDO,
    NAO_ENCONTRADO,
    CONFLITO,
    REGRA_VIOLADA,
    LIMITE_EXCEDIDO,
    INDISPONIVEL,
  ],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido', 'sem_organizacao_ativa', 'sem_permissao'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: [
      'estado_alterado',
      'linha_digitavel_duplicada',
      'idempotencia_conflito',
      'requisicao_em_andamento',
    ],
    [REGRA_VIOLADA]: [
      'titulo_nao_editavel',
      'titulo_com_baixas',
      'parcela_inexistente',
      'titulo_com_parcelas_demais',
      ...REGRAS_DA_CRIACAO,
    ],
    [LIMITE_EXCEDIDO]: LIMITE,
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};

const RESUMO_DO_CANCELAMENTO = [
  'Exige titulos.cancelar e também titulos.ver (devolve o título completo): sem uma delas, 403 sem_permissao.',
  'Cancela o título com a versao lida (409 estado_alterado se mudou) e a justificativa (RN-17: de 10 a 500',
  'caracteres depois de aparar; ausente ou curta → 422 justificativa_obrigatoria; acima de 500 → 400 validacao),',
  'que vira o canceladoMotivo. Só cancela título aguardando aprovação, aberto ou rejeitado: liquidado ou já',
  'cancelado → 409 transicao_invalida. Título com alguma baixa (principal baixado em qualquer parcela) → 422',
  'titulo_com_baixas: estorne as baixas antes (RN-05). Nada é apagado: o título fica cancelado e todas as',
  'parcelas não canceladas passam a canceladas (as já canceladas ficam como estão); rateio, data programada e',
  'conta prevista ficam como histórico. As solicitações de aprovação pendentes, do título e de excesso de multa',
  'e juros, também são canceladas. Sem movimentação: nenhum saldo muda. O título cancelado não ocupa mais a',
  'linha digitável (outro título pode usá-la, RN-07a). Resposta com acoesPermitidas vazio. Auditado em',
  'titulo.cancelar (com a justificativa), parcela.cancelar (uma por parcela) e aprovacao.cancelar (uma por',
  'solicitação pendente), na mesma transação (RN-18).',
  'Limite de escritas de títulos compartilhado com a criação e a edição (30 por minuto).',
].join(' ');

const CANCELAR: RotaDocumentada = {
  metodo: 'post',
  caminho: '/titulos/:id/cancelar',
  operacao: 'titulos.cancelar',
  tag: TAG,
  resumo: RESUMO_DO_CANCELAMENTO,
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.cancelar',
  regras: ['RN-05', 'RN-07a', 'RN-17', 'RN-18'],
  idempotente: true,
  corpo: new CancelarTituloValidator().paraOpenApi(),
  resposta: TituloSchema,
  sucesso: OK,
  erros: [
    REQUISICAO_INVALIDA,
    NAO_AUTENTICADO,
    PROIBIDO,
    NAO_ENCONTRADO,
    CONFLITO,
    REGRA_VIOLADA,
    LIMITE_EXCEDIDO,
    INDISPONIVEL,
  ],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido', 'sem_organizacao_ativa', 'sem_permissao'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: ['estado_alterado', 'transicao_invalida', 'idempotencia_conflito', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: ['titulo_com_baixas', 'justificativa_obrigatoria'],
    [LIMITE_EXCEDIDO]: LIMITE,
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};

const RESUMO_DA_LEITURA = [
  'Lê uma linha digitável sem gravar nada: boleto bancário (47 dígitos), arrecadação (48) ou o código de',
  'barras (44, convertido na linha), com ou sem espaços, pontos e hífens. Devolve tipo, banco (código COMPE,',
  'sem o nome; null na arrecadação), valor (null sem valor), vencimento (do fator, no ciclo do "hoje" da',
  'empresa; null no fator 0000 e na arrecadação) e a linha canônica, a mesma que a criação grava.',
  'DVs, moeda, produto ou tamanho errados → 422 linha_digitavel_invalida com detalhes.motivo (a linha não é',
  'repetida no erro). tituloExistente: o título não cancelado da empresa ativa que já usa a linha (criar outro',
  'com ela dá 409 linha_digitavel_duplicada, RN-07a), ou null; cancelado ou de outra empresa não aparece.',
  'POST só para a linha ir no corpo, fora da URL: sem Idempotency-Key, sem auditoria; só o limite geral.',
].join(' ');

const LER_LINHA: RotaDocumentada = {
  metodo: 'post',
  caminho: '/titulos/ler-linha-digitavel',
  operacao: 'titulos.lerLinhaDigitavel',
  tag: TAG,
  resumo: RESUMO_DA_LEITURA,
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.ver',
  regras: ['RN-06', 'RN-07a'],
  semIdempotencia: 'leitura por POST (a linha vai no corpo, fora da URL); repetir só lê de novo',
  corpo: new LerLinhaDigitavelValidator().paraOpenApi(),
  resposta: LeituraDeLinhaSchema,
  sucesso: OK,
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, REGRA_VIOLADA, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido', ...SEM_ACESSO],
    [REGRA_VIOLADA]: ['linha_digitavel_invalida'],
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

/**
 * Títulos a pagar e a receber da empresa ativa (S4.3 D52; S4.4 D53; S4.5 D54; S4.7 D57; S4.8 D58;
 * S4.9 D59; S5.5d D65).
 */
export const ROTAS_TITULOS: readonly RotaDocumentada[] = [
  LISTAR,
  TOTAIS,
  OBTER,
  CRIAR,
  EDITAR,
  CANCELAR,
  REAPLICAR_APROVACAO,
  REENVIAR_APROVACAO,
  LER_LINHA,
  ...ROTAS_DOCUMENTOS_DO_TITULO,
];
