// S5.7 (QA) · POST /titulos/:id/reenviar-aprovacao no Postgres real (RN-08, RN-09, RN-12, RN-18, D61 f, D64 g,
// n): os cenários R01 a R43 e R45 do finance-analyst; as corridas (R44) ficam no arquivo ao lado. Os apoios
// conferem em todo reenvio aceito que valor, competência, parcelas, rateio e impedidos não mudaram.
import request from 'supertest';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  dono,
  encerrarPools,
  inserirAnalitica,
  inserirCategoria,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { historicoDe } from '../../aprovacoes/__tests__/apoio-da-central.js';
import { entregarDaSolicitacao, recebidasPor } from '../../aprovacoes/__tests__/apoio-de-avisos.js';
import {
  aprovar,
  aprovarNa,
  type EmDecisao,
  mesa,
  MOTIVO,
  mudarVencimento,
  nasDuas,
  nenhumaDas,
  ok,
  type Pessoa,
  recusada,
  retratoDo,
  tituloAgora,
} from '../../aprovacoes/__tests__/apoio-de-decisoes.js';
import { enviar, mudarRegra } from '../../aprovacoes/__tests__/apoio-de-lote.js';
import { dePessoas } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { encerrarAssinatura, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { alterar } from '../../equipe/__tests__/cenario-de-equipe.js';
import { cancelarOk } from './apoio-de-cancelamento.js';
import { statusDe } from './apoio-de-corridas.js';
import { comTotal, fotografar } from './apoio-de-edicao-com-alcada.js';
import { desativar, editar, manual, parcela, percentual, recusaDe } from './apoio-de-edicao.js';
import {
  aprovadaPor,
  contratarAprovacoes,
  corrigir,
  corrigirValor,
  desativarRegras,
  DESLIGADAS,
  dispensado,
  eventosDaAprovacao,
  lancarNaAlcada,
  type MesaDoReenvio,
  mesaDoReenvio,
  naSessaoDe,
  outraRegra,
  recusaDoReenvio,
  reenviar,
  rejeitada,
  SEM_REGRA,
  semPermissao,
  tituloRejeitado,
  voltaParaAprovacao,
} from './apoio-de-reenvio.js';
import { type Titulo, tituloDe } from './cenario-de-titulos.js';

afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Edição sensível do rejeitado (vencimento), que o deixa com `por` entre os impedidos. */
async function vencimentoPor(m: MesaDoReenvio, t: Titulo, por: Pessoa): Promise<Titulo> {
  const resposta = await mudarVencimento(m, { t, por }, `2027-04-${String(10 + t.versao)}`);
  return tituloDe(statusDe(resposta, 200));
}

/** Regra "Marketing, a partir de R$ 5.000,00", a única ativa, e uma categoria filha de Marketing. */
async function soMarketing(m: MesaDoReenvio): Promise<{ regra: { id: string; nome: string }; ads: string }> {
  const organizacaoId = m.ref.empresa;
  const marketing = await inserirCategoria({ organizacaoId });
  const ads = await inserirAnalitica({ organizacaoId, paiId: marketing });
  await desativarRegras(m);
  const niveis = [porPessoas(1, 1, [m.ana.usuarioId])];
  return { regra: await outraRegra(m, { categoriaIds: [marketing], niveis }), ads };
}

describe('Cai numa regra → outra solicitação, do 1º nível', () => {
  it('R01 e R10: corrige a descrição e reenvia; a nº 1 fica; Bia e Davi aprovam e o título abre', async () => {
    const m = await mesaDoReenvio();
    const t = await corrigir(m, await tituloRejeitado(m), { descricao: 'Aluguel de janeiro' });
    expect(t.acoesPermitidas).toContain('reenviar');
    const nova = await voltaParaAprovacao(m, t);
    expect(nova.t.acoesPermitidas).not.toContain('reenviar');

    const [, primeira] = await historicoDe(m, m.caio, t.id);
    expect(primeira).toMatchObject({ numero: 1, status: 'rejeitada', motivo: 'criacao' });
    expect(primeira?.decisoes).toMatchObject([
      { decisao: 'rejeitar', justificativa: MOTIVO, pessoa: { id: m.ana.usuarioId } },
    ]);

    await aprovadaPor(m, nova, m.bia);
    await ok(aprovarNa(m, 2, { id: nova.id, por: m.davi }));
    const aberto = await tituloAgora(m, t.id);
    expect([aberto.status, aberto.aprovadoEm !== null]).toEqual(['aberto', true]);
  });

  it.each([
    ['R02: sem corrigir', null],
    ['R03: para R$ 8.000,00', '8000.00'],
    ['R04: para o próprio mínimo', '5000.00'],
  ])('%s → pendente', async (_caso, valor) => {
    const m = await mesaDoReenvio();
    const t = await tituloRejeitado(m);
    await voltaParaAprovacao(m, valor === null ? t : await corrigirValor(m, t, valor));
  });

  it('R06: só R$ 1.000,00 de R$ 9.000,00 em Marketing → conta o total', async () => {
    const m = await mesaDoReenvio();
    const { regra, ads } = await soMarketing(m);
    const rateio = percentual([m.ref.categorias[0], '88.8889'], [ads, '11.1111']);
    const t = await tituloRejeitado(m, '9000.00', { rateio });
    await voltaParaAprovacao(m, t, { regra });
  });

  it('R07: apareceu uma regra de três níveis → vale ela', async () => {
    const m = await mesaDoReenvio();
    const t = await tituloRejeitado(m);
    const niveis = [m.ana, m.davi, m.eva].map((q, i) => porPessoas(i + 1, 1, [q.usuarioId]));
    const regra = await outraRegra(m, { niveis });
    const nova = await voltaParaAprovacao(m, t, { regra });
    expect(nova.t.aprovacao).toMatchObject({ quantidadeDeNiveis: 3 });
  });

  it('R08: a regra perdeu o 2º nível → a solicitação nova tem um só', async () => {
    const m = await mesaDoReenvio();
    const t = await tituloRejeitado(m);
    const niveis = [dePessoas([m.ana.usuarioId, m.bia.usuarioId])];
    statusDe(await mudarRegra(m, { niveis }), 200);
    const nova = await voltaParaAprovacao(m, t);
    expect(nova.t.aprovacao).toMatchObject({ quantidadeDeNiveis: 1 });
    await aprovadaPor(m, nova, m.bia);
    expect((await tituloAgora(m, t.id)).status).toBe('aberto');
  });

  it('R09: rejeitada no 2º nível → recomeça do 1º; a aprovação de Ana não conta, mas ela pode de novo', async () => {
    const m = await mesaDoReenvio();
    const p = await lancarNaAlcada(m);
    await aprovadaPor(m, p, m.ana);
    const corpo = { versao: 2, justificativa: MOTIVO };
    statusDe(await enviar(m, `/aprovacoes/${p.id}/rejeitar`, { por: m.davi, corpo }), 200);

    const nova = await voltaParaAprovacao(m, await tituloAgora(m, p.t.id));

    expect(await nenhumaDas(m, nova, m.davi)).toEqual(nasDuas('403 aprovador_fora_do_nivel'));
    expect(await ok(aprovar(m, nova.id, m.ana))).toMatchObject({ status: 'pendente', nivelAtual: 2 });
  });

  it('R11: rejeitada outra vez, reenvia → nº 3', async () => {
    const m = await mesaDoReenvio();
    const segunda = await voltaParaAprovacao(m, await tituloRejeitado(m));
    await voltaParaAprovacao(m, await rejeitada(m, segunda, m.bia));
    const { solicitacoes } = await fotografar(segunda.t.id);
    expect(solicitacoes.map((s) => [s.numero, s.status, s.motivo])).toEqual([
      [1, 'rejeitada', 'criacao'],
      [2, 'rejeitada', 'reenvio'],
      [3, 'pendente', 'reenvio'],
    ]);
  });

  it('R12: Ana e Bia, as únicas do 1º nível, editaram → pendente, e os administradores são avisados', async () => {
    const m = await mesaDoReenvio();
    const daAna = await vencimentoPor(m, await tituloRejeitado(m), m.ana);
    const nova = await voltaParaAprovacao(m, await vencimentoPor(m, daAna, m.bia));
    await entregarDaSolicitacao(m.ref.empresa);
    for (const admin of [m.caio, m.eva]) {
      const avisos = (await recebidasPor([admin.usuarioId])).filter(
        ({ tipo }) => tipo === 'aprovacao_sem_aprovador',
      );
      expect(avisos).toMatchObject([{ dados: { solicitacaoId: nova.id, nivel: '1' } }]);
    }
  });
});

describe('Quem decide a nova solicitação (RN-08)', () => {
  it('R13 e R17: Ana rejeitou, reenvia sem editar e aprova', async () => {
    const m = await mesaDoReenvio();
    const nova = await voltaParaAprovacao(m, await tituloRejeitado(m), { por: m.ana });
    expect(await ok(aprovar(m, nova.id, m.ana))).toMatchObject({ status: 'pendente', nivelAtual: 2 });
  });

  it('R14: o criador, nomeado no nível, segue impedido, mesmo quando outra pessoa reenvia', async () => {
    const m = await mesaDoReenvio();
    const niveis = [dePessoas([m.ana.usuarioId, m.caio.usuarioId])];
    statusDe(await mudarRegra(m, { niveis }), 200);
    const nova = await voltaParaAprovacao(m, await tituloRejeitado(m), { por: m.eva });
    expect(await nenhumaDas(m, nova, m.caio)).toEqual(nasDuas('403 aprovador_e_criador'));
  });

  it('R15 e R16: Bia e depois Davi editaram → os dois impedidos; reenviar não zera a lista', async () => {
    const m = await mesaDoReenvio([[['ana', 'bia', 'davi']]]);
    const daBia = await voltaParaAprovacao(m, await vencimentoPor(m, await tituloRejeitado(m), m.bia));
    expect(await nenhumaDas(m, daBia, m.bia)).toEqual(nasDuas('403 aprovador_e_editor'));

    const deNovo = await vencimentoPor(m, await rejeitada(m, daBia), m.davi);
    const dosDois = await voltaParaAprovacao(m, deNovo);

    expect((await fotografar(deNovo.id)).editores).toEqual([m.bia.usuarioId, m.davi.usuarioId]);
    for (const por of [m.bia, m.davi]) {
      expect(await nenhumaDas(m, dosDois, por)).toEqual(nasDuas('403 aprovador_e_editor'));
    }
    await aprovadaPor(m, dosDois, m.ana);
  });

  it('R18: Ana corrige o valor e reenvia → não decide', async () => {
    const m = await mesaDoReenvio();
    const t = await corrigirValor(naSessaoDe(m, m.ana), await tituloRejeitado(m), '8000.00');
    const nova = await voltaParaAprovacao(m, t, { por: m.ana });
    expect(await nenhumaDas(m, nova, m.ana)).toEqual(nasDuas('403 aprovador_e_editor'));
  });
});

describe('Saiu de toda regra → dispensa (D61 f)', () => {
  it.each(['4000.00', '4999.99'])('R23 e R24: corrige para %s → aberto, sem aprovação', async (valor) => {
    const m = await mesaDoReenvio();
    const t = await dispensado(m, await corrigirValor(m, await tituloRejeitado(m), valor));
    expect(t.acoesPermitidas).not.toContain('reenviar');
    expect(await recusaDoReenvio(m, t)).toBe('409 transicao_invalida');
  });

  it('R05: a multa não entra na conta: R$ 4.900,00 com multa que passa de R$ 5.000,00 → dispensa', async () => {
    const m = await mesaDoReenvio();
    const t = await tituloRejeitado(m);
    const encargos = { multa: '4.0817', jurosAoMes: '0' };
    await dispensado(m, await corrigir(m, t, { ...comTotal(t, '4900.00'), encargos }));
  });

  it('R29: a regra foi desativada, mas o valor corrigido também não cabe nela → dispensa', async () => {
    const m = await mesaDoReenvio();
    const t = await corrigirValor(m, await tituloRejeitado(m), '4000.00');
    await desativarRegras(m);
    await dispensado(m, t);
  });

  it('R31: rejeitada pela regra de Marketing; Marketing sai do rateio → dispensa', async () => {
    const m = await mesaDoReenvio();
    const { ads } = await soMarketing(m);
    const t = await tituloRejeitado(m, '9000.00', { rateio: percentual([ads, '100']) });
    await dispensado(m, await corrigir(m, t, { rateio: percentual([m.ref.categorias[0], '100']) }));
  });

  it('R33: Bia corrige e é dispensado; Caio volta a R$ 9.000,00 → em aprovação, com os dois impedidos', async () => {
    const m = await mesaDoReenvio([[['ana', 'bia']]]);
    const t = await dispensado(
      m,
      await corrigirValor(naSessaoDe(m, m.bia), await tituloRejeitado(m), '4000.00'),
    );
    const corpo = { versao: t.versao, ...comTotal(t, '9000.00') };
    const caro = tituloDe(statusDe(await editar(m.app, m.caio.sessao, { id: t.id, corpo }), 200));

    expect(caro.status).toBe('aguardando_aprovacao');
    const { editores, solicitacoes } = await fotografar(t.id);
    expect(editores).toEqual([m.bia.usuarioId, m.caio.usuarioId]);
    expect(solicitacoes.at(-1)).toMatchObject({ numero: 3, status: 'pendente', motivo: 'alteracao' });
    const [atual] = await historicoDe(m, m.caio, t.id);
    const p = { t: caro, id: atual?.id ?? '' };
    expect(await nenhumaDas(m, p, m.bia)).toEqual(nasDuas('403 aprovador_e_editor'));
  });
});

describe('A regra mudou para o título escapar → 422 e nada muda (D64 g)', () => {
  it('R25, R26 e R27: desativada; nem mudar o vencimento nem baixar para R$ 8.000,00 resolve', async () => {
    const m = await mesaDoReenvio();
    const t = await tituloRejeitado(m);
    await desativarRegras(m);
    expect(await recusaDoReenvio(m, t)).toBe(SEM_REGRA);
    const adiado = await vencimentoPor(m, t, m.caio);
    expect(await recusaDoReenvio(m, adiado)).toBe(SEM_REGRA);
    expect(await recusaDoReenvio(m, await corrigirValor(m, adiado, '8000.00'))).toBe(SEM_REGRA);
  });

  it('R28: o mínimo da regra subiu para R$ 10.000,00 → 422', async () => {
    const m = await mesaDoReenvio();
    const t = await tituloRejeitado(m);
    statusDe(await mudarRegra(m, { valorMinimo: '10000.00' }), 200);
    expect(await recusaDoReenvio(m, t)).toBe(SEM_REGRA);
  });

  it('R30 e R32: vale a outra regra ativa; rejeitada por ela e desativada, conta o retrato da última', async () => {
    const m = await mesaDoReenvio();
    const t = await tituloRejeitado(m);
    await desativarRegras(m);
    const niveis = [porPessoas(1, 1, [m.ana.usuarioId])];
    const r3 = await outraRegra(m, { valorMinimo: '1000.00', niveis });
    const segunda = await voltaParaAprovacao(m, t, { regra: r3 });

    // R$ 4.000,00 não cabe na R1, que rejeitou a nº 1, mas cabe na R3, que rejeitou a nº 2.
    const barato = await corrigirValor(m, await rejeitada(m, segunda), '4000.00');
    await desativarRegras(m);

    expect(await recusaDoReenvio(m, barato)).toBe(SEM_REGRA);
  });
});

/** Como a empresa fica sem o módulo contratado. */
const SEM_MODULO: readonly (readonly [string, (m: MesaDoReenvio) => Promise<unknown>])[] = [
  ['desligado', async (m) => contratarAprovacoes(m, false)],
  ['com a assinatura vencida', async (m) => encerrarAssinatura(m.assinaturaId)],
  [
    'vencido, e outro título aguardando (R37: efetivo, não contratado)',
    async (m) => {
      await lancarNaAlcada(m, '7000.00');
      await encerrarAssinatura(m.assinaturaId);
    },
  ],
];

describe('Módulo desligado', () => {
  it.each(SEM_MODULO)(
    'R34 a R37: %s → com regra, nunca abre; fora de toda regra, dispensa',
    async (_c, tirar) => {
      const m = await mesaDoReenvio();
      const t = await tituloRejeitado(m);
      const fora = await corrigirValor(m, await tituloRejeitado(m, '9100.00'), '4000.00');
      await tirar(m);

      expect(await recusaDoReenvio(m, t)).toBe(DESLIGADAS);
      const noMinimo = await corrigirValor(m, t, '5000.00');
      expect(await recusaDoReenvio(m, noMinimo)).toBe(DESLIGADAS);
      await dispensado(m, fora);
      await desativarRegras(m);
      expect(await recusaDoReenvio(m, noMinimo)).toBe(SEM_REGRA);
    },
  );

  it('R38: o módulo volta → o mesmo reenvio é aceito', async () => {
    const m = await mesaDoReenvio();
    const t = await tituloRejeitado(m);
    await contratarAprovacoes(m, false);
    expect(await recusaDoReenvio(m, t)).toBe(DESLIGADAS);
    await contratarAprovacoes(m, true);
    await voltaParaAprovacao(m, t);
  });
});

/** O dia, daqui a `dias` (negativo = passado), AAAA-MM-DD. */
const daqui = (dias: number): string => new Date(Date.now() + dias * 86_400_000).toISOString().slice(0, 10);

describe('Bordas', () => {
  it('R39: fornecedor, categoria e centro inativos e vencimento há 30 dias → pendente, sem mudar nada', async () => {
    const m = await mesaDoReenvio();
    const [categoriaId] = m.ref.categorias;
    const centroDeCustoId = m.ref.centroId;
    const t = await tituloRejeitado(m, '9000.00', {
      parcelamento: manual(parcela('9000.00', daqui(-30))),
      rateio: { modo: 'percentual', linhas: [{ categoriaId, centroDeCustoId, percentual: '100' }] },
    });
    await desativar('pessoas', m.ref.pessoaId);
    await desativar('categorias', categoriaId);
    await desativar('centros_custo', centroDeCustoId);
    const { t: depois } = await voltaParaAprovacao(m, t);
    expect(depois.parcelas[0]?.vencimento).toBe(daqui(-30));
  });

  it('R40: aberto, aguardando, liquidado ou cancelado → 409 transicao_invalida, com o status', async () => {
    const m = await mesaDoReenvio([[['ana']]]);
    const ps: EmDecisao[] = [];
    for (const v of ['9000.00', '9000.01', '9000.02', '9000.03']) ps.push(await lancarNaAlcada(m, v));
    const [aberto, aguardando, liquidado, cancelado] = ps;
    if (!aberto || !aguardando || !liquidado || !cancelado) throw new Error('faltou título');
    await aprovadaPor(m, aberto, m.ana);
    await aprovadaPor(m, liquidado, m.ana);
    await levarTituloA(liquidado.t.id, 'liquidado', (await tituloAgora(m, liquidado.t.id)).aprovadoEm);
    await cancelarOk({ ...m, t: cancelado.t });

    for (const [p, de] of [
      [aberto, 'aberto'],
      [aguardando, 'aguardando_aprovacao'],
      [liquidado, 'liquidado'],
      [cancelado, 'cancelado'],
    ] as const) {
      const t = await tituloAgora(m, p.t.id);
      const recusa = await recusada(t, async () => reenviar(m, t, { por: m.caio }));
      expect(recusa).toMatchObject({ status: 409, codigo: 'transicao_invalida', detalhes: { de } });
    }
  });

  it('R41: a versão de antes da correção → 409 estado_alterado, com a atual; também sem regra', async () => {
    const m = await mesaDoReenvio();
    const velho = await tituloRejeitado(m);
    const atual = await corrigirValor(m, velho, '4000.00');
    const pedir = async (): ReturnType<typeof recusada> =>
      recusada(atual, async () => reenviar(m, velho, { por: m.caio }));
    const esperada = { status: 409, codigo: 'estado_alterado', detalhes: { versao: atual.versao } };
    expect(await pedir()).toEqual(esperada);
    await desativarRegras(m);
    expect(await pedir()).toEqual(esperada);
  });

  it('R42: sem versão, versão inválida, com justificativa ou id que não é uuid → 400 validacao', async () => {
    const m = await mesaDoReenvio();
    const t = await tituloRejeitado(m);
    const { versao } = t;
    const caminho = `/titulos/${t.id}/reenviar-aprovacao`;
    for (const corpo of [{}, { versao: 0 }, { versao: '3' }, { versao, justificativa: 'Corrigi o valor' }]) {
      const recusa = await recusada(t, async () => enviar(m, caminho, { por: m.caio, corpo }));
      expect(recusa, JSON.stringify(corpo)).toMatchObject({ status: 400, codigo: 'validacao' });
    }
    const semId = await enviar(m, '/titulos/x/reenviar-aprovacao', { por: m.caio, corpo: { versao } });
    expect(recusaDe(semId)).toMatchObject({ status: 400, codigo: 'validacao' });
  });

  it.each(['9000.00', '4000.00'])(
    'R43: a mesma chave, com o título em %s → a mesma resposta e um efeito só',
    async (valor) => {
      const m = await mesaDoReenvio();
      const rejeitado = await tituloRejeitado(m);
      const t = valor === '9000.00' ? rejeitado : await corrigirValor(m, rejeitado, valor);
      const antes = (await eventosDaAprovacao(t.id)).length;
      const pedido = { por: m.caio, chave: novaChave('s57') };
      const primeira = statusDe(await reenviar(m, t, pedido), 200);
      const depois = await retratoDo(t.id);
      const segunda = await reenviar(m, t, pedido);
      expect([segunda.status, segunda.body]).toEqual([200, primeira.body]);
      expect(await retratoDo(t.id)).toEqual(depois);
      expect((await fotografar(t.id)).solicitacoes).toHaveLength(2);
      expect(await eventosDaAprovacao(t.id)).toHaveLength(antes + (valor === '9000.00' ? 1 : 0));
    },
  );
});

describe('Quem reenvia', () => {
  it('R19 e R20: sem titulos.editar ou sem titulos.ver → 403; R22: outra empresa → 404; sem sessão → 401', async () => {
    const [m, outra] = [await mesaDoReenvio(), await mesa()];
    const t = await tituloRejeitado(m);
    const { cega, leitora } = await semPermissao(m);
    expect(await recusaDoReenvio(m, t, { por: leitora })).toBe('403 sem_permissao');
    expect(await recusaDoReenvio(m, t, { por: cega })).toBe('403 sem_permissao');
    expect(await recusaDoReenvio(m, t, { por: outra.caio })).toBe('404 nao_encontrado');
    const rota = `/api/v1/titulos/${t.id}/reenviar-aprovacao`;
    expect((await request(m.app).post(rota).send({ versao: t.versao })).status).toBe(401);
  });

  it('R21: a permissão de Bia é retirada com a sessão aberta → 403 sem_permissao', async () => {
    const m = await mesaDoReenvio();
    const t = await tituloRejeitado(m);
    const corpo = { versao: 1, permissoesExtra: [] };
    statusDe(await alterar(m.app, m.bia.vinculoId, { sessao: m.caio.sessao, corpo }), 200);
    expect(await recusaDoReenvio(m, t, { por: m.bia })).toBe('403 sem_permissao');
  });
});

/** Grava a auditoria da ação e falha em seguida. */
function falharAoAuditar(acao: string): void {
  const registrar = Auditor.prototype.registrar.bind(new Auditor());
  vi.spyOn(Auditor.prototype, 'registrar').mockImplementation(async (tx, registro) => {
    await registrar(tx, registro);
    if (registro.acao === acao) throw new Error('falha forçada na auditoria');
  });
}

describe('Tudo ou nada', () => {
  it.each([
    ['aprovacao.abrir', '9000.00'],
    ['titulo.reenviar', '9000.00'],
    ['aprovacao.dispensar', '4000.00'],
    ['titulo.dispensar_aprovacao', '4000.00'],
  ])('R45: falha ao auditar %s → 500, segue rejeitado; a tentativa seguinte passa', async (acao, valor) => {
    const m = await mesaDoReenvio();
    const rejeitado = await tituloRejeitado(m);
    const abre = valor === '4000.00';
    const t = abre ? await corrigirValor(m, rejeitado, valor) : rejeitado;
    falharAoAuditar(acao);
    expect(await recusaDoReenvio(m, t)).toMatch(/^500 /);
    vi.restoreAllMocks();
    if (abre) await dispensado(m, t);
    else await voltaParaAprovacao(m, t);
  });
});

const ESTADOS: readonly (readonly [string, (m: MesaDoReenvio) => Promise<unknown>, contratado: boolean])[] = [
  ['contratado', async () => Promise.resolve(), true],
  ['desligado', async (m) => contratarAprovacoes(m, false), false],
  ['vencido', async (m) => encerrarAssinatura(m.assinaturaId), false],
];
const VALORES = ['1000.00', '2999.99', '3000.00', '4999.99', '5000.00', '9000.00', '9000.01'];

describe('Condição de aceite: com regra aplicável, nunca dispensa', () => {
  it.each(ESTADOS)(
    'módulo %s: em cada valor, abre só se nenhuma regra ativa alcança',
    async (_nome, por, contratado) => {
      const m = await mesaDoReenvio([[['ana']]]);
      const titulos: Titulo[] = [];
      for (const [i, valor] of VALORES.entries()) {
        const t = await tituloRejeitado(m, `90${String(10 + i)}.00`);
        titulos.push(await corrigirValor(m, t, valor));
      }
      // R1 a partir de R$ 5.000,00 e outra de R$ 3.000,00 a R$ 4.000,00: sobra um vão entre as duas.
      const niveis = [porPessoas(1, 1, [m.bia.usuarioId])];
      await outraRegra(m, { valorMinimo: '3000.00', valorMaximo: '4000.00', niveis });
      await por(m);

      for (const t of titulos) {
        const { rows } = await dono.query<{ alcanca: boolean }>(
          `select exists (select 1 from regras_aprovacao where organizacao_id = $1 and ativo
                             and $2::numeric between coalesce(valor_minimo, 0) and coalesce(valor_maximo, 1e12))
             as alcanca`,
          [m.ref.empresa, t.valorTotal],
        );
        const comRegra = contratado ? 'aguardando_aprovacao' : 'rejeitado';
        await reenviar(m, t, { por: m.caio });
        const { status } = await fotografar(t.id);
        expect(status, t.valorTotal).toBe(rows[0]?.alcanca === true ? comRegra : 'aberto');
      }
    },
  );
});
