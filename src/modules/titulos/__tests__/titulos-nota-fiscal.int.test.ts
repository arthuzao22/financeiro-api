// S4.8 · PUT /titulos/:id/nota-fiscal no Postgres real (D58; RN-05, RN-18). Criar (sem versao) →
// corrigir (com versao) → versão velha 409 → sem mudança 200 sem auditoria; data futura; formato,
// categoria e empresa dos arquivos; módulo fiscal; papéis; idempotência; duas notas em corrida.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  baixarParcela,
  cancelarTitulo,
  levarTituloA,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import {
  criarEmpresa,
  encerrarAssinatura,
  encerrarTudo,
  entrar,
} from '../../auth/__tests__/cenario-de-auth.js';
import { assinar, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  arquivoNa,
  auditoriasDosDocumentos,
  cenaDeDocumentos,
  hojeDaEmpresa,
  registrarNota,
  registrarOk,
  XML,
} from './apoio-de-documentos.js';
import { gravadoDo, idsDoT1, ler, recusaDe } from './apoio-de-edicao.js';
import { tituloDe } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const FANTASMA = '019b0000-0000-7000-8000-0000000000ff';
const NOTA = {
  numero: ' 123 ',
  emitidaEm: '2026-12-01',
  codigoVerificacao: 'ABC-9',
  link: 'https://nfse.gov.br/1',
};

describe('Nota fiscal do título (D58; RN-05, RN-18)', () => {
  it('criar (sem versao) → corrigir (com versao) → versão velha 409 → igual 200 sem auditoria', async () => {
    const cena = await cenaDeDocumentos();
    const pdf = await arquivoNa(cena.ref.empresa, { categoria: 'nota_fiscal' });
    const xml = await arquivoNa(cena.ref.empresa, { categoria: 'nota_fiscal', mime: XML });

    const criada = await registrarOk(cena, { ...NOTA, pdfArquivoId: pdf, xmlArquivoId: xml });
    expect(criada.versao).toBe(cena.t.versao);
    expect(criada.notaFiscal).toMatchObject({
      numero: '123',
      emitidaEm: '2026-12-01',
      codigoVerificacao: 'ABC-9',
      link: 'https://nfse.gov.br/1',
      pdfArquivoId: pdf,
      xmlArquivoId: xml,
      registradaPor: cena.ref.usuarioId,
      versao: 1,
    });

    const corrigida = await registrarOk(cena, { versao: 1, numero: '124', emitidaEm: '2026-12-02' });
    expect(corrigida.notaFiscal).toMatchObject({
      numero: '124',
      codigoVerificacao: null,
      link: null,
      pdfArquivoId: null,
      xmlArquivoId: null,
      versao: 2,
    });
    expect(corrigida.notaFiscal?.registradaEm).toBe(criada.notaFiscal?.registradaEm);
    expect(criada.notaFiscal?.atualizadaEm).toBe(criada.notaFiscal?.registradaEm);
    expect(corrigida.notaFiscal?.atualizadaEm).not.toBe(criada.notaFiscal?.atualizadaEm);

    const velha = await registrarNota(cena, { id: cena.t.id, corpo: { ...NOTA, versao: 1 } });
    expect(recusaDe(velha)).toEqual({ status: 409, codigo: 'estado_alterado', detalhes: { versao: 2 } });
    const semVersao = await registrarNota(cena, { id: cena.t.id, corpo: NOTA });
    expect(recusaDe(semVersao)).toEqual({ status: 409, codigo: 'estado_alterado', detalhes: { versao: 2 } });

    const igual = await registrarOk(cena, { versao: 2, numero: '124', emitidaEm: '2026-12-02' });
    expect(igual).toEqual(corrigida);
    expect(tituloDe(await ler(cena, cena.t.id))).toEqual(corrigida);

    const auditorias = await auditoriasDosDocumentos(cena.t.id);
    expect(auditorias.map((a) => [a.acao, a.antes, a.depois])).toEqual([
      [
        'titulo.registrar_nota_fiscal',
        null,
        { ...NOTA, numero: '123', pdfArquivoId: pdf, xmlArquivoId: xml, versao: 1 },
      ],
      [
        'titulo.registrar_nota_fiscal',
        { ...NOTA, numero: '123', pdfArquivoId: pdf, xmlArquivoId: xml, versao: 1 },
        {
          numero: '124',
          emitidaEm: '2026-12-02',
          codigoVerificacao: null,
          link: null,
          pdfArquivoId: null,
          xmlArquivoId: null,
          versao: 2,
        },
      ],
    ]);
  });

  it('versao presente sem nota gravada → 409 estado_alterado', async () => {
    const cena = await cenaDeDocumentos();
    const resposta = await registrarNota(cena, { id: cena.t.id, corpo: { ...NOTA, versao: 1 } });
    expect(recusaDe(resposta)).toMatchObject({ status: 409, codigo: 'estado_alterado' });
  });

  it('400: campo desconhecido, número vazio, link sem http(s), código grande, data inválida', async () => {
    const cena = await cenaDeDocumentos();
    for (const corpo of [
      { ...NOTA, extra: true },
      { ...NOTA, numero: '   ' },
      { ...NOTA, numero: 'x'.repeat(31) },
      { ...NOTA, link: 'ftp://nfse.gov.br/1' },
      { ...NOTA, link: 'javascript:alert(1)' },
      { ...NOTA, link: 'HTTPS://A.COM' },
      { ...NOTA, link: 'Https://nfse.gov.br/1' },
      { ...NOTA, link: 'http:\\\\host' },
      { ...NOTA, link: 'https://nfse.gov.br/\u0000' },
      { ...NOTA, link: 'https://nfse\u0007.gov.br' },
      { ...NOTA, link: 'https://nfse.gov.br/\u200B' },
      { ...NOTA, link: 'https://nfse.gov.br/\u202E' },
      { ...NOTA, link: 'https://' },
      { ...NOTA, codigoVerificacao: 'x'.repeat(61) },
      { ...NOTA, numero: 'a\u0007b' },
      { ...NOTA, emitidaEm: '2026-02-30' },
      { numero: '1' },
    ]) {
      const resposta = await registrarNota(cena, { id: cena.t.id, corpo });
      expect([resposta.status, recusaDe(resposta).codigo], JSON.stringify(corpo)).toEqual([400, 'validacao']);
    }
  });

  it('422 nota_fiscal_data_invalida (detalhes.hoje) para emissão depois de hoje; hoje vale', async () => {
    const cena = await cenaDeDocumentos();
    const hoje = hojeDaEmpresa();

    const futura = await registrarNota(cena, {
      id: cena.t.id,
      corpo: { ...NOTA, emitidaEm: hoje.somarDias(1).paraTexto() },
    });

    expect(recusaDe(futura)).toEqual({
      status: 422,
      codigo: 'nota_fiscal_data_invalida',
      detalhes: { hoje: hoje.paraTexto() },
    });
    expect((await registrarOk(cena, { ...NOTA, emitidaEm: hoje.paraTexto() })).notaFiscal?.emitidaEm).toBe(
      hoje.paraTexto(),
    );
  });

  it('arquivos: formato, categoria, empresa e confirmação → 422, sem gravar nada', async () => {
    const cena = await cenaDeDocumentos();
    const { empresa } = cena.ref;
    const xml = await arquivoNa(empresa, { categoria: 'nota_fiscal', mime: XML });
    const pdf = await arquivoNa(empresa, { categoria: 'nota_fiscal' });
    const anexo = await arquivoNa(empresa);
    const pendente = await arquivoNa(empresa, { categoria: 'nota_fiscal', confirmado: false });
    const deOutra = await arquivoNa(await criarEmpresa({ nome: 'Outra' }), { categoria: 'nota_fiscal' });
    const antes = await gravadoDo(cena.t.id);

    const recusas = await Promise.all(
      [{ pdfArquivoId: xml }, { xmlArquivoId: pdf }, { pdfArquivoId: anexo }, { pdfArquivoId: pendente }].map(
        async (arquivos) =>
          recusaDe(await registrarNota(cena, { id: cena.t.id, corpo: { ...NOTA, ...arquivos } })),
      ),
    );
    const outra = recusaDe(
      await registrarNota(cena, { id: cena.t.id, corpo: { ...NOTA, xmlArquivoId: deOutra } }),
    );

    expect(recusas).toEqual([
      {
        status: 422,
        codigo: 'arquivo_de_outro_formato',
        detalhes: { campo: 'pdfArquivoId', esperado: 'application/pdf' },
      },
      {
        status: 422,
        codigo: 'arquivo_de_outro_formato',
        detalhes: { campo: 'xmlArquivoId', esperado: 'application/xml' },
      },
      {
        status: 422,
        codigo: 'arquivo_de_outra_categoria',
        detalhes: { arquivoId: anexo, esperada: 'nota_fiscal' },
      },
      { status: 422, codigo: 'arquivo_nao_confirmado', detalhes: { arquivoId: pendente } },
    ]);
    expect(outra).toEqual({ status: 422, codigo: 'arquivo_inexistente', detalhes: { arquivoId: deOutra } });
    expect(await gravadoDo(cena.t.id)).toEqual(antes);
    expect(await auditoriasDosDocumentos(cena.t.id)).toEqual([]);
  });

  it('ordem (l): título 404 → cancelado 422 → versão 409 → data 422', async () => {
    const cena = await cenaDeDocumentos();
    const futura = { ...NOTA, emitidaEm: hojeDaEmpresa().somarDias(1).paraTexto() };
    const semTitulo = await registrarNota(cena, { id: FANTASMA, corpo: futura });
    expect([semTitulo.status, recusaDe(semTitulo).codigo]).toEqual([404, 'nao_encontrado']);

    await registrarOk(cena, NOTA);
    const versaoAntesDaData = await registrarNota(cena, { id: cena.t.id, corpo: futura });
    expect(recusaDe(versaoAntesDaData).codigo).toBe('estado_alterado');

    await cancelarTitulo(cena.t.id);
    const cancelado = await registrarNota(cena, { id: cena.t.id, corpo: { ...futura, versao: 99 } });
    expect(recusaDe(cancelado)).toEqual({ status: 422, codigo: 'titulo_cancelado', detalhes: {} });
  });

  it('RN-05 (D58 g, opção A): título liquidado aceita registrar e corrigir a nota', async () => {
    const cena = await cenaDeDocumentos();
    const { a, b, c } = idsDoT1(cena.t);
    await baixarParcela(a, '33.33');
    await baixarParcela(b, '33.33');
    await baixarParcela(c, '33.34');
    await levarTituloA(cena.t.id, 'liquidado');

    await registrarOk(cena, NOTA);
    const corrigida = await registrarOk(cena, { ...NOTA, versao: 1, numero: '999' });

    expect([corrigida.status, corrigida.notaFiscal?.numero, corrigida.notaFiscal?.versao]).toEqual([
      'liquidado',
      '999',
      2,
    ]);
  });

  it('idempotência: replay devolve o mesmo 200 sem nova versão; outro corpo com a chave → 409', async () => {
    const cena = await cenaDeDocumentos();
    const chave = novaChave('nota');

    const primeira = await registrarNota(cena, { id: cena.t.id, corpo: NOTA, chave });
    const replay = await registrarNota(cena, { id: cena.t.id, corpo: NOTA, chave });
    const outra = await registrarNota(cena, { id: cena.t.id, corpo: { ...NOTA, numero: '7' }, chave });

    expect([primeira.status, replay.status]).toEqual([200, 200]);
    expect(replay.body).toEqual(primeira.body);
    expect([outra.status, recusaDe(outra).codigo]).toEqual([409, 'idempotencia_conflito']);
    expect(await auditoriasDosDocumentos(cena.t.id)).toHaveLength(1);
  });

  it('sem o módulo fiscal: 403 modulo_inativo; o GET mostra a nota a quem tem titulos.ver', async () => {
    const cena = await cenaDeDocumentos(false);
    const assinatura = await assinar({ organizacaoId: cena.ref.empresa }, { modulos: ['fiscal'] });
    await registrarOk(cena, NOTA);
    await encerrarAssinatura(assinatura);

    const recusada = await registrarNota(cena, { id: cena.t.id, corpo: { ...NOTA, versao: 1, numero: '2' } });
    const lido = tituloDe(await ler(cena, cena.t.id));

    expect([recusada.status, recusaDe(recusada).codigo]).toEqual([403, 'modulo_inativo']);
    expect(lido.notaFiscal).toMatchObject({ numero: '123', versao: 1 });
    expect(lido.acoesPermitidas).toEqual(['editar', 'cancelar', 'anexar']);
  });

  it('papéis: operador e leitura não registram (403 sem_permissao); financeiro registra', async () => {
    const cena = await cenaDeDocumentos();
    const sessaoDo = async (papel: 'operador' | 'leitura' | 'financeiro'): Promise<SessaoWeb> =>
      entrar(cena.app, (await criarMembro(cena.ref.empresa, { papel })).email);

    for (const papel of ['operador', 'leitura'] as const) {
      const resposta = await registrarNota(cena, {
        id: cena.t.id,
        corpo: NOTA,
        sessao: await sessaoDo(papel),
      });
      expect([resposta.status, recusaDe(resposta).codigo], papel).toEqual([403, 'sem_permissao']);
    }
    const doFinanceiro = await registrarNota(cena, {
      id: cena.t.id,
      corpo: NOTA,
      sessao: await sessaoDo('financeiro'),
    });
    expect(doFinanceiro.status, JSON.stringify(doFinanceiro.body)).toBe(200);
    expect(tituloDe(doFinanceiro).acoesPermitidas).toContain('registrar_nota_fiscal');
  });

  it('duas primeiras notas em paralelo: uma 200, a outra 409 estado_alterado; sem 5xx', async () => {
    const cena = await cenaDeDocumentos();

    const respostas = await Promise.all([
      registrarNota(cena, { id: cena.t.id, corpo: NOTA }),
      registrarNota(cena, { id: cena.t.id, corpo: { ...NOTA, numero: '456' } }),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    const recusada = respostas.find((r) => r.status === 409);
    expect(recusada === undefined ? null : recusaDe(recusada).codigo).toBe('estado_alterado');
    expect(await auditoriasDosDocumentos(cena.t.id)).toHaveLength(1);
  });
});
