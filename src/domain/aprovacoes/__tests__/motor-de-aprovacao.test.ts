import { describe, expect, it } from 'vitest';
import type { PassoDaAprovacao } from '../motor-de-aprovacao.js';
import type { Aprovador } from '../nivel.js';
import { STATUS_DA_SOLICITACAO } from '../solicitacao-aprovacao.maquina.js';
import type { SolicitacaoEmDecisao } from '../solicitacao-em-decisao.js';
import { aprovou, motor, nivelDe, nivelDoPapel, pessoa, recusaDe, solicitacao } from './apoio.js';

const [ana, bia, caio, davi] = [pessoa('ana'), pessoa('bia'), pessoa('caio'), pessoa('davi')];
const ANA_E_BIA = ['ana', 'bia'];
const DOIS_NIVEIS_COM_AS_DUAS = [nivelDe(1, ANA_E_BIA), nivelDe(2, ANA_E_BIA)];
const IMPEDIDA = { editoresSensiveisIds: ['ana'], solicitantesIds: ['ana'] };
const NO_N2_POR_ANA = { nivelAtual: 2, decisoes: [aprovou('ana')] };

describe('MotorDeAprovacao: quem não pode decidir (RN-08, D60 d)', () => {
  it.each<[string, string, SolicitacaoEmDecisao, Aprovador]>([
    [
      'C27: o criador é o aprovador do nível',
      'aprovador_e_criador',
      solicitacao([nivelDe(1, ['ana'])], { criadorId: 'ana' }),
      ana,
    ],
    [
      'C27: o criador também não decide no 2º nível',
      'aprovador_e_criador',
      solicitacao([nivelDe(1, ['ana']), nivelDe(2, ['caio'])], NO_N2_POR_ANA),
      caio,
    ],
    [
      'C28: Bia fez edição sensível',
      'aprovador_e_editor',
      solicitacao([nivelDe(1, ANA_E_BIA)], { editoresSensiveisIds: ['bia'] }),
      bia,
    ],
    [
      'C28: Bia também não decide no 2º nível',
      'aprovador_e_editor',
      solicitacao(DOIS_NIVEIS_COM_AS_DUAS, { ...NO_N2_POR_ANA, editoresSensiveisIds: ['bia'] }),
      bia,
    ],
    [
      'D64 n: Bia editou e Davi editou depois: ela continua impedida',
      'aprovador_e_editor',
      solicitacao([nivelDe(1, ANA_E_BIA)], { editoresSensiveisIds: ['bia', 'davi'] }),
      bia,
    ],
    [
      'D64 n: e Davi, o último, também',
      'aprovador_e_editor',
      solicitacao([nivelDe(1, ['ana', 'davi'])], { editoresSensiveisIds: ['bia', 'davi'] }),
      davi,
    ],
    [
      'D73: Bia pediu o excesso',
      'aprovador_e_solicitante',
      solicitacao([nivelDe(1, ANA_E_BIA)], { solicitantesIds: ['bia'] }),
      bia,
    ],
    [
      'D74 d: Bia pediu e Davi refez o pedido: ela continua impedida',
      'aprovador_e_solicitante',
      solicitacao([nivelDe(1, ANA_E_BIA)], { solicitantesIds: ['bia', 'davi'] }),
      bia,
    ],
    [
      'D73: quem pediu também não decide no 2º nível',
      'aprovador_e_solicitante',
      solicitacao(DOIS_NIVEIS_COM_AS_DUAS, { ...NO_N2_POR_ANA, solicitantesIds: ['bia'] }),
      bia,
    ],
    [
      'C32: Ana aprovou o N1 e tenta o N2',
      'aprovador_ja_decidiu',
      solicitacao(DOIS_NIVEIS_COM_AS_DUAS, NO_N2_POR_ANA),
      ana,
    ],
    [
      'C37: Davi tem a permissão, mas não está no nível',
      'aprovador_fora_do_nivel',
      solicitacao([nivelDe(1, ['ana'])]),
      davi,
    ],
    [
      'C37: admin da empresa não fura a alçada',
      'aprovador_fora_do_nivel',
      solicitacao([nivelDoPapel(1)]),
      pessoa('davi', 'admin_empresa'),
    ],
    [
      'C38: Bia é do N2 e o título está no N1',
      'aprovador_fora_do_nivel',
      solicitacao([nivelDe(1, ['ana']), nivelDe(2, ['bia'])]),
      bia,
    ],
    [
      'C46: Ana repete a decisão no mesmo nível',
      'aprovador_ja_decidiu',
      solicitacao([nivelDe(1, ANA_E_BIA, 2)], { decisoes: [aprovou('ana')] }),
      ana,
    ],
  ])('%s → 403 %s ao aprovar e ao rejeitar', (...caso) => {
    const [, codigo, pedido, aprovador] = caso;
    expect(recusaDe(() => motor.aprovar(pedido, aprovador))).toEqual([403, codigo, {}]);
    expect(recusaDe(() => motor.rejeitar(pedido, aprovador))).toEqual([403, codigo, {}]);
    expect(motor.podeDecidir(pedido, aprovador)).toBe(false);
  });

  it('ordem das recusas: criador → editor → solicitante → fora do nível → já decidiu', () => {
    const base = solicitacao([nivelDe(1, ['bia']), nivelDe(2, ['bia'])], NO_N2_POR_ANA);
    const codigo = (dados: Partial<SolicitacaoEmDecisao>): string =>
      recusaDe(() => motor.aprovar({ ...base, ...dados }, ana))[1];
    expect(codigo({ ...IMPEDIDA, criadorId: 'ana' })).toBe('aprovador_e_criador');
    expect(codigo(IMPEDIDA)).toBe('aprovador_e_editor');
    expect(codigo({ solicitantesIds: ['ana'] })).toBe('aprovador_e_solicitante');
    expect(codigo({})).toBe('aprovador_fora_do_nivel');
    expect(codigo({ niveis: solicitacao(DOIS_NIVEIS_COM_AS_DUAS).niveis })).toBe('aprovador_ja_decidiu');
  });

  it('C28: Ana, que não editou, aprova normalmente', () => {
    const pedido = solicitacao([nivelDe(1, ANA_E_BIA)], { editoresSensiveisIds: ['bia'] });
    expect(motor.aprovar(pedido, ana).acao).toBe('aprovar');
  });

  it('D73: Ana, que não pediu o excesso, aprova normalmente', () => {
    const pedido = solicitacao([nivelDe(1, ANA_E_BIA)], { solicitantesIds: ['bia'] });
    expect(motor.aprovar(pedido, ana).acao).toBe('aprovar');
  });

  it('D60 c: a solicitação nova não herda decisões; quem aprovou a antiga aprova de novo', () => {
    const antiga = solicitacao(DOIS_NIVEIS_COM_AS_DUAS, NO_N2_POR_ANA);
    const nova = { ...antiga, nivelAtual: 1, decisoes: [], editoresSensiveisIds: ['bia'] };
    expect(motor.podeDecidir(antiga, ana)).toBe(false);
    expect(motor.aprovar(nova, ana)).toMatchObject({ acao: 'avancar_nivel', nivelDecidido: 1 });
    expect(motor.podeDecidir(nova, bia)).toBe(false);
  });
});

describe('MotorDeAprovacao: avanço de nível (RN-08, RN-09)', () => {
  it.each<[string, SolicitacaoEmDecisao, Aprovador, PassoDaAprovacao]>([
    [
      'C31: Ana aprova o N1',
      solicitacao(DOIS_NIVEIS_COM_AS_DUAS),
      ana,
      { acao: 'avancar_nivel', nivelDecidido: 1, nivelAtual: 2 },
    ],
    [
      'C31: Bia, que não aprovou o N1, conclui o N2',
      solicitacao(DOIS_NIVEIS_COM_AS_DUAS, NO_N2_POR_ANA),
      bia,
      { acao: 'aprovar', nivelDecidido: 2, nivelAtual: 2 },
    ],
    [
      'C34: Ana aprova o N1 mesmo sendo a única do N2',
      solicitacao([nivelDe(1, ANA_E_BIA), nivelDe(2, ['ana'])]),
      ana,
      { acao: 'avancar_nivel', nivelDecidido: 1, nivelAtual: 2 },
    ],
    [
      'C41: mínimo 2, primeira aprovação',
      solicitacao([nivelDe(1, ANA_E_BIA, 2)]),
      ana,
      { acao: 'registrar_aprovacao', nivelDecidido: 1, nivelAtual: 1 },
    ],
    [
      'C42: mínimo 2, segunda pessoa, com N2',
      solicitacao([nivelDe(1, ANA_E_BIA, 2), nivelDe(2, ['davi'])], { decisoes: [aprovou('ana')] }),
      bia,
      { acao: 'avancar_nivel', nivelDecidido: 1, nivelAtual: 2 },
    ],
    [
      'C41: no N2 com mínimo 2, a aprovação do N1 não conta',
      solicitacao([nivelDe(1, ['ana']), nivelDe(2, ['bia', 'davi'], 2)], NO_N2_POR_ANA),
      bia,
      { acao: 'registrar_aprovacao', nivelDecidido: 2, nivelAtual: 2 },
    ],
    [
      'C43: último nível completo',
      solicitacao([nivelDe(1, ANA_E_BIA, 2)], { decisoes: [aprovou('ana')] }),
      bia,
      { acao: 'aprovar', nivelDecidido: 1, nivelAtual: 1 },
    ],
    [
      'uma rejeição gravada não conta para o mínimo',
      solicitacao([nivelDe(1, ANA_E_BIA, 2)], {
        decisoes: [{ nivel: 1, usuarioId: 'ana', decisao: 'rejeitar' }],
      }),
      bia,
      { acao: 'registrar_aprovacao', nivelDecidido: 1, nivelAtual: 1 },
    ],
    [
      'nível por papel',
      solicitacao([nivelDoPapel(1)]),
      davi,
      { acao: 'aprovar', nivelDecidido: 1, nivelAtual: 1 },
    ],
  ])('%s', (...caso) => {
    const [, pedido, aprovador, passo] = caso;
    expect(motor.podeDecidir(pedido, aprovador)).toBe(true);
    expect(motor.aprovar(pedido, aprovador)).toEqual(passo);
  });

  it('C44: uma aprovou e a outra rejeita: a rejeição vale sozinha, no nível atual', () => {
    const pedido = solicitacao([nivelDe(1, ANA_E_BIA, 2)], { decisoes: [aprovou('ana')] });
    expect(motor.podeDecidir(pedido, bia)).toBe(true);
    expect(motor.rejeitar(pedido, bia)).toEqual({ nivelDecidido: 1 });
  });

  it('C47: Ana e Bia leem o N1 ao mesmo tempo: as duas decisões são do N1, nunca do N2', () => {
    const lida = solicitacao(DOIS_NIVEIS_COM_AS_DUAS);
    const passo = { acao: 'avancar_nivel', nivelDecidido: 1, nivelAtual: 2 };
    expect([motor.aprovar(lida, ana), motor.aprovar(lida, bia)]).toEqual([passo, passo]);
  });
});

describe('MotorDeAprovacao: solicitação encerrada', () => {
  const encerrados = STATUS_DA_SOLICITACAO.filter((status) => status !== 'pendente');

  it.each(encerrados)('C48: %s → 409 transicao_invalida, antes até de conferir o criador', (status) => {
    const pedido = solicitacao([nivelDe(1, ['ana'])], { status, criadorId: 'ana' });
    const recusa = (acao: string): unknown[] => [
      409,
      'transicao_invalida',
      { maquina: 'aprovacao', acao, de: status },
    ];
    expect(recusaDe(() => motor.aprovar(pedido, ana))).toEqual(recusa('aprovar'));
    expect(recusaDe(() => motor.rejeitar(pedido, ana))).toEqual(recusa('rejeitar'));
    expect(motor.podeDecidir({ ...pedido, criadorId: 'caio' }, ana)).toBe(false);
  });

  it('nível atual fora do retrato é dado corrompido: Error (500)', () => {
    const pedido = solicitacao([nivelDe(1, ['ana'])], { nivelAtual: 2 });
    expect(() => motor.aprovar(pedido, ana)).toThrow('nível atual inexistente');
  });

  it.each([
    ['sem nenhuma aprovação', 1, []],
    ['com o mínimo pela metade', 2, [aprovou('ana')]],
  ])('RN-08: no N2 com o N1 %s: Error (500), nunca aprova', (_caso, minimo, decisoes) => {
    const pedido = solicitacao([nivelDe(1, ['ana', 'davi'], minimo), nivelDe(2, ['bia'])], {
      nivelAtual: 2,
      decisoes,
    });
    expect(() => motor.aprovar(pedido, bia)).toThrow('nível anterior não cumprido');
    expect(() => motor.rejeitar(pedido, bia)).toThrow('nível anterior não cumprido');
  });
});

describe('podeDecidir concorda com aprovar e rejeitar', () => {
  const recusou = (acao: () => unknown): boolean => {
    try {
      acao();
      return false;
    } catch {
      return true;
    }
  };
  const pessoas = [ana, bia, caio, davi];
  const editores = [[], ['ana'], ['bia'], ['ana', 'bia']];
  const andamentos: Partial<SolicitacaoEmDecisao>[] = [{}, { decisoes: [aprovou('ana')] }, NO_N2_POR_ANA];
  const comEditor = editores.flatMap((editoresSensiveisIds) =>
    andamentos.map((andamento) => ({ ...andamento, editoresSensiveisIds })),
  );
  const combinacoes = STATUS_DA_SOLICITACAO.flatMap((status) =>
    comEditor.map((dados) => solicitacao([nivelDe(1, ANA_E_BIA), nivelDoPapel(2)], { ...dados, status })),
  );

  it.each(pessoas.map((aprovador) => [aprovador.usuarioId, aprovador] as const))(
    '%s em 72 situações',
    (_nome, aprovador) => {
      expect(combinacoes).toHaveLength(72);
      for (const pedido of combinacoes) {
        const pode = motor.podeDecidir(pedido, aprovador);
        expect(recusou(() => motor.aprovar(pedido, aprovador))).toBe(!pode);
        expect(recusou(() => motor.rejeitar(pedido, aprovador))).toBe(!pode);
      }
    },
  );
});
