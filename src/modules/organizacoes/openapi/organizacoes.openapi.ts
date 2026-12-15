import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AtualizarOrganizacaoValidator } from '../validators/atualizar-organizacao.validator.js';
import { OrganizacaoSchema } from './organizacoes.respostas.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, CONFLITO, LIMITE_EXCEDIDO } =
  StatusHttp;
const TAG = 'Organização';

/** 401 de toda rota com sessão: sem cookie, ou sessão revogada, vencida, ociosa ou sem vínculo ativo. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];

/** Dados da empresa ativa da sessão (S1.6). Sem id na rota: outra empresa é inalcançável. */
export const ROTAS_ORGANIZACAO: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/organizacao',
    operacao: 'organizacao.obter',
    tag: TAG,
    resumo: 'Dados da empresa ativa da sessão (cadastro, contato, endereço e fuso). Todo vínculo ativo lê',
    acesso: 'sessao',
    modulo: 'nucleo',
    resposta: OrganizacaoSchema,
    erros: [NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
    codigos: {
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['sem_organizacao_ativa'],
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'patch',
    caminho: '/organizacao',
    operacao: 'organizacao.atualizar',
    tag: TAG,
    resumo:
      'Altera os dados da empresa ativa: só os campos enviados (ao menos um); null limpa os ' +
      'opcionais. Documento, status e grupo só a plataforma muda (campo desconhecido = 400). ' +
      'Auditado em organizacao.atualizar com antes/depois dos campos que mudaram',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: 'organizacao.gerenciar',
    regras: ['RN-18'],
    idempotente: true,
    corpo: new AtualizarOrganizacaoValidator().paraOpenApi(),
    resposta: OrganizacaoSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, CONFLITO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [CONFLITO]: ['requisicao_em_andamento', 'idempotencia_conflito'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
];
