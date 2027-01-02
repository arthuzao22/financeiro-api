// S8.2 · migration 10 recorrencias: o que o banco recusa no modelo (CHECKs, com os limites do domínio) e a
// conferência do COMMIT (rateio em 100%, valor desde o início, desconto menor que o valor).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FREQUENCIAS, MAXIMO_DO_INTERVALO } from '../../../domain/recorrencias/montador-de-frequencia.js';
import { MAXIMO_DE_OCORRENCIAS } from '../../../domain/recorrencias/fim-da-recorrencia.js';
import { STATUS_DA_RECORRENCIA } from '../../../domain/recorrencias/recorrencia.maquina.js';
import { comoApp, dono, encerrarPools, inserirAnalitica, inserirCentro } from './cenario-de-cadastros.js';
import {
  type Colunas,
  criarEmpresaDeTitulos,
  criarRecorrencia,
  type EmpresaDeTitulos,
  type Escrita,
  gerar,
  INICIO,
  inserirModelo,
  inserirRateioDe,
  inserirValorDe,
  mudando,
  mudar,
  sessaoDe,
} from './cenario-de-recorrencias.js';
import { recusaCom } from './cenario-do-livro.js';

let e: EmpresaDeTitulos;

beforeAll(async () => {
  e = await criarEmpresaDeTitulos();
});
afterAll(async () => {
  await encerrarPools();
});

const aCada = (intervalo: number | null, unidade_intervalo: string | null): Colunas => ({
  frequencia: 'personalizada',
  intervalo,
  unidade_intervalo,
});

/** Os textos entre aspas de uma constraint. */
const textosDe = (constraint: string): (string | undefined)[] =>
  [...constraint.matchAll(/'([a-z]+)'/g)].map((achado) => achado[1]);

describe('recorrências: limites de uma linha', () => {
  it.each<[string, Colunas]>([
    ['recorrencias_tipo_titulo_ck', { tipo_titulo: 'outro' }],
    ['recorrencias_descricao_ck', { descricao: ' \n' }],
    ['recorrencias_competencia_meses_ck', { competencia_meses: 1 }],
    ['recorrencias_competencia_meses_ck', { competencia_meses: -2 }],
    ['recorrencias_encargos_ck', { multa_pct: '100.0001' }],
    ['recorrencias_encargos_ck', { juros_mes_pct: '-0.0001' }],
    ['recorrencias_desconto_ck', { desconto_valor: '-1.00', desconto_dias: 1 }],
    ['recorrencias_desconto_ck', { desconto_valor: '1.00' }],
    ['recorrencias_desconto_ck', { desconto_dias: 5 }],
    ['recorrencias_desconto_ck', { desconto_valor: '1.00', desconto_dias: -1 }],
    ['recorrencias_desconto_ck', { desconto_valor: '1.00', desconto_dias: 366 }],
    ['recorrencias_frequencia_ck', { frequencia: 'diaria' }],
    ['recorrencias_intervalo_ck', { intervalo: 2, unidade_intervalo: 'meses' }],
    ['recorrencias_intervalo_ck', aCada(null, null)],
    ['recorrencias_intervalo_ck', aCada(2, null)],
    ['recorrencias_intervalo_ck', aCada(null, 'meses')],
    ['recorrencias_intervalo_ck', aCada(1, 'anos')],
    ['recorrencias_intervalo_ck', aCada(0, 'dias')],
    ['recorrencias_intervalo_ck', aCada(MAXIMO_DO_INTERVALO.dias + 1, 'dias')],
    ['recorrencias_intervalo_ck', aCada(MAXIMO_DO_INTERVALO.semanas + 1, 'semanas')],
    ['recorrencias_intervalo_ck', aCada(MAXIMO_DO_INTERVALO.meses + 1, 'meses')],
    ['recorrencias_dia_referencia_ck', { dia_referencia: 0 }],
    ['recorrencias_dia_referencia_ck', { dia_referencia: 32, inicio: '2027-01-31' }],
    ['recorrencias_dia_referencia_ck', { dia_referencia: 11 }],
    ['recorrencias_dia_referencia_ck', { dia_referencia: 10, frequencia: 'semanal' }],
    ['recorrencias_dia_referencia_ck', { dia_referencia: 10, ...aCada(2, 'semanas') }],
    ['recorrencias_dia_referencia_ck', { dia_referencia: 31, inicio: '2028-02-28' }],
    ['recorrencias_termino_ck', { fim: '2027-12-10', ocorrencias_max: 3 }],
    // Também violam recorrencias_termino_ck; o banco confere em ordem alfabética e para na primeira.
    ['recorrencias_proxima_data_ck', { fim: '2027-02-09' }],
    ['recorrencias_ocorrencias_geradas_ck', { ocorrencias_max: 0 }],
    ['recorrencias_termino_ck', { ocorrencias_max: MAXIMO_DE_OCORRENCIAS + 1 }],
    ['recorrencias_antecedencia_ck', { antecedencia_dias: -1 }],
    ['recorrencias_antecedencia_ck', { antecedencia_dias: 91 }],
    ['recorrencias_proxima_data_ck', { proxima_data: null }],
    ['recorrencias_proxima_data_ck', { proxima_data: '2027-02-09' }],
    ['recorrencias_proxima_data_ck', { proxima_data: '2027-03-10', fim: '2027-03-09' }],
    ['recorrencias_versao_ck', { versao: 0 }],
  ])('%s recusa %o', async (constraint, troca) => {
    const criando = comoApp(sessaoDe(e), async (x) => inserirModelo(e, x, troca));
    await expect(criando).rejects.toMatchObject({ code: '23514', constraint });
  });

  it.each<[string, Colunas]>([
    ['nas bordas dos dias', aCada(MAXIMO_DO_INTERVALO.dias, 'dias')],
    ['nas bordas das semanas', aCada(MAXIMO_DO_INTERVALO.semanas, 'semanas')],
    ['em meses, com o dia', { ...aCada(MAXIMO_DO_INTERVALO.meses, 'meses'), dia_referencia: 10 }],
    ['início em 28/02, sempre no fim do mês', { inicio: '2027-02-28', dia_referencia: 31 }],
    ['início em 29/02, no dia 30', { inicio: '2028-02-29', dia_referencia: 30, frequencia: 'anual' }],
    ['no máximo de ocorrências', { ocorrencias_max: MAXIMO_DE_OCORRENCIAS, antecedencia_dias: 90 }],
    ['uma data só', { fim: INICIO, antecedencia_dias: 0, competencia_meses: -1 }],
    ['desconto até o vencimento', { desconto_valor: '99.99', desconto_dias: 0, multa_pct: '100' }],
  ])('aceita %s', async (_caso, troca) => {
    await expect(criarRecorrencia(e, troca)).resolves.not.toBe('');
  });

  it('estados e frequências do banco são os do domínio', async () => {
    const { rows } = await dono.query<{ nome: string; texto: string }>(
      `select conname as nome, pg_get_constraintdef(oid) as texto from pg_constraint
        where conname in ('recorrencias_status_ck', 'recorrencias_frequencia_ck') order by conname`,
    );
    expect(rows.map(({ texto }) => textosDe(texto))).toEqual([[...FREQUENCIAS], [...STATUS_DA_RECORRENCIA]]);
  });
});

const NAO_FECHA = recusaCom('23514', 'o rateio precisa somar 100%');

describe('recorrências: a conferência do COMMIT', () => {
  const criando = async (partes: (id: string) => Escrita): Promise<unknown> =>
    comoApp(sessaoDe(e), async (x) => {
      const id = await inserirModelo(e, x);
      await partes(id)(x);
      return id;
    });

  it('sem rateio, com menos ou com mais de 100%, não grava', async () => {
    const comRateio =
      (...percentuais: string[]) =>
      (id: string): Escrita =>
      async (x) => {
        await inserirValorDe({ e, id }, x);
        for (const percentual of percentuais) {
          const categoria_id = await inserirAnalitica({ organizacaoId: e.organizacaoId });
          await inserirRateioDe({ e, id }, x, { percentual, categoria_id });
        }
      };
    for (const percentuais of [[], ['99.9999'], ['50', '50.0001']]) {
      await expect(criando(comRateio(...percentuais))).rejects.toMatchObject(NAO_FECHA);
    }
    await expect(criando(comRateio('33.3333', '33.3333', '33.3334'))).resolves.not.toBe('');
  });

  it('apagar o rateio sem repor é recusado', async () => {
    const id = await criarRecorrencia(e);
    const apagando = comoApp(sessaoDe(e), async (x) =>
      x.query(`delete from recorrencia_rateios where recorrencia_id = $1`, [id]),
    );
    await expect(apagando).rejects.toMatchObject(NAO_FECHA);
  });

  it('percentual zero ou acima de 100 e destino repetido são recusados na linha', async () => {
    const constraint = 'recorrencia_rateios_percentual_ck';
    for (const percentual of ['0', '100.0001']) {
      const gravando = criando((id) => async (x) => inserirRateioDe({ e, id }, x, { percentual }));
      await expect(gravando).rejects.toMatchObject({ code: '23514', constraint });
    }
    const centro_custo_id = await inserirCentro({ organizacaoId: e.organizacaoId });
    for (const destino of [{}, { centro_custo_id }]) {
      const repetindo = criando((id) => async (x) => {
        await inserirRateioDe({ e, id }, x, { percentual: '50', ...destino });
        await inserirRateioDe({ e, id }, x, { percentual: '50', ...destino });
      });
      const repetido = { code: '23505', constraint: 'recorrencia_rateios_destino_uk' };
      await expect(repetindo).rejects.toMatchObject(repetido);
    }
  });

  it('até 100 linhas de rateio: 101 são recusadas', async () => {
    const centros: string[] = [];
    for (let n = 0; n < 101; n++) centros.push(await inserirCentro({ organizacaoId: e.organizacaoId }));
    const comLinhas =
      (quantas: number, primeira: string) => async (id: string, x: Parameters<Escrita>[0]) => {
        await inserirValorDe({ e, id }, x);
        for (const [n, centro_custo_id] of centros.slice(0, quantas).entries()) {
          await inserirRateioDe({ e, id }, x, { centro_custo_id, percentual: n === 0 ? primeira : '0.9' });
        }
      };
    const cem = comLinhas(100, '10.9');
    const centoEUma = comLinhas(101, '10');
    await expect(criando((id) => async (x) => cem(id, x))).resolves.not.toBe('');
    await expect(criando((id) => async (x) => centoEUma(id, x))).rejects.toMatchObject(NAO_FECHA);
  });

  it('precisa de valor desde o início; data repetida e valor zero são recusados', async () => {
    const semInicio = recusaCom('23514', 'falta o valor desde o início');
    const so =
      (...valores: Colunas[]) =>
      (id: string): Escrita =>
      async (x) => {
        await inserirRateioDe({ e, id }, x);
        for (const valor of valores) await inserirValorDe({ e, id }, x, valor);
      };
    await expect(criando(so())).rejects.toMatchObject(semInicio);
    await expect(criando(so({ vigente_desde: '2027-02-11' }))).rejects.toMatchObject(semInicio);
    const repetido = { code: '23505', constraint: 'recorrencia_valores_vigencia_uk' };
    await expect(criando(so({}, { valor: '200.00' }))).rejects.toMatchObject(repetido);
    const zero = { code: '23514', constraint: 'recorrencia_valores_valor_ck' };
    await expect(criando(so({ valor: '0' }))).rejects.toMatchObject(zero);
  });

  it('antecipar o início sem valor para ele é recusado; com o valor, passa', async () => {
    const id = await criarRecorrencia(e);
    const antes = { inicio: '2027-01-10', proxima_data: '2027-01-10' };
    const semInicio = recusaCom('23514', 'falta o valor desde o início');
    await expect(comoApp(sessaoDe(e), mudando(id, antes))).rejects.toMatchObject(semInicio);
    const comValor = comoApp(sessaoDe(e), async (x) => {
      await mudar(id, antes, x);
      await inserirValorDe({ e, id }, x, { vigente_desde: '2027-01-10' });
    });
    await expect(comValor).resolves.toBeUndefined();
  });
});

describe('recorrências: desconto menor que todo valor ainda a usar', () => {
  const RECUSA = recusaCom('23514', 'o desconto precisa ser menor que o valor');
  const comDesconto = { desconto_valor: '60.00', desconto_dias: 5 };

  it('recusa o desconto igual ao valor e o valor futuro que não passa do desconto', async () => {
    const igual = criarRecorrencia(e, { desconto_valor: '100.00', desconto_dias: 0 });
    await expect(igual).rejects.toMatchObject(RECUSA);
    const id = await criarRecorrencia(e, comDesconto);
    const futuro = comoApp(sessaoDe(e), async (x) =>
      inserirValorDe({ e, id }, x, { valor: '60.00', vigente_desde: '2027-08-10' }),
    );
    await expect(futuro).rejects.toMatchObject(RECUSA);
    const corrigindo = comoApp(sessaoDe(e), async (x) =>
      x.query(`update recorrencia_valores set valor = 60 where recorrencia_id = $1`, [id]),
    );
    await expect(corrigindo).rejects.toMatchObject(RECUSA);
  });

  it('o valor que já ficou para trás não impede', async () => {
    const id = await criarRecorrencia(e);
    await comoApp(sessaoDe(e), async (x) =>
      inserirValorDe({ e, id }, x, { valor: '300.00', vigente_desde: '2027-03-10' }),
    );
    const desconto = { desconto_valor: '200.00', desconto_dias: 0 };
    await expect(comoApp(sessaoDe(e), mudando(id, desconto))).rejects.toMatchObject(RECUSA);
    await gerar({ e, id }, { data: INICIO, proxima: '2027-03-10' });
    await expect(comoApp(sessaoDe(e), mudando(id, desconto))).resolves.toBe(1);
  });
});
