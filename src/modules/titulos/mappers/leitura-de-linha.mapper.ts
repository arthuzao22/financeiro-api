import type { TipoDeLinhaDigitavel } from '../../../domain/titulos/dados-da-linha.js';
import type { LinhaDigitavel } from '../../../domain/titulos/linha-digitavel.js';
import type { StatusDoTitulo, TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { ResumoDaLinha } from '../repositories/titulos.repository.js';

/** O título não cancelado da empresa que já usa a linha (RN-07a): o bastante para o painel avisar. */
export interface TituloComALinhaDto {
  readonly id: string;
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDoTitulo;
  readonly descricao: string;
  readonly documentoNumero: string | null;
  readonly valorTotal: string;
}

/** `POST /titulos/ler-linha-digitavel` (S4.9, D59 b): o que a linha traz e se já está em uso. */
export interface LeituraDeLinhaDto {
  readonly tipo: TipoDeLinhaDigitavel;
  readonly banco: string | null;
  readonly valor: string | null;
  readonly vencimento: string | null;
  readonly linhaDigitavel: string;
  readonly tituloExistente: TituloComALinhaDto | null;
}

function tituloParaDto(titulo: ResumoDaLinha): TituloComALinhaDto {
  return {
    id: titulo.id,
    tipo: titulo.tipo,
    status: titulo.status,
    descricao: titulo.descricao,
    documentoNumero: titulo.documentoNumero,
    valorTotal: titulo.valorTotal.paraDecimal(),
  };
}

/** A leitura como a API mostra: dinheiro em string decimal, data "AAAA-MM-DD", linha canônica. */
export function leituraDeLinhaParaDto(
  linha: LinhaDigitavel,
  existente: ResumoDaLinha | null,
): LeituraDeLinhaDto {
  return {
    tipo: linha.tipo,
    banco: linha.banco,
    valor: linha.valor?.paraDecimal() ?? null,
    vencimento: linha.vencimento?.paraTexto() ?? null,
    linhaDigitavel: linha.digitos,
    tituloExistente: existente === null ? null : tituloParaDto(existente),
  };
}
