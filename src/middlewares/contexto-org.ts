import type { Request, RequestHandler } from 'express';
import { Ator, type DadosAtor } from '../domain/permissoes/ator.js';
import type { PermissaoDoGrupo } from '../domain/permissoes/catalogo.js';
import type { Modulo } from '../domain/permissoes/modulos.js';
import { ErroNaoAutenticado, ErroPermissao } from '../shared/errors/index.js';
import type { LeitorDeModulos } from '../shared/http/leitor-de-modulos.js';
import { sessaoDa } from './autenticar.js';
import { registrarModulo, registrarPapel, registrarPermissao } from './permissao-da-rota.js';

/** Toda ação que chega por uma rota com sessão vem do painel (a rota não escolhe a origem). */
const ORIGEM_DA_ROTA = 'painel';

/** RN-16: o consolidado exige vínculo ativo com o grupo e esta permissão. */
const PERMISSAO_DO_CONSOLIDADO: PermissaoDoGrupo = 'grupo.consolidado.ver';

/** O consolidado só existe com o módulo de grupos ativo na empresa (`docs/01` §4). */
const MODULO_DO_CONSOLIDADO: Modulo = 'grupos';

/**
 * O vínculo que o `autenticar` já leu ao conferir a sessão (sem nova transação). O tenant vem
 * sempre da sessão, nunca do corpo nem da URL. Sem empresa ativa → 403 `sem_organizacao_ativa`.
 * Vínculo ausente ou de outra empresa (só se o `autenticar` não rodou como devia) → 401
 * `sessao_invalida`: falha fechada.
 */
function vinculoDaSessao(req: Request): DadosAtor {
  const sessao = sessaoDa(req);
  if (sessao.organizacaoAtivaId === null) throw new ErroPermissao('sem_organizacao_ativa');
  const vinculo = req.vinculoDaSessao ?? null;
  const confere =
    vinculo?.organizacaoId === sessao.organizacaoAtivaId && vinculo.usuarioId === sessao.usuarioId;
  if (vinculo === null || !confere) throw new ErroNaoAutenticado('sessao_invalida');
  return vinculo;
}

/**
 * O `Ator` da empresa ativa: vínculo da sessão ∩ módulos ativos da empresa, lidos do banco nesta
 * requisição (RN-23; uma transação `comTenant`, sem cache).
 */
async function atorDaSessao(req: Request, leitor: LeitorDeModulos): Promise<Ator> {
  const vinculo = vinculoDaSessao(req);
  const modulos = await leitor.ativosDa({
    usuarioId: vinculo.usuarioId,
    organizacaoId: vinculo.organizacaoId,
  });
  return Ator.doVinculo(vinculo, modulos);
}

function definirAtor(req: Request, ator: Ator): void {
  req.ator = ator;
  const { usuarioId } = sessaoDa(req);
  req.solicitante = { usuarioId, organizacaoId: ator.organizacaoId, origem: ORIGEM_DA_ROTA };
}

/**
 * Rotas de empresa: põe em `req.ator` o `Ator` do vínculo ativo na empresa ativa da sessão, com
 * as permissões já filtradas pelos módulos ativos (S2.2), e em `req.solicitante` essa empresa e a
 * origem `'painel'`. Vem depois de `autenticar` e `csrf`; antes de `exigirModulo` e `exigir`. O
 * service abre a transação com `banco.comTenant(ator.noBanco(), ...)`.
 *
 * Vínculo suspenso ou empresa fora de `ativa` derrubam a sessão já no `autenticar` (401). A
 * autorização vale por requisição; a reconferência do vínculo dentro da transação nas ações de
 * dinheiro fica para antes da S5/S7 (pendência registrada no 03).
 */
export function contextoOrg(leitor: LeitorDeModulos): RequestHandler {
  const contextoDaEmpresa: RequestHandler = async (req, _res, next) => {
    definirAtor(req, await atorDaSessao(req, leitor));
    next();
  };
  return registrarPapel(contextoDaEmpresa, 'contexto');
}

/**
 * Rotas de leitura consolidada (S9), no lugar do `contextoOrg`: além do `Ator`, exige vínculo
 * ativo com o grupo da empresa ativa (senão 403 `sem_vinculo_grupo`) e `grupo.consolidado.ver`
 * (senão 403 `sem_permissao`), e põe o grupo em `req.grupoId` (`grupoDa(req)`). O service lê com
 * `banco.comGrupo` (S9). Os módulos são os da empresa ativa: sem o módulo `grupos`, 403
 * `modulo_inativo` com `detalhes.modulo = 'grupos'` (depois do `sem_vinculo_grupo`, antes do
 * `sem_permissao`; D34). A regra do consolidado de grupo sem assinatura de grupo (P-16) fica para
 * a S9. Só confere `grupo.consolidado.ver`: a operação intragrupo
 * (`grupo.intragrupo.operar`, RN-16, as duas empresas) não usa este middleware e a conferência
 * dela fica para a S9.
 */
export function contextoGrupo(leitor: LeitorDeModulos): RequestHandler {
  const contextoDoGrupo: RequestHandler = async (req, _res, next) => {
    const ator = await atorDaSessao(req, leitor);
    if (ator.grupoId === null) throw new ErroPermissao('sem_vinculo_grupo');
    if (!ator.temModulo(MODULO_DO_CONSOLIDADO)) {
      throw new ErroPermissao('modulo_inativo', { modulo: MODULO_DO_CONSOLIDADO });
    }
    if (!ator.pode(PERMISSAO_DO_CONSOLIDADO)) {
      throw new ErroPermissao('sem_permissao', { permissao: PERMISSAO_DO_CONSOLIDADO });
    }
    definirAtor(req, ator);
    req.grupoId = ator.grupoId;
    next();
  };
  const marcado = registrarModulo(
    registrarPermissao(contextoDoGrupo, PERMISSAO_DO_CONSOLIDADO),
    MODULO_DO_CONSOLIDADO,
  );
  return registrarPapel(marcado, 'contexto');
}
