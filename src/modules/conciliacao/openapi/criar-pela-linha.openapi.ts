import { z } from 'zod';
import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AvulsaSchema } from '../../avulsas/openapi/avulsas.respostas.js';
import type { CriadaPelaLinhaDto } from '../mappers/criacao-pela-linha.mapper.js';
import { CriarPelaLinhaValidator } from '../validators/criar-pela-linha.validator.js';
import { ConciliacaoSchema } from './conciliacao.respostas.js';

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
} = StatusHttp;

const RESUMO = [
  'Lança no livro o que o banco já movimentou e ainda não está lá, e concilia com a linha, tudo ou nada. Conta,',
  'data, valor e sentido são os da linha: enviar qualquer um deles dá 400. tarifa só em linha de saída, rendimento',
  'só em linha de entrada, ajuste_saldo nas duas, com justificativa. Exige conciliacao.operar e também',
  'bancario.movimentar. O saldo anda na hora. Tarifa e rendimento entram na DRE pela data da linha; o ajuste não',
  'entra. A tarifa criada aqui não passa por aprovação, em qualquer valor; o ajuste de saída que cai numa regra',
  'ativa é recusado, como em POST /movimentacoes: ofereça um título a pagar. Não serve para: pagamento ou',
  'recebimento (registre a baixa e use POST /conciliacao); transferência (POST /transferencias e concilie cada',
  'perna); diferença entre a linha e um lançamento que já existe (lance só a diferença em POST /movimentacoes e',
  'concilie os dois). Não há bloqueio se o livro já tem lançamento parecido: veja antes as sugestões da linha.',
  'Ordem das recusas: 400, 401, 403 e 429; 422 justificativa_obrigatoria (só no ajuste); 404 (linha inexistente',
  'ou de outra empresa); 422 extrato_linha_anulada e 409 linha_ja_conciliada, com detalhes.linhaIds; 409',
  'linha_ja_lancada, com detalhes.linhaId e movimentacaoId: a conciliação da linha foi desfeita e o lançamento',
  'criado continua no livro; concilie os dois de novo ou estorne o lançamento antes; 422',
  'linha_sentido_incompativel, com detalhes.linhaId, tipo e sentido; 422 data_efetiva_futura; as de categoria,',
  'de centro e de conta, como em POST /movimentacoes; 403 se o acesso caiu no meio do pedido; 422',
  'saida_exige_aprovacao; as da linha outra vez, se ela mudou durante a espera; 409 idempotencia_conflito; 422',
  'saldo_fora_do_limite. Recusa não grava nada. A resposta fica guardada por 48 h com a Idempotency-Key,',
  'inclusive a recusa 4xx: tentar de novo exige chave nova. movimentacao.acoesPermitidas vem vazia: conciliada,',
  'não se estorna. Auditoria: a da movimentação, com origem e extratoLinhaId, e conciliacao.conciliar. Limite de',
  'escritas compartilhado com os títulos (30 por minuto).',
].join(' ');

const CriadaPelaLinhaSchema = z
  .object({ movimentacao: AvulsaSchema, conciliacao: ConciliacaoSchema })
  .strict() satisfies z.ZodType<CriadaPelaLinhaDto>;

/** POST /extratos/:linhaId/criar-movimentacao (S7.7b; D90, D99). */
export const ROTA_CRIAR_PELA_LINHA: RotaDocumentada = {
  metodo: 'post',
  caminho: '/extratos/:linhaId/criar-movimentacao',
  operacao: 'extratos.criarMovimentacao',
  tag: 'Extratos',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'conciliacao.operar',
  regras: ['RN-01', 'RN-02', 'RN-03', 'RN-04', 'RN-06', 'RN-09', 'RN-13', 'RN-17', 'RN-18', 'RN-19', 'RN-20'],
  idempotente: true,
  corpo: new CriarPelaLinhaValidator().paraOpenApi(),
  resposta: CriadaPelaLinhaSchema,
  sucesso: CRIADO,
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
    [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
    [PROIBIDO]: ['csrf_invalido', 'sem_organizacao_ativa', 'modulo_inativo', 'sem_permissao'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: [
      'linha_ja_conciliada',
      'linha_ja_lancada',
      'idempotencia_conflito',
      'requisicao_em_andamento',
    ],
    [REGRA_VIOLADA]: [
      'justificativa_obrigatoria',
      'extrato_linha_anulada',
      'linha_sentido_incompativel',
      'data_efetiva_futura',
      'categoria_inexistente',
      'categoria_inativa',
      'categoria_sintetica',
      'categoria_natureza_incompativel',
      'centro_custo_inexistente',
      'centro_custo_inativo',
      'conta_inexistente',
      'conta_inativa',
      'movimentacao_antes_do_corte',
      'saida_exige_aprovacao',
      'saldo_fora_do_limite',
    ],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};
