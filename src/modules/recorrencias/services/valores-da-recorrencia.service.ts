import type { Ator } from '../../../domain/permissoes/ator.js';
import { proximaDataMarcada } from '../../../domain/recorrencias/edicao-da-recorrencia.js';
import { valorDiminuiu } from '../../../domain/recorrencias/justificativa-da-recorrencia.js';
import { valorVigente } from '../../../domain/recorrencias/valor-vigente.js';
import {
  conferirValor,
  exigirVigenciaLivre,
  vigenciaSeguinte,
} from '../../../domain/recorrencias/valores-da-recorrencia.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Logger } from '../../../infra/logger.js';
import { ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { RecorrenciaDto, RecorrenciaMapper, ValorAlteradoDto } from '../mappers/recorrencia.mapper.js';
import type { RecorrenciaGeracoesRepository } from '../repositories/recorrencia-geracoes.repository.js';
import type {
  RecorrenciaValoresRepository,
  ValorDaRecorrencia,
} from '../repositories/recorrencia-valores.repository.js';
import type { ChaveDaRecorrencia, RecorrenciasRepository } from '../repositories/recorrencias.repository.js';
import type { EntradaAlterarValor } from '../validators/alterar-valor.validator.js';
import type { EntradaCorrigirValor } from '../validators/corrigir-valor.validator.js';
import { exigirGravada, gravandoSemCorrida } from './conflitos-da-recorrencia.js';
import type { EscritaEmRecorrenciaService } from './escrita-em-recorrencia.service.js';
import { justificativaDaMudanca } from './justificativa-da-mudanca.js';
import type { RecorrenciaCompleta } from './leitura-de-recorrencias.js';
import type { PedidoDeGeracao } from './pedido-de-geracao.js';
import { retratoDoValor } from './retratos-da-recorrencia.js';
import type { VisaoDeRecorrencias, VisaoNaEmpresa } from './visao-de-recorrencias.js';

/** Quantos títulos já gerados a mudança de valor devolve. */
export const MAXIMO_DE_GERADOS = 100;

export interface DependenciasDosValores {
  readonly banco: Banco;
  readonly recorrencias: RecorrenciasRepository;
  readonly valores: RecorrenciaValoresRepository;
  readonly geracoes: RecorrenciaGeracoesRepository;
  readonly escrita: EscritaEmRecorrenciaService;
  readonly mapper: RecorrenciaMapper;
  readonly logger: Pick<Logger, 'warn'>;
  readonly visao: VisaoDeRecorrencias;
  /** Gera na hora, em segundo plano, o que a escrita deixou no prazo (D117 i). */
  readonly geracao: Pick<PedidoDeGeracao, 'pedir'>;
  readonly novoId: () => string;
}

interface Pedido<E> {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: E;
  readonly origem: OrigemRequisicao;
}
export type PedidoDeValor = Pedido<EntradaAlterarValor>;
export interface PedidoDeCorrecao extends Pedido<EntradaCorrigirValor> {
  readonly valorId: string;
}

/** A mudança com a recorrência travada: o valor que fica e o que valia na data dele. */
interface Mudanca {
  readonly tx: Tx;
  readonly pedido: Pedido<EntradaCorrigirValor>;
  readonly antes: RecorrenciaCompleta;
  readonly acao: 'recorrencia.alterar_valor' | 'recorrencia.corrigir_valor';
  readonly novo: ValorDaRecorrencia;
  readonly valorAntes: Dinheiro;
  readonly gravar: () => Promise<void>;
}

/** Como ficou, para quem vê. */
interface Mudada {
  readonly depois: RecorrenciaCompleta;
  readonly visao: VisaoNaEmpresa;
}

const chaveDe = ({ ator, id }: Pedido<unknown>): ChaveDaRecorrencia => ({
  organizacaoId: ator.organizacaoId,
  id,
});

/**
 * O valor da recorrência (S8.3b, D118 f). Mudar inclui uma linha com vigência; corrigir troca a que nenhum
 * título usou ainda. Os títulos já gerados nunca mudam. O valor é campo sensível: quem muda fica registrado
 * (RN-08), e o bloqueio e a confirmação de duplicidade saem.
 */
export class ValoresDaRecorrenciaService {
  constructor(private readonly deps: DependenciasDosValores) {}

  async alterar(pedido: PedidoDeValor): Promise<ValorAlteradoDto> {
    const { ator, entrada } = pedido;
    const chave = chaveDe(pedido);
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const antes = await this.deps.escrita.travar(tx, chave, entrada.versao);
      const { valor, vigenteDesde } = entrada;
      exigirVigenciaLivre(vigenteDesde, antes);
      const novo = { id: this.deps.novoId(), recorrenciaId: chave.id, valor, vigenteDesde };
      const criadoPor = ator.noBanco().usuarioId;
      const { depois, visao } = await this.mudar({
        tx,
        pedido,
        antes,
        acao: 'recorrencia.alterar_valor',
        novo,
        valorAntes: valorVigente(antes.valores, vigenteDesde),
        gravar: async () =>
          this.deps.valores.inserir(tx, { ...novo, organizacaoId: chave.organizacaoId, criadoPor }),
      });
      const gerados = await this.deps.geracoes.naoCancelados(tx, {
        chave,
        desde: vigenteDesde,
        antesDe: vigenciaSeguinte(vigenteDesde, antes.valores),
        quantos: MAXIMO_DE_GERADOS + 1,
      });
      const titulos = { gerados, limite: MAXIMO_DE_GERADOS };
      return this.deps.mapper.valorAlteradoParaDto(depois, titulos, visao);
    });
  }

  /** O mesmo valor devolve a recorrência sem gravar. */
  async corrigir(pedido: PedidoDeCorrecao): Promise<RecorrenciaDto> {
    const { ator, entrada, valorId } = pedido;
    const chave = chaveDe(pedido);
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const antes = await this.deps.escrita.travar(tx, chave, entrada.versao);
      const gravado = antes.valores.find(({ id }) => id === valorId);
      if (gravado === undefined) throw new ErroNaoEncontrado('Valor da recorrência');
      const { valor } = entrada;
      if (gravado.valor.igual(valor)) {
        return this.deps.mapper.paraDto(antes, await this.deps.visao.de(tx, ator));
      }
      if (await this.deps.geracoes.existeDesde(tx, chave, gravado.vigenteDesde)) {
        throw new ErroRegra('recorrencia_valor_ja_usado');
      }
      const { depois, visao } = await this.mudar({
        tx,
        pedido,
        antes,
        acao: 'recorrencia.corrigir_valor',
        novo: { ...gravado, valor },
        valorAntes: gravado.valor,
        gravar: async () => {
          exigirGravada(await this.deps.valores.corrigir(tx, { chave, valorId, valor }));
        },
      });
      return this.deps.mapper.paraDto(depois, visao);
    });
  }

  /** Confere o valor → justificativa → recorrência com o editor → valor → auditoria → pedido de geração. */
  private async mudar(mudanca: Mudanca): Promise<Mudada> {
    const { tx, pedido, antes, acao, novo, valorAntes } = mudanca;
    conferirValor(novo.valor, { ...antes, proximaData: proximaDataMarcada(antes) });
    const diminuiu = valorDiminuiu(antes.tipo, valorAntes, novo.valor);
    const justificativa = justificativaDaMudanca(
      diminuiu ? ['valor_reduzido'] : [],
      pedido.entrada.justificativa,
    );
    const gravacao = { logger: this.deps.logger, recorrenciaId: antes.id };
    await gravandoSemCorrida(gravacao, async () => this.gravar(mudanca));
    const depois = await this.deps.escrita.reler(tx, chaveDe(pedido));
    await this.deps.escrita.auditar(tx, {
      ator: pedido.ator,
      origem: pedido.origem,
      acao,
      id: antes.id,
      ...retratoDoValor({ antes, depois, novo, valorAntes, justificativa }),
    });
    const visao = await this.deps.visao.de(tx, pedido.ator);
    await this.deps.geracao.pedir(tx, depois, visao);
    return { depois, visao };
  }

  /** O editor antes do valor: o banco recusa o valor de quem não está registrado. */
  private async gravar({ tx, pedido, antes, gravar }: Mudanca): Promise<void> {
    const registrou = await this.deps.recorrencias.registrarMudancaDeValor(tx, {
      chave: chaveDe(pedido),
      versaoLida: antes.versao,
      editorSensivel: pedido.ator.noBanco().usuarioId,
    });
    exigirGravada(registrou);
    await gravar();
  }
}
