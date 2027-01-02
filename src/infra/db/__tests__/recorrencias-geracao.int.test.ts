// S8.2 · migration 10 recorrencias: a geração pelo sistema. Uma data nunca gera duas vezes (RN-11), o título
// nasce com os impedidos da recorrência (RN-08, D115 c), e edição e geração ficam em fila.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  comoApp,
  dono,
  emCorridaComoApp,
  encerrarPools,
  type Executor,
  inserirAnalitica,
} from './cenario-de-cadastros.js';
import {
  type Alvo,
  type Colunas,
  criarEmpresaDeTitulos,
  criarRecorrencia,
  criarUsuario,
  type EmpresaDeTitulos,
  type Escrita,
  gerando,
  gerar,
  INICIO,
  inserirRateioDe,
  mudando,
  mudar,
  registrarGeracao,
  sessaoDe,
  SISTEMA,
  situacaoDe,
} from './cenario-de-recorrencias.js';
import { inserirTituloDa } from './cenario-de-titulos.js';
import { recusaCom } from './cenario-do-livro.js';

const CANCELADA = { status: 'cancelada', proxima_data: null };
const MARCO = '2027-03-10';
const ABRIL = '2027-04-10';
const FORA_DA_VEZ = recusaCom('42501', 'só se gera a próxima data de uma recorrência ativa');
const NAO_ACOMPANHA = recusaCom('42501', 'o contador e a próxima data não acompanham');
const SEM_IMPEDIDOS = recusaCom('42501', 'o título não traz o tipo, o criador e os editores');
const NASCE_COM_EDITOR = recusaCom('42501', 'título nasce sem edição sensível');

let e: EmpresaDeTitulos;
let alvo: Alvo;
let joao: string;

beforeEach(async () => {
  e = await criarEmpresaDeTitulos();
  alvo = { e, id: await criarRecorrencia(e) };
  joao = await criarUsuario();
});
afterAll(async () => {
  await encerrarPools();
});

async function titulos(): Promise<number> {
  const { rows } = await dono.query<{ n: number }>(
    `select count(*)::int as n from titulos where organizacao_id = $1`,
    [e.organizacaoId],
  );
  return rows[0]?.n ?? -1;
}

describe('recorrências: gerar', () => {
  it('uma data por vez, na ordem; a última encerra', async () => {
    const id = await criarRecorrencia(e, { ocorrencias_max: 2 });
    await gerar({ e, id }, { data: INICIO, proxima: MARCO });
    expect(await situacaoDe(id)).toMatchObject({ status: 'ativa', geradas: 1, proxima: MARCO });
    await gerar({ e, id }, { data: MARCO, proxima: null });
    expect(await situacaoDe(id)).toMatchObject({ status: 'encerrada', geradas: 2, proxima: null });
  });

  it('várias datas na mesma transação', async () => {
    await comoApp(SISTEMA, async (x) => {
      await gerando(alvo, { data: INICIO, proxima: MARCO })(x);
      await gerando(alvo, { data: MARCO, proxima: ABRIL })(x);
    });
    expect(await situacaoDe(alvo.id)).toMatchObject({ geradas: 2, proxima: ABRIL });
  });

  it('data pulada, repetida ou já passada é recusada, e o título volta atrás', async () => {
    await gerar(alvo, { data: INICIO, proxima: MARCO });
    for (const data of [INICIO, ABRIL]) {
      await expect(gerar(alvo, { data, proxima: ABRIL })).rejects.toMatchObject(FORA_DA_VEZ);
    }
    expect(await titulos()).toBe(1);
  });

  it('a pausada não gera; passado o limite de ocorrências, também não', async () => {
    await comoApp(sessaoDe(e), mudando(alvo.id, { status: 'pausada' }));
    await expect(gerar(alvo, { data: INICIO, proxima: MARCO })).rejects.toMatchObject(FORA_DA_VEZ);
    const id = await criarRecorrencia(e, { ocorrencias_max: 1 });
    const constraint = 'recorrencias_ocorrencias_geradas_ck';
    const aMais = gerar({ e, id }, { data: INICIO, proxima: MARCO });
    await expect(aMais).rejects.toMatchObject({ code: '23514', constraint });
  });

  it('contador e próxima data acompanham as gerações, nos dois sentidos', async () => {
    const semContar: Escrita = async (x) => {
      const titulo_id = await inserirTituloDa(e, {}, x);
      await registrarGeracao(alvo, x, { data_referencia: INICIO, titulo_id });
      await mudar(alvo.id, { proxima_data: MARCO }, x);
    };
    await expect(comoApp(SISTEMA, semContar)).rejects.toMatchObject(NAO_ACOMPANHA);
    const contando = mudando(alvo.id, { ocorrencias_geradas: 1 });
    await expect(comoApp(sessaoDe(e), contando)).rejects.toMatchObject(NAO_ACOMPANHA);
    await gerar(alvo, { data: INICIO, proxima: MARCO });
    const voltando = mudando(alvo.id, { proxima_data: INICIO });
    await expect(comoApp(sessaoDe(e), voltando)).rejects.toMatchObject(NAO_ACOMPANHA);
  });

  it('o mesmo título não serve a duas gerações', async () => {
    const outro = { e, id: await criarRecorrencia(e) };
    const duasVezes = comoApp(SISTEMA, async (x) => {
      const titulo_id = await inserirTituloDa(e, {}, x);
      for (const qual of [alvo, outro]) {
        await registrarGeracao(qual, x, { data_referencia: INICIO, titulo_id });
      }
    });
    const constraint = 'recorrencia_geracoes_titulo_uk';
    await expect(duasVezes).rejects.toMatchObject({ code: '23505', constraint });
  });
});

describe('recorrências: o título nasce com os impedidos', () => {
  beforeEach(async () => {
    await comoApp(sessaoDe(e, joao), mudando(alvo.id, { editores_sensiveis: [joao] }));
  });

  it('com o criador e os editores da recorrência, entra', async () => {
    const titulo = { editoresSensiveis: [joao] };
    const id = await gerar(alvo, { data: INICIO, proxima: MARCO, titulo });
    const { rows } = await dono.query<Colunas>(
      `select criado_por, editores_sensiveis from titulos where id = $1`,
      [id],
    );
    expect(rows).toEqual([{ criado_por: e.usuarioId, editores_sensiveis: [joao] }]);
  });

  it('sem um editor, com outro criador ou de outro tipo, é recusado', async () => {
    const editoresSensiveis = [joao];
    const outro = { criadoPor: joao, editoresSensiveis };
    for (const titulo of [{}, outro, { tipo: 'receber', editoresSensiveis }]) {
      const gerada = gerar(alvo, { data: INICIO, proxima: MARCO, titulo });
      await expect(gerada).rejects.toMatchObject(SEM_IMPEDIDOS);
    }
  });

  it('quem está na sessão continua sem criar título com editores; o dono também', async () => {
    const criar: Escrita = async (x) => inserirTituloDa(e, { editoresSensiveis: [joao] }, x);
    await expect(comoApp(sessaoDe(e), criar)).rejects.toMatchObject(NASCE_COM_EDITOR);
    await expect(criar(dono)).rejects.toMatchObject(NASCE_COM_EDITOR);
  });
});

describe('recorrências: corridas', () => {
  const gerarInicio = (): Escrita => gerando(alvo, { data: INICIO, proxima: MARCO });

  it('dois jobs na mesma data: o segundo espera e é recusado', async () => {
    const lado = { contexto: SISTEMA, executar: gerarInicio() };
    expect(await emCorridaComoApp(lado, lado)).toMatchObject(FORA_DA_VEZ);
    expect(await titulos()).toBe(1);
  });

  it('João muda o valor enquanto o job gera: o título sem ele é recusado', async () => {
    const editar: Escrita = mudando(alvo.id, { multa_pct: '2', editores_sensiveis: [joao] });
    const erro = await emCorridaComoApp(
      { contexto: sessaoDe(e, joao), executar: editar },
      { contexto: SISTEMA, executar: gerarInicio() },
    );
    expect(erro).toMatchObject(SEM_IMPEDIDOS);
    expect(await titulos()).toBe(0);
  });

  it('duas trocas de rateio para categorias diferentes não somam 200%', async () => {
    const categorias = [
      await inserirAnalitica({ organizacaoId: e.organizacaoId }),
      await inserirAnalitica({ organizacaoId: e.organizacaoId }),
    ];
    const [primeiro, segundo] = categorias.map((categoria_id) => ({
      contexto: sessaoDe(e),
      executar: async (x: Executor): Promise<void> => {
        await x.query(`delete from recorrencia_rateios where recorrencia_id = $1`, [alvo.id]);
        await inserirRateioDe(alvo, x, { categoria_id });
      },
    }));
    if (primeiro === undefined || segundo === undefined) throw new Error('faltou um lado da corrida');
    const erro = await emCorridaComoApp(primeiro, segundo);
    expect(erro).toMatchObject(recusaCom('23514', 'o rateio precisa somar 100%'));
  });

  it('mudar o rateio espera quem está com a recorrência travada', async () => {
    const cancelar = { contexto: sessaoDe(e), executar: mudando(alvo.id, CANCELADA) };
    const inserir: Escrita = async (x) => inserirRateioDe(alvo, x);
    const erro = await emCorridaComoApp(cancelar, { contexto: sessaoDe(e), executar: inserir });
    expect(erro).toMatchObject(recusaCom('42501', 'recorrência cancelada ou encerrada não muda'));
  });
});
