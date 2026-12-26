// O núcleo da baixa com várias parcelas, montado como na aplicação, para o Postgres real. A rota é a S6.6c.
import { montarServicoDeArquivos } from '../../../composicao/arquivos.js';
import { montarNucleoDaBaixa } from '../../../composicao/baixas.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { ArmazenamentoIndisponivel } from '../../../infra/armazenamento/armazenamento-indisponivel.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { banco } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import type { BaixasGravadas, FachadaDaBaixa } from '../services/fachada-da-baixa.js';
import type { NucleoDaBaixa } from '../services/nucleo-da-baixa.js';
import type { PedidoDeBaixas } from '../services/pedido-de-baixas.js';
import { dia, FACHADA_DE_VARIAS, ORIGEM, type Pagamento, titulosDoPedido } from './apoio-do-nucleo.js';
import { criarLogger } from '../../../infra/logger.js';
import type { CenaDePagamento, TituloDaCena } from './cenario-da-rota-de-baixas.js';

/** O núcleo da aplicação com outra fachada: a que falha de propósito, por exemplo. */
export const nucleoCom = <Relido, Resposta>(
  fachada: FachadaDaBaixa<Relido, Resposta>,
): NucleoDaBaixa<Relido, Resposta> =>
  montarNucleoDaBaixa(
    { banco },
    {
      arquivos: montarServicoDeArquivos(
        { banco, logger: criarLogger('silent') },
        new ArmazenamentoIndisponivel(),
      ),
      agora: () => new Date(),
      fachada,
    },
  );

const nucleo = nucleoCom(FACHADA_DE_VARIAS);

export const parcelaDe = ({ parcelas }: TituloDaCena, indice: number): string => parcelas[indice] ?? '';

type Encargos = Pick<Pagamento, 'multa' | 'juros' | 'desconto'>;

/** A conta do pagamento em centavos: `[principal, encargos]`. */
export const pagando = (
  titulo: TituloDaCena,
  indice: number,
  [principal, encargos = {}]: readonly [bigint, Encargos?],
): Pagamento => ({
  titulo: titulo.tituloId,
  versao: titulo.versao,
  parcela: parcelaDe(titulo, indice),
  principal,
  ...encargos,
});

/** O pedido de quem está logado na cena; padrão: em 09/12/2026, com chave nova. */
export const pedidoNa = (
  { usuarioId, empresa: organizacaoId, contaId }: CenaDePagamento,
  pagamentos: readonly Pagamento[],
  mudancas: Partial<PedidoDeBaixas> = {},
): PedidoDeBaixas => ({
  ator: Ator.doVinculo({ usuarioId, organizacaoId, papel: 'admin_empresa' }, ModulosAtivos.semAssinatura()),
  origem: ORIGEM,
  chave: novaChave('lote'),
  contaId,
  dataEfetiva: dia('2026-12-09'),
  titulos: titulosDoPedido(pagamentos),
  ...mudancas,
});

/** Baixa numa movimentação só. */
export const loteNaCena = async (
  cena: CenaDePagamento,
  pagamentos: readonly Pagamento[],
  mudancas: Partial<PedidoDeBaixas> = {},
): Promise<BaixasGravadas> => nucleo.registrar(pedidoNa(cena, pagamentos, mudancas));

/** Parcela → `principal multa juros desconto` na movimentação. */
export async function alocacoesDe(movimentacaoId: string): Promise<Record<string, string>> {
  const { rows } = await dono.query<{ parcela: string; valores: string }>(
    `select parcela_id as parcela, concat_ws(' ', principal, multa, juros, desconto) as valores
       from movimentacao_alocacoes where movimentacao_id = $1`,
    [movimentacaoId],
  );
  return Object.fromEntries(rows.map(({ parcela, valores }) => [parcela, valores]));
}
