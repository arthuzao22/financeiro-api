// Apoio de receber pela rota (S6.5): a base do parecer, com o título e a conta que os cenários usam.
import type { Express } from 'express';
import type { ParcelaDoTitulo } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  novaConta,
  novoTitulo,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** R$ 1.000,00 para segunda, 14/12/2026, com multa de 2% e juros de 1% ao mês. */
export const PARCELA_R = { valor: '1000.00', vencimento: '2026-12-14', multaPct: '2', jurosMesPct: '1' };

export const SEM_ENCARGOS = { multa: '0.00', juros: '0.00', desconto: '0.00' };

export interface CenaDeRecebimento extends CenaDePagamento {
  readonly titulo: TituloDaCena;
}

/** Título a receber na cena, com uma parcela R por item; o que vier no item troca o campo. */
export async function tituloAReceber(
  cena: CenaDePagamento,
  ...parcelas: readonly Partial<ParcelaDoTitulo>[]
): Promise<TituloDaCena> {
  const itens = parcelas.length === 0 ? [{}] : parcelas;
  return novoTitulo(cena, {
    tipo: 'receber',
    aprovado: false,
    competencia: '2026-11-01',
    total: `${String(itens.length * 1000)}.00`,
    parcelas: itens.map((extra) => ({ ...PARCELA_R, ...extra })),
  });
}

export interface OpcoesDoRecebimento {
  /** Padrão: zero. */
  readonly saldoDaConta?: string;
  readonly parcelas?: readonly Partial<ParcelaDoTitulo>[];
}

/** Empresa nova com um título a receber de competência 11/2026 e uma conta só dele. */
export async function aReceber(app: Express, opcoes: OpcoesDoRecebimento = {}): Promise<CenaDeRecebimento> {
  const { saldoDaConta = '0.00', parcelas = [] } = opcoes;
  const cena = await cenaDePagamento({}, app);
  const titulo = await tituloAReceber(cena, ...parcelas);
  return { ...cena, titulo, contaId: await novaConta(cena.empresa, saldoDaConta) };
}
