// S6.4f2 · o comprovante da baixa nos dois momentos, no Postgres real (D74 i, D78): junto com o pagamento e
// depois dele.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  arquivoNa,
  auditoriasDosDocumentos,
  linhasDosAnexos,
} from '../../titulos/__tests__/apoio-de-documentos.js';
import { tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import { anexar, comprovanteNa, FANTASMA, tirar } from './apoio-do-comprovante.js';
import {
  cenaDePagamento,
  movimentacoesNa,
  novoTitulo,
  pagar,
  pagarOk,
  recusada,
  registradaDe,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('Comprovante da baixa (S6.4f2; D74 i, D78)', () => {
  it('ao pagar: grava a baixa e o comprovante ligado a ela, com a auditoria dos dois', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const arquivoId = await comprovanteNa(cena);

    const corpo = { valorPago: '1000.00', comprovanteArquivoId: arquivoId };
    const { baixa, titulo: pago } = await pagarOk(cena, titulo, corpo);

    expect(pago.status).toBe('liquidado');
    expect(pago.anexos).toMatchObject([
      {
        tipo: 'comprovante',
        movimentacaoId: baixa.id,
        vinculadoPor: cena.usuarioId,
        arquivo: { id: arquivoId },
      },
    ]);
    const anexoId = pago.anexos[0]?.id;
    expect(await auditoriasDosDocumentos(titulo.tituloId)).toEqual([
      {
        acao: 'titulo.anexar',
        antes: null,
        depois: { anexoId, arquivoId, tipo: 'comprovante', movimentacaoId: baixa.id },
        usuario_id: cena.usuarioId,
      },
    ]);
  });

  it('ao pagar com arquivo inválido: a baixa inteira é recusada e nada fica gravado', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const doTitulo = await arquivoNa(cena.empresa);
    const comArquivo = (comprovanteArquivoId: string): object => ({
      valorPago: '1000.00',
      comprovanteArquivoId,
    });
    expect(await recusada(cena, { titulo, corpo: comArquivo(FANTASMA) })).toEqual({
      status: 422,
      codigo: 'arquivo_inexistente',
      detalhes: { arquivoId: FANTASMA },
    });
    expect(await recusada(cena, { titulo, corpo: comArquivo(doTitulo) })).toEqual({
      status: 422,
      codigo: 'arquivo_de_outra_categoria',
      detalhes: { arquivoId: doTitulo, esperada: 'anexo_baixa' },
    });
    expect(await linhasDosAnexos(titulo.tituloId)).toEqual([]);
  });

  it('depois: anexa ao título já liquidado, desvincula e audita os dois com a movimentação', async () => {
    const cena = await cenaDePagamento();
    const { tituloId, ...resto } = await novoTitulo(cena);
    const { baixa } = await pagarOk(cena, { tituloId, ...resto }, { valorPago: '1000.00' });
    const arquivoId = await comprovanteNa(cena);

    const anexado = await anexar(cena, tituloId, {
      arquivoId,
      tipo: 'comprovante',
      movimentacaoId: baixa.id,
    });

    expect(anexado.status, JSON.stringify(anexado.body)).toBe(201);
    const [anexo] = tituloDe(anexado).anexos;
    expect(anexo).toMatchObject({
      tipo: 'comprovante',
      movimentacaoId: baixa.id,
      arquivo: { id: arquivoId },
    });
    const tirado = await tirar(cena, tituloId, { anexoId: anexo?.id ?? '' });
    expect(tirado.status, JSON.stringify(tirado.body)).toBe(200);
    expect(tituloDe(tirado).anexos).toEqual([]);
    const retrato = { anexoId: anexo?.id, arquivoId, tipo: 'comprovante', movimentacaoId: baixa.id };
    expect((await auditoriasDosDocumentos(tituloId)).map((a) => [a.acao, a.antes, a.depois])).toEqual([
      ['titulo.anexar', null, retrato],
      ['titulo.desvincular_anexo', retrato, null],
    ]);
  });

  it('depois: baixa inexistente ou de outro título → a mesma 422 baixa_inexistente', async () => {
    const cena = await cenaDePagamento();
    const { baixa } = await pagarOk(cena, await novoTitulo(cena), { valorPago: '1000.00' });
    const { tituloId } = await novoTitulo(cena);
    const arquivoId = await comprovanteNa(cena);
    for (const movimentacaoId of [FANTASMA, baixa.id]) {
      const resposta = await anexar(cena, tituloId, { arquivoId, tipo: 'comprovante', movimentacaoId });
      expect(resposta.status).toBe(422);
      expect(erroDe(resposta)).toMatchObject({ codigo: 'baixa_inexistente', detalhes: { movimentacaoId } });
    }
    expect(await linhasDosAnexos(tituloId)).toEqual([]);
  });

  it('chave que já pagou: o mesmo arquivo repete, até desvinculado; outro é 409', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const chave = novaChave('baixas');
    const corpo = { valorPago: '1000.00', comprovanteArquivoId: await comprovanteNa(cena) };
    const primeira = registradaDe(await pagar(cena, { titulo, corpo }, { chave }));
    const tirado = await tirar(cena, titulo.tituloId, { anexoId: primeira.titulo.anexos[0]?.id ?? '' });
    expect(tirado.status).toBe(200);

    await vencerReserva(chave);
    const repetida = registradaDe(await pagar(cena, { titulo, corpo }, { chave }));
    expect([repetida.baixa, repetida.titulo.anexos]).toEqual([primeira.baixa, []]);
    await vencerReserva(chave);
    const outro = { ...corpo, comprovanteArquivoId: await comprovanteNa(cena) };
    const recusa = await pagar(cena, { titulo, corpo: outro }, { chave });
    expect([recusa.status, erroDe(recusa).codigo]).toEqual([409, 'idempotencia_conflito']);
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
  });
});
