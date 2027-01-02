// S8.2 · migration 10 recorrencias: estados, bloqueio, quem fez edição sensível (RN-08, RN-10, D115 c) e a
// correção do valor.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { comoApp, dono, encerrarPools, inserirConta, inserirPessoa } from './cenario-de-cadastros.js';
import {
  type Alvo,
  type Colunas,
  criarEmpresaDeTitulos,
  criarRecorrencia,
  criarUsuario,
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
  SISTEMA,
  situacaoDe,
} from './cenario-de-recorrencias.js';
import { recusaCom } from './cenario-do-livro.js';

const FINAL = recusaCom('42501', 'recorrência cancelada ou encerrada não muda');
const SEM_EDITOR = recusaCom('42501', 'mudar campo sensível exige registrar o editor');
const EDITOR_ALHEIO = recusaCom('42501', 'a edição sensível é do usuário da sessão');
const SEM_LIMPAR = recusaCom('42501', 'mudar a próxima data exige limpar o bloqueio e a confirmação');
const ENCERRADA = { status: 'encerrada', proxima_data: null };
const CANCELADA = { status: 'cancelada', proxima_data: null };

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

const pelaAna = async (escrita: Escrita): Promise<unknown> => comoApp(sessaoDe(e), escrita);
const peloJoao = async (escrita: Escrita): Promise<unknown> => comoApp(sessaoDe(e, joao), escrita);

const trocarRateio: Escrita = async (x) => {
  await x.query(`delete from recorrencia_rateios where recorrencia_id = $1`, [alvo.id]);
  await inserirRateioDe(alvo, x);
};
const valorDe =
  (criado_por: string, valor = '900.00'): Escrita =>
  async (x) =>
    inserirValorDe(alvo, x, { criado_por, valor, vigente_desde: '2027-05-10' });
const corrigirValor =
  (valor: string): Escrita =>
  async (x) =>
    x.query(`update recorrencia_valores set valor = $2 where recorrencia_id = $1`, [alvo.id, valor]);

describe('recorrências: estados', () => {
  it.each<[string, Colunas]>([
    ['outro estado', { status: 'pausada' }],
    ['com geração', { ocorrencias_geradas: 1 }],
    ['com editor', { editores_sensiveis: ['00000000-0000-4000-8000-000000000001'] }],
  ])('não nasce %s', async (_caso, troca) => {
    const criando = pelaAna(async (x) => inserirModelo(e, x, troca));
    await expect(criando).rejects.toMatchObject(recusaCom('42501', 'nasce ativa, sem geração e sem edição'));
  });

  it('pausa, volta e é cancelada; a pausada não encerra', async () => {
    await pelaAna(mudando(alvo.id, { status: 'pausada' }));
    const encerrar = comoApp(SISTEMA, mudando(alvo.id, ENCERRADA));
    await expect(encerrar).rejects.toMatchObject(recusaCom('42501', 'pausada só volta a ativa'));
    await pelaAna(mudando(alvo.id, { status: 'ativa', proxima_data: '2027-04-10' }));
    await pelaAna(mudando(alvo.id, CANCELADA));
    expect(await situacaoDe(alvo.id)).toMatchObject({ status: 'cancelada', proxima: null, geradas: 0 });
  });

  it('viva exige próxima data; cancelada e encerrada não têm', async () => {
    const constraint = 'recorrencias_proxima_data_ck';
    for (const troca of [{ proxima_data: null }, { status: 'cancelada' }, { status: 'encerrada' }]) {
      await expect(pelaAna(mudando(alvo.id, troca))).rejects.toMatchObject({ code: '23514', constraint });
    }
  });

  it.each([
    ['cancelada', CANCELADA],
    ['encerrada', ENCERRADA],
  ])('%s é final: nem ela, nem o rateio, nem o valor mudam, para ninguém', async (_caso, fim) => {
    await comoApp(SISTEMA, mudando(alvo.id, fim));
    const escritas = [
      mudando(alvo.id, { descricao: 'Outra' }),
      mudando(alvo.id, { status: 'ativa', proxima_data: INICIO }),
      trocarRateio,
      valorDe(e.usuarioId),
      corrigirValor('50.00'),
    ];
    for (const escrita of escritas) await expect(pelaAna(escrita)).rejects.toMatchObject(FINAL);
    await expect(mudar(alvo.id, { descricao: 'Outra' }, dono)).rejects.toMatchObject(FINAL);
  });
});

describe('recorrências: geração bloqueada (D115 b)', () => {
  const desde = async (): Promise<Date | undefined> => {
    const { rows } = await dono.query<{ em: Date }>(
      `select bloqueada_em as em from recorrencias where id = $1`,
      [alvo.id],
    );
    return rows[0]?.em;
  };
  const bloquear = async (bloqueio_codigo: string | null): Promise<unknown> =>
    comoApp(SISTEMA, mudando(alvo.id, { bloqueio_codigo }));

  it('o banco guarda desde quando, e repetir o mesmo motivo não muda a data', async () => {
    await bloquear('possivel_duplicidade');
    const primeira = await desde();
    expect(primeira).toBeInstanceOf(Date);
    await bloquear('possivel_duplicidade');
    expect(await desde()).toEqual(primeira);
    await bloquear('cadastro_inativo');
    expect(await desde()).not.toEqual(primeira);
    await bloquear(null);
    expect(await desde()).toBeNull();
  });

  it('só a ativa fica bloqueada, e só pela próxima data: pausar, cancelar e pular exigem limpar', async () => {
    await bloquear('possivel_duplicidade');
    const constraint = 'recorrencias_bloqueio_ck';
    const pausando = pelaAna(mudando(alvo.id, { status: 'pausada' }));
    await expect(pausando).rejects.toMatchObject({ code: '23514', constraint });
    for (const troca of [CANCELADA, { proxima_data: '2027-03-10' }]) {
      await expect(pelaAna(mudando(alvo.id, troca))).rejects.toMatchObject(SEM_LIMPAR);
    }
    await pelaAna(mudando(alvo.id, { status: 'pausada', bloqueio_codigo: null }));
    expect(await situacaoDe(alvo.id)).toMatchObject({ status: 'pausada', bloqueada: false });
    await expect(bloquear('Motivo livre')).rejects.toMatchObject({ code: '23514', constraint });
  });

  const confirmacao = (por: string, duplicidade_justificativa = 'São dois contratos'): Colunas => ({
    bloqueio_codigo: null,
    duplicidade_confirmada_por: por,
    duplicidade_justificativa,
  });

  it('quem confirma é o usuário da sessão, com justificativa; o sistema não confirma', async () => {
    await bloquear('possivel_duplicidade');
    const alheia = recusaCom('42501', 'quem confirma a duplicidade é o usuário da sessão');
    await expect(pelaAna(mudando(alvo.id, confirmacao(joao)))).rejects.toMatchObject(alheia);
    const peloSistema = comoApp(SISTEMA, mudando(alvo.id, confirmacao(joao)));
    await expect(peloSistema).rejects.toMatchObject(alheia);
    const constraint = 'recorrencias_duplicidade_ck';
    for (const texto of ['curta   \n   ', 'x'.repeat(501)]) {
      const gravando = peloJoao(mudando(alvo.id, confirmacao(joao, texto)));
      await expect(gravando).rejects.toMatchObject({ code: '23514', constraint });
    }
    await peloJoao(mudando(alvo.id, confirmacao(joao)));
    await expect(pelaAna(mudando(alvo.id, { status: 'pausada' }))).rejects.toMatchObject({ constraint });
  });

  it('a confirmação vale só para a data: some ao gerar, e pular exige limpar', async () => {
    await peloJoao(mudando(alvo.id, confirmacao(joao)));
    const pulando = pelaAna(mudando(alvo.id, { proxima_data: '2027-03-10' }));
    await expect(pulando).rejects.toMatchObject(SEM_LIMPAR);
    await gerar(alvo, { data: INICIO, proxima: '2027-03-10' });
    const { rows } = await dono.query<Colunas>(
      `select duplicidade_confirmada_por as por from recorrencias where id = $1`,
      [alvo.id],
    );
    expect(rows).toEqual([{ por: null }]);
  });
});

describe('recorrências: quem fez edição sensível', () => {
  const sensiveis = async (): Promise<[string, Colunas][]> => [
    ['pessoa', { pessoa_id: await inserirPessoa({ organizacaoId: e.organizacaoId, ehFornecedor: true }) }],
    ['multa', { multa_pct: '2' }],
    ['juros', { juros_mes_pct: '1' }],
    ['desconto', { desconto_valor: '1.00', desconto_dias: 3 }],
    ['frequência', { frequencia: 'anual' }],
    ['intervalo', { frequencia: 'personalizada', intervalo: 2, unidade_intervalo: 'meses' }],
    ['dia de referência', { dia_referencia: 10 }],
    ['início', { inicio: '2027-02-12', proxima_data: '2027-02-12' }],
    ['fim', { fim: '2027-12-10' }],
    ['quantidade', { ocorrencias_max: 12 }],
  ];

  it('cada campo sensível exige quem criou ou quem está na lista', async () => {
    for (const [campo, troca] of await sensiveis()) {
      await expect(peloJoao(mudando(alvo.id, troca)), campo).rejects.toMatchObject(SEM_EDITOR);
      await expect(comoApp(SISTEMA, mudando(alvo.id, troca)), campo).rejects.toMatchObject(SEM_EDITOR);
    }
    await peloJoao(mudando(alvo.id, { multa_pct: '2', editores_sensiveis: [joao] }));
    await peloJoao(mudando(alvo.id, { multa_pct: '3' }));
    await pelaAna(mudando(alvo.id, { multa_pct: '4' }));
    expect(await situacaoDe(alvo.id)).toMatchObject({ editores: [joao] });
  });

  it('cada coluna sozinha conta: intervalo, unidade e prazo do desconto', async () => {
    const id = await criarRecorrencia(e, {
      frequencia: 'personalizada',
      intervalo: 2,
      unidade_intervalo: 'semanas',
      desconto_valor: '10.00',
      desconto_dias: 5,
    });
    for (const troca of [{ intervalo: 1 }, { unidade_intervalo: 'meses' }, { desconto_dias: 0 }]) {
      await expect(peloJoao(mudando(id, troca))).rejects.toMatchObject(SEM_EDITOR);
    }
  });

  it('avançar a próxima data é livre; voltar exige quem criou ou quem está na lista', async () => {
    await peloJoao(mudando(alvo.id, { proxima_data: '2027-04-10' }));
    const voltar = { proxima_data: '2027-03-10' };
    await expect(peloJoao(mudando(alvo.id, voltar))).rejects.toMatchObject(SEM_EDITOR);
    await expect(pelaAna(mudando(alvo.id, voltar))).resolves.toBe(1);
  });

  it('rateio e valor também: antes de entrar na lista, João não muda nenhum', async () => {
    for (const escrita of [trocarRateio, valorDe(joao), corrigirValor('50.00')]) {
      await expect(peloJoao(escrita)).rejects.toMatchObject(SEM_EDITOR);
    }
    await peloJoao(async (x) => {
      await mudar(alvo.id, { editores_sensiveis: [joao] }, x);
      await trocarRateio(x);
      await valorDe(joao, '9000.00')(x);
    });
    expect(await situacaoDe(alvo.id)).toMatchObject({ editores: [joao] });
  });

  it('descrição, conta, competência, antecedência e pausa não são sensíveis', async () => {
    const conta_prevista_id = await inserirConta({ organizacaoId: e.organizacaoId });
    const livres = { descricao: 'Galpão', conta_prevista_id, competencia_meses: -1, antecedencia_dias: 20 };
    await peloJoao(mudando(alvo.id, livres));
    await peloJoao(mudando(alvo.id, { status: 'pausada' }));
    expect(await situacaoDe(alvo.id)).toMatchObject({ status: 'pausada', editores: [] });
  });

  it('a lista só cresce, com o usuário da sessão: ninguém entra por outro nem sai', async () => {
    const maria = await criarUsuario();
    await peloJoao(mudando(alvo.id, { editores_sensiveis: [joao] }));
    for (const lista of [[], [maria], [joao, maria, maria], [maria, joao], [joao, joao]]) {
      const trocando = peloJoao(mudando(alvo.id, { editores_sensiveis: lista }));
      await expect(trocando).rejects.toMatchObject(EDITOR_ALHEIO);
    }
    const peloSistema = comoApp(SISTEMA, mudando(alvo.id, { editores_sensiveis: [] }));
    await expect(peloSistema).rejects.toMatchObject(EDITOR_ALHEIO);
    await comoApp(sessaoDe(e, maria), mudando(alvo.id, { editores_sensiveis: [joao, maria] }));
    expect(await situacaoDe(alvo.id)).toMatchObject({ editores: [joao, maria] });
  });
});

describe('recorrências: corrigir o valor', () => {
  it('corrige enquanto nenhum título saiu a partir da vigência; depois, só com outra linha', async () => {
    await pelaAna(corrigirValor('120.00'));
    await gerar(alvo, { data: INICIO, proxima: '2027-03-10' });
    const usado = recusaCom('42501', 'valor já usado em título gerado não muda');
    await expect(pelaAna(corrigirValor('130.00'))).rejects.toMatchObject(usado);
    await pelaAna(valorDe(e.usuarioId, '130.00'));
    // Reajuste com data anterior ao título que já saiu: entra outra linha, e o título fica como está.
    const retroativo = { valor: '125.00', vigente_desde: '2027-02-01' };
    await expect(pelaAna(async (x) => inserirValorDe(alvo, x, retroativo))).resolves.not.toBe('');
    const futuro: Escrita = async (x) =>
      x.query(
        `update recorrencia_valores set valor = 140 where recorrencia_id = $1 and vigente_desde = '2027-05-10'`,
        [alvo.id],
      );
    await expect(pelaAna(futuro)).resolves.toMatchObject({ rowCount: 1 });
  });
});
