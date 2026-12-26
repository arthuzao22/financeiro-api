import { z } from 'zod';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { somarValores } from '../../../domain/valores/somar-valores.js';
import {
  DinheiroSchema,
  JustificativaSchema,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { DescricaoSchema } from '../../titulos/validators/campos-do-titulo.js';
import type { TituloDoPedido } from '../services/pedido-de-baixas.js';
import { CAMPOS_DO_PAGAMENTO } from './campos-do-pagamento.js';

/** Somadas as de todos os títulos (D82 d): a conta fica travada até gravar tudo. */
export const MAXIMO_DE_PARCELAS = 50;

/** `POST /baixas` (S6.6c, D82 b). */
export interface EntradaBaixaMultipla {
  readonly contaId: string;
  readonly dataEfetiva: DataDeNegocio;
  /** Já conferido: a soma dos `valorPago`. */
  readonly valorTotal: Dinheiro;
  readonly descricao?: string | undefined;
  readonly comprovanteArquivoId?: string | undefined;
  /** Uma para todas as parcelas. Exigida como em `POST /titulos/:id/baixas` (D89). */
  readonly justificativa?: string | undefined;
  readonly titulos: readonly TituloDoPedido[];
}

type Refinamento = (entrada: EntradaBaixaMultipla, contexto: z.RefinementCtx) => void;

interface IdNoCorpo {
  readonly id: string;
  readonly path: (string | number)[];
}

/** Aponta da segunda vez em diante. */
function recusarRepetidos(ids: readonly IdNoCorpo[], message: string, contexto: z.RefinementCtx): void {
  const vistos = new Set<string>();
  for (const { id, path } of ids) {
    if (vistos.has(id)) contexto.addIssue({ code: 'custom', message, path });
    vistos.add(id);
  }
}

const semTituloRepetido: Refinamento = ({ titulos }, contexto) => {
  const ids = titulos.map(({ tituloId: id }, i) => ({ id, path: ['titulos', i, 'tituloId'] }));
  recusarRepetidos(ids, 'Título repetido: junte as parcelas dele num item só', contexto);
};

/** Também entre títulos diferentes. */
const semParcelaRepetida: Refinamento = ({ titulos }, contexto) => {
  const ids = titulos.flatMap(({ parcelas }, i) =>
    parcelas.map(({ parcelaId: id }, j) => ({ id, path: ['titulos', i, 'parcelas', j, 'parcelaId'] })),
  );
  recusarRepetidos(ids, 'Parcela repetida no pedido', contexto);
};

const ateOMaximoDeParcelas: Refinamento = ({ titulos }, contexto) => {
  const quantas = titulos.reduce((total, { parcelas }) => total + parcelas.length, 0);
  if (quantas <= MAXIMO_DE_PARCELAS) return;
  const message = `Máximo de ${String(MAXIMO_DE_PARCELAS)} parcelas, somadas as de todos os títulos`;
  contexto.addIssue({ code: 'custom', message, path: ['titulos'] });
};

/** Só sem outro erro: o valor mal escrito chega aqui ainda como texto, e somá-lo daria 500. */
const totalIgualASoma: Refinamento = ({ titulos, valorTotal }, contexto) => {
  if (contexto.issues.length > 0) return;
  const pagos = titulos.flatMap(({ parcelas }) => parcelas.map(({ valorPago }) => valorPago));
  if (valorTotal.igual(somarValores(pagos))) return;
  const message = 'O valor total precisa ser a soma dos valores pagos das parcelas';
  contexto.addIssue({ code: 'custom', message, path: ['valorTotal'] });
};

const { versao, contaId, dataEfetiva, ...CAMPOS_DA_PARCELA } = CAMPOS_DO_PAGAMENTO;

const TituloDoCorpoSchema = z
  .object({
    tituloId: UuidSchema.describe('Título aberto; cada título aparece uma vez só'),
    versao: versao.describe(
      'A versão lida do título (titulo.versao em GET /parcelas); se mudou, 422 lote_recusado com estado_alterado',
    ),
    parcelas: z
      .array(z.object(CAMPOS_DA_PARCELA).strict())
      .min(1)
      .max(MAXIMO_DE_PARCELAS)
      .describe('As parcelas deste título, sem repetir'),
  })
  .strict();

export class BaixaMultiplaValidator extends ValidadorEntrada<EntradaBaixaMultipla> {
  protected readonly schema = z
    .object({
      contaId,
      dataEfetiva,
      valorTotal: DinheiroSchema.describe(
        'O que saiu da conta ou entrou nela: a soma exata dos valorPago. A API não reparte o valor',
      ),
      descricao: DescricaoSchema.optional().describe(
        'Texto no livro; sem ele, "Baixa múltipla (N parcelas)" ou "Baixa múltipla (1 parcela)"',
      ),
      comprovanteArquivoId: UuidSchema.optional().describe(
        'Comprovante do pagamento ou do recebimento, anexado a cada título: arquivo da empresa, ' +
          'confirmado, da categoria anexo_baixa',
      ),
      justificativa: JustificativaSchema.describe(
        'Uma para todas as parcelas: até 500 caracteres; mínimo de 10 quando exigida (RN-17). ' +
          'Obrigatória ao receber se alguma tem desconto acima do sugerido; nos demais ' +
          'casos é opcional. Fica na auditoria de cada parcela',
      ),
      titulos: z
        .array(TituloDoCorpoSchema)
        .min(1)
        .max(MAXIMO_DE_PARCELAS)
        .describe('Da mesma pessoa e do mesmo tipo, com 1 a 50 parcelas somando todos os títulos'),
    })
    .strict()
    .superRefine(semTituloRepetido)
    .superRefine(semParcelaRepetida)
    .superRefine(ateOMaximoDeParcelas)
    .superRefine(totalIgualASoma);
}
