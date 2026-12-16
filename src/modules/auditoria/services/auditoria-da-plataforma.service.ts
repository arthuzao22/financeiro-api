import type { Banco } from '../../../infra/db/banco.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import type { AdminDaPlataforma } from '../../../shared/http/leitor-de-admin.js';
import type {
  RegistroDeAuditoriaDto,
  RegistroDeAuditoriaMapper,
} from '../mappers/registro-de-auditoria.mapper.js';
import type { AuditoriaRepository } from '../repositories/auditoria.repository.js';
import type { EntradaListarAuditoria } from '../validators/listar-auditoria.validator.js';

/**
 * Trilha de auditoria de toda a plataforma (S2.9, D42), lida em `comAdmin`. A leitura não é
 * auditada; o mascaramento já aconteceu na gravação (`Auditor`).
 */
export class AuditoriaDaPlataformaService {
  constructor(
    private readonly banco: Banco,
    private readonly auditoria: AuditoriaRepository,
    private readonly mapper: RegistroDeAuditoriaMapper,
  ) {}

  /** Do mais recente para o mais antigo; o cursor é o id do último registro da página. */
  async listar(
    admin: AdminDaPlataforma,
    entrada: EntradaListarAuditoria,
  ): Promise<Pagina<RegistroDeAuditoriaDto>> {
    const { cursor, limite, ...filtros } = entrada;
    const consulta = { filtros, antesDe: cursor === undefined ? null : BigInt(cursor), quantos: limite + 1 };
    const { linhas, envolvidos } = await this.banco.comAdmin(admin, async (tx) => {
      const lidas = await this.auditoria.listar(tx, consulta);
      return { linhas: lidas, envolvidos: await this.auditoria.envolvidos(tx, lidas.slice(0, limite)) };
    });
    const itens = linhas.slice(0, limite);
    const ultimo = itens.at(-1);
    const temMais = linhas.length > limite && ultimo !== undefined;
    return {
      itens: itens.map((registro) => this.mapper.paraDto(registro, envolvidos)),
      proximoCursor: temMais ? ultimo.id.toString() : null,
    };
  }
}
