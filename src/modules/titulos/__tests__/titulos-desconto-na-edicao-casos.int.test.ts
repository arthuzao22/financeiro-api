// S6.F6 (D94, RN-17) · o desconto na edição junto com o resto: chave repetida, duplicidade confirmada,
// partes iguais e o caminho que a regra fecha (editar para 999,99 e receber 0,01).
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { auditadasEm } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { semGravar } from '../../baixas/__tests__/apoio-do-comprovante.js';
import { tituloAReceber } from '../../baixas/__tests__/apoio-de-recebimento.js';
import {
  cenaDePagamento,
  pagarOk,
  recusada as baixaRecusada,
  vencerReserva,
} from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { statusDe } from './apoio-de-corridas.js';
import {
  ativas,
  type Auditoria,
  auditoriasDaEdicao,
  type CenaComTitulo,
  corpoUnico,
  criarNa,
  editar,
  editarOk,
  gravadoDo,
  iguais,
  manual,
  parcela,
  parcelaEm,
  recusada,
  recusaDe,
} from './apoio-de-edicao.js';
import { existente } from './apoio-de-titulos.js';
import { referencias, tituloDe } from './cenario-de-titulos.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const VENCIMENTO = '2027-01-10';
const JUSTIFICATIVA = 'Desconto combinado com o cliente';
const EXIGIDA = {
  status: 422,
  codigo: 'justificativa_obrigatoria',
  detalhes: { minimo: 10, motivos: ['desconto_criado_ou_aumentado'] },
};

const comDesconto = (desconto: string, descontoAte = '2027-01-05'): object => ({
  encargos: { multa: '2', jurosAoMes: '1', desconto, descontoAte },
});

/** R$ 1.000,00 a receber numa parcela, com o que vier em `extra`. */
async function cenaDe(extra: object = {}): Promise<CenaComTitulo> {
  const ref = await referencias(app);
  const cena = { app, ref };
  const corpo = { ...corpoUnico(ref, '1000.00', VENCIMENTO), tipo: 'receber', ...extra };
  return { ...cena, t: await criarNa(cena, corpo) };
}

const doTitulo = async (id: string): Promise<Auditoria[]> =>
  (await auditoriasDaEdicao(id)).filter(({ entidade_id: entidade }) => entidade === id);

describe('a mesma Idempotency-Key', () => {
  it('devolve a edição gravada sem auditar de novo; outra justificativa é outro pedido', async () => {
    const { t, ref } = await cenaDe();
    const chave = novaChave('titulos');
    const corpo = { versao: t.versao, ...comDesconto('999.99'), justificativa: JUSTIFICATIVA };
    const primeira = statusDe(await editar(app, ref.sessao, { id: t.id, corpo, chave }), 200);
    const gravado = await gravadoDo(t.id);

    const repetida = statusDe(await editar(app, ref.sessao, { id: t.id, corpo, chave }), 200);
    expect(repetida.body).toEqual(primeira.body);
    const outra = { ...corpo, justificativa: 'Outro motivo qualquer' };
    const conflito = await editar(app, ref.sessao, { id: t.id, corpo: outra, chave });
    expect(recusaDe(conflito)).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    await vencerReserva(chave);
    const vencida = await editar(app, ref.sessao, { id: t.id, corpo, chave });
    expect(recusaDe(vencida)).toMatchObject({ status: 409, codigo: 'estado_alterado' });
    expect(await gravadoDo(t.id)).toEqual(gravado);
  });

  it('a recusa também se repete; com a justificativa, só com chave nova', async () => {
    const { t, ref } = await cenaDe();
    const chave = novaChave('titulos');
    const corpo = { versao: t.versao, ...comDesconto('999.99') };
    const pedido = { id: t.id, corpo, chave };
    const recusas = [await editar(app, ref.sessao, pedido), await editar(app, ref.sessao, pedido)];
    expect(recusas.map(recusaDe)).toEqual([EXIGIDA, EXIGIDA]);
    const justificada = { ...corpo, justificativa: JUSTIFICATIVA };
    const mesmaChave = await editar(app, ref.sessao, { id: t.id, corpo: justificada, chave });
    expect(recusaDe(mesmaChave)).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    const nova = statusDe(await editar(app, ref.sessao, { id: t.id, corpo: justificada }), 200);
    expect(parcelaEm(tituloDe(nova), 0).encargos.desconto).toBe('999.99');
  });
});

describe('desconto com possível duplicidade (RN-07b)', () => {
  it('cada exigência com o seu erro; com as duas, o texto fica nas duas auditorias', async () => {
    const cena = await cenaDe({ parcelamento: manual(parcela('900.00', VENCIMENTO)) });
    const par = { valor: '1000.00', vencimento: VENCIMENTO };
    const { tituloId, parcelaId } = await existente(cena.ref, { ...par, tipo: 'receber' });
    const corpo = {
      ...comDesconto('50.00'),
      parcelamento: manual(parcela('1000.00', VENCIMENTO, parcelaEm(cena.t, 0).id)),
    };
    const justificativa = JUSTIFICATIVA;
    const confirmarDuplicidade = true;

    expect(await recusada(cena, corpo)).toEqual(EXIGIDA);
    const soJustificada = await recusada(cena, { ...corpo, justificativa });
    expect(soJustificada).toMatchObject({ status: 422, codigo: 'possivel_duplicidade' });
    const soConfirmada = await recusada(cena, { ...corpo, confirmarDuplicidade });
    expect(soConfirmada).toMatchObject({ status: 422, codigo: 'justificativa_obrigatoria' });

    await editarOk(cena, { ...corpo, confirmarDuplicidade, justificativa: ` ${justificativa} ` });
    const [edicao, confirmacao, ...resto] = await doTitulo(cena.t.id);
    expect(resto).toEqual([]);
    expect(edicao).toMatchObject({
      acao: 'titulo.editar',
      depois: { confirmouDuplicidade: true, justificativa, parcelas: [{ desconto: '50.00' }] },
    });
    expect(confirmacao).toMatchObject({ acao: 'titulo.confirmar_duplicidade' });
    expect(confirmacao?.depois).toEqual({
      justificativa,
      existentes: [{ tituloId, parcelaId, numero: 1, ...par }],
      haMais: false,
    });
  });

  it('justificar o desconto não registra confirmação de duplicidade', async () => {
    const cena = await cenaDe();
    await editarOk(cena, { ...comDesconto('50.00'), justificativa: JUSTIFICATIVA });
    const auditorias = await doTitulo(cena.t.id);
    expect(auditorias).toMatchObject([
      { acao: 'titulo.editar', depois: { confirmouDuplicidade: false, justificativa: JUSTIFICATIVA } },
    ]);
  });
});

describe('partes iguais com desconto', () => {
  const emTres = async (): Promise<CenaComTitulo> =>
    cenaDe({ parcelamento: iguais('1000.00', 3), ...comDesconto('50.00') });

  it('mais parcelas com o mesmo desconto exige; as quatro ficam com 50,00', async () => {
    const cena = await emTres();
    const emQuatro = { parcelamento: iguais('1000.00', 4) };
    expect(await recusada(cena, emQuatro)).toEqual(EXIGIDA);
    const t = await editarOk(cena, { ...emQuatro, justificativa: JUSTIFICATIVA });
    expect(ativas(t).map(({ encargos }) => encargos.desconto)).toEqual(Array(4).fill('50.00'));
    const [edicao] = await doTitulo(t.id);
    expect(edicao?.depois).toMatchObject({ justificativa: JUSTIFICATIVA });
  });

  it('o desconto somado cai, mas o de alguma parcela sobe: exige', async () => {
    const cena = await emTres();
    // De 3 × 50,00 = 150,00 para 2 × 60,00 e 4 × 30,00, as duas 120,00.
    const casos = [
      { parcelamento: iguais('1000.00', 2), ...comDesconto('60.00') },
      { parcelamento: iguais('1000.00', 4), ...comDesconto('30.00') },
    ];
    for (const corpo of casos) expect(await recusada(cena, corpo)).toEqual(EXIGIDA);
  });

  it('mais parcelas sem desconto, ou menos com o mesmo, não exige', async () => {
    const semNenhum = await emTres();
    const t = await editarOk(semNenhum, { parcelamento: iguais('1000.00', 4), encargos: null });
    expect(ativas(t).map(({ encargos }) => encargos.desconto)).toEqual(Array(4).fill('0.00'));
    const cena = await emTres();
    const duas = await editarOk(cena, { parcelamento: iguais('1000.00', 2) });
    expect(await recusada(cena, { parcelamento: iguais('1000.00', 3) }, duas)).toEqual(EXIGIDA);
  });
});

describe('editar o desconto e receber um centavo (D89 e D94)', () => {
  it('sem justificativa não passa por nenhum dos dois lados; com ela na edição, recebe 0,01', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await tituloAReceber(cena);
    const recebido = { valorPago: '0.01', desconto: '999.99', dataEfetiva: '2026-12-10' };
    const edicao = { versao: titulo.versao, ...comDesconto('999.99', '2026-12-10') };
    const recusaDaBaixa = {
      status: 422,
      codigo: 'justificativa_obrigatoria',
      detalhes: { motivo: 'desconto_acima_do_sugerido', sugerido: '0.00', informado: '999.99' },
    };
    const alvo = { titulo, corpo: recebido };
    expect(await baixaRecusada(cena, alvo)).toMatchObject(recusaDaBaixa);
    const editarTitulo = async (corpo: object): ReturnType<typeof editar> =>
      editar(app, cena.sessao, { id: titulo.tituloId, corpo });
    expect(await semGravar(cena, async () => editarTitulo(edicao))).toEqual(EXIGIDA);

    const editado = statusDe(await editarTitulo({ ...edicao, justificativa: JUSTIFICATIVA }), 200);
    const depois = { ...titulo, versao: tituloDe(editado).versao };
    const foraDoPrazo = { ...alvo, titulo: depois, corpo: { ...recebido, dataEfetiva: '2026-12-11' } };
    expect(await baixaRecusada(cena, foraDoPrazo)).toMatchObject(recusaDaBaixa);
    const { baixa } = await pagarOk(cena, depois, recebido);
    expect(baixa.principal).toBe('1000.00');
    const [auditada] = await auditadasEm(baixa.id);
    expect(auditada).toMatchObject({ encargosSugeridos: { desconto: '999.99' }, valorPago: '0.01' });
    expect(auditada).not.toHaveProperty('justificativa');
    const [daEdicao] = await doTitulo(titulo.tituloId);
    expect(daEdicao).toMatchObject({ depois: { justificativa: JUSTIFICATIVA } });
  });
});
