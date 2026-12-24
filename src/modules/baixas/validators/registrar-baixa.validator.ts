import { z } from 'zod';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { DinheiroSchema, UuidSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { DataDeNegocioSchema, DescricaoSchema } from '../../titulos/validators/campos-do-titulo.js';

/** `POST /titulos/:id/baixas` (S6.4b). */
export interface EntradaRegistrarBaixa {
  readonly versao: number;
  readonly parcelaId: string;
  readonly contaId: string;
  readonly dataEfetiva: DataDeNegocio;
  readonly valorPago: Dinheiro;
  readonly multa: Dinheiro;
  readonly juros: Dinheiro;
  readonly desconto: Dinheiro;
  readonly descricao?: string | undefined;
}

const SEM_VALOR = '0.00';

export class RegistrarBaixaValidator extends ValidadorEntrada<EntradaRegistrarBaixa> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida do título (409 estado_alterado se mudou)'),
      parcelaId: UuidSchema.describe('Parcela do título, aberta ou parcial'),
      contaId: UuidSchema.describe('Conta ativa da empresa de onde o dinheiro saiu'),
      dataEfetiva: DataDeNegocioSchema.describe(
        'Quando o dinheiro saiu, "AAAA-MM-DD": hoje ou passado no fuso da empresa',
      ),
      valorPago: DinheiroSchema.refine(
        (valor) => !valor.ehZero(),
        'O valor pago precisa ser maior que zero',
      ).describe('O que saiu da conta: principal + multa + juros − desconto. Maior que zero'),
      multa: DinheiroSchema.prefault(SEM_VALOR).describe('Multa incluída no valor pago'),
      juros: DinheiroSchema.prefault(SEM_VALOR).describe('Juros incluídos no valor pago'),
      desconto: DinheiroSchema.prefault(SEM_VALOR).describe('Desconto obtido, menor que o principal'),
      descricao: DescricaoSchema.optional().describe('Texto no livro; sem ele, a descrição do título'),
    })
    .strict();
}
