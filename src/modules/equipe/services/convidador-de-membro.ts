import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { ErroConflito } from '../../../shared/errors/index.js';
import { eventoDeConvite } from '../../auth/eventos/eventos-de-auth.js';
import type {
  AcessoDoMembro,
  ChaveDoUsuarioNaEmpresa,
  DadosDoMembro,
  EquipeRepository,
  UsuarioDoEmail,
} from '../repositories/equipe.repository.js';

/**
 * Conferência de quem convida, antes de gravar: na equipe, o teto de concessão (D32 k) e o ritmo
 * (D32 l); na plataforma, nada. `atual` é o vínculo `convidado` que vai ser reenviado (ou null).
 */
export interface ConferenciaDoConvite {
  conferir(tx: Tx, atual: DadosDoMembro | null): Promise<void>;
}

/** Um convite para a empresa: quem recebe, com que acesso e a conferência de quem convida. */
export interface ConviteDeMembro {
  readonly organizacaoId: string;
  readonly email: string;
  /** Nome da conta nova; ignorado se o e-mail já tem conta. */
  readonly nome: string;
  readonly acesso: AcessoDoMembro;
  readonly conferencia: ConferenciaDoConvite;
}

/** O vínculo gravado e, no reenvio, como ele estava antes (null: vínculo novo). */
export interface ConviteGravado {
  readonly membro: DadosDoMembro;
  readonly anterior: DadosDoMembro | null;
  /** A conta está ativa: o e-mail do convite foi para o outbox. */
  readonly enviado: boolean;
}

interface Convite {
  readonly pedido: ConviteDeMembro;
  readonly chave: ChaveDoUsuarioNaEmpresa;
}

const estadoAlterado = (): ErroConflito => new ErroConflito('estado_alterado');

function existente(dados: DadosDoMembro | null): DadosDoMembro {
  if (dados === null) throw estadoAlterado();
  return dados;
}

/**
 * Grava o convite de um membro (D32 a), dentro da transação de quem chama (equipe em `comTenant`,
 * plataforma em `comAdmin`). E-mail sem conta: cria a conta "zerada" (senha inutilizável). Sem
 * vínculo: cria o `convidado`. Já `convidado`: troca papel e permissões (reenvio; o worker anula o
 * link anterior). `ativo`/`suspenso`: 409 `membro_existente`. Conta ativa: evento
 * `equipe.convite_enviado` no outbox (o token nasce no worker, D29). A auditoria é de quem chama.
 */
export class ConvidadorDeMembro {
  constructor(
    private readonly equipe: EquipeRepository,
    private readonly outbox: OutboxPublisher,
  ) {}

  async convidar(tx: Tx, pedido: ConviteDeMembro): Promise<ConviteGravado> {
    const usuario = await this.usuarioDoConvite(tx, pedido);
    const chave = { organizacaoId: pedido.organizacaoId, usuarioId: usuario.id };
    const gravado = await this.gravar(tx, { pedido, chave });
    if (usuario.ativo) await this.enviar(tx, chave, gravado.membro.id);
    return { ...gravado, enviado: usuario.ativo };
  }

  /** Publica de novo o e-mail de um convite pendente (o worker emite outro link). */
  async enviar(tx: Tx, chave: ChaveDoUsuarioNaEmpresa, vinculoId: string): Promise<void> {
    await this.outbox.publicar(tx, eventoDeConvite(chave, vinculoId));
  }

  /** Conta pelo e-mail; sem conta, cria a "zerada". Outro convite criou no meio: relê. */
  private async usuarioDoConvite(tx: Tx, pedido: ConviteDeMembro): Promise<UsuarioDoEmail> {
    const { equipe } = this;
    const achado = await equipe.usuarioPorEmail(tx, pedido.email);
    if (achado !== null) return achado;
    const id = novoUuidV7();
    if (await equipe.criarUsuarioConvidado(tx, { id, nome: pedido.nome, email: pedido.email })) {
      return { id, ativo: true };
    }
    const criadoNoMeio = await equipe.usuarioPorEmail(tx, pedido.email);
    if (criadoNoMeio === null) throw estadoAlterado();
    return criadoNoMeio;
  }

  /** Vínculo novo ou reenvio. Outro convite criou o vínculo no meio: relê e segue como reenvio. */
  private async gravar(tx: Tx, convite: Convite): Promise<Omit<ConviteGravado, 'enviado'>> {
    const vinculo = await this.equipe.travarDoUsuario(tx, convite.chave);
    if (vinculo !== null) return this.reenviar(tx, convite, vinculo);
    const criado = await this.criar(tx, convite);
    if (criado !== null) return { membro: criado, anterior: null };
    const criadoNoMeio = existente(await this.equipe.travarDoUsuario(tx, convite.chave));
    return this.reenviar(tx, convite, criadoNoMeio);
  }

  /** null se o par (empresa, usuário) já tinha vínculo (corrida com outro convite). */
  private async criar(tx: Tx, convite: Convite): Promise<DadosDoMembro | null> {
    const { pedido, chave } = convite;
    await pedido.conferencia.conferir(tx, null);
    const id = novoUuidV7();
    if (!(await this.equipe.criarVinculo(tx, { id, ...chave, ...pedido.acesso }))) return null;
    return existente(await this.equipe.obter(tx, { organizacaoId: chave.organizacaoId, id }));
  }

  /** Só `convidado` aceita novo convite; o papel e as permissões passam a ser os do pedido. */
  private async reenviar(
    tx: Tx,
    convite: Convite,
    atual: DadosDoMembro,
  ): Promise<Omit<ConviteGravado, 'enviado'>> {
    if (atual.status !== 'convidado') throw new ErroConflito('membro_existente');
    const { pedido } = convite;
    await pedido.conferencia.conferir(tx, atual);
    const { organizacaoId } = pedido;
    const alteracao = { organizacaoId, id: atual.id, versao: atual.versao, acesso: pedido.acesso };
    if (!(await this.equipe.alterarAcesso(tx, alteracao))) throw estadoAlterado();
    const membro = existente(await this.equipe.obter(tx, { organizacaoId, id: atual.id }));
    return { membro, anterior: atual };
  }
}
