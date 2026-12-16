import { ErroDeDecifragem } from '../../../domain/autenticacao/erro-de-decifragem.js';
import { paraJsonCanonico, type DadosBancarios } from '../../../domain/pessoas/dados-bancarios.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { ehViolacaoDeUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { ErroConflito, ErroNaoEncontrado, ErroTransicao } from '../../../shared/errors/index.js';
import { Cursor, type Pagina } from '../../../shared/http/cursor.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import {
  PERMISSAO_DE_GERENCIAR,
  type PessoaDetalhadaDto,
  type PessoaDto,
  type PessoaMapper,
} from '../mappers/pessoa.mapper.js';
import {
  CAMPOS_DA_PESSOA,
  type CamposDaPessoa,
  type DadosDaPessoa,
  type GravacaoDaPessoa,
  type PessoasRepository,
} from '../repositories/pessoas.repository.js';
import type { EntradaAlterarPessoa } from '../validators/alterar-pessoa.validator.js';
import type { EntradaCriarPessoa } from '../validators/criar-pessoa.validator.js';
import type { EntradaListarPessoas } from '../validators/listar-pessoas.validator.js';
import type { CofreDeDadosBancarios } from './cofre-de-dados-bancarios.js';

export interface DependenciasPessoas {
  readonly banco: Banco;
  readonly pessoas: PessoasRepository;
  readonly cofre: CofreDeDadosBancarios;
  readonly mapper: PessoaMapper;
  readonly auditor: Auditor;
}

export interface PedidoDeCriacao {
  readonly ator: Ator;
  readonly entrada: EntradaCriarPessoa;
  readonly origem: OrigemRequisicao;
}

/** Ação sobre uma pessoa (`:id`), sempre com a versão lida pelo cliente. */
export interface PedidoSobrePessoa<E extends { readonly versao: number }> {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: E;
  readonly origem: OrigemRequisicao;
}

/** Desativar e ativar: de onde a ação parte e aonde chega. */
interface TransicaoDaPessoa {
  readonly acao: 'desativar' | 'ativar';
  readonly de: boolean;
  readonly para: boolean;
}

const DESATIVAR: TransicaoDaPessoa = { acao: 'desativar', de: true, para: false };
const ATIVAR: TransicaoDaPessoa = { acao: 'ativar', de: false, para: true };

/** Nome da entidade na auditoria e da máquina no erro de transição. */
const ENTIDADE = 'pessoa';

type Retrato = Readonly<Record<string, DadoAuditado>>;

interface Registro {
  readonly acao: string;
  readonly pessoaId: string;
  readonly antes?: Retrato;
  readonly depois: Retrato;
}

/** O que o PATCH mudou: os campos de cadastro e se os dados bancários mudaram. */
interface Mudanca {
  readonly campos: readonly (keyof CamposDaPessoa)[];
  readonly dadosBancarios: boolean;
}

const pessoaNaoEncontrada = (): ErroNaoEncontrado => new ErroNaoEncontrado('Pessoa');
const documentoExistente = (): ErroConflito => new ErroConflito('pessoa_documento_existente');
const estadoAlterado = (versao?: number): ErroConflito =>
  new ErroConflito('estado_alterado', versao === undefined ? {} : { versao });
const estadoDa = (ativo: boolean): string => (ativo ? 'ativa' : 'inativa');

function existente(dados: DadosDaPessoa | null): DadosDaPessoa {
  if (dados === null) throw pessoaNaoEncontrada();
  return dados;
}

function camposDaCriacao(entrada: EntradaCriarPessoa): CamposDaPessoa {
  const { documento } = entrada;
  return {
    tipoPessoa: entrada.tipoPessoa,
    documento: documento === null ? null : documento.valor,
    nome: entrada.nome,
    nomeFantasia: entrada.nomeFantasia,
    ehCliente: entrada.ehCliente,
    ehFornecedor: entrada.ehFornecedor,
    email: entrada.email,
    telefone: entrada.telefone,
    cep: entrada.cep,
    logradouro: entrada.logradouro,
    numero: entrada.numero,
    complemento: entrada.complemento,
    bairro: entrada.bairro,
    cidade: entrada.cidade,
    uf: entrada.uf,
    observacoes: entrada.observacoes,
  };
}

/** O enviado vence; `null` enviado também (limpa). Só o ausente mantém o atual. */
function escolher<T>(novo: T | undefined, atual: T): T {
  if (novo === undefined) return atual;
  return novo;
}

/** O que veio no PATCH substitui o gravado; o resto fica. */
function camposDaAlteracao(atual: CamposDaPessoa, entrada: EntradaAlterarPessoa): CamposDaPessoa {
  const { documento } = entrada;
  return {
    tipoPessoa: escolher(entrada.tipoPessoa, atual.tipoPessoa),
    documento: documento === undefined ? atual.documento : (documento?.valor ?? null),
    nome: escolher(entrada.nome, atual.nome),
    nomeFantasia: escolher(entrada.nomeFantasia, atual.nomeFantasia),
    ehCliente: escolher(entrada.ehCliente, atual.ehCliente),
    ehFornecedor: escolher(entrada.ehFornecedor, atual.ehFornecedor),
    email: escolher(entrada.email, atual.email),
    telefone: escolher(entrada.telefone, atual.telefone),
    cep: escolher(entrada.cep, atual.cep),
    logradouro: escolher(entrada.logradouro, atual.logradouro),
    numero: escolher(entrada.numero, atual.numero),
    complemento: escolher(entrada.complemento, atual.complemento),
    bairro: escolher(entrada.bairro, atual.bairro),
    cidade: escolher(entrada.cidade, atual.cidade),
    uf: escolher(entrada.uf, atual.uf),
    observacoes: escolher(entrada.observacoes, atual.observacoes),
  };
}

function mudancaDe(atual: DadosDaPessoa, nova: GravacaoDaPessoa): Mudanca {
  return {
    campos: CAMPOS_DA_PESSOA.filter((campo) => atual.campos[campo] !== nova.campos[campo]),
    dadosBancarios: atual.dadosBancariosCifrados !== nova.dadosBancariosCifrados,
  };
}

/** Os campos que mudaram e a `versao`; nos dados bancários, só que mudaram (nunca o valor). */
function retratoDaAlteracao(dados: DadosDaPessoa, mudanca: Mudanca): Retrato {
  const campos = Object.fromEntries(mudanca.campos.map((campo) => [campo, dados.campos[campo]]));
  const bancarios = mudanca.dadosBancarios
    ? { temDadosBancarios: dados.dadosBancariosCifrados !== null }
    : {};
  return { ...campos, ...bancarios, versao: dados.versao };
}

/**
 * Pessoas da empresa ativa (`docs/03` S3.4). Uma transação por ação, em `comTenant` do `Ator`;
 * auditoria `pessoa.*` na mesma transação. Dados bancários e Pix só cifrados no banco
 * (`CofreDeDadosBancarios`): abertos só no `obter` e só para quem tem `cadastros.gerenciar`; nunca
 * na listagem, nas respostas de escrita (guardadas 48 h pela idempotência) nem na auditoria.
 * `ativo` muda por `UPDATE ... WHERE ativo = :de AND versao = :lida` (a tabela não está em
 * `TABELAS_COM_ESTADO`).
 */
export class PessoasService {
  constructor(private readonly deps: DependenciasPessoas) {}

  /** Mais recentes primeiro, por cursor, com busca e filtros de papel e situação. */
  async listar(ator: Ator, entrada: EntradaListarPessoas): Promise<Pagina<PessoaDto>> {
    const apos = entrada.cursor === undefined ? null : Cursor.decodificar(entrada.cursor);
    const { busca, papel, ativo } = entrada;
    const consulta = {
      organizacaoId: ator.organizacaoId,
      quantos: entrada.limite + 1,
      apos,
      busca,
      papel,
      ativo,
    };
    const linhas = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.deps.pessoas.listar(tx, consulta),
    );
    const pagina = linhas.slice(0, entrada.limite);
    const ultimo = pagina.at(-1);
    const temMais = linhas.length > entrada.limite && ultimo !== undefined;
    return {
      itens: pagina.map((dados) => this.deps.mapper.paraDto(dados, ator)),
      proximoCursor: temMais ? Cursor.codificar({ criadoEm: ultimo.criadoEm, id: ultimo.id }) : null,
    };
  }

  /** A pessoa e, só com `cadastros.gerenciar`, os dados bancários decifrados. */
  async obter(ator: Ator, id: string): Promise<PessoaDetalhadaDto> {
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const dados = existente(await this.deps.pessoas.obter(tx, { organizacaoId: ator.organizacaoId, id }));
      return this.deps.mapper.paraDetalhado(dados, ator, this.dadosVisiveis(ator, dados));
    });
  }

  /** O id nasce aqui, antes de cifrar (a AAD leva o id). Documento repetido: 409. */
  async criar(pedido: PedidoDeCriacao): Promise<PessoaDto> {
    const { ator, entrada } = pedido;
    const id = novoUuidV7();
    const { organizacaoId } = ator;
    const bancarios = entrada.dadosBancarios;
    const cifrado = bancarios === null ? null : this.deps.cofre.cifrar(organizacaoId, id, bancarios);
    const nova = { organizacaoId, id, campos: camposDaCriacao(entrada), dadosBancariosCifrados: cifrado };
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      if (!(await this.deps.pessoas.criar(tx, nova))) throw documentoExistente();
      const criada = await this.reler(tx, ator, id);
      const { campos, ativo, versao } = criada;
      const depois = { ...campos, ativo, temDadosBancarios: cifrado !== null, versao };
      await this.auditar(tx, pedido, { acao: 'pessoa.criar', pessoaId: id, depois });
      return this.deps.mapper.paraDto(criada, ator);
    });
  }

  /** Só o que veio muda. Sem mudança real: devolve a atual sem gravar nem auditar. */
  async alterar(pedido: PedidoSobrePessoa<EntradaAlterarPessoa>): Promise<PessoaDto> {
    try {
      return await this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => this.alterarNa(tx, pedido));
    } catch (erro) {
      if (ehViolacaoDeUnicidade(erro)) throw documentoExistente();
      throw erro;
    }
  }

  async desativar(pedido: PedidoSobrePessoa<{ readonly versao: number }>): Promise<PessoaDto> {
    return this.transicionar(pedido, DESATIVAR);
  }

  async ativar(pedido: PedidoSobrePessoa<{ readonly versao: number }>): Promise<PessoaDto> {
    return this.transicionar(pedido, ATIVAR);
  }

  private async alterarNa(tx: Tx, pedido: PedidoSobrePessoa<EntradaAlterarPessoa>): Promise<PessoaDto> {
    const { ator, entrada } = pedido;
    const atual = await this.travarAlvo(tx, pedido);
    const dadosBancariosCifrados = this.cifradoNovo(ator, atual, entrada.dadosBancarios);
    const gravacao = { campos: camposDaAlteracao(atual.campos, entrada), dadosBancariosCifrados };
    const mudanca = mudancaDe(atual, gravacao);
    if (mudanca.campos.length === 0 && !mudanca.dadosBancarios) return this.deps.mapper.paraDto(atual, ator);
    const alteracao = { organizacaoId: ator.organizacaoId, id: atual.id, versao: atual.versao, ...gravacao };
    if (!(await this.deps.pessoas.atualizar(tx, alteracao))) throw estadoAlterado();
    const depois = await this.reler(tx, ator, atual.id);
    const alterados = mudanca.dadosBancarios ? { dadosBancariosAlterados: true } : {};
    await this.auditar(tx, pedido, {
      acao: 'pessoa.alterar',
      pessoaId: atual.id,
      antes: retratoDaAlteracao(atual, mudanca),
      depois: { ...retratoDaAlteracao(depois, mudanca), ...alterados },
    });
    return this.deps.mapper.paraDto(depois, ator);
  }

  private async transicionar(
    pedido: PedidoSobrePessoa<{ readonly versao: number }>,
    transicao: TransicaoDaPessoa,
  ): Promise<PessoaDto> {
    const { ator } = pedido;
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const atual = await this.travarAlvo(tx, pedido);
      if (atual.ativo !== transicao.de) {
        throw new ErroTransicao(ENTIDADE, transicao.acao, estadoDa(atual.ativo));
      }
      const { organizacaoId } = ator;
      const mudanca = {
        organizacaoId,
        id: atual.id,
        versao: atual.versao,
        de: transicao.de,
        para: transicao.para,
      };
      if (!(await this.deps.pessoas.mudarAtivo(tx, mudanca))) throw estadoAlterado();
      const depois = await this.reler(tx, ator, atual.id);
      await this.auditar(tx, pedido, {
        acao: `pessoa.${transicao.acao}`,
        pessoaId: atual.id,
        antes: { ativo: atual.ativo, versao: atual.versao },
        depois: { ativo: depois.ativo, versao: depois.versao },
      });
      return this.deps.mapper.paraDto(depois, ator);
    });
  }

  /** Trava a pessoa: 404 se não é desta empresa, 409 `estado_alterado` se a versão difere. */
  private async travarAlvo(
    tx: Tx,
    pedido: PedidoSobrePessoa<{ readonly versao: number }>,
  ): Promise<DadosDaPessoa> {
    const { ator, id } = pedido;
    const atual = existente(await this.deps.pessoas.travar(tx, { organizacaoId: ator.organizacaoId, id }));
    if (atual.versao !== pedido.entrada.versao) throw estadoAlterado(atual.versao);
    return atual;
  }

  /**
   * Ausente mantém; `null` limpa; objeto substitui inteiro. Mesmo conteúdo do gravado (comparado
   * decifrado, porque o IV muda a cada cifragem) mantém o texto cifrado: não conta como mudança.
   */
  private cifradoNovo(
    ator: Ator,
    atual: DadosDaPessoa,
    enviado: DadosBancarios | null | undefined,
  ): string | null {
    if (enviado === undefined) return atual.dadosBancariosCifrados;
    if (enviado === null) return null;
    if (this.mesmosDados(ator, atual, enviado)) return atual.dadosBancariosCifrados;
    return this.deps.cofre.cifrar(ator.organizacaoId, atual.id, enviado);
  }

  private mesmosDados(ator: Ator, atual: DadosDaPessoa, enviado: DadosBancarios): boolean {
    const cifrado = atual.dadosBancariosCifrados;
    if (cifrado === null) return false;
    try {
      const gravados = this.deps.cofre.abrir(ator.organizacaoId, atual.id, cifrado);
      return paraJsonCanonico(gravados) === paraJsonCanonico(enviado);
    } catch (erro) {
      // Gravado com uma chave que não existe mais: o envio substitui (e recifra com a atual).
      if (erro instanceof ErroDeDecifragem) return false;
      throw erro;
    }
  }

  private dadosVisiveis(ator: Ator, dados: DadosDaPessoa): DadosBancarios | null {
    const cifrado = dados.dadosBancariosCifrados;
    if (cifrado === null || !ator.pode(PERMISSAO_DE_GERENCIAR)) return null;
    return this.deps.cofre.abrir(ator.organizacaoId, dados.id, cifrado);
  }

  private async reler(tx: Tx, ator: Ator, id: string): Promise<DadosDaPessoa> {
    return existente(await this.deps.pessoas.obter(tx, { organizacaoId: ator.organizacaoId, id }));
  }

  private async auditar(
    tx: Tx,
    pedido: { readonly ator: Ator; readonly origem: OrigemRequisicao },
    registro: Registro,
  ): Promise<void> {
    const { ator, origem } = pedido;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: registro.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: registro.pessoaId,
      ...(registro.antes === undefined ? {} : { antes: registro.antes }),
      depois: registro.depois,
      origem,
    });
  }
}
