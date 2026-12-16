import type { CategoriaDoModelo, LinhaDoModelo } from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import { ModeloDoPlanoDeContas } from '../../../domain/plano-de-contas/modelo-do-plano-de-contas.js';
import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroConflito, ErroRegra } from '../../../shared/errors/index.js';
import type { AdminDaPlataforma } from '../../../shared/http/leitor-de-admin.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ModeloDto, ModeloMapper } from '../mappers/modelo.mapper.js';
import type { ModeloRepository } from '../repositories/modelo.repository.js';
import type { EntradaTrocarModelo } from '../validators/trocar-modelo.validator.js';

export interface DependenciasModeloDaPlataforma {
  readonly banco: Banco;
  readonly modelo: ModeloRepository;
  readonly mapper: ModeloMapper;
  readonly auditor: Auditor;
}

/** A troca do modelo pelo admin da plataforma, com a origem para a auditoria. */
export interface PedidoDeTrocaDoModelo {
  readonly admin: AdminDaPlataforma;
  readonly entrada: EntradaTrocarModelo;
  readonly origem: OrigemRequisicao;
}

const ACAO_TROCADO = 'plataforma.modelo_plano_de_contas.trocado';
const ENTIDADE = 'modelo_plano_de_contas';

/** O modelo válido, ou 422 `modelo_invalido` com todos os problemas (até o teto). */
function validado(entrada: EntradaTrocarModelo): ModeloDoPlanoDeContas {
  const validacao = ModeloDoPlanoDeContas.validar(entrada);
  if (!validacao.valido) throw new ErroRegra('modelo_invalido', { problemas: validacao.problemas });
  return validacao.modelo;
}

function retrato(modelo: ModeloDoPlanoDeContas): Readonly<Record<string, DadoAuditado>> {
  return { versao: modelo.versao(), ...modelo.resumo() };
}

function linhaAuditada(linha: LinhaDoModelo): Readonly<Record<string, DadoAuditado>> {
  const { codigo, nome, ordem, tipo, sinal } = linha;
  return { codigo, nome, ordem, tipo, sinal };
}

function categoriaAuditada(categoria: CategoriaDoModelo): Readonly<Record<string, DadoAuditado>> {
  const { codigo, nome, paiCodigo, natureza, analitica, linhaDreCodigo, funcao } = categoria;
  return { codigo, nome, paiCodigo, natureza, analitica, linhaDreCodigo, funcao };
}

/** O retrato com o conteúdo inteiro (sem chaves de `CAMPOS_SENSIVEIS`). */
function retratoCompleto(modelo: ModeloDoPlanoDeContas): Readonly<Record<string, DadoAuditado>> {
  return {
    ...retrato(modelo),
    linhas: modelo.linhas().map(linhaAuditada),
    categorias: modelo.categorias().map(categoriaAuditada),
  };
}

/**
 * Modelo Zanart do plano de contas e da DRE (S3.2, D44), mantido pela plataforma. Uma transação
 * `comAdmin` por ação. A troca valida no domínio antes de abrir a transação; dentro, trava o
 * modelo (exclusiva), confere a `versao` lida (409 `estado_alterado`), apaga e regrava, audita
 * (antes e depois com o conteúdo inteiro, RN-18) e relê. Mesmo conteúdo: devolve o atual sem gravar nem auditar. Violação de CHECK ou gatilho não é
 * traduzida (seria divergência entre o domínio e o banco: 500).
 */
export class ModeloDaPlataformaService {
  constructor(private readonly deps: DependenciasModeloDaPlataforma) {}

  async obter(admin: AdminDaPlataforma): Promise<ModeloDto> {
    const gravado = await this.deps.banco.comAdmin(admin, async (tx) => this.deps.modelo.ler(tx));
    return this.deps.mapper.paraDto(ModeloDoPlanoDeContas.doGravado(gravado));
  }

  async trocar(pedido: PedidoDeTrocaDoModelo): Promise<ModeloDto> {
    const novo = validado(pedido.entrada);
    return this.deps.banco.comAdmin(pedido.admin, async (tx) => {
      await this.deps.modelo.travar(tx);
      const atual = await this.lerGravado(tx);
      if (atual.versao() !== pedido.entrada.versao) {
        throw new ErroConflito('estado_alterado', { versao: atual.versao() });
      }
      if (novo.versao() === atual.versao()) return this.deps.mapper.paraDto(atual);
      await this.deps.modelo.substituir(tx, novo);
      const gravado = await this.lerGravado(tx);
      await this.auditar(tx, pedido, { antes: atual, depois: gravado });
      return this.deps.mapper.paraDto(gravado);
    });
  }

  private async lerGravado(tx: Tx): Promise<ModeloDoPlanoDeContas> {
    return ModeloDoPlanoDeContas.doGravado(await this.deps.modelo.ler(tx));
  }

  private async auditar(
    tx: Tx,
    pedido: PedidoDeTrocaDoModelo,
    troca: { readonly antes: ModeloDoPlanoDeContas; readonly depois: ModeloDoPlanoDeContas },
  ): Promise<void> {
    await this.deps.auditor.registrar(tx, {
      organizacaoId: null,
      usuarioId: pedido.admin.usuarioId,
      acao: ACAO_TROCADO,
      entidadeTipo: ENTIDADE,
      entidadeId: null,
      antes: retratoCompleto(troca.antes),
      depois: retratoCompleto(troca.depois),
      origem: pedido.origem,
    });
  }
}
