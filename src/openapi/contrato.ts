import { VERSAO_API } from '../config/versao.js';
import { ROTAS_SAUDE } from '../modules/saude/openapi/saude.openapi.js';
import type { RotaDocumentada } from '../shared/http/documentacao.js';
import { GeradorOpenApi } from './gerador-openapi.js';

/** Todas as rotas da API. Módulo novo: acrescente aqui o ROTAS_* do seu `*.openapi.ts`. */
export const ROTAS_DOCUMENTADAS: readonly RotaDocumentada[] = [...ROTAS_SAUDE];

const INDENTACAO_JSON = 2;

const DESCRICAO = [
  'API do ZFlow, ERP financeiro da Zanart. Respostas de sucesso vêm em { dados, meta? }, erros em { erro: { codigo, mensagem, detalhes, requestId } }.',
  'Painel web: cookie sid + header X-CSRF-Token nas mutações; toda mutação exige Idempotency-Key.',
  'Extensões: x-permissao, x-modulo (módulo do plano), x-idempotente, x-regras (RN-xx) e x-somente-admin-plataforma.',
  'Gerado por npm run openapi a partir dos schemas Zod. Não edite à mão.',
].join('\n\n');

/** O contrato como texto, exatamente como fica em contrato/openapi.json. */
export function contratoEmTexto(): string {
  const gerador = new GeradorOpenApi({
    titulo: 'zflow-api',
    versao: VERSAO_API,
    descricao: DESCRICAO,
  });
  return `${JSON.stringify(gerador.gerar(ROTAS_DOCUMENTADAS), null, INDENTACAO_JSON)}\n`;
}
