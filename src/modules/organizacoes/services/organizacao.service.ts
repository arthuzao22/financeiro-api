import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { convertendoRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { OrganizacaoDto, OrganizacaoMapper } from '../mappers/organizacao.mapper.js';
import type {
  AlteracaoDaOrganizacao,
  DadosDaOrganizacao,
  OrganizacoesRepository,
} from '../repositories/organizacoes.repository.js';
import {
  CAMPOS_EDITAVEIS,
  type CampoEditavel,
  type CamposEditaveisDaOrganizacao,
  type EntradaAtualizarOrganizacao,
} from '../validators/atualizar-organizacao.validator.js';

export interface DependenciasOrganizacao {
  readonly banco: Banco;
  readonly organizacoes: OrganizacoesRepository;
  readonly mapper: OrganizacaoMapper;
  readonly auditor: Auditor;
}

export interface PedidoDeAtualizacao {
  readonly ator: Ator;
  readonly entrada: EntradaAtualizarOrganizacao;
  readonly origem: OrigemRequisicao;
}

interface Comparacao {
  readonly atual: DadosDaOrganizacao;
  readonly entrada: EntradaAtualizarOrganizacao;
  readonly alteracao: Partial<CamposEditaveisDaOrganizacao>;
}

interface Mudanca {
  readonly antes: DadosDaOrganizacao;
  readonly depois: DadosDaOrganizacao;
  readonly alteracao: AlteracaoDaOrganizacao;
}

const organizacaoNaoEncontrada = (): ErroNaoEncontrado => new ErroNaoEncontrado('Organização');

/** Campos `citext` no banco: a caixa não conta para decidir se mudou. */
const SEM_DIFERENCA_DE_CAIXA: ReadonlySet<CampoEditavel> = new Set<CampoEditavel>(['email']);

function mesmoValor(campo: CampoEditavel, atual: string | null, novo: string | null): boolean {
  if (atual === null || novo === null || !SEM_DIFERENCA_DE_CAIXA.has(campo)) return atual === novo;
  return atual.toLowerCase() === novo.toLowerCase();
}

/** Copia o campo para a alteração se veio e difere do gravado; devolve o que copiou (ou undefined). */
function copiarSeMudou<K extends CampoEditavel>(
  comparacao: Comparacao,
  campo: K,
): CamposEditaveisDaOrganizacao[K] | undefined {
  const valor = comparacao.entrada[campo];
  if (valor === undefined || mesmoValor(campo, comparacao.atual[campo], valor)) return undefined;
  comparacao.alteracao[campo] = valor;
  return valor;
}

/** Só os campos que vieram com valor diferente do gravado. */
function alteracaoDe(
  atual: DadosDaOrganizacao,
  entrada: EntradaAtualizarOrganizacao,
): AlteracaoDaOrganizacao {
  const comparacao: Comparacao = { atual, entrada, alteracao: {} };
  for (const campo of CAMPOS_EDITAVEIS) copiarSeMudou(comparacao, campo);
  return comparacao.alteracao;
}

function valoresDe(
  dados: DadosDaOrganizacao,
  alteracao: AlteracaoDaOrganizacao,
): Record<string, string | number | null> {
  const campos = CAMPOS_EDITAVEIS.filter((campo) => campo in alteracao);
  return { ...Object.fromEntries(campos.map((campo) => [campo, dados[campo]])), versao: dados.versao };
}

function existente(dados: DadosDaOrganizacao | null): DadosDaOrganizacao {
  if (dados === null) throw organizacaoNaoEncontrada();
  return dados;
}

/**
 * Dados da empresa ativa (`docs/03` S1.6). A empresa é sempre a do `Ator` (da sessão): a rota não
 * recebe id, e o RLS de `organizacoes` só deixa alterar `id = app_org()`.
 */
export class OrganizacaoService {
  constructor(private readonly deps: DependenciasOrganizacao) {}

  async obter(ator: Ator): Promise<OrganizacaoDto> {
    const { banco, organizacoes, mapper } = this.deps;
    return banco.comTenant(ator.noBanco(), async (tx) =>
      mapper.paraDto(existente(await organizacoes.obter(tx, ator.organizacaoId)), ator),
    );
  }

  /**
   * Trava a linha, grava só o que mudou e audita `organizacao.atualizar` com antes/depois na mesma
   * transação (RN-18). Nada mudou: devolve os dados atuais, sem gravar nem auditar.
   */
  async atualizar(pedido: PedidoDeAtualizacao): Promise<OrganizacaoDto> {
    const { ator } = pedido;
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const atual = existente(await this.deps.organizacoes.travar(tx, ator.organizacaoId));
      const alteracao = alteracaoDe(atual, pedido.entrada);
      if (Object.keys(alteracao).length === 0) return this.deps.mapper.paraDto(atual, ator);
      // Defesa: um 42501 (RLS ou trigger) aqui só viria de contexto trocado; não revela nada.
      const depois = await convertendoRecusa(
        async () => this.deps.organizacoes.atualizar(tx, ator.organizacaoId, alteracao),
        organizacaoNaoEncontrada,
      );
      await this.auditar(tx, pedido, { antes: atual, depois, alteracao });
      return this.deps.mapper.paraDto(depois, ator);
    });
  }

  private async auditar(tx: Tx, pedido: PedidoDeAtualizacao, mudanca: Mudanca): Promise<void> {
    const { ator, origem } = pedido;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: 'organizacao.atualizar',
      entidadeTipo: 'organizacao',
      entidadeId: ator.organizacaoId,
      antes: valoresDe(mudanca.antes, mudanca.alteracao),
      depois: valoresDe(mudanca.depois, mudanca.alteracao),
      origem,
    });
  }
}
