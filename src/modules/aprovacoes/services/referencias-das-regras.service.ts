import type { DadosDaRegra } from '../../../domain/aprovacoes/regra-de-aprovacao.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { ReferenciasDasRegras } from '../mappers/regra-de-aprovacao.mapper.js';
import type { DestinosDaRegraRepository } from '../repositories/destinos-da-regra.repository.js';

const semRepetir = (ids: readonly string[]): string[] => [...new Set(ids)];

/**
 * 422 para o id que não é da empresa: inexistente e de outra empresa respondem igual. Categoria ou
 * centro inativo e pessoa convidada ou suspensa são aceitos: a pessoa só não conta como apta (aviso).
 */
export function exigirReferencias(regra: DadosDaRegra, referencias: ReferenciasDasRegras): void {
  const categoriaIds = regra.categoriaIds.filter((id) => !referencias.categorias.has(id));
  if (categoriaIds.length > 0) throw new ErroRegra('categoria_inexistente', { categoriaIds });
  const centroDeCustoIds = regra.centroDeCustoIds.filter((id) => !referencias.centros.has(id));
  if (centroDeCustoIds.length > 0) throw new ErroRegra('centro_custo_inexistente', { centroDeCustoIds });
  const nomeadas = semRepetir(regra.niveis.flatMap((nivel) => nivel.usuarioIds));
  const usuarioIds = nomeadas.filter((id) => !referencias.pessoas.has(id));
  if (usuarioIds.length > 0) throw new ErroRegra('aprovador_inexistente', { usuarioIds });
}

/** O que as regras citam: categorias, centros e pessoas da empresa, com o nome. */
export class ReferenciasDasRegrasService {
  constructor(
    private readonly destinos: DestinosDaRegraRepository,
    private readonly vinculos: VinculosDaEmpresaService,
  ) {}

  /** Até três consultas no total, seja uma regra ou a lista inteira. */
  async carregar(tx: Tx, ator: Ator, regras: readonly DadosDaRegra[]): Promise<ReferenciasDasRegras> {
    const { organizacaoId } = ator;
    const categoriaIds = semRepetir(regras.flatMap((regra) => regra.categoriaIds));
    const centroIds = semRepetir(regras.flatMap((regra) => regra.centroDeCustoIds));
    const pessoas = await this.vinculos.comPermissao(tx, ator, 'titulos.aprovar');
    return {
      categorias: await this.destinos.categorias(tx, { organizacaoId, ids: categoriaIds }),
      centros: await this.destinos.centros(tx, { organizacaoId, ids: centroIds }),
      pessoas: new Map(pessoas.map((pessoa) => [pessoa.usuarioId, pessoa.nome] as const)),
      aptos: pessoas.filter((pessoa) => pessoa.pode),
    };
  }
}
