// S6.4f2 · QA: o comprovante anexado e tirado depois do pagamento (D78 b a e): qual baixa aceita, quem pode e os
// tetos.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { lancar, transferencia } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { cancelarTitulo } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { encerrarTudo, erroSemRequestId, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { arquivoNa } from '../../titulos/__tests__/apoio-de-documentos.js';
import {
  anexar,
  anexoDo,
  anexosComuns,
  comprovanteNa,
  comprovar,
  estornar,
  FANTASMA,
  noLivro,
  resultado,
  semGravar,
  tirar,
  vinculosDe,
} from './apoio-do-comprovante.js';
import { novoMembro } from './apoio-do-pedido-de-excesso.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  novoTitulo,
  pagarOk,
  type Registrada,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool, e o Postgres tem 100 conexões. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const INTEGRAL = { valorPago: '1000.00' };
const PARCIAL = { valorPago: '100.00' };
const SEM_PERMISSAO = { status: 403, codigo: 'sem_permissao' };
const CANCELADO = { status: 422, codigo: 'titulo_cancelado', detalhes: {} };

interface Paga {
  readonly cena: CenaDePagamento;
  readonly tituloId: string;
  readonly registrada: Registrada;
  readonly movimentacaoId: string;
}

async function comBaixa(): Promise<Paga> {
  const cena = await cenaDePagamento({}, app);
  const titulo = await novoTitulo(cena);
  const registrada = await pagarOk(cena, titulo, INTEGRAL);
  return { cena, tituloId: titulo.tituloId, registrada, movimentacaoId: registrada.baixa.id };
}

describe('D78 b: qual movimentação aceita comprovante', () => {
  it('estorno, transferência, outro título, outra empresa e inexistente → a mesma resposta', async () => {
    const { cena, tituloId, registrada } = await comBaixa();
    const estorno = await estornar(cena, registrada);
    const livro = await noLivro(cena);
    const pernas = await lancar(livro, ...transferencia(livro));
    const { baixa: doOutro } = await pagarOk(cena, await novoTitulo(cena), INTEGRAL);
    const { movimentacaoId: deOutraEmpresa } = await comBaixa();
    const arquivoId = await comprovanteNa(cena);
    const respostas = new Set<string>();
    for (const id of [FANTASMA, estorno, ...pernas, doOutro.id, deOutraEmpresa]) {
      const resposta = await comprovar(cena, tituloId, { arquivoId, movimentacaoId: id });
      expect(resultado(resposta)).toBe('422 baixa_inexistente');
      expect(erroSemRequestId(resposta).detalhes).toEqual({ movimentacaoId: id });
      respostas.add(JSON.stringify(erroSemRequestId(resposta)).replaceAll(id, '<id>'));
    }
    expect([...respostas]).toHaveLength(1);
    expect(await vinculosDe(tituloId)).toEqual([]);
  });

  it('a baixa estornada aceita; com o título cancelado, nem anexar nem tirar', async () => {
    const { cena, tituloId, registrada, movimentacaoId } = await comBaixa();
    await estornar(cena, registrada);
    const arquivoId = await comprovanteNa(cena);
    expect(resultado(await comprovar(cena, tituloId, { arquivoId, movimentacaoId }))).toBe('201');
    const anexoId = await anexoDo(tituloId, arquivoId);
    await cancelarTitulo(tituloId);
    const novo = await comprovanteNa(cena);
    // O estado vem antes da baixa e do arquivo.
    for (const pedido of [
      { arquivoId: novo, movimentacaoId },
      { arquivoId: FANTASMA, movimentacaoId: FANTASMA },
    ]) {
      expect(await semGravar(cena, async () => comprovar(cena, tituloId, pedido))).toEqual(CANCELADO);
    }
    expect(await semGravar(cena, async () => tirar(cena, tituloId, { anexoId }))).toEqual(CANCELADO);
    expect(await vinculosDe(tituloId)).toMatchObject([{ baixa: movimentacaoId, ativo: true }]);
  });

  it('arquivo inexistente, de outra empresa, não confirmado ou de outra categoria → 422', async () => {
    const { cena, tituloId, movimentacaoId } = await comBaixa();
    const { empresa } = cena;
    const deOutra = await comprovanteNa(await cenaDePagamento({}, app));
    const pendente = await arquivoNa(empresa, { categoria: 'anexo_baixa', confirmado: false });
    const recusar = async (corpo: object): Promise<unknown> =>
      semGravar(cena, async () => anexar(cena, tituloId, { tipo: 'comprovante', ...corpo }));
    const casos: readonly [string, string, object][] = [
      [FANTASMA, 'arquivo_inexistente', {}],
      [deOutra, 'arquivo_inexistente', {}],
      [pendente, 'arquivo_nao_confirmado', {}],
      [await arquivoNa(empresa), 'arquivo_de_outra_categoria', { esperada: 'anexo_baixa' }],
    ];
    for (const [arquivoId, codigo, extra] of casos) {
      const recusa = { status: 422, codigo, detalhes: { arquivoId, ...extra } };
      expect(await recusar({ arquivoId, movimentacaoId })).toEqual(recusa);
    }
    // Sem a baixa, o arquivo de comprovante não vira anexo comum.
    expect(await recusar({ arquivoId: await comprovanteNa(cena) })).toMatchObject({
      codigo: 'arquivo_de_outra_categoria',
      detalhes: { esperada: 'anexo_titulo' },
    });
  });
});

describe('D78 c: quem mexe no comprovante', () => {
  it('sem baixas.registrar ou sem titulos.editar → 403 ao anexar e ao tirar', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const { tituloId } = titulo;
    const comprovanteArquivoId = await comprovanteNa(cena);
    const { baixa } = await pagarOk(cena, titulo, { ...INTEGRAL, comprovanteArquivoId });
    const anexoId = await anexoDo(tituloId, comprovanteArquivoId);
    const soEdita = await novoMembro(cena, { papel: 'operador' });
    const soPaga = await novoMembro(cena, { papel: 'aprovador', extras: ['baixas.registrar'] });
    const novo = { arquivoId: await comprovanteNa(cena), movimentacaoId: baixa.id };
    for (const { sessao } of [soEdita, soPaga]) {
      const anexando = async (): Promise<Response> => comprovar(cena, tituloId, { ...novo, sessao });
      expect(await semGravar(cena, anexando)).toMatchObject(SEM_PERMISSAO);
      const tirando = async (): Promise<Response> => tirar(cena, tituloId, { anexoId, sessao });
      expect(await semGravar(cena, tirando)).toMatchObject(SEM_PERMISSAO);
    }
    // O 403 vem antes de procurar o título.
    const { sessao } = soEdita;
    expect(resultado(await comprovar(cena, FANTASMA, { ...novo, sessao }))).toBe('403 sem_permissao');
  });

  it('o anexo comum segue só com titulos.editar; o financeiro mexe no comprovante', async () => {
    const { cena, tituloId, movimentacaoId } = await comBaixa();
    const { sessao: doOperador } = await novoMembro(cena, { papel: 'operador' });
    const comum = await arquivoNa(cena.empresa);
    const posto = await anexar(cena, tituloId, { arquivoId: comum, tipo: 'comprovante', sessao: doOperador });
    expect(resultado(posto)).toBe('201');
    const anexoId = await anexoDo(tituloId, comum);
    expect(resultado(await tirar(cena, tituloId, { anexoId, sessao: doOperador }))).toBe('200');

    const { sessao } = await novoMembro(cena, { papel: 'financeiro' });
    const arquivoId = await comprovanteNa(cena);
    expect(resultado(await comprovar(cena, tituloId, { arquivoId, movimentacaoId, sessao }))).toBe('201');
    const ligado = { anexoId: await anexoDo(tituloId, arquivoId), sessao };
    expect(resultado(await tirar(cena, tituloId, ligado))).toBe('200');
    expect(await vinculosDe(tituloId)).toMatchObject([
      { arquivo: comum, baixa: null, ativo: false },
      { arquivo: arquivoId, baixa: movimentacaoId, ativo: false },
    ]);
  });

  it('pagar com comprovante não pede titulos.editar', async () => {
    const cena = await cenaDePagamento({ papel: 'aprovador', extras: ['baixas.registrar'] }, app);
    const comprovanteArquivoId = await comprovanteNa(cena);
    const pago = await pagarOk(cena, await novoTitulo(cena), { ...INTEGRAL, comprovanteArquivoId });
    expect(pago.titulo.anexos).toMatchObject([
      { movimentacaoId: pago.baixa.id, arquivo: { id: comprovanteArquivoId } },
    ]);
  });
});

describe('D78 e: os tetos', () => {
  it('5 por baixa, contando o do pagamento; tirar libera a vaga; a outra baixa tem as dela', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const { tituloId } = titulo;
    const primeiro = await comprovanteNa(cena);
    const paga = await pagarOk(cena, titulo, { ...PARCIAL, comprovanteArquivoId: primeiro });
    const outra = await pagarOk(cena, depoisDe(titulo, paga), PARCIAL);
    const por = async (arquivoId: string, movimentacaoId = paga.baixa.id): Promise<Response> =>
      comprovar(cena, tituloId, { arquivoId, movimentacaoId });
    for (let n = 2; n <= 5; n += 1) expect(resultado(await por(await comprovanteNa(cena)))).toBe('201');

    const sexto = await comprovanteNa(cena);
    const detalhes = { limite: 5, total: 6 };
    const cheia = { status: 422, codigo: 'baixa_com_comprovantes_demais', detalhes };
    expect(await semGravar(cena, async () => por(sexto))).toEqual(cheia);
    // O já vinculado vem antes do teto.
    expect(resultado(await por(primeiro))).toBe('409 anexo_ja_vinculado');
    expect(resultado(await por(await comprovanteNa(cena), outra.baixa.id))).toBe('201');

    const anexoId = await anexoDo(tituloId, primeiro);
    expect(resultado(await tirar(cena, tituloId, { anexoId }))).toBe('200');
    expect(resultado(await por(sexto))).toBe('201');
    expect(await semGravar(cena, async () => por(primeiro))).toEqual(cheia);
  });

  it('com 50 anexos comuns: os comprovantes entram, o 51º comum não', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const { tituloId } = titulo;
    await anexosComuns(cena, tituloId, 49);
    const comprovanteArquivoId = await comprovanteNa(cena);
    const { baixa } = await pagarOk(cena, titulo, { ...INTEGRAL, comprovanteArquivoId });
    const comum = async (): Promise<Response> =>
      anexar(cena, tituloId, { arquivoId: await arquivoNa(cena.empresa), tipo: 'nf' });
    expect(resultado(await comum())).toBe('201');

    const depois = { arquivoId: await comprovanteNa(cena), movimentacaoId: baixa.id };
    expect(resultado(await comprovar(cena, tituloId, depois))).toBe('201');
    expect(await semGravar(cena, comum)).toEqual({
      status: 422,
      codigo: 'titulo_com_anexos_demais',
      detalhes: { limite: 50, total: 51 },
    });
    expect(await vinculosDe(tituloId)).toHaveLength(52);
  });

  it('pagar com comprovante num título que já tem 50 anexos comuns', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    await anexosComuns(cena, titulo.tituloId, 50);
    const comprovanteArquivoId = await comprovanteNa(cena);
    const { titulo: pago } = await pagarOk(cena, titulo, { ...INTEGRAL, comprovanteArquivoId });
    expect(pago.anexos).toHaveLength(51);
  });
});
