import type { FaixasDoTitulo } from '../../../domain/aprovacoes/faixas-de-aprovacao.js';
import { encargosDas, type BaixaDaParcela } from '../../../domain/baixas/baixa-da-parcela.js';
import { separarPorTeto } from '../../../domain/baixas/encargos-das-outras.js';
import { LimiteComTeto } from '../../../domain/baixas/limite-com-teto.js';
import type { LimiteDeEncargos } from '../../../domain/baixas/limite-de-encargos.js';
import { LimiteDoAprovado } from '../../../domain/baixas/limite-do-aprovado.js';
import { LimiteSemAprovacao } from '../../../domain/baixas/limite-sem-aprovacao.js';
import { ToleranciaDeBaixa } from '../../../domain/baixas/tolerancia-de-baixa.js';
import { valorDasParcelas } from '../../../domain/titulos/valor-das-parcelas.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { ParcelaParaBaixa, TituloParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';

/** Uma parcela que o pedido paga, com a multa e os juros dele somados. */
export interface ParcelaDoLimite {
  readonly parcela: ParcelaParaBaixa;
  readonly encargos: Dinheiro;
}

export interface TituloALimitar {
  readonly titulo: Pick<TituloParaBaixa, 'id' | 'tipo' | 'aprovadoEm'>;
  /** Todas as não canceladas. */
  readonly parcelas: readonly ParcelaParaBaixa[];
  /** As do pedido que têm limite a conferir. */
  readonly itens: readonly ParcelaDoLimite[];
}

/** O que já está no banco, por id de parcela: as baixas não estornadas e o maior teto aprovado. */
export interface EncargosGravados {
  readonly baixas: ReadonlyMap<string, readonly BaixaDaParcela[]>;
  readonly tetos: ReadonlyMap<string, Dinheiro>;
}

/** O limite da parcela e as baixas não estornadas dela, para `limite.conferir(anteriores, atual)`. */
export interface LimitePreparado {
  readonly limite: LimiteDeEncargos;
  readonly anteriores: readonly BaixaDaParcela[];
}

export type LimiteComId = readonly [parcelaId: string, limite: LimitePreparado];

const tetoDa = ({ tetos }: EncargosGravados, parcelaId: string): Dinheiro =>
  tetos.get(parcelaId) ?? Dinheiro.zero();

const pagasNa = ({ baixas }: EncargosGravados, parcelaId: string): readonly BaixaDaParcela[] =>
  baixas.get(parcelaId) ?? [];

/** Nos dois casos, o teto aprovado da parcela vale se for maior (D72 a). */
function comTeto(
  { itens }: TituloALimitar,
  gravados: EncargosGravados,
  limiteDa: (parcela: ParcelaParaBaixa) => LimiteDeEncargos,
): LimiteComId[] {
  return itens.map(({ parcela }) => [
    parcela.id,
    {
      limite: new LimiteComTeto(limiteDa(parcela), tetoDa(gravados, parcela.id)),
      anteriores: pagasNa(gravados, parcela.id),
    },
  ]);
}

/** A tolerância da D69, só da própria parcela: a folga de uma não serve à outra. */
export function limitesDoAprovado(alvo: TituloALimitar, gravados: EncargosGravados): LimiteComId[] {
  return comTeto(alvo, gravados, (parcela) => new LimiteDoAprovado(ToleranciaDeBaixa.da(parcela)));
}

/**
 * O limite da D75 no estado final (D82 f): para cada parcela, as outras contam com o livro mais o que este
 * pedido paga nelas, e só então `separarPorTeto`. Por isso a decisão não depende da ordem dos itens.
 */
export function limitesSemAprovacao(
  alvo: TituloALimitar,
  gravados: EncargosGravados,
  faixas: FaixasDoTitulo,
): LimiteComId[] {
  const { parcelas, itens } = alvo;
  const doPedido = new Map(itens.map(({ parcela, encargos }) => [parcela.id, encargos]));
  const noFim = parcelas.map(({ id }) => ({
    id,
    encargos: encargosDas(pagasNa(gravados, id)).somar(doPedido.get(id) ?? Dinheiro.zero()),
    teto: tetoDa(gravados, id),
  }));
  const valorDoTitulo = valorDasParcelas(parcelas);
  return comTeto(alvo, gravados, (parcela) => {
    const encargosDasOutras = separarPorTeto(noFim.filter(({ id }) => id !== parcela.id));
    const tolerancia = ToleranciaDeBaixa.da(parcela);
    return new LimiteSemAprovacao({ valorDoTitulo, encargosDasOutras, faixas, tolerancia });
  });
}
