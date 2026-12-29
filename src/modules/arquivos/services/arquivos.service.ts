import {
  ehCategoriaArquivo,
  type CategoriaArquivo,
  type PoliticaDeArquivos,
} from '../../../domain/arquivos/politica-de-arquivos.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type {
  ArmazenamentoDeArquivos,
  ArquivoArmazenado,
  LeituraDoArquivo,
  UrlDeEnvio,
  UrlTemporaria,
} from '../../../infra/armazenamento/armazenamento-de-arquivos.js';
import type { AtorNoBanco, Banco, Tx } from '../../../infra/db/banco.js';
import type { Logger } from '../../../infra/logger.js';
import { ErroNaoEncontrado, ErroPermissao, ErroRegra } from '../../../shared/errors/index.js';
import type { ArquivoDto, ArquivoMapper } from '../mappers/arquivo.mapper.js';
import type {
  AlvoDoArquivo,
  ArquivoGravado,
  ArquivosRepository,
} from '../repositories/arquivos.repository.js';
import type { EntradaPedirEnvio } from '../validators/pedir-envio.validator.js';

const MS_POR_MINUTO = 60_000;
const MINUTOS_PARA_ENVIAR = 10;
const MINUTOS_PARA_LER = 5;
export const VALIDADE_DO_ENVIO_MS = MINUTOS_PARA_ENVIAR * MS_POR_MINUTO;
export const VALIDADE_DA_LEITURA_MS = MINUTOS_PARA_LER * MS_POR_MINUTO;

export interface DependenciasArquivos {
  readonly banco: Banco;
  readonly logger: Logger;
  readonly arquivos: ArquivosRepository;
  readonly armazenamento: ArmazenamentoDeArquivos;
  readonly politica: PoliticaDeArquivos;
  readonly mapper: ArquivoMapper;
  /** UUIDv7 do arquivo (também o nome do objeto no storage). */
  readonly novoId: () => string;
  readonly agora: () => Date;
}

export interface EnvioPreparado {
  readonly arquivo: ArquivoDto;
  readonly envio: UrlDeEnvio;
}

/** Os formatos aceitos no vínculo e o campo do pedido que aponta para o arquivo (NF, D58 d; extrato, S7.5). */
export interface FormatoDoVinculo {
  readonly campo: string;
  readonly mimes: readonly string[];
}

/** Arquivo que outro módulo vai ligar a um registro seu, na transação dele. */
export interface PedidoDeVinculo {
  readonly id: string;
  readonly organizacaoId: string;
  readonly categoria: CategoriaArquivo;
  readonly formato?: FormatoDoVinculo | undefined;
}

/** Leitura pelo servidor. `noBanco` é a empresa da sessão, ou a do job, com quem o criou; nunca do corpo. */
export interface PedidoDeConteudo {
  readonly noBanco: AtorNoBanco;
  readonly id: string;
  readonly categoria: CategoriaArquivo;
}

/** Ação sobre um arquivo existente: quem pede e o id da URL. */
export interface PedidoSobreArquivo {
  readonly ator: Ator;
  readonly id: string;
}

const arquivoNaoEncontrado = (): ErroNaoEncontrado => new ErroNaoEncontrado('Arquivo');

function categoriaDe(arquivo: ArquivoGravado): CategoriaArquivo {
  if (!ehCategoriaArquivo(arquivo.categoria)) throw new Error('arquivos: categoria fora do catálogo');
  return arquivo.categoria;
}

function chegouComoPedido(arquivo: ArquivoGravado, armazenado: ArquivoArmazenado): boolean {
  return armazenado.mime === arquivo.mime && BigInt(armazenado.tamanhoBytes) === arquivo.tamanhoBytes;
}

/**
 * Arquivos (S2.7, D40): o cliente envia direto ao storage por URL pré-assinada; a API registra,
 * confirma e libera a leitura por 5 min a quem pode ler a categoria. O bucket é privado. Arquivo
 * de outra empresa é 404 (RLS e `organizacao_id` da sessão). A permissão é a da categoria
 * (`PoliticaDeArquivos`), conferida aqui e não na rota. Sem auditoria (como no ZGo): o arquivo
 * só ganha efeito quando outro módulo o liga a um título, baixa ou extrato, e essa ação audita.
 */
export class ArquivosService {
  constructor(private readonly deps: DependenciasArquivos) {}

  /** A URL sai antes do registro: sem storage (503), nada é gravado. */
  async pedirEnvio(ator: Ator, entrada: EntradaPedirEnvio): Promise<EnvioPreparado> {
    const { banco, arquivos, politica, mapper } = this.deps;
    this.exigirEnvioPermitido(ator, entrada);
    const { categoria, mime, tamanhoBytes } = entrada;
    const noBanco = ator.noBanco();
    const id = this.deps.novoId();
    const chaveStorage = politica.chave({ ...noBanco, categoria, mime, id, agora: this.deps.agora() });
    const envio = await this.deps.armazenamento.urlDeEnvio({
      chave: chaveStorage,
      mime,
      tamanhoMaximoBytes: tamanhoBytes,
      validadeMs: VALIDADE_DO_ENVIO_MS,
    });
    const novo = { id, organizacaoId: noBanco.organizacaoId, chaveStorage, categoria, mime, tamanhoBytes };
    const gravado = await banco.comTenant(noBanco, async (tx) =>
      arquivos.criar(tx, { ...novo, enviadoPor: noBanco.usuarioId }),
    );
    return { arquivo: mapper.paraDto(gravado), envio };
  }

  /**
   * Confere no storage o que chegou. Ausente: 422 `arquivo_nao_enviado`. Tipo ou tamanho diferente
   * do pedido: remove o objeto e 422 `arquivo_diferente_do_pedido`. Já confirmado: o mesmo DTO.
   * A consulta ao storage fica fora da transação (nenhuma conexão presa esperando a rede); a
   * gravação é uma só, condicionada a `confirmado_em IS NULL`.
   */
  async confirmar(pedido: PedidoSobreArquivo): Promise<ArquivoDto> {
    const arquivo = await this.obter(pedido);
    if (!this.deps.politica.podeEnviar(categoriaDe(arquivo), (p) => pedido.ator.pode(p))) {
      throw new ErroPermissao('sem_permissao');
    }
    if (arquivo.confirmadoEm !== null) return this.deps.mapper.paraDto(arquivo);
    await this.conferirNoStorage(arquivo);
    return this.gravarConfirmacao(pedido.ator, arquivo);
  }

  /** URL GET de 5 min. Sem a permissão de leitura da categoria: 403. Pendente: 422. */
  async urlDeLeitura(pedido: PedidoSobreArquivo): Promise<UrlTemporaria> {
    const arquivo = await this.obter(pedido);
    if (!this.deps.politica.podeLer(categoriaDe(arquivo), (p) => pedido.ator.pode(p))) {
      throw new ErroPermissao('sem_permissao');
    }
    if (arquivo.confirmadoEm === null) throw new ErroRegra('arquivo_nao_confirmado');
    return this.deps.armazenamento.urlDeLeitura(arquivo.chaveStorage, VALIDADE_DA_LEITURA_MS);
  }

  /**
   * Fronteira para outro módulo ligar um arquivo (S4.8, D58 d; padrão `exigirDaNota` do ZGo), na
   * transação de quem liga. Da empresa (de outra ou inexistente: 422 `arquivo_inexistente` com
   * `detalhes.arquivoId`), confirmado (422 `arquivo_nao_confirmado` com `detalhes.arquivoId`), da categoria pedida (422
   * `arquivo_de_outra_categoria` com `arquivoId` e `esperada`) e, se pedido, do formato (422
   * `arquivo_de_outro_formato` com `campo` e `esperado`, os aceitos separados por vírgula). Sem
   * trava: categoria e mime não mudam e a confirmação só vai de nulo a preenchida.
   */
  async exigirParaVinculo(tx: Tx, pedido: PedidoDeVinculo): Promise<void> {
    const { formato } = pedido;
    const arquivo = await this.obterDaCategoria(tx, pedido);
    if (formato === undefined || formato.mimes.includes(arquivo.mime)) return;
    const { campo, mimes } = formato;
    throw new ErroRegra('arquivo_de_outro_formato', { campo, esperado: mimes.join(', ') });
  }

  /**
   * Os bytes, para o servidor processar (S7.3). Sem conferir permissão: quem chama já conferiu a da ação
   * dele. As recusas são as de `exigirParaVinculo`, mais: não está no storage (422 `arquivo_nao_enviado`),
   * passa do máximo da categoria (422 `arquivo_grande_demais`) ou não tem o tamanho confirmado (422
   * `arquivo_diferente_do_pedido`). Storage fora do ar: 503. O download fica fora da transação.
   */
  async lerConteudo({ noBanco, id, categoria }: PedidoDeConteudo): Promise<Uint8Array> {
    const pedido = { id, categoria, organizacaoId: noBanco.organizacaoId };
    const arquivo = await this.deps.banco.comTenant(noBanco, async (tx) => this.obterDaCategoria(tx, pedido));
    const leitura = await this.baixar(arquivo, this.deps.politica.regra(categoria).tamanhoMaximoBytes);
    if (leitura.tipo === 'ausente') throw new ErroRegra('arquivo_nao_enviado', { arquivoId: id });
    if (leitura.tipo === 'grande_demais') throw new ErroRegra('arquivo_grande_demais', { arquivoId: id });
    if (BigInt(leitura.bytes.length) === arquivo.tamanhoBytes) return leitura.bytes;
    throw new ErroRegra('arquivo_diferente_do_pedido', { arquivoId: id });
  }

  /** O armazenamento registra a causa da falha; aqui, de qual arquivo. */
  private async baixar(arquivo: ArquivoGravado, maximoBytes: number): Promise<LeituraDoArquivo> {
    try {
      return await this.deps.armazenamento.ler(arquivo.chaveStorage, maximoBytes);
    } catch (erro) {
      this.deps.logger.warn({ arquivoId: arquivo.id }, 'arquivos: falha ao ler o conteúdo');
      throw erro;
    }
  }

  /** Da empresa, confirmado e da categoria pedida, ou a recusa. */
  private async obterDaCategoria(tx: Tx, pedido: PedidoDeVinculo): Promise<ArquivoGravado> {
    const { id: arquivoId, organizacaoId, categoria } = pedido;
    const arquivo = await this.deps.arquivos.obter(tx, { id: arquivoId, organizacaoId });
    if (arquivo === null) throw new ErroRegra('arquivo_inexistente', { arquivoId });
    if (arquivo.confirmadoEm === null) throw new ErroRegra('arquivo_nao_confirmado', { arquivoId });
    if (arquivo.categoria === categoria) return arquivo;
    throw new ErroRegra('arquivo_de_outra_categoria', { arquivoId, esperada: categoria });
  }

  private exigirEnvioPermitido(ator: Ator, entrada: EntradaPedirEnvio): void {
    const recusa = this.deps.politica.recusaDoEnvio({ ...entrada, pode: (p) => ator.pode(p) });
    if (recusa === 'sem_permissao') throw new ErroPermissao('sem_permissao');
    if (recusa !== null) throw new ErroRegra(`arquivo_${recusa}`);
  }

  private async conferirNoStorage(arquivo: ArquivoGravado): Promise<void> {
    const { armazenamento } = this.deps;
    const armazenado = await armazenamento.consultar(arquivo.chaveStorage);
    if (armazenado === null) throw new ErroRegra('arquivo_nao_enviado');
    if (chegouComoPedido(arquivo, armazenado)) return;
    await armazenamento.remover(arquivo.chaveStorage);
    throw new ErroRegra('arquivo_diferente_do_pedido');
  }

  /** Confirmado por um pedido simultâneo: relê e devolve o mesmo DTO. */
  private async gravarConfirmacao(ator: Ator, arquivo: ArquivoGravado): Promise<ArquivoDto> {
    const alvo = { id: arquivo.id, organizacaoId: arquivo.organizacaoId };
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      await this.deps.arquivos.confirmar(tx, alvo);
      const confirmado = await this.deps.arquivos.obter(tx, alvo);
      if (confirmado === null) throw arquivoNaoEncontrado();
      return this.deps.mapper.paraDto(confirmado);
    });
  }

  private async obter({ ator, id }: PedidoSobreArquivo): Promise<ArquivoGravado> {
    const noBanco = ator.noBanco();
    const alvo: AlvoDoArquivo = { id, organizacaoId: noBanco.organizacaoId };
    const arquivo = await this.deps.banco.comTenant(noBanco, async (tx) =>
      this.deps.arquivos.obter(tx, alvo),
    );
    if (arquivo === null) throw arquivoNaoEncontrado();
    return arquivo;
  }
}
