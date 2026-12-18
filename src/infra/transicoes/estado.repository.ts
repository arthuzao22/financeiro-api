import { z } from 'zod';
import { ErroConflito, ErroNaoEncontrado } from '../../shared/errors/index.js';
import type { Tx } from '../db/banco.js';
import { Prisma } from '../db/generated/client.js';
import { identificador } from '../db/sql.js';
import type { MudancaDeStatus, MudancaEmLote, RepositorioDeEstado, StatusAtual } from './portas.js';
import {
  COLUNAS_RESERVADAS,
  type AlvoTransicao,
  type CamposExtras,
  type MapaDeTabelas,
  type TabelaComEstado,
} from './tabelas-com-estado.js';

const LinhaDeStatus = z.object({ status: z.string(), organizacao_id: z.uuid(), versao: z.number().int() });
const LinhasDeStatus = z.array(LinhaDeStatus.extend({ id: z.uuid() }));

function statusDe(linha: z.infer<typeof LinhaDeStatus>): StatusAtual {
  return { status: linha.status, organizacaoId: linha.organizacao_id, versao: linha.versao };
}

/**
 * Lê e grava o status de qualquer tabela com estado, com trava otimista (status + versão).
 * SQL cru porque a tabela é dinâmica: tabela e colunas vêm da lista fechada recebida no
 * construtor (em produção, TABELAS_COM_ESTADO). Nome fora da lista é erro de programação.
 */
export class EstadoRepository<T extends string = TabelaComEstado> implements RepositorioDeEstado<Tx, T> {
  constructor(private readonly tabelas: MapaDeTabelas<T>) {}

  async lerStatus(tx: Tx, alvo: AlvoTransicao<T>): Promise<StatusAtual> {
    const linhas = await tx.$queryRaw<unknown[]>`
      select status, organizacao_id, versao from ${this.tabela(alvo.tabela)} where id = ${alvo.id}::uuid`;
    const linha = linhas[0];
    if (linha === undefined) throw new ErroNaoEncontrado(alvo.tabela);
    return statusDe(LinhaDeStatus.parse(linha));
  }

  async mudarStatus(tx: Tx, alvo: AlvoTransicao<T>, mudanca: MudancaDeStatus): Promise<void> {
    const alteradas = await tx.$executeRaw`
      update ${this.tabela(alvo.tabela)}
         set ${this.atribuicoes(alvo.tabela, Prisma.sql`${mudanca.para}`, mudanca.campos)}
       where id = ${alvo.id}::uuid and status = ${mudanca.de} and versao = ${mudanca.versao}`;
    if (alteradas === 1) return;
    throw new ErroConflito('estado_alterado', { de: mudanca.de, versao: mudanca.versao });
  }

  async lerStatusEmLote(
    tx: Tx,
    tabela: T,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, StatusAtual>> {
    const linhas = await tx.$queryRaw<unknown[]>`
      select id, status, organizacao_id, versao from ${this.tabela(tabela)} where id = any(${[...ids]}::uuid[])`;
    const lidas = new Map(LinhasDeStatus.parse(linhas).map((linha) => [linha.id, statusDe(linha)]));
    if (ids.some((id) => !lidas.has(id))) throw new ErroNaoEncontrado(tabela);
    return lidas;
  }

  async mudarStatusEmLote(tx: Tx, tabela: T, { alvos, campos }: MudancaEmLote): Promise<void> {
    const ids = alvos.map((alvo) => alvo.id);
    const origens = alvos.map((alvo) => alvo.de);
    const destinos = alvos.map((alvo) => alvo.para);
    const versoes = alvos.map((alvo) => alvo.versao);
    const alteradas = await tx.$executeRaw`
      update ${this.tabela(tabela)}
         set ${this.atribuicoes(tabela, Prisma.sql`u.para`, campos)}
        from unnest(${ids}::uuid[], ${origens}::text[], ${destinos}::text[], ${versoes}::int[])
             as u(alvo_id, de, para, versao_lida)
       where id = u.alvo_id and status = u.de and versao = u.versao_lida`;
    if (alteradas !== alvos.length) throw new ErroConflito('estado_alterado');
  }

  private tabela(tabela: T): Prisma.Sql {
    return identificador<string>(tabela, Object.keys(this.tabelas));
  }

  private atribuicoes(tabela: T, para: Prisma.Sql, campos: CamposExtras): Prisma.Sql {
    const fixas = [
      Prisma.sql`status = ${para}`,
      Prisma.sql`versao = versao + 1`,
      Prisma.sql`updated_at = now()`,
    ];
    return Prisma.join([...fixas, ...this.extras(tabela, campos)]);
  }

  private extras(tabela: T, campos: CamposExtras): Prisma.Sql[] {
    const permitidas = this.tabelas[tabela].colunas;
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
