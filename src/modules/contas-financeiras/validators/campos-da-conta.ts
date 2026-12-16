import { z } from 'zod';
import {
  dadosBancariosAceitos,
  ehTipoDeContaFinanceira,
  EXIGENCIA_DOS_DADOS_BANCARIOS,
  TIPOS_DE_CONTA_FINANCEIRA,
  type ExigenciaDosDadosBancarios,
} from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import {
  AgenciaSchema,
  BancoCompeSchema,
  NumeroDaContaSchema,
} from '../../../shared/validators/schemas-bancarios.js';
import {
  DataSchema,
  DinheiroComSinalSchema,
  textoDeCadastro,
} from '../../../shared/validators/schemas-comuns.js';

/** Teto do nome da conta (D48). */
const TAMANHO_MAXIMO_NOME = 100;

/** Campos da conta financeira com o formato de cada um (o trio aceita `null`). */
export const CamposDeCadastroDaConta = {
  tipo: z.enum(TIPOS_DE_CONTA_FINANCEIRA),
  nome: textoDeCadastro(TAMANHO_MAXIMO_NOME),
  bancoCodigo: BancoCompeSchema.nullable().describe('Código COMPE do banco (3 dígitos)'),
  agencia: AgenciaSchema.nullable(),
  conta: NumeroDaContaSchema.nullable(),
  saldoInicial: DinheiroComSinalSchema.describe(
    'Saldo na abertura do dia de corte, com sinal (ex.: "-1500.00")',
  ),
  dataSaldoInicial: DataSchema.describe('Dia de corte: hoje ou passado, no fuso da empresa'),
};

/** O trio e o tipo como chegam na entrada (POST com todos; PATCH com parte). */
export interface TrioDaEntrada {
  readonly tipo?: unknown;
  readonly bancoCodigo?: unknown;
  readonly agencia?: unknown;
  readonly conta?: unknown;
}

const CAMPOS_DO_TRIO = ['bancoCodigo', 'agencia', 'conta'] as const;

const MENSAGEM_DA_EXIGENCIA: Readonly<Record<ExigenciaDosDadosBancarios, string>> = {
  obrigatorio: 'Conta do tipo banco exige bancoCodigo, agencia e conta',
  opcional: '',
  proibido: 'Conta do tipo caixa não tem bancoCodigo, agencia nem conta',
};

const preenchido = (valor: unknown): boolean => valor !== null && valor !== undefined;

/**
 * D48 (f): `bancoCodigo`, `agencia` e `conta` juntos ou nenhum; obrigatórios em banco, proibidos em
 * caixa. Só confere quando o `tipo` veio (no PATCH, tipo e trio andam juntos: `tipoETrioJuntos`).
 */
export function trioCoerente(entrada: TrioDaEntrada, contexto: z.RefinementCtx): void {
  const preenchidos = CAMPOS_DO_TRIO.filter((campo) => preenchido(entrada[campo])).length;
  if (preenchidos !== 0 && preenchidos !== CAMPOS_DO_TRIO.length) {
    const mensagem = 'Envie bancoCodigo, agencia e conta juntos (ou nenhum)';
    contexto.addIssue({ code: 'custom', message: mensagem, path: ['bancoCodigo'] });
    return;
  }
  const { tipo } = entrada;
  if (!ehTipoDeContaFinanceira(tipo) || dadosBancariosAceitos(tipo, preenchidos > 0)) return;
  const mensagem = MENSAGEM_DA_EXIGENCIA[EXIGENCIA_DOS_DADOS_BANCARIOS[tipo]];
  contexto.addIssue({ code: 'custom', message: mensagem, path: ['bancoCodigo'] });
}
