import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { EventoDeDominio, OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { ehViolacaoDeUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import {
  EVENTOS_DE_AUTH,
  eventoDeDocumentoExistente,
  eventoDeVerificacaoDeCadastro,
  eventoDoUsuario,
} from '../../auth/eventos/eventos-de-auth.js';
import type { CadastroRepository } from '../repositories/cadastro.repository.js';
import type { EntradaConfirmarCadastro } from '../validators/confirmar-cadastro.validator.js';
import type { EntradaCriarCadastro } from '../validators/criar-cadastro.validator.js';

/**
 * Versão dos termos de uso aceitos no autocadastro, gravada na auditoria `cadastro.criado`.
 * PROVISÓRIA: o texto dos termos ainda não foi definido pelo usuário (D38). Trocar a constante
 * quando os termos existirem.
 */
export const TERMOS_VERSAO = '2026-12-15-provisorio';

/** O que o módulo cadastro usa do auth (pelo service dele): confirmar o e-mail e definir a senha. */
export interface ConfirmadorDeCadastro {
  confirmarCadastro(entrada: EntradaConfirmarCadastro, origem: OrigemRequisicao): Promise<void>;
}

export interface DependenciasCadastro {
  readonly banco: Banco;
  readonly cadastros: CadastroRepository;
  readonly confirmador: ConfirmadorDeCadastro;
  readonly outbox: OutboxPublisher;
  readonly auditor: Auditor;
}

export interface PedidoDeCadastro {
  readonly entrada: EntradaCriarCadastro;
  readonly origem: OrigemRequisicao;
}

/** Os ids novos do autocadastro, gerados na aplicação (o contexto do `comTenant`). */
interface Novos {
  readonly organizacaoId: string;
  readonly usuarioId: string;
  readonly vinculoId: string;
}

function honeypotPreenchido(entrada: EntradaCriarCadastro): boolean {
  return (entrada.site ?? '').trim() !== '';
}

function avisoDeContaExistente(usuarioId: string): EventoDeDominio {
  return eventoDoUsuario(EVENTOS_DE_AUTH.cadastroContaExistente, usuarioId);
}

/**
 * Autocadastro público (`docs/03` S2.5, D38). A resposta é sempre a mesma (202) e o trabalho
 * pesado (token, e-mail) fica no worker, para os ramos terem tempo parecido e não revelarem se o
 * e-mail ou o documento já existem:
 * - e-mail novo e documento livre: empresa `pendente`/`auto`, usuário sem senha e vínculo próprio
 *   `admin_empresa` numa transação `comTenant` com os ids novos, auditoria `cadastro.criado` e o
 *   evento da verificação do e-mail;
 * - e-mail com conta: nada é criado; o worker avisa (ou reenvia a verificação);
 * - documento já usado por empresa não rejeitada (ou corrida com 23505): nada é criado; o aviso
 *   vai para o e-mail informado;
 * - honeypot preenchido: nada.
 * O aviso dos ramos sem criação vai numa segunda transação, sem empresa (`comUsuario(null)`): a
 * política do outbox só aceita a empresa do contexto.
 */
export class CadastroService {
  constructor(private readonly deps: DependenciasCadastro) {}

  async criar(pedido: PedidoDeCadastro): Promise<void> {
    if (honeypotPreenchido(pedido.entrada)) return;
    const aviso = await this.registrar(pedido);
    if (aviso === null) return;
    await this.deps.banco.comUsuario(null, async (tx) => this.deps.outbox.publicar(tx, aviso));
  }

  /** Confirma o e-mail pelo link e define a senha (no auth, que é dono do token e da senha). */
  async confirmar(entrada: EntradaConfirmarCadastro, origem: OrigemRequisicao): Promise<void> {
    await this.deps.confirmador.confirmarCadastro(entrada, origem);
  }

  /** Grava o cadastro; devolve o aviso a publicar quando nada foi criado (null quando criou). */
  private async registrar(pedido: PedidoDeCadastro): Promise<EventoDeDominio | null> {
    const novos = { organizacaoId: novoUuidV7(), usuarioId: novoUuidV7(), vinculoId: novoUuidV7() };
    try {
      return await this.deps.banco.comTenant(novos, async (tx) => this.gravar(tx, pedido, novos));
    } catch (erro) {
      if (!ehViolacaoDeUnicidade(erro)) throw erro;
      return this.avisoDaCorrida(pedido.entrada.admin.email);
    }
  }

  private async gravar(tx: Tx, pedido: PedidoDeCadastro, novos: Novos): Promise<EventoDeDominio | null> {
    const { cadastros } = this.deps;
    const { empresa, admin } = pedido.entrada;
    const contaId = await cadastros.contaDoEmail(tx, admin.email);
    if (contaId !== null) return avisoDeContaExistente(contaId);
    const { organizacaoId, usuarioId, vinculoId } = novos;
    const criada = await cadastros.criarEmpresa(tx, {
      id: organizacaoId,
      razaoSocial: empresa.razaoSocial,
      nomeFantasia: empresa.nomeFantasia ?? empresa.razaoSocial,
      documento: empresa.documento.valor,
      telefone: empresa.telefone ?? null,
      uf: empresa.uf ?? null,
    });
    if (!criada) return eventoDeDocumentoExistente(admin.email, novoUuidV7());
    await cadastros.criarUsuario(tx, { id: usuarioId, nome: admin.nome, email: admin.email });
    await cadastros.criarVinculo(tx, { id: vinculoId, organizacaoId, usuarioId });
    await this.auditar(tx, pedido, novos);
    await this.deps.outbox.publicar(tx, eventoDeVerificacaoDeCadastro(usuarioId, organizacaoId));
    return null;
  }

  /** Sem o documento (dado pessoal no CPF): termos aceitos, origem do aceite e o que nasceu. */
  private async auditar(tx: Tx, pedido: PedidoDeCadastro, novos: Novos): Promise<void> {
    const { origem, entrada } = pedido;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: novos.organizacaoId,
      usuarioId: novos.usuarioId,
      acao: 'cadastro.criado',
      entidadeTipo: 'organizacao',
      entidadeId: novos.organizacaoId,
      depois: {
        termosVersao: TERMOS_VERSAO,
        aceite: { ip: origem.ip, userAgent: origem.userAgent },
        razaoSocial: entrada.empresa.razaoSocial,
        status: 'pendente',
        origemCadastro: 'auto',
        usuarioId: novos.usuarioId,
        vinculoId: novos.vinculoId,
      },
      origem,
    });
  }

  /** 23505 (e-mail ou documento gravado por outro pedido no meio do caminho): relê o e-mail. */
  private async avisoDaCorrida(email: string): Promise<EventoDeDominio> {
    const { banco, cadastros } = this.deps;
    const contaId = await banco.comUsuario(null, async (tx) => cadastros.contaDoEmail(tx, email));
    if (contaId !== null) return avisoDeContaExistente(contaId);
    return eventoDeDocumentoExistente(email, novoUuidV7());
  }
}
