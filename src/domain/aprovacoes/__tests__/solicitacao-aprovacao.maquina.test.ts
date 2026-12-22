import { describe, expect, it } from 'vitest';
import type { AtorDaTransicao, Origem } from '../../estados/tipos.js';
import {
  ACOES_DA_SOLICITACAO,
  maquinaDaSolicitacaoDeAprovacao as maquina,
  STATUS_DA_SOLICITACAO,
  type AcaoDaSolicitacao,
  type StatusDaSolicitacao,
} from '../solicitacao-aprovacao.maquina.js';
import { recusaDe } from './apoio.js';

const ORIGENS: readonly Origem[] = ['painel', 'sistema', 'integracao'];
const APROVADOR: AtorDaTransicao = {
  usuarioId: 'ana',
  pode: (permissao) => permissao === 'titulos.aprovar',
};
const SEM_PERMISSAO: AtorDaTransicao = { usuarioId: 'ana', pode: (outra) => outra !== 'titulos.aprovar' };

const ESPERADO: Readonly<Record<AcaoDaSolicitacao, { para: StatusDaSolicitacao; origem: Origem }>> = {
  registrar_aprovacao: { para: 'pendente', origem: 'painel' },
  avancar_nivel: { para: 'pendente', origem: 'painel' },
  aprovar: { para: 'aprovada', origem: 'painel' },
  rejeitar: { para: 'rejeitada', origem: 'painel' },
  cancelar: { para: 'cancelada', origem: 'sistema' },
  substituir: { para: 'substituida', origem: 'sistema' },
  dispensar: { para: 'dispensada', origem: 'sistema' },
};

type Caso = [AcaoDaSolicitacao, StatusDaSolicitacao, Origem];
const MATRIZ: readonly Caso[] = ACOES_DA_SOLICITACAO.flatMap((acao) =>
  STATUS_DA_SOLICITACAO.flatMap((estado) => ORIGENS.map((origem): Caso => [acao, estado, origem])),
);
const DA_PENDENTE = MATRIZ.filter(([, estado]) => estado === 'pendente');
const PERMITIDOS = DA_PENDENTE.filter(([acao, , origem]) => ESPERADO[acao].origem === origem);
const executar = ([acao, estado, origem]: Caso, ator = APROVADOR): StatusDaSolicitacao =>
  maquina.destino({ acao, estado, origem, ator, contexto: null });

describe('Máquina da solicitação de aprovação: matriz completa (ação × estado × origem)', () => {
  it('são 126 casos: 7 permitidos, 14 com origem errada e 105 a partir de estado final', () => {
    expect([MATRIZ.length, PERMITIDOS.length, DA_PENDENTE.length]).toEqual([126, 7, 21]);
  });

  it.each(PERMITIDOS)('permitida: %s a partir de %s pela origem %s', (...caso) => {
    expect(executar(caso)).toBe(ESPERADO[caso[0]].para);
  });

  it.each(DA_PENDENTE.filter(([acao, , origem]) => ESPERADO[acao].origem !== origem))(
    'RN-11: %s a partir de %s pela origem %s → 403 origem_nao_permitida',
    (...caso) => {
      expect(recusaDe(() => executar(caso))).toEqual([403, 'origem_nao_permitida', { origem: caso[2] }]);
    },
  );

  it.each(MATRIZ.filter(([, estado]) => estado !== 'pendente'))(
    'C48: %s a partir de %s pela origem %s → 409 transicao_invalida',
    (...caso) => {
      const [acao, de] = caso;
      const detalhes = { maquina: 'aprovacao', acao, de };
      expect(recusaDe(() => executar(caso))).toEqual([409, 'transicao_invalida', detalhes]);
    },
  );

  it.each(PERMITIDOS.filter(([, , origem]) => origem === 'painel'))(
    '%s a partir de %s pelo %s sem titulos.aprovar → 403 sem_permissao',
    (...caso) => {
      const recusa = recusaDe(() => executar(caso, SEM_PERMISSAO));
      expect(recusa).toEqual([403, 'sem_permissao', { permissao: 'titulos.aprovar' }]);
    },
  );

  it('C45 (RN-12): só rejeitar exige justificativa', () => {
    expect(ACOES_DA_SOLICITACAO.filter((acao) => maquina.exigeJustificativa(acao))).toEqual(['rejeitar']);
  });

  it('só pendente não é final; o nome é o prefixo da auditoria', () => {
    expect(STATUS_DA_SOLICITACAO.filter((estado) => !maquina.ehFinal(estado))).toEqual(['pendente']);
    expect(maquina.nome).toBe('aprovacao');
  });
});
