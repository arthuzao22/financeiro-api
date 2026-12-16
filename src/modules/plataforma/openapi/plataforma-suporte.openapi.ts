import type { ZodType } from 'zod';
import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ConsultaDeSuporteValidator } from '../validators/consulta-de-suporte.validator.js';
import { ArquivoDeSuporteSchema, MembroDeSuporteSchema } from './plataforma-suporte.respostas.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, REGRA_VIOLADA, LIMITE_EXCEDIDO } =
  StatusHttp;
const TAG = 'Plataforma: suporte';

const AVISO =
  'Leitura por POST: o motivo vai no corpo, nunca na URL. Exige motivo (RN-17): ausente ou com menos de 10 caracteres, 422 justificativa_obrigatoria. ' +
  'Cada consulta grava, antes da leitura e na mesma transação somente leitura, a auditoria com ' +
  'acesso excepcional (motivo e filtros). Empresa inexistente: 404 (qualquer status é aceito)';

/** Leitura de suporte de um recurso da empresa (`:organizacaoId`). */
function consultaDeSuporte(
  recurso: 'equipe' | 'arquivos',
  resumo: string,
  resposta: ZodType,
): RotaDocumentada {
  return {
    metodo: 'post',
    caminho: `/plataforma/suporte/:organizacaoId/${recurso}`,
    operacao: `plataforma.suporte.${recurso}`,
    tag: TAG,
    resumo: `${resumo}. ${AVISO}. Auditado em plataforma.suporte.${recurso}`,
    acesso: 'admin_plataforma',
    regras: ['RN-17', 'RN-18'],
    semIdempotencia:
      'Leitura: o POST só leva o motivo no corpo (fora da URL) e exige CSRF. Repetir a consulta lê de ' +
      'novo e grava outra auditoria de acesso excepcional, o que é o esperado',
    corpo: new ConsultaDeSuporteValidator().paraOpenApi(),
    paginada: true,
    resposta,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, REGRA_VIOLADA, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
      [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
      [PROIBIDO]: ['csrf_invalido'],
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [REGRA_VIOLADA]: ['justificativa_obrigatoria'],
      [LIMITE_EXCEDIDO]: ['limite_excedido'],
    },
  };
}

/** Suporte da plataforma (S2.9, D42): só leitura, com motivo e acesso excepcional auditado. */
export const ROTAS_PLATAFORMA_SUPORTE: readonly RotaDocumentada[] = [
  consultaDeSuporte(
    'equipe',
    'Vínculos da empresa (nome, e-mail, papel, status), mais recentes primeiro, por cursor',
    MembroDeSuporteSchema.array(),
  ),
  consultaDeSuporte(
    'arquivos',
    'Metadados dos arquivos da empresa (sem URL assinada nem chave do storage), mais recentes primeiro, por cursor',
    ArquivoDeSuporteSchema.array(),
  ),
];
