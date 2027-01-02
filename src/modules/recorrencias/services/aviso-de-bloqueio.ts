import type {
  MotivoDoBloqueio,
  PendenciaDoBloqueio,
} from '../../../domain/recorrencias/bloqueio-da-geracao.js';
import { MAXIMO_DE_DIAS_DE_ATRASO } from '../../../domain/recorrencias/geracao-do-titulo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import { nomeNoAviso } from '../../../shared/texto/nome-no-aviso.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { NotificacoesService } from '../../notificacoes/services/notificacoes.service.js';
import type { ChaveDaRecorrencia } from '../repositories/recorrencias.repository.js';

export const TIPO_DO_AVISO = 'recorrencia_bloqueada';

export interface DependenciasDoAvisoDeBloqueio {
  readonly vinculos: Pick<VinculosDaEmpresaService, 'naEmpresa'>;
  readonly notificacoes: Pick<NotificacoesService, 'notificar'>;
}

export interface DataBloqueada extends ChaveDaRecorrencia {
  readonly descricao: string;
  readonly data: DataDeNegocio;
  readonly motivo: MotivoDoBloqueio;
  /** A versão em que a confirmação de duplicidade da data caiu; nula se não havia. */
  readonly versaoSemConfirmacao: number | null;
}

const DO_CADASTRO =
  'Corrija o cadastro, e o título sai na próxima rodada diária; ou troque na recorrência, e ele sai em seguida.';

/** O que a pessoa precisa fazer, sem nome nem dado do cadastro. */
const CORPOS: Readonly<Record<PendenciaDoBloqueio, string>> = {
  duplicidade:
    'Já existe um título parecido. Confira: confirme que não é repetido ou pule a data. Até lá, nada é gerado.',
  atraso:
    `Há títulos atrasados há mais de ${String(MAXIMO_DE_DIAS_DE_ATRASO)} dias. Escolha na recorrência: gerar os ` +
    'atrasados ou seguir de hoje em diante. Até lá, nada é gerado.',
  pessoa: `A pessoa da recorrência não pode mais ser usada. ${DO_CADASTRO}`,
  categoria: `Uma categoria da recorrência não pode mais ser usada. ${DO_CADASTRO}`,
  centro_de_custo: `Um centro de custo da recorrência não pode mais ser usado. ${DO_CADASTRO}`,
  conta: `A conta prevista da recorrência não pode mais ser usada. ${DO_CADASTRO}`,
  modelo:
    'O valor, o rateio ou os encargos não formam um título. Corrija a recorrência, e o título sai em seguida.',
};

const CONFIRMACAO_CAIU =
  ' A confirmação de duplicidade desta data deixou de valer; se for preciso, ela será pedida de novo.';

const noAviso = (data: DataDeNegocio): string => data.paraTexto().split('-').reverse().join('/');

/**
 * O aviso no painel de que o título de uma data não saiu (D120 g), a quem pode gerenciar as recorrências da
 * empresa. Uma vez por data e motivo, mesmo que bloqueie de novo; sempre, se derrubou uma confirmação de
 * duplicidade. Leva a descrição e a data: nunca valor nem documento.
 */
export class AvisoDeBloqueio {
  constructor(private readonly deps: DependenciasDoAvisoDeBloqueio) {}

  async avisar(tx: Tx, bloqueada: DataBloqueada): Promise<void> {
    const { organizacaoId, id, descricao, data, motivo, versaoSemConfirmacao } = bloqueada;
    const usuarioIds = await this.quemGerencia(tx, organizacaoId);
    if (usuarioIds.length === 0) return;
    const dia = data.paraTexto();
    const { codigo, pendencia } = motivo;
    const chave = `${id}:${dia}:${codigo}`;
    const caiu = versaoSemConfirmacao !== null;
    await this.deps.notificacoes.notificar(
      tx,
      { organizacaoId, usuarioIds },
      {
        tipo: TIPO_DO_AVISO,
        titulo: `Recorrência ${nomeNoAviso(descricao)}: o título de ${noAviso(data)} não foi gerado`,
        corpo: caiu ? `${CORPOS[pendencia]}${CONFIRMACAO_CAIU}` : CORPOS[pendencia],
        dados: { recorrenciaId: id, data: dia, codigo },
        chave: caiu ? `${chave}:${String(versaoSemConfirmacao)}` : chave,
      },
    );
  }

  private async quemGerencia(tx: Tx, organizacaoId: string): Promise<string[]> {
    // Recorrências não dependem de módulo contratado (D117 a).
    const modulos = ModulosAtivos.semAssinatura();
    const pessoas = await this.deps.vinculos.naEmpresa(tx, { organizacaoId, modulos });
    return pessoas
      .filter((pessoa) => pessoa.pode('recorrencias.gerenciar'))
      .map(({ usuarioId }) => usuarioId);
  }
}
