// S8.4 · os títulos que a recorrência gera, no Postgres real (D120 a a d, h; D114 a D116; RN-08, RN-11).
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { montarDestinosDeRecorrencia } from '../../../composicao/geracao-de-recorrencias.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { dono, encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { EnfileiradorEmMemoria } from '../../../infra/jobs/__tests__/enfileirador-em-memoria.js';
import { assinar, banco, criarGrupo, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { aprovar, mesaNa } from '../../aprovacoes/__tests__/apoio-de-decisoes.js';
import { eventosPara } from '../../aprovacoes/__tests__/apoio-de-avisos.js';
import { cenaDaAlcada, regraNa, solicitacoesNa } from '../../titulos/__tests__/apoio-de-alcada.js';
import { type Referencias, referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import { agindo, criada, HOJE, INICIO, mudar, recorrenciaDe, texto } from './apoio-das-recorrencias.js';
import {
  auditadasEm,
  datasDa,
  geradosDa,
  gerarNoDia,
  pedidosDa,
  situacaoDa,
  titulosNa,
  workerEm,
} from './apoio-da-geracao.js';

let app: Express;
let ref: Referencias;
beforeAll(async () => {
  app = novaApp();
  ref = await referencias(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** O dia 10 de `meses` depois do início. */
const mes = (meses: number): string => texto(INICIO.somarMeses(meses));
const meses = (quantos: number): string[] => Array.from({ length: quantos }, (_nada, indice) => mes(indice));

describe('datas', () => {
  it('12 ocorrências = 12 títulos, um por vez; a última encerra, e rodar de novo não gera', async () => {
    const r = await criada(app, ref, { descricao: 'Doze', valor: '1201.00', ocorrenciasMax: 12 });
    for (const indice of Array.from({ length: 12 }).keys()) {
      await gerarNoDia(ref, r.id, INICIO.somarMeses(indice));
      await gerarNoDia(ref, r.id, INICIO.somarMeses(indice));
      expect(await datasDa(r.id)).toHaveLength(indice + 1);
    }
    expect(await datasDa(r.id)).toEqual(meses(12));
    const fim = { status: 'encerrada', geradas: 12, proxima: null, bloqueio: null, versao: 13 };
    expect(await situacaoDa(r.id)).toEqual(fim);
    await gerarNoDia(ref, r.id, INICIO.somarMeses(24));
    expect(await situacaoDa(r.id)).toEqual(fim);
    const acoes = (await auditadasEm(r.id)).map(({ acao }) => acao);
    expect(acoes).toEqual(
      [...Array.from({ length: 12 }, () => 'recorrencia.gerar')].toSpliced(11, 0, 'recorrencia.encerrar'),
    );
  });

  it('antecedência: nada na véspera do prazo, e no dia sai', async () => {
    const r = await criada(app, ref, { valor: '1202.00', antecedenciaDias: 5 });
    await gerarNoDia(ref, r.id, INICIO.somarDias(-6));
    expect(await datasDa(r.id)).toEqual([]);
    await gerarNoDia(ref, r.id, INICIO.somarDias(-5));
    expect(await datasDa(r.id)).toEqual([mes(0)]);
  });

  it('atrasadas até 30 dias: todas de uma vez, com o vencimento original, e encerra pela data final', async () => {
    const semanas = [0, 7, 14, 21].map((dias) => texto(INICIO.somarDias(dias)));
    const r = await criada(app, ref, { valor: '1203.00', frequencia: 'semanal', fim: semanas[3] });
    await gerarNoDia(ref, r.id, INICIO.somarDias(30));
    expect(await datasDa(r.id)).toEqual(semanas);
    expect(await situacaoDa(r.id)).toMatchObject({ status: 'encerrada', geradas: 4, proxima: null });
  });

  it('pular a 2ª: com quantidade 3, o término anda e saem 3; com data final, não anda e saem 2', async () => {
    const agir = agindo(app, ref);
    const datasSem2a = async (termino: object): Promise<string[]> => {
      const r = await criada(app, ref, termino);
      await gerarNoDia(ref, r.id, INICIO);
      const pular = { versao: 2, data: mes(1), justificativa: 'Este mês não tem' };
      recorrenciaDe(await agir(r.id, 'pular', pular));
      for (const indice of [2, 3]) await gerarNoDia(ref, r.id, INICIO.somarMeses(indice));
      expect(await situacaoDa(r.id)).toMatchObject({ status: 'encerrada', proxima: null });
      return datasDa(r.id);
    };
    expect(await datasSem2a({ valor: '1208.00', ocorrenciasMax: 3 })).toEqual([mes(0), mes(2), mes(3)]);
    expect(await datasSem2a({ valor: '1209.00', fim: mes(2) })).toEqual([mes(0), mes(2)]);
  });

  it('dia 31: o mês curto vence no último dia, e o seguinte volta ao 31', async () => {
    const janeiro = HOJE.somarMeses(12).ano;
    const inicio = `${String(janeiro)}-01-31`;
    const r = await criada(app, ref, { valor: '1204.00', inicio, ocorrenciasMax: 4 });
    const fimDeJaneiro = DataDeNegocio.deTexto(inicio);
    for (const indice of [0, 1, 2, 3]) await gerarNoDia(ref, r.id, fimDeJaneiro.somarMeses(indice));
    const fevereiro = texto(DataDeNegocio.deCampos(janeiro, 3, 1).somarDias(-1));
    const ano = String(janeiro);
    expect(await datasDa(r.id)).toEqual([inicio, fevereiro, `${ano}-03-31`, `${ano}-04-30`]);
  });

  it('até 100 por execução; o resto sai na seguinte', async () => {
    const intervalo = { unidade: 'dias', quantidade: 1 };
    // Com 90 dias de antecedência, as 101 cabem no prazo sem atraso longo.
    const diaria = { frequencia: 'personalizada', intervalo, ocorrenciasMax: 101, antecedenciaDias: 90 };
    const r = await criada(app, ref, { ...diaria, valor: '1205.00' });
    const worker = workerEm(INICIO.somarDias(20));
    await worker.gerar(ref, r.id);
    expect(await situacaoDa(r.id)).toMatchObject({ status: 'ativa', geradas: 100 });
    await worker.gerar(ref, r.id);
    expect(await situacaoDa(r.id)).toMatchObject({ status: 'encerrada', geradas: 101 });
  }, 60_000);

  it('pausada não gera; retomada não gera o que venceu na pausa', async () => {
    const r = await criada(app, ref, { valor: '1206.00', inicio: texto(HOJE), ocorrenciasMax: 2 });
    const agir = agindo(app, ref);
    await agir(r.id, 'pausar', { versao: 1 });
    await gerarNoDia(ref, r.id, HOJE.somarMeses(3));
    expect(await situacaoDa(r.id)).toMatchObject({ status: 'pausada', geradas: 0, versao: 2 });
    await dono.query(`update recorrencias set proxima_data = $2::date where id = $1`, [
      r.id,
      texto(HOJE.somarMeses(1)),
    ]);
    await agir(r.id, 'retomar', { versao: 2 });
    await gerarNoDia(ref, r.id, HOJE.somarMeses(1));
    expect(await datasDa(r.id)).toEqual([texto(HOJE.somarMeses(1))]);
  });
});

describe('o título', () => {
  it('leva o modelo: valor que muda no meio, competência anterior, desconto, conta e rateio em centavos', async () => {
    const r = await criada(app, ref, {
      descricao: 'Energia',
      valor: '100.01',
      competencia: 'mes_anterior',
      contaPrevistaId: ref.contaId,
      encargos: { multa: '2', jurosAoMes: '1', desconto: '5.00', descontoDias: 3 },
      antecedenciaDias: 3,
      ocorrenciasMax: 3,
      rateio: [
        { categoriaId: ref.categorias[0], percentual: '50' },
        { categoriaId: ref.categorias[1], centroDeCustoId: ref.centroId, percentual: '50' },
      ],
    });
    const corpo = { versao: 1, valor: '200.00', vigenteDesde: mes(1) };
    await mudar(app, ref.sessao, { metodo: 'post', url: `/${r.id}/valores`, corpo });
    for (const indice of [0, 1, 2]) await gerarNoDia(ref, r.id, INICIO.somarMeses(indice));
    const gerados = await geradosDa(r.id);
    const esperado = (indice: number, valor: string): object => ({
      vencimento: mes(indice),
      data: mes(indice),
      valor,
      competencia: mes(indice - 1).slice(0, 7),
      status: 'aberto',
      descontoAte: texto(INICIO.somarMeses(indice).somarDias(-3)),
    });
    expect(gerados).toMatchObject([esperado(0, '100.01'), esperado(1, '200.00'), esperado(2, '200.00')]);
    const { rows } = await dono.query(
      `select t.criado_por, t.editores_sensiveis, p.conta_prevista_id as conta, p.numero,
              (select array_agg(x.valor::text order by x.id) from titulo_rateios x where x.titulo_id = t.id) as rateio
         from titulos t join parcelas p on p.titulo_id = t.id where t.id = $1`,
      [gerados[0]?.id],
    );
    expect(rows).toEqual([
      {
        criado_por: ref.usuarioId,
        editores_sensiveis: [],
        conta: ref.contaId,
        numero: 1,
        rateio: ['50.00', '50.01'],
      },
    ]);
  });

  it('RN-18: o sistema audita o título, com a origem, e a geração', async () => {
    const r = await criada(app, ref, { valor: '1207.00' });
    await gerarNoDia(ref, r.id, INICIO);
    const [titulo] = await geradosDa(r.id);
    expect(await auditadasEm(titulo?.id ?? '')).toMatchObject([
      {
        acao: 'titulo.criar',
        usuario: null,
        depois: { confirmouDuplicidade: false, recorrencia: { id: r.id, data: mes(0) } },
      },
    ]);
    expect(await auditadasEm(r.id)).toEqual([
      {
        acao: 'recorrencia.gerar',
        usuario: null,
        antes: { proximaData: mes(0), ocorrenciasGeradas: 0, versao: 1 },
        depois: {
          proximaData: mes(1),
          ocorrenciasGeradas: 1,
          versao: 2,
          data: mes(0),
          tituloId: titulo?.id,
        },
      },
    ]);
  });

  it('a receber: nasce aberto, sem aprovação', async () => {
    const r = await criada(app, ref, { tipo: 'receber', valor: '9999.00' });
    await gerarNoDia(ref, r.id, INICIO);
    expect(await geradosDa(r.id)).toMatchObject([{ status: 'aberto', valor: '9999.00' }]);
  });
});

describe('alçada (RN-09, RN-11): a do dia da geração', () => {
  it('RN-08: aguarda aprovação; quem criou e quem mudou o valor não aprovam, outra pessoa sim', async () => {
    const m = await mesaNa(app);
    const r = await criada(app, m.ref, { valor: '4000.00', ocorrenciasMax: 1 });
    await dono.query(
      `update organizacao_usuarios set permissoes_extra = array_append(permissoes_extra, 'recorrencias.gerenciar')
        where organizacao_id = $1 and usuario_id = $2`,
      [m.ref.empresa, m.ana.usuarioId],
    );
    const url = `/${r.id}/valores/${r.valores[0]?.id ?? ''}`;
    const corpo = { versao: 1, valor: '9000.00' };
    const mudou = await mudar(app, m.ana.sessao, { metodo: 'patch', url, corpo });
    expect(mudou.status, JSON.stringify(mudou.body)).toBe(200);

    await gerarNoDia(m.ref, r.id, INICIO);
    const [titulo] = await geradosDa(r.id);
    expect(titulo?.status).toBe('aguardando_aprovacao');
    const [solicitacao] = await solicitacoesNa(m.ref.empresa);
    expect(solicitacao).toMatchObject({ titulo_id: titulo?.id, motivo: 'criacao', status: 'pendente' });
    expect(await eventosPara(m.ref.empresa, ['aprovacao.aberta'])).toMatchObject([
      { agregadoId: solicitacao?.id, payload: { motivo: 'criacao', autorId: null } },
    ]);
    const id = solicitacao?.id ?? '';
    expect((await aprovar(m, id, m.caio)).status).toBe(403);
    expect((await aprovar(m, id, m.ana)).status).toBe(403);
    expect((await aprovar(m, id, m.bia)).status).toBe(200);
    expect(await geradosDa(r.id)).toMatchObject([{ status: 'aberto' }]);
  });

  it('o módulo contratado pelo grupo vale no worker, onde não há empresa na sessão', async () => {
    const dela = await referencias(app);
    const { grupoId } = await criarGrupo();
    await banco.comSistema(
      async (tx) =>
        tx.$executeRaw`update organizacoes set grupo_id = ${grupoId}::uuid where id = ${dela.empresa}::uuid`,
    );
    await assinar({ grupoId }, { modulos: ['aprovacoes', 'grupos'] });
    await regraNa({ app, ref: dela });
    const r = await criada(app, dela, { valor: '9000.00' });
    await gerarNoDia(dela, r.id, INICIO);
    expect(await geradosDa(r.id)).toMatchObject([{ status: 'aguardando_aprovacao' }]);
  });

  it('a regra de outra empresa não alcança', async () => {
    const comRegra = await cenaDaAlcada(app);
    await regraNa(comRegra, { valorMinimo: '1.00' });
    const r = await criada(app, ref, { valor: '9001.00' });
    await gerarNoDia(ref, r.id, INICIO);
    expect(await geradosDa(r.id)).toMatchObject([{ status: 'aberto' }]);
    expect(await solicitacoesNa(comRegra.ref.empresa)).toEqual([]);
  });
});

describe('empresas', () => {
  it('suspensa não gera; reativada, gera o atraso. A chave de outra empresa não acha nada', async () => {
    const dela = await referencias(app);
    // A segunda data entra no prazo antes de a primeira ter atraso longo.
    const r = await criada(app, dela, { antecedenciaDias: 5 });
    const dia = INICIO.somarDias(28);
    const mudarStatus = async (status: string): Promise<unknown> =>
      banco.comSistema(
        async (tx) =>
          tx.$executeRaw`update organizacoes set status = ${status} where id = ${dela.empresa}::uuid`,
      );
    await mudarStatus('suspensa');
    await gerarNoDia(dela, r.id, dia);
    expect(await titulosNa(dela)).toBe(0);
    await mudarStatus('ativa');
    await gerarNoDia(ref, r.id, dia);
    expect(await titulosNa(dela)).toBe(0);
    await gerarNoDia(dela, r.id, dia);
    expect(await datasDa(r.id)).toEqual(meses(2));
  });

  it('o hoje é o da empresa: em Kiritimati o prazo chega um dia antes', async () => {
    const dela = await referencias(app);
    await dono.query(`update organizacoes set fuso = 'Pacific/Kiritimati' where id = $1`, [dela.empresa]);
    const r = await criada(app, dela);
    // 05h de Brasília do dia anterior já são 22h lá; a partir das 07h, é o dia seguinte.
    await gerarNoDia(dela, r.id, INICIO.somarDias(-1));
    expect(await datasDa(r.id)).toEqual([]);
    await gerarNoDia(dela, r.id, INICIO);
    expect(await datasDa(r.id)).toEqual([mes(0)]);
  });
});

describe('geração na hora (D117 i)', () => {
  it('criar no prazo pede pelo outbox, e a tarefa gera; fora do prazo, não pede', async () => {
    const dela = await referencias(app);
    const longe = await criada(app, dela);
    expect(await pedidosDa(longe.id)).toBe(0);
    const r = await criada(app, dela, { inicio: texto(HOJE), valor: '77.00' });
    const [evento] = await eventosPara(dela.empresa, ['recorrencia.a_gerar']);
    expect(evento).toMatchObject({ agregadoId: r.id, organizacaoId: dela.empresa, payload: {} });
    const fila = new EnfileiradorEmMemoria();
    const destinos = new Map(montarDestinosDeRecorrencia(fila));
    if (evento !== undefined) await destinos.get(evento.tipo)?.entregar(evento);
    expect(fila.pedidos).toMatchObject([{ dados: { organizacaoId: dela.empresa, id: r.id } }]);
    await workerEm(HOJE).gerar({ empresa: fila.pedidos[0]?.dados.organizacaoId ?? '' }, r.id);
    expect(await datasDa(r.id)).toEqual([texto(HOJE)]);
  });

  it('editar, mudar e corrigir o valor, retomar e pular pedem quando a data fica no prazo', async () => {
    const r = await criada(app, ref, { valor: '1210.00', inicio: texto(HOJE), antecedenciaDias: 90 });
    expect(await pedidosDa(r.id)).toBe(1);
    const agir = agindo(app, ref);
    const passos: [string, () => Promise<{ readonly ok: boolean }>, number][] = [
      [
        'editar',
        async () =>
          mudar(app, ref.sessao, { metodo: 'patch', url: `/${r.id}`, corpo: { versao: 1, descricao: 'B' } }),
        2,
      ],
      [
        'sem mudança',
        async () =>
          mudar(app, ref.sessao, { metodo: 'patch', url: `/${r.id}`, corpo: { versao: 2, descricao: 'B' } }),
        2,
      ],
      [
        'valor novo',
        async () =>
          mudar(app, ref.sessao, {
            metodo: 'post',
            url: `/${r.id}/valores`,
            corpo: { versao: 2, valor: '1211.00', vigenteDesde: texto(HOJE.somarMeses(1)) },
          }),
        3,
      ],
      [
        'corrigir',
        async () =>
          mudar(app, ref.sessao, {
            metodo: 'patch',
            url: `/${r.id}/valores/${r.valores[0]?.id ?? ''}`,
            corpo: { versao: 3, valor: '1212.00' },
          }),
        4,
      ],
      ['pausar', async () => agir(r.id, 'pausar', { versao: 4 }), 4],
      ['retomar', async () => agir(r.id, 'retomar', { versao: 5 }), 5],
      [
        'pular',
        async () => agir(r.id, 'pular', { versao: 6, data: texto(HOJE), justificativa: 'Este mês não tem' }),
        6,
      ],
      ['cancelar', async () => agir(r.id, 'cancelar', { versao: 7 }), 6],
    ];
    for (const [nome, passo, pedidos] of passos) {
      const { ok } = await passo();
      expect([nome, ok, await pedidosDa(r.id)]).toEqual([nome, true, pedidos]);
    }
  });

  it('a conta prevista nova não muda o que já saiu, e o título seguinte a leva', async () => {
    const r = await criada(app, ref, { valor: '1213.00' });
    await gerarNoDia(ref, r.id, INICIO);
    const contaPrevistaId = await inserirConta({ organizacaoId: ref.empresa });
    const corpo = { versao: 2, contaPrevistaId };
    recorrenciaDe(await mudar(app, ref.sessao, { metodo: 'patch', url: `/${r.id}`, corpo }));
    await gerarNoDia(ref, r.id, INICIO.somarMeses(1));
    const { rows } = await dono.query<{ conta: string | null }>(
      `select p.conta_prevista_id as conta from parcelas p join recorrencia_geracoes g on g.titulo_id = p.titulo_id
        where g.recorrencia_id = $1 order by g.data_referencia`,
      [r.id],
    );
    expect(rows.map(({ conta }) => conta)).toEqual([null, contaPrevistaId]);
  });
});
