// O que pode tirar o acesso de quem já passou pela rota e espera uma trava. O 403 esperado sai na ordem das
// conferências: o módulo antes do vínculo.
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { mudarStatusDaEmpresa } from './cenario-de-auth.js';

type Perda = (organizacaoId: string) => Promise<unknown>;

const noVinculo =
  (mudanca: string): Perda =>
  async (organizacaoId) =>
    dono.query(`update organizacao_usuarios set ${mudanca} where organizacao_id = $1`, [organizacaoId]);

export const perdasDeAcesso = (permissao: string): readonly (readonly [string, Perda, string])[] => [
  [
    'módulo desligado',
    async (organizacaoId) =>
      dono.query(
        `update assinaturas_plataforma set vigente_ate = current_date - 2 where organizacao_id = $1`,
        [organizacaoId],
      ),
    '403 modulo_inativo',
  ],
  ['permissão', noVinculo(`permissoes_negadas = '{${permissao}}'`), '403 sem_permissao'],
  ['vínculo suspenso', noVinculo(`status = 'suspenso'`), '403 sem_permissao'],
  [
    'empresa suspensa',
    async (organizacaoId) => mudarStatusDaEmpresa(organizacaoId, 'suspensa'),
    '403 sem_permissao',
  ],
];
