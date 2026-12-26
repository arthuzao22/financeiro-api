// Apoio do estorno do que não é baixa (S6.8b; D84): a empresa com o módulo bancario e as avulsas no livro,
// gravadas por SQL (as rotas são da S6.8c e da S6.8d).
import type { Express } from 'express';
import { dono, inserirAnalitica } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  classificado,
  type EmpresaDoLivro,
  lancar,
  lancarUm,
  type NovoLancamento,
  transferencia,
} from '../../../infra/db/__tests__/cenario-do-livro.js';
import { assinar } from '../../auth/__tests__/cenario-de-auth.js';
import type { Comando } from '../../titulos/__tests__/apoio-de-corridas.js';
import { cenaDePagamento, type CenaDePagamento, novaConta } from './cenario-da-rota-de-baixas.js';

export interface CenaBancaria extends CenaDePagamento {
  /** R$ 500,00; `contaId`, a outra, tem R$ 10.000,00. */
  readonly outraContaId: string;
  readonly assinaturaId: string;
}

export async function cenaBancaria(app: Express): Promise<CenaBancaria> {
  const cena = await cenaDePagamento({}, app);
  const { empresa: organizacaoId } = cena;
  const assinaturaId = await assinar({ organizacaoId }, { modulos: ['bancario'] });
  const categoriaId = await inserirAnalitica({ organizacaoId, natureza: 'financeira' });
  return { ...cena, categoriaId, assinaturaId, outraContaId: await novaConta(organizacaoId, '500.00') };
}

export function livroDa(cena: CenaBancaria): EmpresaDoLivro {
  const { empresa: organizacaoId, usuarioId, pessoaId, categoriaId, contaId, outraContaId } = cena;
  const contas = { contaId, outraContaId };
  return { organizacaoId, usuarioId, pessoaId, categoriaId, ...contas, aPagar: '', aReceber: '' };
}

export interface Pernas {
  readonly saida: string;
  readonly entrada: string;
}

/** Sem o que vier em `dados`: R$ 1.500,00 da conta da cena para a outra, em 20/12/2026 (cenário 1). */
export async function transferir(
  cena: CenaBancaria,
  { valor = '1500.00', data = '2026-12-20' }: { readonly valor?: string; readonly data?: string } = {},
): Promise<Pernas> {
  const [daSaida, daEntrada] = transferencia(livroDa(cena), valor);
  const comum = { data, descricao: 'Transferência entre contas' };
  const pernas = [
    { ...daSaida, ...comum },
    { ...daEntrada, ...comum },
  ];
  const [saida = '', entrada = ''] = await lancar(livroDa(cena), ...pernas);
  return { saida, entrada };
}

/** Uma tarifa de R$ 10,90 em 20/12/2026, sem o que vier em `dados`. */
export const avulsaNa = async (cena: CenaBancaria, dados: NovoLancamento = {}): Promise<string> =>
  lancarUm(livroDa(cena), classificado({ valor: '10.90', data: '2026-12-20', ...dados }));

export const travaDaConta = (contaId: string): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];

export interface LinhaNoLivro {
  readonly id: string;
  readonly tipo: string;
  readonly par: string | null;
  readonly original: string | null;
}

export async function linhasNa(empresa: string): Promise<LinhaNoLivro[]> {
  const { rows } = await dono.query<LinhaNoLivro>(
    `select id, tipo, par_id as par, estorno_de_id as original from movimentacoes
      where organizacao_id = $1 order by created_at, id`,
    [empresa],
  );
  return rows;
}

/** Quanto o livro andou na conta entre as datas, em centavos. */
export async function andouEntre(contaId: string, de: string, ate: string): Promise<number> {
  const { rows } = await dono.query<{ total: number }>(
    `select coalesce(sum(case sentido when 'entrada' then valor else -valor end) * 100, 0)::int as total
       from movimentacoes where conta_id = $1 and data_efetiva between $2::date and $3::date`,
    [contaId, de, ate],
  );
  return rows[0]?.total ?? 0;
}
