import { z } from 'zod';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import { DataSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import type { ContasParaConciliarService } from '../../contas-financeiras/services/contas-para-conciliar.service.js';
import type {
  ContaDoExtratoGravado,
  LinhasPendentesService,
  PosicaoNoExtrato,
} from '../../extratos/services/linhas-pendentes.service.js';
import type { LinhaComSugestoesDto, SugestaoMapper } from '../mappers/sugestao.mapper.js';
import type { AjusteDasConsultasRepository } from '../repositories/ajuste-das-consultas.repository.js';
import type { EntradaListarSugestoes } from '../validators/listar-sugestoes.validator.js';
import {
  type AvaliacaoDasSugestoes,
  DURACAO_DA_AVALIACAO_MS,
  type LeituraDasSugestoes,
  type LinhaAvaliada,
  NUM_RETRATO_SO,
} from './avaliacao-das-sugestoes.js';

export interface DependenciasDasSugestoes {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly ajuste: AjusteDasConsultasRepository;
  readonly contas: Pick<ContasParaConciliarService, 'exigirAtiva'>;
  readonly extrato: Pick<LinhasPendentesService, 'listar'>;
  readonly avaliacao: AvaliacaoDasSugestoes;
  readonly mapper: SugestaoMapper;
}

interface PaginaLida extends LeituraDasSugestoes {
  readonly temMais: boolean;
}

/** O extrato anda por (data, id), do mais novo para o mais antigo. */
const cursor = new CursorTipado<PosicaoNoExtrato>(z.object({ data: DataSchema, id: UuidSchema }).strict());

/**
 * As linhas do extrato que esperam conciliação, com o que pode ser cada uma (`GET /conciliacao/sugestoes`,
 * D100). Tudo calculado na consulta: nada é gravado, e sugerir não concilia (RN-19).
 */
export class SugestoesService {
  constructor(private readonly deps: DependenciasDasSugestoes) {}

  async listar(ator: Ator, entrada: EntradaListarSugestoes): Promise<Pagina<LinhaComSugestoesDto>> {
    const { banco, avaliacao } = this.deps;
    const lida = await banco.comTenant(
      ator.noBanco(),
      async (tx) => this.ler(tx, ator.organizacaoId, entrada),
      NUM_RETRATO_SO,
    );
    const ultima = lida.linhas.at(-1);
    return {
      itens: avaliacao.pontuar(lida).map((avaliada) => this.paraDto(avaliada)),
      proximoCursor:
        lida.temMais && ultima !== undefined
          ? cursor.codificar({ data: ultima.data.paraTexto(), id: ultima.id })
          : null,
    };
  }

  private async ler(tx: Tx, organizacaoId: string, entrada: EntradaListarSugestoes): Promise<PaginaLida> {
    const { ajuste, contas, extrato, avaliacao } = this.deps;
    const { contaId, limite } = entrada;
    const apos = entrada.cursor === undefined ? null : cursor.decodificar(entrada.cursor);
    await ajuste.preparar(tx, DURACAO_DA_AVALIACAO_MS);
    await contas.exigirAtiva(tx, { organizacaoId, id: contaId });
    const conta: ContaDoExtratoGravado = { organizacaoId, contaId };
    const lidas = await extrato.listar(tx, conta, { apos, quantos: limite + 1 });
    const leitura = await avaliacao.ler(tx, conta, lidas.slice(0, limite));
    return { ...leitura, temMais: lidas.length > leitura.linhas.length };
  }

  private paraDto({ linha, sugestoes, disputa, candidatasDemais }: LinhaAvaliada): LinhaComSugestoesDto {
    const { mapper } = this.deps;
    return disputa === null
      ? mapper.semSugestoes(linha, candidatasDemais)
      : mapper.paraDto(linha, sugestoes, disputa);
  }
}
