import type { Ator } from '../../../domain/permissoes/ator.js';
import { LinhaDigitavel } from '../../../domain/titulos/linha-digitavel.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco } from '../../../infra/db/banco.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { leituraDeLinhaParaDto, type LeituraDeLinhaDto } from '../mappers/leitura-de-linha.mapper.js';
import type { TitulosRepository } from '../repositories/titulos.repository.js';
import type { EntradaLerLinhaDigitavel } from '../validators/ler-linha-digitavel.validator.js';

export interface DependenciasLeituraDeLinha {
  readonly banco: Banco;
  readonly fuso: FusoDaEmpresaRepository;
  readonly titulos: TitulosRepository;
  readonly agora: () => Date;
}

/**
 * Leitura de linha digitável (`docs/03` S4.9, D59): só lê, sem trava, sem gravar e sem auditoria.
 * Uma transação `comTenant`: o "hoje" no fuso da empresa escolhe o ciclo do fator de vencimento;
 * linha inválida → 422 `linha_digitavel_invalida` (o motivo, nunca a linha). A linha já usada num
 * título não cancelado da empresa volta em `tituloExistente` (200, não 409: a criação é que recusa).
 */
export class LeituraDeLinhaService {
  constructor(private readonly deps: DependenciasLeituraDeLinha) {}

  async ler(ator: Ator, entrada: EntradaLerLinhaDigitavel): Promise<LeituraDeLinhaDto> {
    const { organizacaoId } = ator;
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const hoje = DataDeNegocio.hoje(this.deps.agora(), await this.deps.fuso.ler(tx, organizacaoId));
      const linha = LinhaDigitavel.ler(entrada.linhaDigitavel, hoje);
      const existente = await this.deps.titulos.comALinha(tx, organizacaoId, linha.digitos);
      return leituraDeLinhaParaDto(linha, existente);
    });
  }
}
