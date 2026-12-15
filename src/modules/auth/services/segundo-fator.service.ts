import type { Cifrador } from '../../../domain/autenticacao/cifrador.js';
import { CodigosDeRecuperacao } from '../../../domain/autenticacao/codigos-de-recuperacao.js';
import type { Totp } from '../../../domain/autenticacao/totp.js';
import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroConflito, ErroRegra } from '../../../shared/errors/index.js';
import type {
  LeitorDeSegundoFator,
  SituacaoDoSegundoFator,
} from '../../../shared/http/leitor-de-segundo-fator.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { SessaoAutenticada } from '../../../shared/http/requisicao.js';
import type {
  CadastroConfirmadoDto,
  CadastroIniciadoDto,
  CodigosDeRecuperacaoDto,
  SegundoFatorMapper,
  SessaoConfirmadaDto,
  SituacaoDoSegundoFatorDto,
} from '../mappers/segundo-fator.mapper.js';
import type {
  CadastroDoSegundoFator,
  SegundoFatorRepository,
} from '../repositories/segundo-fator.repository.js';
import type { SessoesRepository } from '../repositories/sessoes.repository.js';
import type { UsuariosRepository } from '../repositories/usuarios.repository.js';
import type { EntradaVerificarSegundoFator } from '../validators/verificar-segundo-fator.validator.js';

export interface DependenciasSegundoFator {
  readonly banco: Banco;
  readonly segundoFator: SegundoFatorRepository;
  readonly sessoes: SessoesRepository;
  readonly usuarios: UsuariosRepository;
  /** AES-256-GCM do segredo TOTP; AAD = `usuario_id`. */
  readonly cifrador: Cifrador;
  readonly totp: Totp;
  readonly codigos: CodigosDeRecuperacao;
  readonly auditor: Auditor;
  readonly mapper: SegundoFatorMapper;
}

/** Quem pede e de onde (a auditoria guarda a origem). */
export interface PedidoDoSegundoFator {
  readonly sessao: SessaoAutenticada;
  readonly origem: OrigemRequisicao;
}

/** Emissor no app autenticador. */
const EMISSOR = 'ZFlow';
const ENTIDADE = 'usuario_segundo_fator';

/**
 * Resultado da transação: a falha de código também faz COMMIT (para a auditoria
 * `auth.segundo_fator.falha` ficar gravada) e só depois vira 422 `codigo_invalido`.
 */
type Tentativa<T> = { readonly aceita: true; readonly valor: T } | { readonly aceita: false };

const RECUSADA = Object.freeze({ aceita: false } as const);

type Metodo = 'totp' | 'recuperacao';

interface Falha {
  readonly operacao: 'confirmar_cadastro' | 'verificar' | 'regenerar_codigos';
  readonly metodo?: Metodo;
}

interface Evento {
  readonly acao: string;
  readonly depois?: Readonly<Record<string, DadoAuditado>>;
}

const jaAtivo = (): ErroConflito => new ErroConflito('segundo_fator_ja_ativo');
const semPendente = (): ErroConflito => new ErroConflito('segundo_fator_sem_cadastro_pendente');
const naoCadastrado = (): ErroConflito => new ErroConflito('segundo_fator_nao_cadastrado');

function concluir<T>(tentativa: Tentativa<T>): T {
  if (!tentativa.aceita) throw new ErroRegra('codigo_invalido');
  return tentativa.valor;
}

function exigirAtivo(cadastro: CadastroDoSegundoFator | null): CadastroDoSegundoFator {
  if (cadastro === null) throw naoCadastrado();
  if (cadastro.ativadoEm === null) throw naoCadastrado();
  return cadastro;
}

/**
 * 2FA (TOTP) do próprio usuário (S2.4a, P-19, D35 b, D36): situação, cadastro, confirmação,
 * verificação da sessão e regeneração dos códigos de recuperação. Tudo em `comUsuario` (o RLS só
 * deixa o próprio usuário ler e gravar), com a linha travada (`FOR UPDATE`) nas escritas. O segredo e
 * os códigos nunca vão para a auditoria nem para o log. Também é a porta do `exigirSegundoFator`.
 */
export class SegundoFatorService implements LeitorDeSegundoFator {
  constructor(private readonly deps: DependenciasSegundoFator) {}

  async situacao(sessao: SessaoAutenticada): Promise<SituacaoDoSegundoFator> {
    const { banco, segundoFator, sessoes } = this.deps;
    return banco.comUsuario(sessao.usuarioId, async (tx) => {
      const cadastro = await segundoFator.obter(tx, sessao.usuarioId);
      const sessaoConfirmada = await sessoes.segundoFatorConfirmado(tx, sessao.id);
      return { cadastroAtivo: (cadastro?.ativadoEm ?? null) !== null, sessaoConfirmada };
    });
  }

  async obter(sessao: SessaoAutenticada): Promise<SituacaoDoSegundoFatorDto> {
    const { banco, segundoFator, sessoes, mapper } = this.deps;
    return banco.comUsuario(sessao.usuarioId, async (tx) => {
      const cadastro = await segundoFator.obter(tx, sessao.usuarioId);
      return mapper.situacao(cadastro, await sessoes.segundoFatorConfirmado(tx, sessao.id));
    });
  }

  /** Segredo novo (pendente); substitui um pendente anterior. Já ativo → 409 `segundo_fator_ja_ativo`. */
  async iniciarCadastro(pedido: PedidoDoSegundoFator): Promise<CadastroIniciadoDto> {
    const { banco, segundoFator, cifrador, totp, usuarios } = this.deps;
    const { usuarioId } = pedido.sessao;
    return banco.comUsuario(usuarioId, async (tx) => {
      const atual = await segundoFator.obterParaAlterar(tx, usuarioId);
      if (atual !== null && atual.ativadoEm !== null) throw jaAtivo();
      const segredo = totp.gerarSegredo();
      const segredoCifrado = cifrador.cifrar(segredo, usuarioId);
      if (!(await segundoFator.gravarPendente(tx, { usuarioId, segredoCifrado }))) throw jaAtivo();
      const { email } = await usuarios.obterPerfil(tx, usuarioId);
      return { segredo, otpauthUri: totp.otpauthUri({ emissor: EMISSOR, conta: email, segredo }) };
    });
  }

  /** Primeiro código válido: ativa, gera os 10 códigos e confirma a sessão atual. */
  async confirmarCadastro(pedido: PedidoDoSegundoFator, codigo: string): Promise<CadastroConfirmadoDto> {
    const { usuarioId } = pedido.sessao;
    const tentativa = await this.deps.banco.comUsuario(usuarioId, async (tx) => {
      const cadastro = await this.deps.segundoFator.obterParaAlterar(tx, usuarioId);
      if (cadastro === null) throw semPendente();
      if (cadastro.ativadoEm !== null) throw semPendente();
      const passo = this.passoValido(cadastro, codigo);
      if (passo === null) return this.recusar(tx, pedido, { operacao: 'confirmar_cadastro' });
      const codigos = this.deps.codigos.gerar();
      const codigosHash = codigos.map((gerado) => gerado.hash);
      if (!(await this.deps.segundoFator.ativar(tx, { usuarioId, passo, codigosHash }))) throw semPendente();
      await this.deps.sessoes.marcarSegundoFator(tx, pedido.sessao.id);
      await this.auditar(tx, pedido, { acao: 'auth.segundo_fator.cadastrado' });
      const valor = {
        sessaoConfirmada: true,
        codigosRecuperacao: codigos.map((gerado) => gerado.codigo),
      } as const;
      return { aceita: true, valor } as const;
    });
    return concluir(tentativa);
  }

  /** TOTP (anti-replay) ou código de recuperação (uso único): confirma a sessão atual. */
  async verificar(
    pedido: PedidoDoSegundoFator,
    entrada: EntradaVerificarSegundoFator,
  ): Promise<SessaoConfirmadaDto> {
    const { usuarioId } = pedido.sessao;
    const tentativa = await this.deps.banco.comUsuario(usuarioId, async (tx) => {
      const cadastro = exigirAtivo(await this.deps.segundoFator.obterParaAlterar(tx, usuarioId));
      const metodo: Metodo = 'codigo' in entrada ? 'totp' : 'recuperacao';
      const aceito =
        'codigo' in entrada
          ? await this.aceitarTotp(tx, cadastro, entrada.codigo)
          : await this.aceitarRecuperacao(tx, usuarioId, entrada.codigoRecuperacao);
      if (!aceito) return this.recusar(tx, pedido, { operacao: 'verificar', metodo });
      const codigosRestantes = cadastro.quantidadeDeCodigos - (metodo === 'recuperacao' ? 1 : 0);
      await this.confirmarSessao(tx, pedido, { metodo, codigosRestantes });
      return { aceita: true, valor: { sessaoConfirmada: true, codigosRestantes } } as const;
    });
    return concluir(tentativa);
  }

  /** Lista nova de 10 códigos (a anterior deixa de valer), com um TOTP válido. */
  async regenerarCodigos(pedido: PedidoDoSegundoFator, codigo: string): Promise<CodigosDeRecuperacaoDto> {
    const { usuarioId } = pedido.sessao;
    const tentativa = await this.deps.banco.comUsuario(usuarioId, async (tx) => {
      const cadastro = exigirAtivo(await this.deps.segundoFator.obterParaAlterar(tx, usuarioId));
      if (!(await this.aceitarTotp(tx, cadastro, codigo))) {
        return this.recusar(tx, pedido, { operacao: 'regenerar_codigos' });
      }
      const codigos = this.deps.codigos.gerar();
      const codigosHash = codigos.map((gerado) => gerado.hash);
      await this.deps.segundoFator.substituirCodigos(tx, { usuarioId, codigosHash });
      const depois = { codigosRestantes: codigos.length };
      await this.auditar(tx, pedido, { acao: 'auth.segundo_fator.codigos_regenerados', depois });
      return { aceita: true, valor: { codigosRecuperacao: codigos.map((gerado) => gerado.codigo) } } as const;
    });
    return concluir(tentativa);
  }

  /** Passo TOTP aceito (já acima do `ultimo_passo`), ou null. */
  private passoValido(cadastro: CadastroDoSegundoFator, codigo: string): number | null {
    const segredo = this.deps.cifrador.decifrar(cadastro.segredoCifrado, cadastro.usuarioId);
    const { ultimoPasso } = cadastro;
    return this.deps.totp.verificar({ segredo, codigo, agora: new Date(), ultimoPasso }).passo;
  }

  private async aceitarTotp(tx: Tx, cadastro: CadastroDoSegundoFator, codigo: string): Promise<boolean> {
    const passo = this.passoValido(cadastro, codigo);
    if (passo === null) return false;
    return this.deps.segundoFator.registrarPasso(tx, { usuarioId: cadastro.usuarioId, passo });
  }

  private async aceitarRecuperacao(tx: Tx, usuarioId: string, codigo: string): Promise<boolean> {
    if (!CodigosDeRecuperacao.formatoValido(codigo)) return false;
    return this.deps.segundoFator.consumirCodigo(tx, usuarioId, this.deps.codigos.hash(codigo));
  }

  private async confirmarSessao(
    tx: Tx,
    pedido: PedidoDoSegundoFator,
    depois: { readonly metodo: Metodo; readonly codigosRestantes: number },
  ): Promise<void> {
    await this.deps.sessoes.marcarSegundoFator(tx, pedido.sessao.id);
    if (depois.metodo === 'recuperacao') {
      const restantes = { codigosRestantes: depois.codigosRestantes };
      await this.auditar(tx, pedido, { acao: 'auth.segundo_fator.recuperacao_usada', depois: restantes });
    }
    await this.auditar(tx, pedido, {
      acao: 'auth.segundo_fator.verificado',
      depois: { metodo: depois.metodo },
    });
  }

  /** Audita a falha (sem o código) e devolve a recusa: a transação faz COMMIT e o 422 vem depois. */
  private async recusar(tx: Tx, pedido: PedidoDoSegundoFator, falha: Falha): Promise<typeof RECUSADA> {
    const depois = { operacao: falha.operacao, metodo: falha.metodo ?? 'totp' };
    await this.auditar(tx, pedido, { acao: 'auth.segundo_fator.falha', depois });
    return RECUSADA;
  }

  private async auditar(tx: Tx, pedido: PedidoDoSegundoFator, evento: Evento): Promise<void> {
    const { usuarioId } = pedido.sessao;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: null,
      usuarioId,
      acao: evento.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: usuarioId,
      ...(evento.depois === undefined ? {} : { depois: evento.depois }),
      origem: pedido.origem,
    });
  }
}
