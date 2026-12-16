import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { PedirEnvioValidator } from '../validators/pedir-envio.validator.js';
import { ArquivoSchema, EnvioSchema, UrlTemporariaSchema } from './arquivos.respostas.js';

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
const TAG = 'Arquivos';

/** 401 de toda rota com sessão: sem cookie, ou sessão revogada, vencida, ociosa ou sem vínculo ativo. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
/** A permissão é a da categoria (política D40), conferida no service: sem `x-permissao`. */
const PROIBIDO_NA_EMPRESA = ['sem_organizacao_ativa', 'sem_permissao'];
const SEM_STORAGE = ['armazenamento_nao_configurado'];

/** Arquivos da empresa ativa (S2.7, D40). Bucket privado; envio direto do cliente ao storage. */
export const ROTAS_ARQUIVOS: readonly RotaDocumentada[] = [
  {
    metodo: 'post',
    caminho: '/arquivos/envios',
    operacao: 'arquivos.pedirEnvio',
    tag: TAG,
    resumo:
      'Registra o arquivo (pendente) e devolve a URL de envio direto ao storage: PUT, 10 min, tipo ' +
      'e tamanho travados. A permissão, os tipos e o tamanho máximo dependem da categoria; ' +
      'exportacao não se envia por aqui. O nome do arquivo não é guardado. Limite: 30 pedidos por ' +
      'minuto por usuário (429)',
    acesso: 'sessao',
    modulo: 'nucleo',
    semIdempotencia:
      'A resposta traz uma URL pré-assinada (segredo de curta duração) que a chave guardaria por ' +
      '48 h; repetir o pedido só cria outro registro pendente',
    corpo: new PedirEnvioValidator().paraOpenApi(),
    resposta: EnvioSchema,
    sucesso: CRIADO,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, REGRA_VIOLADA, LIMITE_EXCEDIDO, INDISPONIVEL],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido', ...PROIBIDO_NA_EMPRESA],
      [REGRA_VIOLADA]: ['arquivo_origem_nao_permitida', 'arquivo_tipo_nao_aceito', 'arquivo_grande_demais'],
      [LIMITE_EXCEDIDO]: LIMITE,
      [INDISPONIVEL]: [...SEM_STORAGE, 'limite_indisponivel'],
    },
  },
  {
    metodo: 'post',
    caminho: '/arquivos/:id/confirmar',
    operacao: 'arquivos.confirmar',
    tag: TAG,
    resumo:
      'Confere no storage que o arquivo chegou com o tipo e o tamanho do pedido e confirma. ' +
      'Diferente: o objeto é removido (peça outro envio). Já confirmado: devolve o mesmo arquivo. ' +
      'Exige a permissão de envio da categoria',
    acesso: 'sessao',
    modulo: 'nucleo',
    idempotente: true,
    resposta: ArquivoSchema,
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
      [PROIBIDO]: ['csrf_invalido', ...PROIBIDO_NA_EMPRESA],
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [CONFLITO]: ['requisicao_em_andamento', 'idempotencia_conflito'],
      [REGRA_VIOLADA]: ['arquivo_nao_enviado', 'arquivo_diferente_do_pedido'],
      [LIMITE_EXCEDIDO]: LIMITE,
      [INDISPONIVEL]: SEM_STORAGE,
    },
  },
  {
    metodo: 'get',
    caminho: '/arquivos/:id/url',
    operacao: 'arquivos.url',
    tag: TAG,
    resumo:
      'URL de leitura de 5 min (bucket privado). Exige a permissão de leitura da categoria; ' +
      'exportacao fica fechada por esta rota',
    acesso: 'sessao',
    modulo: 'nucleo',
    resposta: UrlTemporariaSchema,
    erros: [
      REQUISICAO_INVALIDA,
      NAO_AUTENTICADO,
      PROIBIDO,
      NAO_ENCONTRADO,
      REGRA_VIOLADA,
      LIMITE_EXCEDIDO,
      INDISPONIVEL,
    ],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: PROIBIDO_NA_EMPRESA,
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [REGRA_VIOLADA]: ['arquivo_nao_confirmado'],
      [LIMITE_EXCEDIDO]: LIMITE,
      [INDISPONIVEL]: SEM_STORAGE,
    },
  },
];
