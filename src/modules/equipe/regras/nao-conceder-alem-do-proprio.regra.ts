import type { Ator } from '../../../domain/permissoes/ator.js';
import type { PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { Regra } from '../../../shared/validators/regra.js';
import type { AcessoDoMembro } from '../repositories/equipe.repository.js';

export interface ContextoDeConcessao {
  readonly ator: Ator;
  /** Acesso gravado antes (null num convite novo): só o que se acrescenta é concessão. */
  readonly antes: AcessoDoMembro | null;
  readonly depois: AcessoDoMembro;
}

/** Só o admin efetivo atribui o papel admin ou dá estas permissões como extra. */
const PAPEL_RESERVADO = 'admin_empresa';
const EXTRAS_RESERVADAS: ReadonlySet<PermissaoDaEmpresa> = new Set<PermissaoDaEmpresa>([
  'equipe.gerenciar',
  'organizacao.gerenciar',
]);

const acimaDoProprio = (detalhes: Readonly<Record<string, unknown>>): ErroRegra =>
  new ErroRegra('concessao_acima_do_proprio', detalhes);

/** Admin efetivo: papel `admin_empresa` sem `equipe.gerenciar` negada (no vínculo). */
function ehAdminEfetivo(ator: Ator): boolean {
  return ator.papel === PAPEL_RESERVADO && ator.podePeloVinculo('equipe.gerenciar');
}

/** Extras acrescentadas que o ator não pode dar. */
function extrasAcimaDoProprio(contexto: ContextoDeConcessao): PermissaoDaEmpresa[] {
  const { ator, antes, depois } = contexto;
  const admin = ehAdminEfetivo(ator);
  const jaTinha = new Set(antes?.permissoesExtra ?? []);
  return depois.permissoesExtra
    .filter((permissao) => !jaTinha.has(permissao))
    .filter((permissao) => !ator.podePeloVinculo(permissao) || (EXTRAS_RESERVADAS.has(permissao) && !admin));
}

/**
 * Teto de concessão (D32 (k)), no convite e no PATCH:
 * - atribuir o papel `admin_empresa` e dar como extra `equipe.gerenciar` ou `organizacao.gerenciar`
 *   só o admin efetivo (vínculo `admin_empresa` sem `equipe.gerenciar` negada);
 * - toda extra acrescentada precisa estar nas permissões do vínculo do ator, antes do filtro de
 *   módulos (D34): quem tem uma negada não a concede, nem o admin; extra de módulo desligado pode
 *   ser pré-configurada e só vale quando o módulo estiver ativo (o filtro é na hora do uso).
 * Recusa: 422 `concessao_acima_do_proprio` (`detalhes.papel` ou `detalhes.permissoes`).
 */
export class NaoConcederAlemDoProprioRegra implements Regra<ContextoDeConcessao> {
  async verificar(contexto: ContextoDeConcessao): Promise<void> {
    await Promise.resolve();
    const { ator, antes, depois } = contexto;
    const atribuiAdmin = depois.papel === PAPEL_RESERVADO && antes?.papel !== PAPEL_RESERVADO;
    if (atribuiAdmin && !ehAdminEfetivo(ator)) throw acimaDoProprio({ papel: PAPEL_RESERVADO });
    const recusadas = extrasAcimaDoProprio(contexto);
    if (recusadas.length > 0) throw acimaDoProprio({ permissoes: recusadas });
  }
}
