import { z } from 'zod';
import { ErroConflito, ErroNaoEncontrado } from '../../shared/errors/index.js';
import type { Tx } from '../db/banco.js';
import { Prisma } from '../db/generated/client.js';
import { identificador } from '../db/sql.js';
import type { MudancaDeStatus, RepositorioDeEstado, StatusAtual } from './portas.js';
import {
  COLUNAS_RESERVADAS,
  type AlvoTransicao,
  type CamposExtras,
  type MapaDeTabelas,
  type TabelaComEstado,
} from './tabelas-com-estado.js';

const LinhaDeStatus = z.object({ status: z.string(), organizacao_id: z.uuid(), versao: z.number().int() });

/**
 * Lê e grava o status de qualquer tabela com estado, com trava otimista (status + versão).
 * SQL cru porque a tabela é dinâmica: tabela e colunas vêm da lista fechada recebida no
 * construtor (em produção, TABELAS_COM_ESTADO). Nome fora da lista é erro de programação.
 */
export class EstadoRepository<T extends string = TabelaComEstado> implements RepositorioDeEstado<Tx, T> {
  constructor(private readonly tabelas: MapaDeTabelas<T>) {}

  async lerStatus(tx: Tx, alvo: AlvoTransicao<T>): Promise<StatusAtual> {
    const linhas = await tx.$queryRaw<unknown[]>`
      select status, organizacao_id, versao from ${this.tabela(alvo)} where id = ${alvo.id}::uuid`;
    const linha = linhas[0];
    if (linha === undefined) throw new ErroNaoEncontrado(alvo.tabela);
    const { status, organizacao_id: organizacaoId, versao } = LinhaDeStatus.parse(linha);
    return { status, organizacaoId, versao };
  }

  async mudarStatus(tx: Tx, alvo: AlvoTransicao<T>, mudanca: MudancaDeStatus): Promise<void> {
    const alteradas = await tx.$executeRaw`
      update ${this.tabela(alvo)}
         set ${this.atribuicoes(alvo, mudanca)}
       where id = ${alvo.id}::uuid and status = ${mudanca.de} and versao = ${mudanca.versao}`;
    if (alteradas === 1) return;
    throw new ErroConflito('estado_alterado', { de: mudanca.de, versao: mudanca.versao });
  }

  private tabela(alvo: AlvoTransicao<T>): Prisma.Sql {
    return identificador<string>(alvo.tabela, Object.keys(this.tabelas));
  }

  private atribuicoes(alvo: AlvoTransicao<T>, mudanca: MudancaDeStatus): Prisma.Sql {
    const fixas = [
      Prisma.sql`status = ${mudanca.para}`,
      Prisma.sql`versao = versao + 1`,
      Prisma.sql`updated_at = now()`,
    ];
    return Prisma.join([...fixas, ...this.extras(alvo, mudanca.campos)]);
  }

  private extras(alvo: AlvoTransicao<T>, campos: CamposExtras): Prisma.Sql[] {
    const permitidas = this.tabelas[alvo.tabela].colunas;
    return Object.entries(campos).map(([coluna, valor]) => {
      this.recusarReservada(coluna);
      return Prisma.sql`${identificador(coluna, permitidas)} = ${valor}`;
    });
  }

  private recusarReservada(coluna: string): void {
    if (!COLUNAS_RESERVADAS.some((reservada) => reservada === coluna)) return;
    throw new Error(`Coluna reservada não pode ir em campos extras: ${coluna}`);
  }
}
