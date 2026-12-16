import type { PoliticaDeSenha } from '../../../domain/autenticacao/politica-de-senha.js';
import { Documento } from '../../../domain/valores/documento.js';
import { novoUuidV7 } from '../../ids/uuid-v7.js';
import type { HasherDeSenha } from '../../seguranca/hasher-de-senha.js';
import type { Banco, Tx } from '../banco.js';
import { ErroDoSeed } from './erro-do-seed.js';
import {
  type ChaveDaEmpresa,
  type EmpresaDoPlano,
  PLANO_DO_SEED,
  type PlanoDoSeed,
} from './plano-do-seed.js';
import type { RepositorioDoSeed } from './repositorio-do-seed.js';
import type { ResumoDoSeed } from './resumo-do-seed.js';

/** O hash sai antes da transação; dentro dela só há poucas consultas, mas com folga. */
const TEMPO_MAXIMO_MS = 30_000;

/**
 * A cópia do modelo do plano de contas para a empresa (S3.3), ligada pela composição ao service do
 * módulo plano-de-contas (a infra não importa módulos). Idempotente; devolve se copiou agora.
 */
export interface CopiadorDoPlanoDoSeed {
  copiarPara(
    tx: Tx,
    pedido: { readonly organizacaoId: string; readonly usuarioId: null; readonly origem: null },
  ): Promise<{ readonly copiado: boolean }>;
}

export interface DependenciasDoSeed {
  readonly banco: Banco;
  readonly hasher: HasherDeSenha;
  readonly politica: PoliticaDeSenha;
  readonly repositorio: RepositorioDoSeed;
  readonly planoDeContas: CopiadorDoPlanoDoSeed;
}

interface Momento {
  readonly senhaHash: string;
  readonly agora: Date;
}

interface Empresas {
  readonly ids: ReadonlyMap<ChaveDaEmpresa, string>;
  readonly grupoId: string;
  readonly resumo: Pick<ResumoDoSeed, 'empresas' | 'grupo'>;
}

function exigir<C, V>(mapa: ReadonlyMap<C, V>, chave: C): V {
  const valor = mapa.get(chave);
  if (valor === undefined) throw new ErroDoSeed(`o seed não encontrou ${String(chave)} depois de gravar`);
  return valor;
}

/**
 * Seed do banco local (docs/04 P07, S1.8): admin da plataforma, um grupo ativo com titular e
 * mais uma empresa, uma empresa avulsa e um usuário por papel; cada empresa com a cópia do modelo
 * do plano de contas e da DRE (S3.3). Idempotente por chave natural
 * (e-mail, documento, nome do grupo): o que já existe não é alterado, nem a senha.
 * Grava em `comSistema`, o único contexto que deixa nascer admin da plataforma, vínculo ativo
 * sem convite, empresa `ativa` e grupo (docs/02 §5.4). A guarda de ambiente fica antes, na
 * `ConfiguracaoDoSeed`.
 */
export class ExecutorDeSeed {
  constructor(
    private readonly deps: DependenciasDoSeed,
    private readonly plano: PlanoDoSeed = PLANO_DO_SEED,
  ) {}

  async executar(senha: string): Promise<ResumoDoSeed> {
    const motivo = this.deps.politica.motivoDeRecusa(senha);
    if (motivo !== null) throw new ErroDoSeed(`SEED_SENHA recusada pela política de senha (${motivo})`);
    const invalida = this.plano.empresas.find((e) => !Documento.ehValido(e.documento));
    if (invalida !== undefined) throw new ErroDoSeed(`documento inválido no plano: ${invalida.chave}`);
    const momento = { senhaHash: await this.deps.hasher.gerarHash(senha), agora: new Date() };
    return this.deps.banco.comSistema(async (tx) => this.gravar(tx, momento), { timeoutMs: TEMPO_MAXIMO_MS });
  }

  private async gravar(tx: Tx, momento: Momento): Promise<ResumoDoSeed> {
    await this.deps.repositorio.travar(tx);
    const usuarios = await this.garantirUsuarios(tx, momento);
    const admin = this.plano.usuarios.find((u) => u.adminPlataforma);
    if (admin === undefined) throw new ErroDoSeed('o plano do seed não tem admin da plataforma');
    const adminId = exigir(usuarios.ids, admin.email.toLowerCase());
    const empresas = await this.garantirEmpresas(tx, adminId, momento.agora);
    const vinculos = await this.garantirVinculos(tx, usuarios.ids, empresas);
    const planos = await this.garantirPlanos(tx);
    const planosDeContasCopiados = await this.garantirPlanosDeContas(tx, empresas);
    return { usuarios: usuarios.resumo, ...empresas.resumo, ...vinculos, planos, planosDeContasCopiados };
  }

  private async garantirUsuarios(
    tx: Tx,
    momento: Momento,
  ): Promise<{ ids: ReadonlyMap<string, string>; resumo: ResumoDoSeed['usuarios'] }> {
    const { repositorio } = this.deps;
    const emails = this.plano.usuarios.map((u) => u.email);
    const existentes = await repositorio.usuariosPorEmail(tx, emails);
    const faltando = this.plano.usuarios.filter((u) => !existentes.has(u.email.toLowerCase()));
    const novos = faltando.map((u) => ({
      id: novoUuidV7(),
      nome: u.nome,
      email: u.email,
      senhaHash: momento.senhaHash,
      adminPlataforma: u.adminPlataforma,
      verificadoEm: momento.agora,
    }));
    await repositorio.criarUsuarios(tx, novos);
    const ids = await repositorio.usuariosPorEmail(tx, emails);
    const resumo = this.plano.usuarios.map((u): ResumoDoSeed['usuarios'][number] => ({
      email: u.email,
      situacao: existentes.has(u.email.toLowerCase()) ? 'existente' : 'criado',
    }));
    return { ids, resumo };
  }

  /** O grupo entra antes das empresas: a FK da empresa ao grupo é imediata; a da titular, adiável. */
  private async garantirEmpresas(tx: Tx, adminId: string, agora: Date): Promise<Empresas> {
    const { repositorio } = this.deps;
    const documentos = this.plano.empresas.map((e) => e.documento);
    const existentes = await repositorio.empresasPorDocumento(tx, documentos);
    const grupoExistente = await repositorio.grupoPorNome(tx, this.plano.grupo.nome);
    const grupoId = grupoExistente ?? novoUuidV7();
    const previstas = new Map(
      this.plano.empresas.map((e) => [e.chave, existentes.get(e.documento) ?? novoUuidV7()]),
    );
    if (grupoExistente === null) {
      const titularId = exigir(previstas, this.plano.grupo.titular);
      await repositorio.criarGrupo(tx, { id: grupoId, nome: this.plano.grupo.nome, titularId });
    }
    const novas = this.plano.empresas
      .filter((e) => !existentes.has(e.documento))
      .map((e) => ({
        ...this.dadosDaEmpresa(e),
        id: exigir(previstas, e.chave),
        grupoId: e.noGrupo ? grupoId : null,
      }))
      .map((e) => ({ ...e, aprovadoPor: adminId, aprovadoEm: agora }));
    await repositorio.criarEmpresas(tx, novas);
    const gravadas = await repositorio.empresasPorDocumento(tx, documentos);
    const ids = new Map(this.plano.empresas.map((e) => [e.chave, exigir(gravadas, e.documento)]));
    const resumo = this.resumirEmpresas(existentes, grupoExistente !== null);
    return { ids, grupoId, resumo };
  }

  private dadosDaEmpresa(e: EmpresaDoPlano): {
    razaoSocial: string;
    nomeFantasia: string;
    documento: string;
  } {
    return { razaoSocial: e.razaoSocial, nomeFantasia: e.nomeFantasia, documento: e.documento };
  }

  private resumirEmpresas(
    existentes: ReadonlyMap<string, string>,
    grupoJaExistia: boolean,
  ): Pick<ResumoDoSeed, 'empresas' | 'grupo'> {
    const situacao = (existe: boolean): 'existente' | 'criado' => (existe ? 'existente' : 'criado');
    const papel = (e: EmpresaDoPlano): 'titular' | 'membro' | 'avulsa' => {
      if (e.chave === this.plano.grupo.titular) return 'titular';
      return e.noGrupo ? 'membro' : 'avulsa';
    };
    const empresas = this.plano.empresas.map((e) => ({
      nome: e.nomeFantasia,
      situacao: situacao(existentes.has(e.documento)),
      papelNoGrupo: papel(e),
    }));
    return { empresas, grupo: { nome: this.plano.grupo.nome, situacao: situacao(grupoJaExistia) } };
  }

  /** Planos provisórios da P-01 (S2.3), por código; o que já existe fica como está. */
  private async garantirPlanos(tx: Tx): Promise<ResumoDoSeed['planos']> {
    const { repositorio } = this.deps;
    const existentes = await repositorio.planosPorCodigo(
      tx,
      this.plano.planos.map((p) => p.codigo),
    );
    const novos = this.plano.planos
      .filter((p) => !existentes.has(p.codigo))
      .map((p) => ({ ...p, id: novoUuidV7() }));
    await repositorio.criarPlanos(tx, novos);
    return this.plano.planos.map((p): ResumoDoSeed['planos'][number] => ({
      codigo: p.codigo,
      situacao: existentes.has(p.codigo) ? 'existente' : 'criado',
    }));
  }

  /** Em série, na ordem do plano: todas na mesma transação, cada uma com a sua trava da árvore. */
  private async garantirPlanosDeContas(tx: Tx, empresas: Empresas): Promise<number> {
    let copiados = 0;
    for (const organizacaoId of empresas.ids.values()) {
      const pedido = { organizacaoId, usuarioId: null, origem: null };
      const { copiado } = await this.deps.planoDeContas.copiarPara(tx, pedido);
      if (copiado) copiados += 1;
    }
    return copiados;
  }

  /** Vínculo existente (qualquer papel ou status) fica como está: o seed não reativa ninguém. */
  private async garantirVinculos(
    tx: Tx,
    usuarios: ReadonlyMap<string, string>,
    empresas: Empresas,
  ): Promise<Pick<ResumoDoSeed, 'vinculosCriados' | 'vinculosDeGrupoCriados'>> {
    const { repositorio } = this.deps;
    const idDe = (email: string): string => exigir(usuarios, email.toLowerCase());
    const vinculos = this.plano.usuarios.flatMap((u) =>
      u.vinculos.map((v) => ({
        id: novoUuidV7(),
        organizacaoId: exigir(empresas.ids, v.empresa),
        usuarioId: idDe(u.email),
        papel: v.papel,
      })),
    );
    const gestores = this.plano.usuarios
      .filter((u) => u.gestorDoGrupo)
      .map((u) => ({ id: novoUuidV7(), grupoId: empresas.grupoId, usuarioId: idDe(u.email) }));
    const vinculosCriados = await repositorio.criarVinculos(tx, vinculos);
    const vinculosDeGrupoCriados = await repositorio.criarVinculosDeGrupo(tx, gestores);
    return { vinculosCriados, vinculosDeGrupoCriados };
  }
}
