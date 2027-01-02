// S8.F1 · migration 10b recorrencias_atraso (D121): quem libera o atraso longo, até quando, e pular as atrasadas.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { comoApp, dono, emCorridaComoApp, encerrarPools } from './cenario-de-cadastros.js';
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
  inserirModelo,
  mudando,
  mudar,
  sessaoDe,
  SISTEMA,
  situacaoDe,
} from './cenario-de-recorrencias.js';
import { recusaCom } from './cenario-do-livro.js';

const DIA_MS = 86_400_000;
/** O dia em UTC, como o gatilho conta. */
const emDias = (dias: number): string => new Date(Date.now() + dias * DIA_MS).toISOString().slice(0, 10);

const ATRASADA = emDias(-95);
const SEGUINTE = emDias(-65);
const HOJE = emDias(0);
const FUTURA = emDias(25);
const BLOQUEIO = 'atraso_a_conferir';
const SO_PESSOA = recusaCom('42501', 'quem libera o atraso é o usuário da sessão');
const SO_ATIVA = recusaCom('42501', 'só a recorrência ativa tem o atraso liberado');
const SO_AVANCA = recusaCom('42501', 'a liberação do atraso só avança, e no máximo até hoje');
const SEM_LIMPAR = recusaCom('42501', 'mudar a próxima data exige limpar o bloqueio e a confirmação');

const liberacao = (ate: string | null = HOJE): Colunas => ({
  atraso_liberado_ate: ate,
  bloqueio_codigo: null,
});
const PULO = {
  proxima_data: FUTURA,
  bloqueio_codigo: null,
  duplicidade_confirmada_por: null,
  duplicidade_justificativa: null,
};

let e: EmpresaDeTitulos;
let alvo: Alvo;
let joao: string;

const peloSistema = async (escrita: Escrita): Promise<unknown> => comoApp(SISTEMA, escrita);
/** João não criou a recorrência: liberar e pular não são edição sensível. */
const peloJoao = async (escrita: Escrita): Promise<unknown> => comoApp(sessaoDe(e, joao), escrita);

beforeEach(async () => {
  e = await criarEmpresaDeTitulos();
  alvo = { e, id: await criarRecorrencia(e, { inicio: ATRASADA }) };
  joao = await criarUsuario();
  await peloSistema(mudando(alvo.id, { bloqueio_codigo: BLOQUEIO }));
});
afterAll(async () => {
  await encerrarPools();
});

async function liberadoAte(): Promise<string | null | undefined> {
  const { rows } = await dono.query<{ ate: string | null }>(
    `select atraso_liberado_ate::text as ate from recorrencias where id = $1`,
    [alvo.id],
  );
  return rows[0]?.ate;
}

describe('recorrências: liberar o atraso', () => {
  it('a pessoa libera e limpa o bloqueio no mesmo UPDATE; o sistema gera todas, e a liberação fica', async () => {
    expect(await peloJoao(mudando(alvo.id, liberacao()))).toBe(1);
    expect(await situacaoDe(alvo.id)).toMatchObject({ bloqueada: false, proxima: ATRASADA, editores: [] });
    await gerar(alvo, { data: ATRASADA, proxima: SEGUINTE });
    await gerar(alvo, { data: SEGUINTE, proxima: FUTURA });
    expect(await situacaoDe(alvo.id)).toMatchObject({ geradas: 2, proxima: FUTURA });
    await peloJoao(mudando(alvo.id, { status: 'pausada' }));
    await peloJoao(mudando(alvo.id, { status: 'cancelada', proxima_data: null }));
    expect(await liberadoAte()).toBe(HOJE);
  });

  it('a confirmação de duplicidade libera no mesmo UPDATE (D121 e)', async () => {
    const confirmacao = { duplicidade_confirmada_por: joao, duplicidade_justificativa: 'São dois contratos' };
    await peloJoao(mudando(alvo.id, { ...liberacao(ATRASADA), ...confirmacao }));
    expect(await liberadoAte()).toBe(ATRASADA);
  });

  it('o sistema não libera, nem levando um usuário; o dono sem sessão também não', async () => {
    for (const quem of [SISTEMA, { ...sessaoDe(e), sistema: true }]) {
      await expect(comoApp(quem, mudando(alvo.id, liberacao()))).rejects.toMatchObject(SO_PESSOA);
    }
    await expect(mudar(alvo.id, liberacao(), dono)).rejects.toMatchObject(SO_PESSOA);
  });

  it('outra empresa não alcança, e somente leitura não grava', async () => {
    const outra = await criarEmpresaDeTitulos();
    expect(await comoApp(sessaoDe(outra), mudando(alvo.id, liberacao()))).toBe(0);
    const lendo = comoApp({ ...sessaoDe(e), somenteLeitura: true }, mudando(alvo.id, liberacao()));
    await expect(lendo).rejects.toMatchObject(recusaCom('42501', 'row-level security'));
  });

  it('só avança: não volta nem some; repetir a mesma data passa', async () => {
    await peloJoao(mudando(alvo.id, liberacao(SEGUINTE)));
    for (const ate of [ATRASADA, null]) {
      await expect(peloJoao(mudando(alvo.id, liberacao(ate)))).rejects.toMatchObject(SO_AVANCA);
    }
    for (const ate of [SEGUINTE, HOJE]) expect(await peloJoao(mudando(alvo.id, liberacao(ate)))).toBe(1);
  });

  it('vai até o dia seguinte em UTC, o hoje do fuso mais adiantado', async () => {
    for (const ate of [emDias(2), 'infinity']) {
      await expect(peloJoao(mudando(alvo.id, liberacao(ate)))).rejects.toMatchObject(SO_AVANCA);
    }
    expect(await peloJoao(mudando(alvo.id, liberacao(emDias(1))))).toBe(1);
  });

  it('só na ativa: nem na pausada, nem ao pausar ou retomar no mesmo UPDATE', async () => {
    const pausar = { status: 'pausada', bloqueio_codigo: null };
    await expect(peloJoao(mudando(alvo.id, { ...liberacao(), ...pausar }))).rejects.toMatchObject(SO_ATIVA);
    await peloJoao(mudando(alvo.id, pausar));
    for (const troca of [liberacao(), { ...liberacao(), status: 'ativa' }]) {
      await expect(peloJoao(mudando(alvo.id, troca))).rejects.toMatchObject(SO_ATIVA);
    }
  });

  it('nasce nula: sem GRANT no INSERT, e nem o dono cria já liberada', async () => {
    const liberada = { atraso_liberado_ate: HOJE };
    const criando = comoApp(sessaoDe(e), async (x) => inserirModelo(e, x, liberada));
    await expect(criando).rejects.toMatchObject(recusaCom('42501', 'permission denied'));
    const peloDono = inserirModelo(e, dono, liberada);
    await expect(peloDono).rejects.toMatchObject(recusaCom('42501', 'nasce ativa, sem geração e sem edição'));
  });
});

describe('recorrências: pular as atrasadas', () => {
  it('salta várias datas limpando o bloqueio; o contador e a liberação não mudam', async () => {
    await expect(peloJoao(mudando(alvo.id, { proxima_data: FUTURA }))).rejects.toMatchObject(SEM_LIMPAR);
    expect(await peloJoao(mudando(alvo.id, PULO))).toBe(1);
    const depois = { status: 'ativa', proxima: FUTURA, geradas: 0, bloqueada: false, editores: [] };
    expect(await situacaoDe(alvo.id)).toMatchObject(depois);
    expect(await liberadoAte()).toBeNull();
  });

  it('depois de já ter gerado, o contador continua igual às gerações', async () => {
    await peloSistema(mudando(alvo.id, { bloqueio_codigo: null }));
    await gerar(alvo, { data: ATRASADA, proxima: SEGUINTE });
    await peloSistema(mudando(alvo.id, { bloqueio_codigo: BLOQUEIO }));
    await peloJoao(mudando(alvo.id, PULO));
    expect(await situacaoDe(alvo.id)).toMatchObject({ geradas: 1, proxima: FUTURA });
  });

  it('sem data que sobre, pular encerra', async () => {
    await peloJoao(mudando(alvo.id, { ...PULO, proxima_data: null, status: 'encerrada' }));
    expect(await situacaoDe(alvo.id)).toMatchObject({ status: 'encerrada', proxima: null, geradas: 0 });
  });
});

describe('recorrências: corridas do atraso', () => {
  it('pular enquanto o job gera a data liberada: o job espera, e a data pulada não gera', async () => {
    await peloJoao(mudando(alvo.id, liberacao()));
    const erro = await emCorridaComoApp(
      { contexto: sessaoDe(e, joao), executar: mudando(alvo.id, PULO) },
      { contexto: SISTEMA, executar: gerando(alvo, { data: ATRASADA, proxima: SEGUINTE }) },
    );
    expect(erro).toMatchObject(recusaCom('42501', 'só se gera a próxima data de uma recorrência ativa'));
    expect(await situacaoDe(alvo.id)).toMatchObject({ geradas: 0, proxima: FUTURA });
  });

  it('duas liberações: a segunda espera e não faz a primeira voltar', async () => {
    const lado = (ate: string): { contexto: ReturnType<typeof sessaoDe>; executar: Escrita } => ({
      contexto: sessaoDe(e, joao),
      executar: mudando(alvo.id, liberacao(ate)),
    });
    expect(await emCorridaComoApp(lado(HOJE), lado(SEGUINTE))).toMatchObject(SO_AVANCA);
    expect(await liberadoAte()).toBe(HOJE);
  });
});
