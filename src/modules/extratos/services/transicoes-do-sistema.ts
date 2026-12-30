import type { LinhaClassificada } from '../../../domain/extratos/classificador-de-linhas.js';
import {
  type AcaoDaImportacao,
  type ContextoDaImportacao,
  maquinaDaImportacao,
} from '../../../domain/extratos/importacao.maquina.js';
import type { ErroDeLinha, ExtratoLido } from '../../../domain/extratos/leitor-de-extrato.js';
import { avisosGravados, contasGravadas } from '../../../domain/extratos/limites-da-gravacao.js';
import { MAXIMO_DE_ERROS } from '../../../domain/extratos/limites-da-leitura.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ExecutorSemAuditoria } from '../../../infra/transicoes/executor-sem-auditoria.js';
import type { CamposExtras } from '../../../infra/transicoes/tabelas-com-estado.js';
import type { ChaveDaImportacao } from '../repositories/importacoes.repository.js';
import type { FalhaDaLeitura } from './leitura-do-arquivo.js';

/** Nenhuma ação do sistema olha isto, fora o prazo em `expirar`, que o banco confere de novo. */
const CONTEXTO: ContextoDaImportacao = {
  prazoVencido: false,
  faltaConfirmarConta: false,
  contaInativa: false,
  contaSemExtrato: false,
  temLinhaConciliada: false,
  temLancamentoSolto: false,
  temOutraAberta: false,
};

/** Só estas chaves: o banco recusa outras, para o conteúdo do arquivo não entrar por aqui. */
const erroGravado = ({ linha, posicao, codigo, campo }: ErroDeLinha): ErroDeLinha => ({
  linha,
  posicao,
  codigo,
  ...(campo !== undefined && { campo }),
});

function contadoresDe(
  classificadas: readonly LinhaClassificada[],
  { ignoradas, pendentes }: ExtratoLido,
): CamposExtras {
  const quantas = (situacao: LinhaClassificada['situacao']): number =>
    classificadas.filter((linha) => linha.situacao === situacao).length;
  return {
    novas: quantas('nova'),
    ja_importadas: quantas('ja_importada'),
    possiveis_duplicadas: quantas('possivel_duplicada'),
    ignoradas: ignoradas.length,
    pendentes,
  };
}

/**
 * O que o sistema faz com a importação, sem auditoria própria: a pessoa já foi auditada ao criar. Quem chama
 * tem a conta travada.
 */
export class TransicoesDoSistema {
  constructor(private readonly executor: ExecutorSemAuditoria) {}

  /** `processando` → `pronta`, com o resultado da leitura; as linhas da prévia já foram gravadas. */
  async concluir(
    tx: Tx,
    alvo: ChaveDaImportacao,
    resultado: { readonly extrato: ExtratoLido; readonly classificadas: readonly LinhaClassificada[] },
  ): Promise<void> {
    const { extrato, classificadas } = resultado;
    const { conta, saldoInformado } = extrato;
    await this.executar(tx, alvo, {
      acao: 'concluir_leitura',
      campos: {
        ...contadoresDe(classificadas, extrato),
        conta_situacao: conta.situacao,
        contas_do_arquivo: JSON.stringify(contasGravadas(conta)),
        saldo_informado: saldoInformado?.valor.paraDecimal() ?? null,
        data_saldo_informado: saldoInformado?.data.paraTexto() ?? null,
        avisos: avisosGravados(extrato),
      },
    });
  }

  /** `processando` → `falhou`, com o código e onde está o erro, nunca o conteúdo. */
  async falhar(tx: Tx, alvo: ChaveDaImportacao, { codigo, erros }: FalhaDaLeitura): Promise<void> {
    const gravados = erros.slice(0, MAXIMO_DE_ERROS).map(erroGravado);
    await this.executar(tx, alvo, {
      acao: 'falhar',
      campos: { falha_codigo: codigo, falha_erros: JSON.stringify(gravados) },
    });
  }

  /** A aberta que passou do prazo cede o lugar. */
  async expirar(tx: Tx, alvo: ChaveDaImportacao): Promise<void> {
    await this.executar(tx, alvo, { acao: 'expirar', contexto: { ...CONTEXTO, prazoVencido: true } });
  }

  private async executar(
    tx: Tx,
    { id, organizacaoId }: ChaveDaImportacao,
    pedido: {
      readonly acao: AcaoDaImportacao;
      readonly campos?: CamposExtras;
      readonly contexto?: ContextoDaImportacao;
    },
  ): Promise<void> {
    await this.executor.executar(tx, {
      contexto: CONTEXTO,
      ...pedido,
      maquina: maquinaDaImportacao,
      alvo: { tabela: 'importacoes_extrato', id },
      ator: Ator.sistema(organizacaoId),
      origem: 'sistema',
    });
  }
}
