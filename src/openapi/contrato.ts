import { VERSAO_API } from '../config/versao.js';
import { ROTAS_CENTRAL_DE_APROVACOES } from '../modules/aprovacoes/openapi/central-de-aprovacoes.openapi.js';
import { ROTAS_CONSULTAS_DE_APROVACAO } from '../modules/aprovacoes/openapi/consultas-de-aprovacao.openapi.js';
import { ROTAS_REGRAS_DE_APROVACAO } from '../modules/aprovacoes/openapi/regras-de-aprovacao.openapi.js';
import { ROTAS_ARQUIVOS } from '../modules/arquivos/openapi/arquivos.openapi.js';
import { ROTAS_ASSINATURAS } from '../modules/assinaturas/openapi/assinaturas.openapi.js';
import { ROTAS_AUDITORIA } from '../modules/auditoria/openapi/auditoria.openapi.js';
import { ROTAS_AUTH } from '../modules/auth/openapi/auth.openapi.js';
import { ROTAS_AVULSAS } from '../modules/avulsas/openapi/avulsas.openapi.js';
import { ROTAS_BAIXAS } from '../modules/baixas/openapi/baixas.openapi.js';
import { ROTAS_CADASTRO } from '../modules/cadastro/openapi/cadastro.openapi.js';
import { ROTAS_CENTROS_DE_CUSTO } from '../modules/centros-de-custo/openapi/centros-de-custo.openapi.js';
import { ROTAS_CONCILIACAO } from '../modules/conciliacao/openapi/conciliacao.openapi.js';
import { ROTAS_CONTAS } from '../modules/contas-financeiras/openapi/contas.openapi.js';
import { ROTAS_EQUIPE } from '../modules/equipe/openapi/equipe.openapi.js';
import { ROTAS_IMPORTACOES } from '../modules/extratos/openapi/importacoes.openapi.js';
import { ROTAS_MAPEAMENTOS_CSV } from '../modules/extratos/openapi/mapeamentos-csv.openapi.js';
import { ROTAS_DO_LIVRO } from '../modules/movimentacoes/openapi/movimentacoes.openapi.js';
import { ROTAS_NOTIFICACOES } from '../modules/notificacoes/openapi/notificacoes.openapi.js';
import { ROTAS_ORGANIZACAO } from '../modules/organizacoes/openapi/organizacoes.openapi.js';
import { ROTAS_PESSOAS } from '../modules/pessoas/openapi/pessoas.openapi.js';
import { ROTAS_PLATAFORMA_GRUPOS } from '../modules/plataforma/openapi/plataforma-grupos.openapi.js';
import { ROTAS_PLATAFORMA_ORGANIZACOES } from '../modules/plataforma/openapi/plataforma-organizacoes.openapi.js';
import { ROTAS_PLATAFORMA_SUPORTE } from '../modules/plataforma/openapi/plataforma-suporte.openapi.js';
import { ROTAS_PLATAFORMA_PLANOS } from '../modules/plataforma/openapi/plataforma-planos.openapi.js';
import { ROTAS_CATEGORIAS } from '../modules/plano-de-contas/openapi/categorias.openapi.js';
import { ROTAS_ESTRUTURA_DRE } from '../modules/plano-de-contas/openapi/estrutura-dre.openapi.js';
import { ROTAS_MODELO_DA_PLATAFORMA } from '../modules/plano-de-contas/openapi/modelo-da-plataforma.openapi.js';
import { ROTAS_ESTADOS_DA_RECORRENCIA } from '../modules/recorrencias/openapi/estados-da-recorrencia.openapi.js';
import { ROTAS_RECORRENCIAS } from '../modules/recorrencias/openapi/recorrencias.openapi.js';
import { ROTAS_SAUDE } from '../modules/saude/openapi/saude.openapi.js';
import { ROTAS_PARCELAS } from '../modules/titulos/openapi/parcelas.openapi.js';
import { ROTAS_TITULOS } from '../modules/titulos/openapi/titulos.openapi.js';
import type { RotaDocumentada } from '../shared/http/documentacao.js';
import { GeradorOpenApi } from './gerador-openapi.js';

/** Todas as rotas da API. Módulo novo: acrescente aqui o ROTAS_* do seu `*.openapi.ts`. */
export const ROTAS_DOCUMENTADAS: readonly RotaDocumentada[] = [
  ...ROTAS_SAUDE,
  ...ROTAS_AUTH,
  ...ROTAS_CADASTRO,
  ...ROTAS_ORGANIZACAO,
  ...ROTAS_EQUIPE,
  ...ROTAS_PESSOAS,
  ...ROTAS_CATEGORIAS,
  ...ROTAS_ESTRUTURA_DRE,
  ...ROTAS_CONTAS,
  ...ROTAS_CENTROS_DE_CUSTO,
  ...ROTAS_TITULOS,
  ...ROTAS_PARCELAS,
  ...ROTAS_RECORRENCIAS,
  ...ROTAS_ESTADOS_DA_RECORRENCIA,
  ...ROTAS_BAIXAS,
  ...ROTAS_AVULSAS,
  ...ROTAS_DO_LIVRO,
  ...ROTAS_IMPORTACOES,
  ...ROTAS_MAPEAMENTOS_CSV,
  ...ROTAS_CONCILIACAO,
  ...ROTAS_REGRAS_DE_APROVACAO,
  ...ROTAS_CONSULTAS_DE_APROVACAO,
  ...ROTAS_CENTRAL_DE_APROVACOES,
  ...ROTAS_PLATAFORMA_PLANOS,
  ...ROTAS_PLATAFORMA_ORGANIZACOES,
  ...ROTAS_PLATAFORMA_GRUPOS,
  ...ROTAS_ASSINATURAS,
  ...ROTAS_AUDITORIA,
  ...ROTAS_PLATAFORMA_SUPORTE,
  ...ROTAS_MODELO_DA_PLATAFORMA,
  ...ROTAS_ARQUIVOS,
  ...ROTAS_NOTIFICACOES,
];

const INDENTACAO_JSON = 2;

const DESCRICAO = [
  'API do ZFlow, ERP financeiro da Zanart. Respostas de sucesso vêm em { dados, meta? }, erros em { erro: { codigo, mensagem, detalhes, requestId } }.',
  'Painel web: cookie de sessão (sid; __Host-sid fora de desenvolvimento) + header X-CSRF-Token nas mutações. Toda mutação exige Idempotency-Key, salvo as marcadas com x-idempotente: false e x-sem-idempotencia (o motivo).',
  'Extensões: x-permissao, x-modulo (módulo do plano), x-idempotente, x-sem-idempotencia, x-regras (RN-xx), x-somente-admin-plataforma e, nas respostas de erro, x-codigos (os erro.codigo possíveis naquele status).',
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
