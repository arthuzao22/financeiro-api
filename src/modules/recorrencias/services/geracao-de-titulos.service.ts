import {
  ATRASO_A_CONFERIR,
  bloqueioDaRecusa,
  type MotivoDoBloqueio,
} from '../../../domain/recorrencias/bloqueio-da-geracao.js';
import {
  atrasoSemLiberacao,
  dataAGerar,
  proximaDataAposGerar,
  tituloDaData,
} from '../../../domain/recorrencias/geracao-do-titulo.js';
import { maquinaDaRecorrencia } from '../../../domain/recorrencias/recorrencia.maquina.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { TitulosService } from '../../titulos/services/titulos.service.js';
import type { RecorrenciaGeracoesRepository } from '../repositories/recorrencia-geracoes.repository.js';
import type {
  AutoriaDaRecorrencia,
  ChaveDaRecorrencia,
  RecorrenciasRepository,
} from '../repositories/recorrencias.repository.js';
import type { AvisoDeBloqueio } from './aviso-de-bloqueio.js';
import { exigirGravada } from './conflitos-da-recorrencia.js';
import { EmpresaInativaNaGeracao } from './empresa-inativa-na-geracao.js';
import type { EscritaEmRecorrenciaService } from './escrita-em-recorrencia.service.js';
import type { RecorrenciaCompleta } from './leitura-de-recorrencias.js';
import { type AntesEDepois, retratoDaGeracao, retratoDoBloqueio } from './retratos-da-recorrencia.js';
import { SEM_BLOQUEIO } from './sem-bloqueio.js';
import type { VisaoDeRecorrencias } from './visao-de-recorrencias.js';

/** Datas de uma recorrência por execução: o resto de um atraso muito longo fica para a próxima. */
export const MAXIMO_DE_DATAS_POR_VEZ = 100;

export interface DependenciasDaGeracao {
  readonly banco: Pick<Banco, 'comSistema'>;
  readonly recorrencias: Pick<RecorrenciasRepository, 'travar' | 'autoria' | 'avancarAposGerar' | 'bloquear'>;
  readonly geracoes: Pick<RecorrenciaGeracoesRepository, 'inserir'>;
  readonly escrita: Pick<EscritaEmRecorrenciaService, 'reler' | 'auditar'>;
  readonly visao: VisaoDeRecorrencias;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'empresaAtiva' | 'empresaAtivaSemTrava'>;
  readonly titulos: Pick<TitulosService, 'criarDaRecorrencia'>;
  readonly executor: Pick<ExecutorDeTransicao, 'executar'>;
  readonly aviso: Pick<AvisoDeBloqueio, 'avisar'>;
  readonly novoId: () => string;
}

/** A recorrência travada, com a data a gerar. */
interface EmCurso {
  readonly tx: Tx;
  readonly chave: ChaveDaRecorrencia;
  readonly antes: RecorrenciaCompleta;
  readonly data: DataDeNegocio;
  /** Venceu há tempo demais para sair sem a pessoa (D121 a). */
  readonly esperaAPessoa: boolean;
  /** A que vem depois desta; nula se é a última. */
  readonly seguinte: DataDeNegocio | null;
  readonly autoria: AutoriaDaRecorrencia;
}

/**
 * Gera os títulos no prazo de uma recorrência (S8.4, D120), uma transação do sistema por data: trava a
 * recorrência → relê tudo → prazo e empresa ativa → atraso longo, que bloqueia (D121) → título com as
 * conferências do manual → geração → contador e próxima data, ou o encerramento → auditoria. A trava da empresa
 * vem depois da do módulo (a da alçada), a ordem de quem tira o módulo; antes dela, o status é só lido. Repetir,
 * ou rodar ao mesmo tempo que outra execução, não duplica: a segunda espera a trava e já lê a data seguinte. A
 * recusa do título grava o bloqueio na mesma transação. Em `comSistema` o RLS não separa as empresas: toda
 * consulta daqui leva a empresa da chave.
 */
export class GeracaoDeTitulosService {
  constructor(private readonly deps: DependenciasDaGeracao) {}

  async gerar(chave: ChaveDaRecorrencia): Promise<void> {
    for (let vez = 0; vez < MAXIMO_DE_DATAS_POR_VEZ; vez += 1) {
      if (!(await this.gerarUma(chave))) return;
    }
  }

  private async gerarUma(chave: ChaveDaRecorrencia): Promise<boolean> {
    try {
      return await this.deps.banco.comSistema(async (tx) => this.gerarProxima(tx, chave));
    } catch (erro) {
      if (erro instanceof EmpresaInativaNaGeracao) return false;
      throw erro;
    }
  }

  /** `false` = nada mais a gerar agora. */
  private async gerarProxima(tx: Tx, chave: ChaveDaRecorrencia): Promise<boolean> {
    const emCurso = await this.preparar(tx, chave);
    if (emCurso === null) return false;
    if (emCurso.esperaAPessoa) {
      await this.bloquear(emCurso, ATRASO_A_CONFERIR);
      return false;
    }
    const tituloId = await this.criarTitulo(emCurso);
    if (tituloId === null) return false;
    // Suspensa desde a leitura de `preparar`: o título já gravado sai com a transação.
    if (!(await this.deps.vinculos.empresaAtiva(tx, chave.organizacaoId))) {
      throw new EmpresaInativaNaGeracao();
    }
    await this.registrar(emCurso, tituloId);
    return true;
  }

  /** A trava vem antes de ler o que se usa; `null` se não há o que gerar agora. */
  private async preparar(tx: Tx, chave: ChaveDaRecorrencia): Promise<EmCurso | null> {
    const { recorrencias, escrita, visao, vinculos } = this.deps;
    if ((await recorrencias.travar(tx, chave)) === null) return null;
    const antes = await escrita.reler(tx, chave);
    const { hoje } = await visao.de(tx, Ator.sistema(chave.organizacaoId));
    const data = dataAGerar(antes, hoje);
    if (data === null || !(await vinculos.empresaAtivaSemTrava(tx, chave.organizacaoId))) return null;
    const autoria = await recorrencias.autoria(tx, chave);
    if (autoria === null) throw new Error('Recorrência travada não encontrada na mesma transação.');
    const esperaAPessoa = atrasoSemLiberacao(antes, data, hoje);
    return { tx, chave, antes, data, esperaAPessoa, seguinte: proximaDataAposGerar(antes, data), autoria };
  }

  /** A recusa das conferências, que vem antes de qualquer gravação do título, bloqueia: devolve `null`. */
  private async criarTitulo(emCurso: EmCurso): Promise<string | null> {
    const { tx, chave, antes, data, autoria } = emCurso;
    try {
      return await this.deps.titulos.criarDaRecorrencia(tx, {
        ...autoria,
        organizacaoId: chave.organizacaoId,
        recorrencia: { id: chave.id, data },
        titulo: tituloDaData(antes, data),
      });
    } catch (erro) {
      const motivo = bloqueioDaRecusa(erro);
      if (motivo === null) throw erro;
      await this.bloquear(emCurso, motivo);
      return null;
    }
  }

  /** A geração antes de avançar: o banco confere que era a próxima data. */
  private async registrar(emCurso: EmCurso, tituloId: string): Promise<void> {
    const { tx, chave, antes, data, seguinte } = emCurso;
    await this.deps.geracoes.inserir(tx, { id: this.deps.novoId(), chave, data, tituloId });
    const geradas = antes.ocorrenciasGeradas + 1;
    if (seguinte === null) {
      await this.encerrar(emCurso, geradas);
    } else {
      const avanco = { chave, versaoLida: antes.versao, proximaData: seguinte, geradas };
      exigirGravada(await this.deps.recorrencias.avancarAposGerar(tx, avanco));
    }
    const depois = await this.deps.escrita.reler(tx, chave);
    const retrato = retratoDaGeracao({ antes, depois, data, tituloId });
    await this.auditar(emCurso, 'recorrencia.gerar', retrato);
  }

  /** Era a última: contador, próxima data e status no mesmo UPDATE, que o banco confere juntos. */
  private async encerrar({ tx, chave, antes }: EmCurso, geradas: number): Promise<void> {
    await this.deps.executor.executar(tx, {
      maquina: maquinaDaRecorrencia,
      acao: 'encerrar',
      contexto: { temProximaData: false },
      alvo: { tabela: 'recorrencias', id: chave.id },
      versao: antes.versao,
      ator: Ator.sistema(chave.organizacaoId),
      origem: 'sistema',
      campos: { ...SEM_BLOQUEIO, proxima_data: null, ocorrencias_geradas: geradas },
    });
  }

  /**
   * O mesmo bloqueio, de uma tentativa anterior, fica como está: sem versão, auditoria nem aviso novos. A
   * confirmação de duplicidade cai com o bloqueio: até ele sair, pode aparecer um título que a pessoa não viu.
   */
  private async bloquear(emCurso: EmCurso, motivo: MotivoDoBloqueio): Promise<void> {
    const { tx, chave, antes, data, autoria } = emCurso;
    const { codigo, recusa } = motivo;
    if (antes.bloqueio?.codigo === codigo) return;
    const bloqueio = { chave, versaoLida: antes.versao, codigo };
    exigirGravada(await this.deps.recorrencias.bloquear(tx, bloqueio));
    const depois = await this.deps.escrita.reler(tx, chave);
    await this.auditar(emCurso, 'recorrencia.bloquear', retratoDoBloqueio({ antes, depois, data, recusa }));
    const versaoSemConfirmacao = autoria.confirmacao === null ? null : depois.versao;
    const { descricao } = antes;
    await this.deps.aviso.avisar(tx, { ...chave, descricao, data, motivo, versaoSemConfirmacao });
  }

  private async auditar({ tx, chave }: EmCurso, acao: string, retrato: AntesEDepois): Promise<void> {
    const ator = Ator.sistema(chave.organizacaoId);
    await this.deps.escrita.auditar(tx, { ator, origem: null, acao, id: chave.id, ...retrato });
  }
}
