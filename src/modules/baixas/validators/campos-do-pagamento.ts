import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { DinheiroSchema, UuidSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { DataDeNegocioSchema } from '../../titulos/validators/campos-do-titulo.js';

/** O que se paga ou recebe, em que conta e quando: igual na baixa e no pedido de excesso. */
export interface DadosDoPagamento {
  readonly versao: number;
  readonly parcelaId: string;
  readonly contaId: string;
  readonly dataEfetiva: DataDeNegocio;
  readonly valorPago: Dinheiro;
  readonly multa: Dinheiro;
  readonly juros: Dinheiro;
  readonly desconto: Dinheiro;
}

const SEM_VALOR = '0.00';

export const CAMPOS_DO_PAGAMENTO = {
  versao: VersaoSchema.describe('A versão lida do título (409 estado_alterado se mudou)'),
  parcelaId: UuidSchema.describe('Parcela do título, aberta ou parcial'),
  contaId: UuidSchema.describe('Conta ativa da empresa de onde o dinheiro saiu ou em que entrou'),
  dataEfetiva: DataDeNegocioSchema.describe(
    'Quando o dinheiro saiu ou entrou, "AAAA-MM-DD": hoje ou passado no fuso da empresa',
  ),
  valorPago: DinheiroSchema.refine(
    (valor) => !valor.ehZero(),
    'O valor pago precisa ser maior que zero',
  ).describe('O que saiu da conta ou entrou nela: principal + multa + juros − desconto. Maior que zero'),
  multa: DinheiroSchema.prefault(SEM_VALOR).describe('Multa incluída no valor pago'),
  juros: DinheiroSchema.prefault(SEM_VALOR).describe('Juros incluídos no valor pago'),
  desconto: DinheiroSchema.prefault(SEM_VALOR).describe(
    'Desconto obtido (a pagar) ou concedido (a receber), menor que o principal',
  ),
};
