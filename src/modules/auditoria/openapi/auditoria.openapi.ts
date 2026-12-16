import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ListarAuditoriaValidator } from '../validators/listar-auditoria.validator.js';
import { RegistroDeAuditoriaSchema } from './auditoria.respostas.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, LIMITE_EXCEDIDO } = StatusHttp;

/** Trilha de auditoria da plataforma (S2.9, D42). Os 403 do admin e do 2FA o gerador acrescenta. */
export const ROTAS_AUDITORIA: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/plataforma/auditoria',
    operacao: 'plataforma.auditoria.listar',
    tag: 'Plataforma: auditoria',
    resumo:
      'Trilha de auditoria de toda a plataforma, do mais recente para o mais antigo, por cursor. ' +
      'Filtros exatos por empresa, usuário, ação, entidade e acesso excepcional, e período (de/ate, ' +
      'inclusive). Nomes de quem fez e da empresa resolvidos; sem user-agent. A leitura não é auditada',
    acesso: 'admin_plataforma',
    consulta: new ListarAuditoriaValidator().paraOpenApi(),
    paginada: true,
    resposta: RegistroDeAuditoriaSchema.array(),
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
      [LIMITE_EXCEDIDO]: ['limite_excedido'],
    },
  },
];
