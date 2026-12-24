// S5.6e (QA) · a conferência diária dos níveis: a mudança na equipe não gera evento, e o job avisa o nível que
// ficou sem quem aprove, uma vez, com a mesma chave do evento da S5.6c (D61 g; D66 h a n).
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { EnfileiradorEmMemoria } from '../../../infra/jobs/__tests__/enfileirador-em-memoria.js';
import type { PedidoDeJob } from '../../../infra/jobs/tarefa-da-fila.js';
import { encerrarTudo, mudarStatusDaEmpresa, vincular } from '../../auth/__tests__/cenario-de-auth.js';
import { AvisoSemAprovador } from '../eventos/aviso-sem-aprovador.js';
import { TEXTOS_DO_TITULO } from '../eventos/textos-da-aprovacao.js';
import { entregarDaSolicitacao, recebidasPor } from './apoio-de-avisos.js';
import { aprovar, novaPessoa, ok } from './apoio-de-decisoes.js';
import { type Bancada, bancada, mudarEquipe } from './apoio-de-lembretes.js';
import { variosPendentes } from './apoio-de-lote.js';
import { caixas, type Elenco, elenco, lidos, pendenteDe } from './apoio-do-elenco.js';

afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const SEM_N1 = { eva: ['SEM 1.n1'], fabio: ['SEM 1.n1'] };
const SEM_N2 = { eva: ['SEM 1.n2'], fabio: ['SEM 1.n2'] };
const rodar = async (): Promise<unknown> => bancada().job.executar();

/** O que tira Ana do nível, pela rota da equipe. */
const TIRAR: readonly (readonly [string, object | 'suspender'])[] = [
  ['suspensa', 'suspender'],
  ['vira operadora', { papel: 'operador' }],
  ['permissão negada', { permissoesNegadas: ['titulos.aprovar'] }],
];

/** O job passa por todas as empresas do banco de teste: o tempo cresce com os arquivos que rodaram antes. */
vi.setConfig({ testTimeout: 60_000 });

describe('Mudança na equipe depois da abertura', () => {
  it.each(TIRAR)(
    'Ana %s → SEM uma vez, rodando de novo e reentregando os eventos',
    async (_nome, mudanca) => {
      const e = await elenco([[['ana']]]);
      await pendenteDe(e);
      await entregarDaSolicitacao(e.empresa);
      const antes = { ana: ['PEND 1.n1'] };
      expect(await caixas(e)).toEqual(antes);
      await rodar();
      expect(await caixas(e)).toEqual(antes);

      await mudarEquipe(e, e.ana, mudanca);
      await rodar();
      expect(await caixas(e)).toEqual({ ...antes, ...SEM_N1 });
      await rodar();
      await entregarDaSolicitacao(e.empresa);
      expect(await caixas(e)).toEqual({ ...antes, ...SEM_N1 });
    },
  );

  it('nível por papel: só avisa quando sai a última pessoa do papel', async () => {
    const e = await elenco([['financeiro']]);
    const [um, dois] = [
      await novaPessoa(e.m, { papel: 'financeiro', extras: ['titulos.aprovar'] }),
      await novaPessoa(e.m, { papel: 'financeiro', extras: ['titulos.aprovar'] }),
    ];
    await pendenteDe(e);
    await mudarEquipe(e, um, 'suspender');
    await rodar();
    expect(await caixas(e)).toEqual({});
    await mudarEquipe(e, dois, { papel: 'leitura', permissoesExtra: [] });
    await rodar();
    expect(await caixas(e)).toEqual(SEM_N1);
  });

  it('nível futuro: avisa "vai parar no nível 2"; quando a aprovação chega nele, não repete', async () => {
    const e = await elenco([[['ana']], [['davi']]]);
    const { id } = await pendenteDe(e);
    await entregarDaSolicitacao(e.empresa);
    await mudarEquipe(e, e.davi, 'suspender');
    await rodar();
    expect(await caixas(e)).toEqual({ ana: ['PEND 1.n1'], ...SEM_N2 });
    const [aviso] = await recebidasPor([e.eva.usuarioId]);
    expect(aviso?.corpo).toContain('vai parar no nível 2');
    expect(lidos(aviso?.dados)).toMatchObject({ solicitacaoId: id, nivel: '2', nivelAtual: '1' });

    await ok(aprovar(e.m, id, e.ana));
    await rodar();
    await entregarDaSolicitacao(e.empresa);
    const { eva, fabio } = await caixas(e);
    expect({ eva, fabio }).toEqual(SEM_N2);
  });

  it('já decidida, nada: o título aprovado não avisa que falta quem aprove', async () => {
    const e = await elenco([[['ana']]]);
    await ok(aprovar(e.m, (await pendenteDe(e)).id, e.ana));
    await mudarEquipe(e, e.ana, 'suspender');
    await rodar();
    expect(await caixas(e)).toEqual({});
  });

  it('só administrador ativo que vê títulos recebe (D66 i, k)', async () => {
    const e = await elenco([[['ana']]], { fabio: { negadas: ['titulos.ver'] } });
    const suspenso = await novaPessoa(e.m, { papel: 'admin_empresa', extras: [] });
    await mudarEquipe(e, suspenso, 'suspender');
    await pendenteDe(e);
    await mudarEquipe(e, e.ana, 'suspender');
    await rodar();
    expect(await caixas(e)).toEqual({ eva: ['SEM 1.n1'] });
    expect(await recebidasPor([suspenso.usuarioId])).toEqual([]);
  });

  it('sem bloqueio, nada; e quem virou aprovador depois não recebe o aviso do nível (D66 n)', async () => {
    const e = await elenco([['aprovador']]);
    await pendenteDe(e);
    const nova = await novaPessoa(e.m);
    await rodar();
    expect(await caixas(e)).toEqual({});
    expect(await recebidasPor([nova.usuarioId])).toEqual([]);
  });
});

/** O N2 nasce bloqueado (só o criador): o evento da abertura e o job têm o mesmo a dizer. */
const bloqueadoAoNascer = async (): Promise<Elenco> => {
  const e = await elenco([[['ana']], [['caio']]], { caio: { extras: ['titulos.aprovar'] } });
  await pendenteDe(e);
  return e;
};

/** O job confere todas as empresas do banco: no fim da suíte cheia, demora várias vezes mais que sozinho. */
const PRAZO_DAS_RODADAS_MS = 180_000;

describe('Evento e job com a mesma chave', () => {
  it.each<readonly [string, (e: Elenco) => Promise<unknown>]>([
    ['evento, depois job', async (e) => entregarDaSolicitacao(e.empresa).then(rodar)],
    ['job, depois evento', async (e) => rodar().then(async () => entregarDaSolicitacao(e.empresa))],
  ])('%s → SEM uma vez', async (_nome, avisar) => {
    const e = await bloqueadoAoNascer();
    await avisar(e);
    expect(await caixas(e)).toEqual({ ana: ['PEND 1.n1'], ...SEM_N2 });
  });

  it(
    'cinco rodadas com dois jobs e dois workers ao mesmo tempo → SEM uma vez',
    async () => {
      for (let rodada = 0; rodada < 5; rodada += 1) {
        const e = await bloqueadoAoNascer();
        const entregar = async (): Promise<void> => entregarDaSolicitacao(e.empresa);
        await Promise.all([rodar(), entregar(), rodar(), entregar()]);
        expect(await caixas(e)).toEqual({ ana: ['PEND 1.n1'], ...SEM_N2 });
      }
    },
    PRAZO_DAS_RODADAS_MS,
  );

  it(
    'Ana aprova enquanto o job confere → no fim, SEM só do nível 2 e uma vez',
    async () => {
      for (let rodada = 0; rodada < 5; rodada += 1) {
        const e = await elenco([[['ana', 'bia']], [['ana']]]);
        const { id } = await pendenteDe(e);
        await Promise.all([rodar(), ok(aprovar(e.m, id, e.ana)), rodar()]);
        await entregarDaSolicitacao(e.empresa);
        await rodar();
        const { eva, fabio } = await caixas(e);
        expect({ eva, fabio }).toEqual(SEM_N2);
      }
    },
    PRAZO_DAS_RODADAS_MS,
  );
});

describe('Empresas', () => {
  it('Eva administra as duas e só uma travou → o aviso é só dela, com a empresa certa', async () => {
    const [a, b] = [await elenco([[['ana']]]), await elenco([[['ana']]])];
    await vincular(b.empresa, a.eva.usuarioId, { papel: 'admin_empresa' });
    await pendenteDe(a);
    await pendenteDe(b);
    await mudarEquipe(a, a.ana, 'suspender');
    await rodar();
    expect(await recebidasPor([a.eva.usuarioId])).toMatchObject([
      { organizacaoId: a.empresa, tipo: 'aprovacao_sem_aprovador' },
    ]);
    expect(await caixas(b)).toEqual({});
  });

  it('empresa suspensa não é conferida; reativada, é avisada', async () => {
    const e = await elenco([[['ana']]]);
    await pendenteDe(e);
    await mudarEquipe(e, e.ana, 'suspender');
    await mudarStatusDaEmpresa(e.empresa, 'suspensa');
    await rodar();
    expect(await caixas(e)).toEqual({});
    await mudarStatusDaEmpresa(e.empresa, 'ativa');
    await rodar();
    expect(await caixas(e)).toEqual(SEM_N1);
  });
});

/** Quem falhou, segundo o rastreador, só das empresas dadas. */
function falhasDe({ rastreador }: Bancada, empresas: readonly string[]): unknown[] {
  const contextos = rastreador.erros.map(({ contexto }) => contexto);
  return contextos.filter(({ organizacaoId }) => empresas.some((empresa) => empresa === organizacaoId));
}

const FALHOU = /^aprovacoes\.lembrar: \d+ falha\(s\); o resto foi feito$/;

/** A conferência falha só na solicitação dada. */
function falharNa(id: string | undefined): void {
  const montar = AvisoSemAprovador.prototype.montar.bind(new AvisoSemAprovador(TEXTOS_DO_TITULO));
  vi.spyOn(AvisoSemAprovador.prototype, 'montar').mockImplementation((contexto) => {
    if (contexto.solicitacaoId === id) throw new Error('teste');
    return montar(contexto);
  });
}

describe('Falha numa parte', () => {
  it('uma solicitação falha → as outras são avisadas, o job falha, e a repetição avisa só a que faltou', async () => {
    const e = await elenco([[['ana']]]);
    const [, segunda] = await variosPendentes(e.m, 3);
    await mudarEquipe(e, e.ana, 'suspender');
    falharNa(segunda?.id);
    const b = bancada();
    await expect(b.job.executar()).rejects.toThrow(FALHOU);
    expect(falhasDe(b, [e.empresa])).toEqual([
      { job: 'aprovacoes.lembrar', organizacaoId: e.empresa, solicitacaoId: segunda?.id },
    ]);
    expect((await caixas(e)).eva).toHaveLength(2);

    vi.restoreAllMocks();
    await rodar();
    const avisos = await recebidasPor([e.eva.usuarioId]);
    expect(new Set(avisos.map(({ dados }) => lidos(dados).solicitacaoId)).size).toBe(3);
    expect(avisos).toHaveLength(3);
  });

  it('a fila recusa os pedidos de uma empresa → a outra é pedida e as duas são conferidas', async () => {
    const [a, b] = [await elenco([[['ana']], [['bia']]]), await elenco([[['ana']], [['bia']]])];
    for (const e of [a, b]) {
      await pendenteDe(e);
      await mudarEquipe(e, e.bia, 'suspender');
    }
    const memoria = new EnfileiradorEmMemoria();
    const enfileirar = async (pedido: PedidoDeJob): Promise<void> => {
      if (pedido.dados.organizacaoId === a.empresa) throw new Error('teste');
      await memoria.enfileirar(pedido);
    };
    const banca = bancada({ fila: { enfileirar } });
    await expect(banca.job.executar()).rejects.toThrow(FALHOU);
    expect(falhasDe(banca, [a.empresa, b.empresa])).toEqual([
      { job: 'aprovacoes.lembrar', organizacaoId: a.empresa, usuarioId: a.ana.usuarioId },
    ]);
    const daB = memoria.pedidos.filter(({ dados }) => dados.organizacaoId === b.empresa);
    expect(daB.map(({ dados }) => dados.usuarioId)).toEqual([b.ana.usuarioId]);
    expect([await caixas(a), await caixas(b)]).toEqual([SEM_N2, SEM_N2]);
  });
});
