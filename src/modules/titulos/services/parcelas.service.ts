import { z } from 'zod';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { LIMITES_DAS_JANELAS } from '../../../domain/titulos/janela-da-agenda.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import { DataSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { ParcelaDaAgendaDto, ParcelaMapper } from '../mappers/parcela.mapper.js';
import type {
  AgendaDeParcelasRepository,
  ConsultaDaAgenda,
  PosicaoNaAgenda,
} from '../repositories/agenda-de-parcelas.repository.js';
import {
  STATUS_DA_SITUACAO_DA_PARCELA,
  type EntradaListarParcelas,
} from '../validators/listar-parcelas.validator.js';

export interface DependenciasParcelas {
  readonly banco: Banco;
  readonly agenda: AgendaDeParcelasRepository;
  readonly fuso: FusoDaEmpresaRepository;
  readonly mapper: ParcelaMapper;
  readonly agora: () => Date;
}

/** A agenda anda por (vencimento, id). */
const cursor = new CursorTipado<PosicaoNaAgenda>(
  z.object({ vencimento: DataSchema, id: UuidSchema }).strict(),
);

function consultaDe(ator: Ator, entrada: EntradaListarParcelas, hoje: DataDeNegocio): ConsultaDaAgenda {
  return {
    organizacaoId: ator.organizacaoId,
    status: STATUS_DA_SITUACAO_DA_PARCELA[entrada.situacao],
    tipo: entrada.tipo,
    pessoaId: entrada.pessoaId,
    vencimentoDe: entrada.vencimentoDe,
    vencimentoAte: entrada.vencimentoAte,
    janela: entrada.janela === undefined ? null : LIMITES_DAS_JANELAS[entrada.janela](hoje),
    apos: entrada.cursor === undefined ? null : cursor.decodificar(entrada.cursor),
    quantos: entrada.limite + 1,
  };
}

/**
 * Agenda de parcelas da empresa ativa (`GET /parcelas`, S4.4, D53 i): por vencimento, com janelas
 * vencidas, hoje e semana (D55 h) no "hoje" do fuso da empresa. Uma transação `comTenant`; sem auditoria.
 */
export class ParcelasService {
  constructor(private readonly deps: DependenciasParcelas) {}

  async listar(ator: Ator, entrada: EntradaListarParcelas): Promise<Pagina<ParcelaDaAgendaDto>> {
    const { linhas, hoje } = await this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const hojeDaEmpresa = await this.hoje(tx, ator);
      const lidas = await this.deps.agenda.listar(tx, consultaDe(ator, entrada, hojeDaEmpresa));
      return { linhas: lidas, hoje: hojeDaEmpresa };
    });
    const pagina = linhas.slice(0, entrada.limite);
    const ultimo = pagina.at(-1);
    const temMais = linhas.length > entrada.limite && ultimo !== undefined;
    return {
      itens: pagina.map((parcela) => this.deps.mapper.paraDto(parcela, hoje, ator)),
      proximoCursor: temMais
        ? cursor.codificar({ vencimento: ultimo.vencimento.paraTexto(), id: ultimo.id })
        : null,
    };
  }

  private async hoje(tx: Tx, ator: Ator): Promise<DataDeNegocio> {
    return DataDeNegocio.hoje(this.deps.agora(), await this.deps.fuso.ler(tx, ator.organizacaoId));
  }
}
