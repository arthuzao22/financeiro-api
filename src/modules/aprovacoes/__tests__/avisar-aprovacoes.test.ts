// S5.6c · quem é avisado em cada ação da solicitação (cenários A01 a A42 do parecer), com o motor, o cálculo
// de nível bloqueado e as permissões reais.
import { describe, expect, it } from 'vitest';
import { montarAvisosPorAssunto } from '../../../composicao/avisos-de-aprovacao.js';
import { montarMotor } from '../../../composicao/aprovacoes.js';
import { ACOES_DA_SOLICITACAO } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { emDecisao } from '../services/situacao-da-solicitacao.js';
import {
  aberta,
  type AvisoGravado,
  type CenaDosAvisos,
  EMPRESA,
  idDe,
  lidaDe,
  montarBancadaDosAvisos,
  mudou,
  type NivelDaCena,
  SOLICITACAO,
  SUSPENSO,
  TITULO,
  vinculosDe,
} from './bancada-dos-avisos.js';

async function avisosDe(cena: CenaDosAvisos, evento: EventoDoOutbox): Promise<AvisoGravado[]> {
  const { destino, gravados } = montarBancadaDosAvisos(cena);
  await destino.entregar(evento);
  return gravados;
}

const SIGLA: Readonly<Record<string, string>> = {
  aprovacao_pendente: 'PEND',
  aprovacao_sem_aprovador: 'SEM',
  aprovacao_reaplicada: 'REAP',
  titulo_aprovado: 'APROV',
  titulo_rejeitado: 'REJ',
  excesso_aprovado: 'EXC-APROV',
  excesso_rejeitado: 'EXC-REJ',
};

/** "PEND n1: ana, bia" de cada aviso, na ordem gravada. */
async function resumo(cena: CenaDosAvisos, evento: EventoDoOutbox): Promise<string[]> {
  return (await avisosDe(cena, evento)).map(({ tipo, chave, para }) => {
    const nivel = chave.replace(SOLICITACAO, '').replace(':', ' ');
    return `${SIGLA[tipo] ?? tipo}${nivel}: ${para.join(', ')}`;
  });
}

const N1_AB: NivelDaCena = [['ana', 'bia']];
const DOIS: readonly NivelDaCena[] = [N1_AB, [['davi']]];

/** Três criadores × três conjuntos de editores × três momentos da mesma alçada. */
function cenasDoMotor(): CenaDosAvisos[] {
  const niveis: readonly NivelDaCena[] = [[['ana', 'bia', 'eva'], 2], ['aprovador']];
  const momentos: readonly Pick<CenaDosAvisos, 'nivelAtual' | 'aprovaram'>[] = [
    {},
    { aprovaram: [[1, 'ana']] },
    {
      nivelAtual: 2,
      aprovaram: [
        [1, 'ana'],
        [1, 'eva'],
      ],
    },
  ];
  const cenas: CenaDosAvisos[] = [];
  for (const criador of ['caio', 'ana', 'eva'] as const) {
    for (const editores of [[], ['bia'], ['bia', 'davi']] as const) {
      cenas.push(...momentos.map((momento) => ({ niveis, criador, editores, ...momento })));
    }
  }
  return cenas;
}

describe('a tabela de avisos por ação', () => {
  it('cancelar, substituir e dispensar não avisam nem abrem transação', async () => {
    const { titulo, excesso } = montarAvisosPorAssunto();
    const quantos = (porAcao: typeof titulo): unknown[] =>
      [...porAcao].map(([acao, avisos]) => [acao, avisos.length]);
    const comuns = [
      ['registrar_aprovacao', 1],
      ['avancar_nivel', 2],
      ['aprovar', 1],
      ['rejeitar', 1],
    ];
    expect(quantos(titulo)).toEqual([['aberta', 3], ...comuns]);
    expect(quantos(excesso)).toEqual([['aberta', 2], ...comuns]);
    const mudas = ACOES_DA_SOLICITACAO.filter((acao) => !titulo.has(acao));
    expect(mudas).toEqual(['cancelar', 'substituir', 'dispensar']);
    const casos = mudas.flatMap((acao) => [{ acao }, { acao, pediram: ['bia'] as const }]);
    for (const { acao, ...cena } of casos) {
      const { destino, gravados, transacoes } = montarBancadaDosAvisos({ niveis: DOIS, ...cena });
      await destino.entregar(mudou(acao));
      expect([...gravados, ...transacoes]).toEqual([]);
    }
  });
});

describe('aprovacao_pendente: quem pode decidir o nível atual', () => {
  it.each<[string, CenaDosAvisos, EventoDoOutbox, string[]]>([
    ['A01', { niveis: DOIS }, aberta(), ['PEND n1: ana, bia']],
    ['A02: pelo papel', { niveis: [['aprovador']] }, aberta(), ['PEND n1: ana, bia, davi']],
    [
      'A05: a editora fica de fora',
      { niveis: [[['ana', 'eva']]], editores: ['eva'] },
      aberta('alteracao', 'eva'),
      ['PEND n1: ana'],
    ],
    [
      'A11: avançou ao nível 2',
      { niveis: DOIS, nivelAtual: 2, aprovaram: [[1, 'ana']] },
      mudou('avancar_nivel'),
      ['PEND n2: davi'],
    ],
    [
      'A12: registrar não repete o aviso do nível',
      { niveis: [[['ana', 'bia', 'davi'], 2]], aprovaram: [[1, 'ana']] },
      mudou('registrar_aprovacao'),
      [],
    ],
    [
      'A15: quem já decidiu fica de fora',
      { niveis: [[['ana']], ['aprovador']], nivelAtual: 2, aprovaram: [[1, 'ana']] },
      mudou('avancar_nivel'),
      ['PEND n2: bia, davi'],
    ],
    [
      'A39: abertura atrasada avisa o nível de agora',
      { niveis: DOIS, nivelAtual: 2, aprovaram: [[1, 'ana']] },
      aberta(),
      ['PEND n2: davi'],
    ],
  ])('%s', async (...caso) => {
    const [, cena, evento, esperado] = caso;
    expect(await resumo(cena, evento)).toEqual(esperado);
  });

  it.each<[string, CenaDosAvisos, string[]]>([
    [
      'A16: o criador, mesmo nomeado e com a extra',
      { niveis: [[['ana', 'caio']]], vinculos: { caio: { permissoesExtra: ['titulos.aprovar'] } } },
      ['PEND n1: ana'],
    ],
    [
      'A17: todos os editores',
      { niveis: [[['ana', 'eva', 'fabio']]], editores: ['eva', 'fabio'] },
      ['PEND n1: ana'],
    ],
    ['A18: suspensa', { niveis: [N1_AB], vinculos: { bia: SUSPENSO } }, ['PEND n1: ana']],
    ['A18: conta inativa', { niveis: [N1_AB], vinculos: { bia: { ativo: false } } }, ['PEND n1: ana']],
    [
      'A19: permissão negada',
      { niveis: [N1_AB], vinculos: { bia: { permissoesNegadas: ['titulos.aprovar'] } } },
      ['PEND n1: ana'],
    ],
    ['A20: sem a permissão', { niveis: [N1_AB], vinculos: { bia: { papel: 'operador' } } }, ['PEND n1: ana']],
    [
      'A21: permissão extra',
      {
        niveis: [N1_AB],
        vinculos: { bia: { papel: 'financeiro', permissoesExtra: ['titulos.aprovar'] } },
      },
      ['PEND n1: ana, bia'],
    ],
    [
      'A22: titulos.ver negada ainda decide',
      { niveis: [N1_AB], vinculos: { bia: { permissoesNegadas: ['titulos.ver'] } } },
      ['PEND n1: ana, bia'],
    ],
  ])('%s', async (_caso, cena, esperado) => {
    expect(await resumo(cena, aberta())).toEqual(esperado);
  });

  it('são exatamente os que o motor deixa decidir, entre os que têm a permissão', async () => {
    const motor = montarMotor();
    for (const cena of cenasDoMotor()) {
      const pelaRegra = vinculosDe(cena)
        .filter(({ papel }) => papel !== 'operador')
        .filter((pessoa) => motor.podeDecidir(emDecisao(lidaDe(cena)), pessoa))
        .map(({ nome }) => nome);
      const pendente = (await avisosDe(cena, aberta())).find(({ tipo }) => tipo === 'aprovacao_pendente');
      expect(pendente?.para ?? [], JSON.stringify(cena)).toEqual(pelaRegra);
    }
  });
});

describe('aprovacao_sem_aprovador: o nível que não se cumpre', () => {
  it.each<[string, CenaDosAvisos, EventoDoOutbox, string[]]>([
    ['A24', { niveis: [[['caio']]] }, aberta(), ['SEM n1: eva, fabio']],
    ['A25', { niveis: [[['ana']], [['caio']]] }, aberta(), ['PEND n1: ana', 'SEM n2: eva, fabio']],
    [
      'A26: a mesma chave do A25',
      { niveis: [[['ana']], [['caio']]], nivelAtual: 2, aprovaram: [[1, 'ana']] },
      mudou('avancar_nivel'),
      ['SEM n2: eva, fabio'],
    ],
    ['A27: ao criar', { niveis: [N1_AB, [['ana']]] }, aberta(), ['PEND n1: ana, bia']],
    [
      'A27: Ana aprovou o N1',
      { niveis: [N1_AB, [['ana']]], nivelAtual: 2, aprovaram: [[1, 'ana']] },
      mudou('avancar_nivel'),
      ['SEM n2: eva, fabio'],
    ],
    [
      'A28: Bia aprovou o N1',
      { niveis: [N1_AB, [['ana']]], nivelAtual: 2, aprovaram: [[1, 'bia']] },
      mudou('avancar_nivel'),
      ['PEND n2: ana'],
    ],
    [
      'A29: registrar também confere',
      { niveis: [[['ana', 'bia', 'davi'], 2], [['ana']]], aprovaram: [[1, 'ana']] },
      mudou('registrar_aprovacao'),
      ['SEM n2: eva, fabio'],
    ],
    [
      'A30: avisa os dois lados',
      { niveis: [[['ana', 'caio'], 2]] },
      aberta(),
      ['PEND n1: ana', 'SEM n1: eva, fabio'],
    ],
    [
      'A31: papel com uma pessoa só',
      { niveis: [['aprovador', 3]], vinculos: { bia: SUSPENSO, davi: null } },
      aberta(),
      ['PEND n1: ana', 'SEM n1: eva, fabio'],
    ],
    [
      'A32: juntos pedem 4 e há 3',
      {
        niveis: [
          [['ana', 'bia'], 2],
          [['ana', 'bia', 'davi'], 2],
        ],
      },
      aberta(),
      ['PEND n1: ana, bia', 'SEM n2: eva, fabio'],
    ],
    [
      'A33: a única do N1 foi suspensa e a regra reaplicada',
      { niveis: [[['ana']], [['caio']]], vinculos: { ana: SUSPENSO } },
      aberta('reaplicacao', 'eva'),
      ['SEM n1: eva, fabio', 'REAP: fabio'],
    ],
    [
      'A34: a única administradora é a autora',
      { niveis: [[['eva']]], criador: 'eva', vinculos: { fabio: null } },
      aberta('criacao', 'eva'),
      ['SEM n1: eva'],
    ],
    [
      'A36: administradora no nível recebe os dois',
      { niveis: [[['eva', 'caio'], 2]] },
      aberta(),
      ['PEND n1: eva', 'SEM n1: eva, fabio'],
    ],
  ])('%s', async (...caso) => {
    const [, cena, evento, esperado] = caso;
    expect(await resumo(cena, evento)).toEqual(esperado);
  });
});

describe('aprovacao_reaplicada: os outros administradores', () => {
  const niveis = DOIS;
  const reaplicou = aberta('reaplicacao', 'eva');

  it.each<[string, CenaDosAvisos, string[]]>([
    ['A07', { niveis }, ['PEND n1: ana, bia', 'REAP: fabio']],
    ['A08: a autora pode aprovar', { niveis: [[['eva', 'ana']]] }, ['PEND n1: ana, eva', 'REAP: fabio']],
    ['A09: dois avisos ao mesmo', { niveis: [[['fabio']]] }, ['PEND n1: fabio', 'REAP: fabio']],
    ['A35: administradora única', { niveis, vinculos: { fabio: null } }, ['PEND n1: ana, bia']],
    [
      'A37: o suspenso recebe este, e não o de bloqueio',
      { niveis: [[['caio']]], vinculos: { fabio: SUSPENSO } },
      ['SEM n1: eva', 'REAP: fabio'],
    ],
    [
      'A38: titulos.ver negada',
      { niveis: [[['caio']]], vinculos: { fabio: { permissoesNegadas: ['titulos.ver'] } } },
      ['SEM n1: eva'],
    ],
    ['convidado ou conta inativa', { niveis, vinculos: { fabio: { ativo: false } } }, ['PEND n1: ana, bia']],
  ])('%s', async (_caso, cena, esperado) => {
    expect(await resumo(cena, reaplicou)).toEqual(esperado);
  });

  it.each(['aprovada', 'rejeitada', 'cancelada', 'substituida'] as const)(
    'A40: %s antes da entrega: só a reaplicação sai',
    async (status) => {
      const cena = { niveis: [[['caio']]], status } satisfies CenaDosAvisos;
      expect(await resumo(cena, reaplicou)).toEqual(['REAP: fabio']);
      expect(await resumo(cena, aberta())).toEqual([]);
      expect(await resumo(cena, mudou('avancar_nivel'))).toEqual([]);
    },
  );
});

describe('titulo_aprovado e titulo_rejeitado: quem criou', () => {
  const aprovada = { niveis: DOIS, nivelAtual: 2, status: 'aprovada' } satisfies CenaDosAvisos;
  const rejeitada = { niveis: DOIS, status: 'rejeitada' } satisfies CenaDosAvisos;

  it.each<[string, CenaDosAvisos, EventoDoOutbox, string[]]>([
    ['aprovado', aprovada, mudou('aprovar'), ['APROV: caio']],
    ['rejeitado', rejeitada, mudou('rejeitar'), ['REJ: caio']],
    ['não quem editou', { ...aprovada, editores: ['eva'] }, mudou('aprovar'), ['APROV: caio']],
    ['criador administrador', { ...rejeitada, criador: 'eva' }, mudou('rejeitar'), ['REJ: eva']],
    ['criador suspenso', { ...aprovada, vinculos: { caio: SUSPENSO } }, mudou('aprovar'), []],
    ['criador que saiu da empresa', { ...aprovada, vinculos: { caio: null } }, mudou('aprovar'), []],
    [
      'criador que não vê mais títulos',
      { ...rejeitada, vinculos: { caio: { permissoesNegadas: ['titulos.ver'] } } },
      mudou('rejeitar'),
      [],
    ],
  ])('%s', async (...caso) => {
    const [, cena, evento, esperado] = caso;
    expect(await resumo(cena, evento)).toEqual(esperado);
  });

  it('o que diz: descrição e ids; a rejeição manda ao histórico, sem a justificativa', async () => {
    const comum = {
      organizacaoId: EMPRESA,
      para: ['caio'],
      dados: { tituloId: TITULO, solicitacaoId: SOLICITACAO },
      chave: SOLICITACAO,
    };
    expect(await avisosDe(aprovada, mudou('aprovar'))).toEqual([
      {
        ...comum,
        tipo: 'titulo_aprovado',
        titulo: 'Título "Campanha" foi aprovado',
        corpo: 'Todos os níveis de aprovação foram cumpridos.',
      },
    ]);
    expect(await avisosDe(rejeitada, mudou('rejeitar'))).toEqual([
      {
        ...comum,
        tipo: 'titulo_rejeitado',
        titulo: 'Título "Campanha" foi rejeitado',
        corpo: 'O motivo está no histórico de aprovação do título.',
      },
    ]);
  });
});

describe('conteúdo', () => {
  const descricao = 'Campanha\n"verão"';

  it('pendente: descrição limpa, nível e ids', async () => {
    const [aviso] = await avisosDe({ niveis: DOIS, descricao }, aberta());
    expect(aviso).toEqual({
      organizacaoId: EMPRESA,
      para: ['ana', 'bia'],
      tipo: 'aprovacao_pendente',
      titulo: `Título "Campanha 'verão'" aguarda a sua aprovação`,
      corpo: 'A aprovação está no nível 1 de 2. Aprove ou rejeite na central de aprovações.',
      dados: { tituloId: TITULO, solicitacaoId: SOLICITACAO, nivel: '1' },
      chave: `${SOLICITACAO}:n1`,
    });
  });

  it('bloqueio: já parou ou vai parar, com o nível bloqueado e o atual', async () => {
    const [parado] = await avisosDe({ niveis: [[['caio']]] }, aberta());
    expect(parado?.corpo).toContain('O título está parado no nível 1:');
    expect(parado?.dados).toMatchObject({ nivel: '1', nivelAtual: '1' });
    const [, futuro] = await avisosDe({ niveis: [[['ana']], [['caio']]] }, aberta());
    expect(futuro?.corpo).toContain('O título vai parar no nível 2:');
    expect(futuro?.dados).toMatchObject({ nivel: '2', nivelAtual: '1' });
  });

  it('descrição longa é cortada em 80 caracteres', async () => {
    const [aviso] = await avisosDe({ niveis: DOIS, descricao: 'x'.repeat(200) }, aberta());
    expect(aviso?.titulo).toBe(`Título "${'x'.repeat(79)}…" aguarda a sua aprovação`);
  });
});

describe('empresa e payload', () => {
  it('lê tudo pela empresa do evento, numa transação só', async () => {
    const { destino, leituras, transacoes } = montarBancadaDosAvisos({ niveis: DOIS });
    await destino.entregar(aberta('reaplicacao', 'eva'));
    expect(leituras).toEqual([{ organizacaoId: EMPRESA, id: SOLICITACAO }, EMPRESA]);
    expect(transacoes).toHaveLength(1);
  });

  it.each<[string, string, CenaDosAvisos | null, EventoDoOutbox]>([
    ['sem empresa', 'EventoSemEmpresa', { niveis: DOIS }, { ...aberta(), organizacaoId: null }],
    ['solicitação de outra empresa', 'SolicitacaoForaDaEmpresa', null, aberta()],
    ['motivo desconhecido', 'PayloadInvalido', { niveis: DOIS }, aberta('outro')],
    ['ação desconhecida', 'PayloadInvalido', { niveis: DOIS }, mudou('apagar')],
    ['outro tipo', 'EventoDesconhecido', { niveis: DOIS }, { ...aberta(), tipo: 'titulo.status_alterado' }],
  ])('%s: erro permanente, sem aviso', async (...caso) => {
    const [, name, cena, evento] = caso;
    const { destino, gravados } = montarBancadaDosAvisos(cena);
    const entrega = destino.entregar(evento);
    await expect(entrega).rejects.toThrow(ErroPermanenteDoEvento);
    await expect(entrega).rejects.toMatchObject({ name });
    expect(gravados).toEqual([]);
  });

  it('campo a mais no payload é ignorado (API e worker em versões diferentes)', async () => {
    const payload = { motivo: 'criacao', autorId: idDe('caio'), futuro: 1 };
    expect(await resumo({ niveis: DOIS }, { ...aberta(), payload })).toEqual(['PEND n1: ana, bia']);
  });
});
