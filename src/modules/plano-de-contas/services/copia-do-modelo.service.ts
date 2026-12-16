import { ModeloDoPlanoDeContas } from '../../../domain/plano-de-contas/modelo-do-plano-de-contas.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { CategoriasRepository } from '../repositories/categorias.repository.js';
import type { LinhasDreRepository } from '../repositories/linhas-dre.repository.js';
import type { ModeloRepository } from '../repositories/modelo.repository.js';

export interface DependenciasCopiaDoModelo {
  readonly modelo: ModeloRepository;
  readonly linhas: LinhasDreRepository;
  readonly categorias: CategoriasRepository;
  readonly auditor: Auditor;
}

/** A empresa que recebe o plano e quem pediu (para a auditoria; o seed não tem usuário nem origem). */
export interface PedidoDeCopia {
  readonly organizacaoId: string;
  readonly usuarioId: string | null;
  readonly origem: OrigemRequisicao | null;
}

/** `copiado` false: a empresa já tinha plano e nada foi gravado. */
export interface ResultadoDaCopia {
  readonly copiado: boolean;
}

const ACAO_COPIADO = 'plano_de_contas.copiado';
const ENTIDADE = 'plano_de_contas';

/** Sem linhas ou sem categorias a empresa nasceria sem plano: 422, e a transação de quem chama desfaz. */
function exigirConteudo(modelo: ModeloDoPlanoDeContas): void {
  const { totalLinhas, totalCategorias } = modelo.resumo();
  if (totalLinhas > 0 && totalCategorias > 0) return;
  throw new ErroRegra('modelo_plano_de_contas_vazio');
}

/**
 * Copia o modelo Zanart (`modelo_linhas_dre`, `modelo_categorias`) para `linhas_dre` e
 * `categorias` da empresa (S3.3, D44). Roda DENTRO da transação de quem chama (criação e aprovação
 * da empresa na plataforma, seed local), em `comAdmin` ou `comSistema`: a empresa não lê o modelo.
 * Ordem das travas: árvore da empresa → modelo (compartilhada). Idempotente: empresa que já tem
 * alguma linha da DRE fica como está (sem gravar nem auditar). Depois da cópia, o plano da empresa
 * é só dela: editar não toca o modelo nem as outras empresas.
 */
export class CopiaDoModeloService {
  constructor(private readonly deps: DependenciasCopiaDoModelo) {}

  async copiarPara(tx: Tx, pedido: PedidoDeCopia): Promise<ResultadoDaCopia> {
    const { organizacaoId } = pedido;
    await this.deps.categorias.travarArvore(tx, organizacaoId);
    if (await this.jaTemPlano(tx, organizacaoId)) return { copiado: false };
    await this.deps.modelo.travarParaCopiar(tx);
    const modelo = ModeloDoPlanoDeContas.doGravado(await this.deps.modelo.ler(tx));
    exigirConteudo(modelo);
    const linhas = await this.deps.linhas.criarCopia(tx, { organizacaoId, linhas: modelo.linhas() });
    const categoriasEmOrdemTopologica = modelo.categoriasEmOrdemTopologica();
    await this.deps.categorias.criarCopia(tx, { organizacaoId, categoriasEmOrdemTopologica, linhas });
    await this.auditar(tx, pedido, modelo);
    return { copiado: true };
  }

  private async auditar(tx: Tx, pedido: PedidoDeCopia, modelo: ModeloDoPlanoDeContas): Promise<void> {
    await this.deps.auditor.registrar(tx, {
      organizacaoId: pedido.organizacaoId,
      usuarioId: pedido.usuarioId,
      acao: ACAO_COPIADO,
      entidadeTipo: ENTIDADE,
      entidadeId: pedido.organizacaoId,
      depois: { versaoDoModelo: modelo.versao(), ...modelo.resumo() },
      origem: pedido.origem,
    });
  }

  /** Já copiado (ou com plano próprio): qualquer linha da DRE ou categoria da empresa. */
  private async jaTemPlano(tx: Tx, organizacaoId: string): Promise<boolean> {
    if (await this.deps.linhas.existeAlguma(tx, organizacaoId)) return true;
    return this.deps.categorias.existeAlguma(tx, organizacaoId);
  }
}
