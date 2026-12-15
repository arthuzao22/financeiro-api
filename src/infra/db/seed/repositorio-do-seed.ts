import type { Papel } from '../../../domain/permissoes/catalogo.js';
import type { Modulo } from '../../../domain/permissoes/modulos.js';
import type { Tx } from '../banco.js';

/** Trava de transação do seed: duas execuções simultâneas não criam o grupo duas vezes. */
const CHAVE_DA_TRAVA = 8_810_708;

export interface NovoUsuario {
  readonly id: string;
  readonly nome: string;
  readonly email: string;
  readonly senhaHash: string;
  readonly adminPlataforma: boolean;
  readonly verificadoEm: Date;
}

export interface NovaEmpresa {
  readonly id: string;
  readonly razaoSocial: string;
  readonly nomeFantasia: string;
  readonly documento: string;
  readonly grupoId: string | null;
  /** Admin da plataforma que "aprovou" a empresa de demonstração. */
  readonly aprovadoPor: string;
  readonly aprovadoEm: Date;
}

export interface NovoGrupo {
  readonly id: string;
  readonly nome: string;
  readonly titularId: string;
}

export interface NovoVinculo {
  readonly id: string;
  readonly organizacaoId: string;
  readonly usuarioId: string;
  readonly papel: Papel;
}

export interface NovoVinculoDeGrupo {
  readonly id: string;
  readonly grupoId: string;
  readonly usuarioId: string;
}

export interface NovoPlano {
  readonly id: string;
  readonly codigo: string;
  readonly nome: string;
  readonly mensalidade: string;
  readonly modulos: readonly Modulo[];
}

/**
 * Gravações do seed, sempre em `comSistema`. Tudo por chave natural: busca antes de criar e
 * `createMany({ skipDuplicates })` (ON CONFLICT DO NOTHING) como rede contra corrida. Nunca altera
 * uma linha existente (a senha de quem já existe fica como está).
 */
export class RepositorioDoSeed {
  async travar(tx: Tx): Promise<void> {
    await tx.$executeRaw`select pg_advisory_xact_lock(${CHAVE_DA_TRAVA}::bigint)`;
  }

  /** Id por e-mail (minúsculo), só dos que já existem. */
  async usuariosPorEmail(tx: Tx, emails: readonly string[]): Promise<Map<string, string>> {
    const linhas = await tx.usuario.findMany({
      where: { email: { in: [...emails] } },
      select: { id: true, email: true },
    });
    return new Map(linhas.map((linha) => [linha.email.toLowerCase(), linha.id]));
  }

  async criarUsuarios(tx: Tx, novos: readonly NovoUsuario[]): Promise<void> {
    const data = novos.map((u) => ({
      id: u.id,
      nome: u.nome,
      email: u.email,
      senhaHash: u.senhaHash,
      adminPlataforma: u.adminPlataforma,
      emailVerificadoEm: u.verificadoEm,
    }));
    await tx.usuario.createMany({ data, skipDuplicates: true });
  }

  /** Id por documento, só das que já existem. */
  async empresasPorDocumento(tx: Tx, documentos: readonly string[]): Promise<Map<string, string>> {
    const linhas = await tx.organizacao.findMany({
      where: { documento: { in: [...documentos] } },
      select: { id: true, documento: true },
    });
    return new Map(linhas.map((linha) => [linha.documento, linha.id]));
  }

  async criarEmpresas(tx: Tx, novas: readonly NovaEmpresa[]): Promise<void> {
    const data = novas.map((e) => ({
      id: e.id,
      razaoSocial: e.razaoSocial,
      nomeFantasia: e.nomeFantasia,
      documento: e.documento,
      status: 'ativa',
      grupoId: e.grupoId,
      origemCadastro: 'plataforma',
      aprovadoPor: e.aprovadoPor,
      aprovadoEm: e.aprovadoEm,
    }));
    await tx.organizacao.createMany({ data, skipDuplicates: true });
  }

  /** O mais antigo com o nome (o seed cria um só). */
  async grupoPorNome(tx: Tx, nome: string): Promise<string | null> {
    const grupo = await tx.grupoEconomico.findFirst({
      where: { nome },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return grupo?.id ?? null;
  }

  /** Antes das empresas: a FK da empresa para o grupo é imediata; a da titular, adiável. */
  async criarGrupo(tx: Tx, grupo: NovoGrupo): Promise<void> {
    await tx.grupoEconomico.createMany({
      data: [{ id: grupo.id, nome: grupo.nome, titularOrganizacaoId: grupo.titularId, status: 'ativo' }],
    });
  }

  /** Quantos foram criados (os que já existiam, com qualquer papel ou status, ficam como estão). */
  async criarVinculos(tx: Tx, vinculos: readonly NovoVinculo[]): Promise<number> {
    const data = vinculos.map((v) => ({ ...v, status: 'ativo' }));
    const { count } = await tx.organizacaoUsuario.createMany({ data, skipDuplicates: true });
    return count;
  }

  /** Códigos dos planos que já existem. */
  async planosPorCodigo(tx: Tx, codigos: readonly string[]): Promise<Set<string>> {
    const linhas = await tx.plano.findMany({
      where: { codigo: { in: [...codigos] } },
      select: { codigo: true },
    });
    return new Set(linhas.map((linha) => linha.codigo));
  }

  /** Plano novo com os módulos; plano existente (mesmo código) fica como está, módulos inclusive. */
  async criarPlanos(tx: Tx, novos: readonly NovoPlano[]): Promise<void> {
    const planos = novos.map(({ id, codigo, nome, mensalidade }) => ({ id, codigo, nome, mensalidade }));
    await tx.plano.createMany({ data: planos, skipDuplicates: true });
    const modulos = novos.flatMap((p) => p.modulos.map((modulo) => ({ planoId: p.id, modulo })));
    await tx.planoModulo.createMany({ data: modulos, skipDuplicates: true });
  }

  async criarVinculosDeGrupo(tx: Tx, vinculos: readonly NovoVinculoDeGrupo[]): Promise<number> {
    const data = vinculos.map((v) => ({ ...v, papel: 'gestor_grupo', status: 'ativo' }));
    const { count } = await tx.grupoUsuario.createMany({ data, skipDuplicates: true });
    return count;
  }
}
