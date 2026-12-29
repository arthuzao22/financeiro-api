import type { Tx } from '../../../infra/db/banco.js';
import type { ImportacaoConfirmadaDto, ResultadoDaConfirmacaoDto } from '../mappers/importacao.mapper.js';
import type { ExtratoLinhasRepository } from '../repositories/extrato-linhas.repository.js';
import type { ImportacaoLinhasRepository } from '../repositories/importacao-linhas.repository.js';
import type { EntradaConfirmarImportacao } from '../validators/confirmar-importacao.validator.js';
import type { AcaoPedida, AcoesDaPessoa, ImportacaoTravada, PedidoNaImportacao } from './acoes-da-pessoa.js';
import { contextoDaImportacao } from './contexto-da-importacao.js';
import { conferirConfirmacao } from './regras-da-confirmacao.js';

export interface DependenciasDaConfirmacao {
  readonly acoes: AcoesDaPessoa;
  readonly linhas: Pick<ImportacaoLinhasRepository, 'conferirEscolha'>;
  readonly extrato: Pick<ExtratoLinhasRepository, 'levar'>;
}

type Pedido = PedidoNaImportacao<EntradaConfirmarImportacao>;

const divergente = ({ importacao }: ImportacaoTravada): boolean => importacao.contaSituacao === 'diverge';

function acaoDe(pedido: Pedido, travada: ImportacaoTravada): AcaoPedida {
  const faltaConfirmarConta = divergente(travada) && pedido.entrada.aceitarContaDivergente !== true;
  return { acao: 'confirmar', contexto: { ...contextoDaImportacao(travada), faltaConfirmarConta } };
}

/**
 * Da prévia ao extrato (S7.4, RN-07c, D98): todas as novas e as possíveis duplicadas aceitas. Não mexe em
 * saldo, livro, DRE nem fluxo. Se a conta mudou de um jeito que muda a prévia, nada é gravado.
 */
export class ConfirmacaoDaImportacaoService {
  constructor(private readonly deps: DependenciasDaConfirmacao) {}

  async confirmar(pedido: Pedido): Promise<ImportacaoConfirmadaDto> {
    return this.deps.acoes.comTrava(pedido, async (tx, travada) => {
      const pedida = acaoDe(pedido, travada);
      this.deps.acoes.conferir(pedido, travada, pedida);
      const justificativa = await this.conferirEscolha(tx, pedido, travada);
      await this.deps.acoes.mudar(tx, pedido, {
        ...pedida,
        campos: {
          confirmada_por: pedido.ator.usuarioId,
          conta_divergente_aceita: divergente(travada),
          justificativa_duplicadas: justificativa,
        },
      });
      const resultado = await this.levar(tx, pedido, travada);
      return { ...(await this.deps.acoes.dto(tx, travada, pedido.ator)), resultado };
    });
  }

  private async conferirEscolha(
    tx: Tx,
    { entrada }: Pedido,
    { chave, importacao, conta }: ImportacaoTravada,
  ): Promise<string | null> {
    const escolha = await this.deps.linhas.conferirEscolha(tx, {
      importacao: chave,
      corte: conta.abertura.corte,
      aceitas: entrada.duplicadasAceitas ?? [],
    });
    return conferirConfirmacao({ importacao, conta, escolha, entrada });
  }

  /** Quantidade diferente da prevista é defeito, não regra: desfaz tudo (500). */
  private async levar(
    tx: Tx,
    { entrada }: Pedido,
    { chave, importacao }: ImportacaoTravada,
  ): Promise<ResultadoDaConfirmacaoDto> {
    const { duplicadasAceitas: aceitas = [] } = entrada;
    const { novas, possiveisDuplicadas } = importacao.contadores;
    const { contaId } = importacao;
    const gravadas = await this.deps.extrato.levar(tx, { importacao: chave, contaId, aceitas });
    if (gravadas !== novas + aceitas.length) {
      throw new Error('extratos: o extrato não recebeu a quantidade de linhas que a prévia prometeu');
    }
    const duplicadasAceitas = aceitas.length;
    return { novas, duplicadasAceitas, duplicadasRecusadas: possiveisDuplicadas - duplicadasAceitas };
  }
}
