import { describe, expect, it } from 'vitest';
import { ErroPermissao, ErroRegra, ErroTransicao, ErroValidacao } from '../../../shared/errors/index.js';
import type { AtorDaTransicao, Origem } from '../../estados/tipos.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import {
  ACOES_DO_TITULO,
  maquinaDoTitulo,
  STATUS_DO_TITULO,
  type AcaoDoTitulo,
  type StatusDoTitulo,
} from '../titulo.maquina.js';
import {
  ACOES_DA_PARCELA,
  maquinaDaParcela,
  STATUS_DA_PARCELA,
  type AcaoDaParcela,
  type StatusDaParcela,
} from '../parcela.maquina.js';
import { semBaixasGuard } from '../sem-baixas.guard.js';
import { estaVencida, situacaoApos } from '../situacao-da-parcela.js';
import { centavos, data } from './apoio.js';

const SISTEMA: AtorDaTransicao = { usuarioId: null, pode: () => false };
const atorCom = (...permissoes: Permissao[]): AtorDaTransicao => ({
  usuarioId: 'u1',
  pode: (permissao) => permissoes.includes(permissao),
});
const TODAS = atorCom('titulos.editar', 'titulos.cancelar');

/** D50 (e): de onde sai cada ação do título, para onde vai e por qual origem. */
const TITULO: Readonly<Record<AcaoDoTitulo, { de: StatusDoTitulo[]; para: StatusDoTitulo; origem: Origem }>> =
  {
    aprovar: { de: ['aguardando_aprovacao'], para: 'aberto', origem: 'sistema' },
    rejeitar: { de: ['aguardando_aprovacao'], para: 'rejeitado', origem: 'sistema' },
    reenviar: { de: ['rejeitado'], para: 'aguardando_aprovacao', origem: 'painel' },
    voltar_para_aprovacao: { de: ['aberto'], para: 'aguardando_aprovacao', origem: 'sistema' },
    dispensar_aprovacao: { de: ['aguardando_aprovacao', 'rejeitado'], para: 'aberto', origem: 'sistema' },
    liquidar: { de: ['aberto'], para: 'liquidado', origem: 'sistema' },
    reabrir: { de: ['liquidado'], para: 'aberto', origem: 'sistema' },
    cancelar: { de: ['aberto', 'aguardando_aprovacao', 'rejeitado'], para: 'cancelado', origem: 'painel' },
  };

/** D50 (e): parcela, todas as ações do sistema. */
const PARCELA: Readonly<Record<AcaoDaParcela, { de: StatusDaParcela[]; para: StatusDaParcela }>> = {
  baixar_parcial: { de: ['aberta', 'parcial'], para: 'parcial' },
  liquidar: { de: ['aberta', 'parcial'], para: 'liquidada' },
  estornar_para_parcial: { de: ['liquidada', 'parcial'], para: 'parcial' },
  estornar_para_aberta: { de: ['parcial', 'liquidada'], para: 'aberta' },
  cancelar: { de: ['aberta'], para: 'cancelada' },
};

const pares = <E, A>(estados: readonly E[], acoes: readonly A[]): [A, E][] =>
  acoes.flatMap((acao) => estados.map((estado): [A, E] => [acao, estado]));

const paresDoTitulo = pares(STATUS_DO_TITULO, ACOES_DO_TITULO);
const paresDaParcela = pares(STATUS_DA_PARCELA, ACOES_DA_PARCELA);

describe('Máquina do título: matriz completa (D50 e, docs/02 §8)', () => {
  it.each(paresDoTitulo.filter(([acao, estado]) => TITULO[acao].de.includes(estado)))(
    'permitida: %s a partir de %s',
    (acao, estado) => {
      const para = maquinaDoTitulo.destino({
        acao,
        estado,
        contexto: { temBaixas: false },
        ator: TODAS,
        origem: TITULO[acao].origem,
      });
      expect(para).toBe(TITULO[acao].para);
    },
  );

  it.each(paresDoTitulo.filter(([acao, estado]) => !TITULO[acao].de.includes(estado)))(
    'proibida: %s a partir de %s → transicao_invalida',
    (acao, estado) => {
      const pedido = {
        acao,
        estado,
        contexto: { temBaixas: false },
        ator: TODAS,
        origem: TITULO[acao].origem,
      };
      expect(() => maquinaDoTitulo.destino(pedido)).toThrow(ErroTransicao);
    },
  );

  it('são 11 transições permitidas e 29 proibidas (5 estados × 8 ações)', () => {
    expect(paresDoTitulo.filter(([acao, estado]) => TITULO[acao].de.includes(estado))).toHaveLength(11);
    expect(paresDoTitulo).toHaveLength(40);
  });

  it.each(ACOES_DO_TITULO.filter((acao) => TITULO[acao].origem === 'sistema'))(
    '%s vindo do painel → origem_nao_permitida (403)',
    (acao) => {
      const pedido = {
        acao,
        estado: TITULO[acao].de[0] ?? 'aberto',
        contexto: { temBaixas: false },
        ator: TODAS,
      };
      expect(() => maquinaDoTitulo.destino({ ...pedido, origem: 'painel' })).toThrow(ErroPermissao);
    },
  );

  it.each(['reenviar', 'cancelar'] as const)('%s vindo do sistema → origem_nao_permitida (403)', (acao) => {
    const pedido = { acao, estado: 'rejeitado' as const, contexto: { temBaixas: false }, ator: TODAS };
    expect(() => maquinaDoTitulo.destino({ ...pedido, origem: 'sistema' })).toThrow(ErroPermissao);
  });

  it.each([
    ['reenviar', 'titulos.cancelar'],
    ['cancelar', 'titulos.editar'],
  ] as const)('%s sem a permissão própria (só %s) → sem_permissao (403)', (acao, outra) => {
    const pedido = {
      acao,
      estado: 'rejeitado' as const,
      contexto: { temBaixas: false },
      ator: atorCom(outra),
    };
    try {
      maquinaDoTitulo.destino({ ...pedido, origem: 'painel' });
      expect.unreachable('deveria recusar');
    } catch (erro) {
      expect(erro).toBeInstanceOf(ErroPermissao);
      expect(erro instanceof ErroPermissao ? erro.codigo : '').toBe('sem_permissao');
    }
  });

  it.each(['aberto', 'aguardando_aprovacao', 'rejeitado'] as const)(
    'RN-05: cancelar a partir de %s com baixas → 422 titulo_com_baixas',
    (estado) => {
      const pedido = { acao: 'cancelar' as const, estado, contexto: { temBaixas: true }, ator: TODAS };
      try {
        maquinaDoTitulo.destino({ ...pedido, origem: 'painel' });
        expect.unreachable('deveria recusar');
      } catch (erro) {
        expect(erro).toBeInstanceOf(ErroRegra);
        expect(erro instanceof ErroRegra ? [erro.codigo, erro.status] : []).toEqual([
          'titulo_com_baixas',
          422,
        ]);
      }
    },
  );

  it('RN-05: acoesPermitidas esconde cancelar quando há baixas', () => {
    const consulta = { ator: TODAS, origem: 'painel' as const };
    expect(
      maquinaDoTitulo.acoesPermitidas({ ...consulta, estado: 'aberto', contexto: { temBaixas: true } }),
    ).toEqual([]);
    expect(
      maquinaDoTitulo.acoesPermitidas({ ...consulta, estado: 'rejeitado', contexto: { temBaixas: true } }),
    ).toEqual(['reenviar']);
  });

  it.each(STATUS_DO_TITULO.map((estado) => [estado]))('acoesPermitidas do sistema em %s', (estado) => {
    const esperado = ACOES_DO_TITULO.filter(
      (acao) => TITULO[acao].origem === 'sistema' && TITULO[acao].de.includes(estado),
    );
    expect(
      maquinaDoTitulo.acoesPermitidas({
        estado,
        contexto: { temBaixas: false },
        ator: SISTEMA,
        origem: 'sistema',
      }),
    ).toEqual(esperado);
  });

  it('acoesPermitidas do painel sem permissão nenhuma → vazio em todos os estados', () => {
    const vazias = STATUS_DO_TITULO.flatMap((estado) =>
      maquinaDoTitulo.acoesPermitidas({
        estado,
        contexto: { temBaixas: false },
        ator: atorCom(),
        origem: 'painel',
      }),
    );
    expect(vazias).toEqual([]);
  });

  it('justificativa só em rejeitar e cancelar (RN-12, RN-17); só cancelado é final', () => {
    expect(ACOES_DO_TITULO.filter((acao) => maquinaDoTitulo.exigeJustificativa(acao))).toEqual([
      'rejeitar',
      'cancelar',
    ]);
    expect(STATUS_DO_TITULO.filter((estado) => maquinaDoTitulo.ehFinal(estado))).toEqual(['cancelado']);
  });

  it('estado lido do banco: conhecido passa; desconhecido → estado_desconhecido (400)', () => {
    expect(STATUS_DO_TITULO.map((estado) => maquinaDoTitulo.estado(estado))).toEqual([...STATUS_DO_TITULO]);
    expect(() => maquinaDoTitulo.estado('vencido')).toThrow(ErroValidacao);
    expect(maquinaDoTitulo.nome).toBe('titulo');
  });
});

describe('Máquina da parcela: matriz completa (D50 e)', () => {
  const pedido = { contexto: null, ator: SISTEMA, origem: 'sistema' as const };

  it.each(paresDaParcela.filter(([acao, estado]) => PARCELA[acao].de.includes(estado)))(
    'permitida: %s a partir de %s',
    (acao, estado) => {
      expect(maquinaDaParcela.destino({ ...pedido, acao, estado })).toBe(PARCELA[acao].para);
    },
  );

  it.each(paresDaParcela.filter(([acao, estado]) => !PARCELA[acao].de.includes(estado)))(
    'proibida: %s a partir de %s → transicao_invalida',
    (acao, estado) => {
      expect(() => maquinaDaParcela.destino({ ...pedido, acao, estado })).toThrow(ErroTransicao);
    },
  );

  it.each(ACOES_DA_PARCELA.map((acao) => [acao]))('%s vindo do painel ou de integração → 403', (acao) => {
    const estado = PARCELA[acao].de[0] ?? 'aberta';
    expect(() => maquinaDaParcela.destino({ ...pedido, acao, estado, origem: 'painel' })).toThrow(
      ErroPermissao,
    );
    expect(() => maquinaDaParcela.destino({ ...pedido, acao, estado, origem: 'integracao' })).toThrow(
      ErroPermissao,
    );
  });

  it('nenhuma ação exige justificativa; só cancelada é final; acoesPermitidas do sistema por estado', () => {
    expect(ACOES_DA_PARCELA.filter((acao) => maquinaDaParcela.exigeJustificativa(acao))).toEqual([]);
    expect(STATUS_DA_PARCELA.filter((estado) => maquinaDaParcela.ehFinal(estado))).toEqual(['cancelada']);
    expect(
      STATUS_DA_PARCELA.map((estado) => maquinaDaParcela.acoesPermitidas({ ...pedido, estado })),
    ).toEqual([
      ['baixar_parcial', 'liquidar', 'cancelar'],
      ['baixar_parcial', 'liquidar', 'estornar_para_parcial', 'estornar_para_aberta'],
      ['estornar_para_parcial', 'estornar_para_aberta'],
      [],
    ]);
  });
});

describe('semBaixasGuard (RN-05)', () => {
  it('código titulo_com_baixas; permite só sem baixas', () => {
    expect(semBaixasGuard.codigo).toBe('titulo_com_baixas');
    expect(semBaixasGuard.permite({ temBaixas: false })).toBe(true);
    expect(semBaixasGuard.permite({ temBaixas: true })).toBe(false);
  });
});

describe('situacaoApos (RN-13, D50 e)', () => {
  it.each([
    [0, 100000, 'aberta'],
    [1, 100000, 'parcial'],
    [40000, 100000, 'parcial'],
    [99999, 100000, 'parcial'],
    [100000, 100000, 'liquidada'],
    [1, 1, 'liquidada'],
  ])('RN-13: baixado %i de %i → %s', (baixado, valor, esperado) => {
    expect(situacaoApos({ valorBaixado: centavos(baixado), valor: centavos(valor) })).toBe(esperado);
  });

  it('RN-13: sequência 40000 + 60000 e estornos (60000, 40000) seguem a máquina', () => {
    const valor = centavos(100000);
    const situacoes = [0, 40000, 100000, 40000, 0].map((baixado) =>
      situacaoApos({ valorBaixado: centavos(baixado), valor }),
    );
    expect(situacoes).toEqual(['aberta', 'parcial', 'liquidada', 'parcial', 'aberta']);
  });

  it.each([
    [-1, 100000],
    [100001, 100000],
  ])('RN-13: baixado %i de %i → Error de programação (500), não 422', (baixado, valor) => {
    const calcular = (): unknown => situacaoApos({ valorBaixado: centavos(baixado), valor: centavos(valor) });
    expect(calcular).toThrow(Error);
    expect(calcular).not.toThrow(ErroRegra);
  });
});

describe('estaVencida: calculada, não é estado (docs/02 §8)', () => {
  const hoje = data('2027-03-10');
  it.each([
    ['aberta', '2027-03-09', true],
    ['parcial', '2027-03-09', true],
    ['aberta', '2026-01-01', true],
    ['aberta', '2027-03-10', false],
    ['parcial', '2027-03-10', false],
    ['aberta', '2027-03-11', false],
    ['liquidada', '2027-03-09', false],
    ['liquidada', '2020-01-01', false],
    ['cancelada', '2027-03-09', false],
    ['cancelada', '2020-01-01', false],
  ] as const)('%s com vencimento %s (hoje 2027-03-10) → %s', (status, vencimento, esperado) => {
    expect(estaVencida({ status, vencimento: data(vencimento) }, hoje)).toBe(esperado);
  });
});
