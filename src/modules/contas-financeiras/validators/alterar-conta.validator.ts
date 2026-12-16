import { z } from 'zod';
import type { TipoDeContaFinanceira } from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CamposDeCadastroDaConta, trioCoerente, type TrioDaEntrada } from './campos-da-conta.js';

/**
 * `PATCH /contas/:id`: ausente = não muda. `tipo`, `bancoCodigo`, `agencia` e `conta` andam juntos
 * (o trio `null` tira os dados bancários). `versao` obrigatória (trava otimista). `ativo` muda só
 * pelas ações; `saldoAtual` nunca pela API.
 */
export interface EntradaAlterarConta {
  readonly versao: number;
  readonly nome?: string | undefined;
  readonly tipo?: TipoDeContaFinanceira | undefined;
  readonly bancoCodigo?: string | null | undefined;
  readonly agencia?: string | null | undefined;
  readonly conta?: string | null | undefined;
  readonly saldoInicial?: Dinheiro | undefined;
  /** "AAAA-MM-DD". */
  readonly dataSaldoInicial?: string | undefined;
}

const JUNTOS = ['tipo', 'bancoCodigo', 'agencia', 'conta'] as const;

/** Tipo e trio: os quatro ou nenhum (a coerência entre eles depende de todos). */
function tipoETrioJuntos(entrada: TrioDaEntrada, contexto: z.RefinementCtx): void {
  const vieram = JUNTOS.filter((campo) => entrada[campo] !== undefined);
  if (vieram.length === 0 || vieram.length === JUNTOS.length) return;
  const faltando = JUNTOS.filter((campo) => entrada[campo] === undefined);
  const mensagem = 'Envie tipo, bancoCodigo, agencia e conta juntos (null no trio sem dados bancários)';
  contexto.addIssue({ code: 'custom', message: mensagem, path: [faltando[0] ?? 'tipo'] });
}

function algumCampo(entrada: Readonly<Record<string, unknown>>, contexto: z.RefinementCtx): void {
  const campos = Object.entries(entrada).filter(
    ([chave, valor]) => chave !== 'versao' && valor !== undefined,
  );
  if (campos.length > 0) return;
  contexto.addIssue({ code: 'custom', message: 'Envie ao menos um campo para alterar', path: [] });
}

const C = CamposDeCadastroDaConta;

export class AlterarContaValidator extends ValidadorEntrada<EntradaAlterarConta> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema,
      nome: C.nome.optional(),
      tipo: C.tipo.optional(),
      bancoCodigo: C.bancoCodigo.optional(),
      agencia: C.agencia.optional(),
      conta: C.conta.optional(),
      saldoInicial: C.saldoInicial.optional(),
      dataSaldoInicial: C.dataSaldoInicial.optional(),
    })
    .strict()
    .superRefine(algumCampo)
    .superRefine(tipoETrioJuntos)
    .superRefine(trioCoerente)
    .meta({ minProperties: 2 });
}
