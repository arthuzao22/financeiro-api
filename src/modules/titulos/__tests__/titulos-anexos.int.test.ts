// S4.8 · POST /titulos/:id/anexos e DELETE /titulos/:id/anexos/:anexoId no Postgres real (D58;
// RN-05, RN-18). Cada erro da letra (k) na ordem da letra (l), estados (liquidado aceito, cancelado
// 422), revínculo, teto de 50, idempotência, papéis e a corrida anexar × cancelar.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  baixarParcela,
  cancelarTitulo,
  levarTituloA,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { criarEmpresa, encerrarTudo, entrar } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { cancelar, MOTIVO } from './apoio-de-cancelamento.js';
import {
  anexar,
  anexarOk,
  anexosPeloBanco,
  arquivoNa,
  auditoriasDosDocumentos,
  cenaDeDocumentos,
  desvincular,
  linhasDosAnexos,
  XML,
} from './apoio-de-documentos.js';
import { gravadoDo, idsDoT1, ler, recusaDe } from './apoio-de-edicao.js';
import { tituloDe } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const FANTASMA = '019b0000-0000-7000-8000-0000000000ff';

describe('Anexar (D58; RN-05, RN-18)', () => {
  it('caminho feliz: 201, anexo com o arquivo, versão do título igual, GET igual, auditoria', async () => {
    const cena = await cenaDeDocumentos();
    const arquivoId = await arquivoNa(cena.ref.empresa);

    const depois = await anexarOk(cena, { arquivoId, tipo: 'boleto' });

    expect(depois.versao).toBe(cena.t.versao);
    expect(depois.anexos).toHaveLength(1);
    const [anexo] = depois.anexos;
    expect(anexo).toMatchObject({
      tipo: 'boleto',
      vinculadoPor: cena.ref.usuarioId,
      arquivo: { id: arquivoId, categoria: 'anexo_titulo', mime: 'application/pdf', confirmado: true },
    });
    expect(Object.keys(anexo?.arquivo ?? {})).not.toContain('chaveStorage');
    expect(depois.acoesPermitidas).toEqual(['editar', 'cancelar', 'anexar', 'registrar_nota_fiscal']);
    expect(tituloDe(await ler(cena, cena.t.id))).toEqual(depois);
    expect(await auditoriasDosDocumentos(cena.t.id)).toEqual([
      {
        acao: 'titulo.anexar',
        antes: null,
        depois: { anexoId: anexo?.id, arquivoId, tipo: 'boleto' },
        usuario_id: cena.ref.usuarioId,
      },
    ]);
  });

  it('400: campo desconhecido, tipo fora da lista e arquivoId que não é UUID', async () => {
    const cena = await cenaDeDocumentos();
    const arquivoId = await arquivoNa(cena.ref.empresa);
    for (const corpo of [
      { arquivoId, tipo: 'nf', extra: 1 },
      { arquivoId, tipo: 'recibo' },
      { arquivoId: 'x', tipo: 'nf' },
      { tipo: 'nf' },
    ]) {
      const resposta = await anexar(cena, { id: cena.t.id, corpo });
      expect([resposta.status, recusaDe(resposta).codigo]).toEqual([400, 'validacao']);
    }
  });

  it('ordem (l): título inexistente 404 antes de tudo; cancelado 422 antes do arquivo', async () => {
    const cena = await cenaDeDocumentos();
    const inexistente = await anexar(cena, { id: FANTASMA, corpo: { arquivoId: FANTASMA, tipo: 'nf' } });
    expect([inexistente.status, recusaDe(inexistente).codigo]).toEqual([404, 'nao_encontrado']);

    await cancelarTitulo(cena.t.id);
    const cancelado = await anexar(cena, { id: cena.t.id, corpo: { arquivoId: FANTASMA, tipo: 'nf' } });
    expect(recusaDe(cancelado)).toEqual({ status: 422, codigo: 'titulo_cancelado', detalhes: {} });
  });

  it('422 arquivo_inexistente (também de outra empresa), não confirmado e de outra categoria', async () => {
    const cena = await cenaDeDocumentos();
    const deOutra = await arquivoNa(await criarEmpresa({ nome: 'Outra' }));
    const pendente = await arquivoNa(cena.ref.empresa, { confirmado: false });
    const daNota = await arquivoNa(cena.ref.empresa, { categoria: 'nota_fiscal' });
    const antes = await gravadoDo(cena.t.id);

    const casos = await Promise.all(
      [FANTASMA, deOutra, pendente, daNota].map(async (arquivoId) =>
        recusaDe(await anexar(cena, { id: cena.t.id, corpo: { arquivoId, tipo: 'nf' } })),
      ),
    );

    expect(casos).toEqual([
      { status: 422, codigo: 'arquivo_inexistente', detalhes: { arquivoId: FANTASMA } },
      { status: 422, codigo: 'arquivo_inexistente', detalhes: { arquivoId: deOutra } },
      { status: 422, codigo: 'arquivo_nao_confirmado', detalhes: { arquivoId: pendente } },
      {
        status: 422,
        codigo: 'arquivo_de_outra_categoria',
        detalhes: { arquivoId: daNota, esperada: 'anexo_titulo' },
      },
    ]);
    expect(await gravadoDo(cena.t.id)).toEqual(antes);
    expect(await linhasDosAnexos(cena.t.id)).toEqual([]);
  });

  it('409 anexo_ja_vinculado com detalhes.anexoId; o mesmo arquivo volta depois de desvinculado', async () => {
    const cena = await cenaDeDocumentos();
    const arquivoId = await arquivoNa(cena.ref.empresa);
    const primeiro = await anexarOk(cena, { arquivoId, tipo: 'nf' });
    const anexoId = primeiro.anexos[0]?.id ?? '';

    const repetido = await anexar(cena, { id: cena.t.id, corpo: { arquivoId, tipo: 'outro' } });
    expect(recusaDe(repetido)).toEqual({ status: 409, codigo: 'anexo_ja_vinculado', detalhes: { anexoId } });

    const tirado = await desvincular(cena, { id: cena.t.id, anexoId });
    expect(tirado.status, JSON.stringify(tirado.body)).toBe(200);
    expect(tituloDe(tirado).anexos).toEqual([]);

    const devolta = await anexarOk(cena, { arquivoId, tipo: 'comprovante' });
    expect(devolta.anexos.map((a) => [a.arquivo.id, a.tipo])).toEqual([[arquivoId, 'comprovante']]);
    expect(devolta.anexos[0]?.id).not.toBe(anexoId);
    const linhas = await linhasDosAnexos(cena.t.id);
    expect(linhas.map((l) => [l.arquivo_id, l.desvinculado_em !== null])).toEqual([
      [arquivoId, true],
      [arquivoId, false],
    ]);
  });

  it('teto: com 50 ativos → 422 titulo_com_anexos_demais (limite 50, total 51); 49 aceita', async () => {
    const cena = await cenaDeDocumentos();
    await anexosPeloBanco(cena, 49);
    const quinquagesimo = await arquivoNa(cena.ref.empresa);
    expect((await anexarOk(cena, { arquivoId: quinquagesimo, tipo: 'nf' })).anexos).toHaveLength(50);

    const demais = await anexar(cena, {
      id: cena.t.id,
      corpo: { arquivoId: await arquivoNa(cena.ref.empresa), tipo: 'nf' },
    });

    expect(recusaDe(demais)).toEqual({
      status: 422,
      codigo: 'titulo_com_anexos_demais',
      detalhes: { limite: 50, total: 51 },
    });
  });

  it('o já vinculado (409) vem antes do teto (422)', async () => {
    const cena = await cenaDeDocumentos();
    await anexosPeloBanco(cena, 50);
    const [primeiro] = await linhasDosAnexos(cena.t.id);
    const resposta = await anexar(cena, {
      id: cena.t.id,
      corpo: { arquivoId: primeiro?.arquivo_id, tipo: 'nf' },
    });
    expect(recusaDe(resposta)).toMatchObject({ status: 409, codigo: 'anexo_ja_vinculado' });
  });

  it('RN-05: título liquidado aceita anexo; cancelado recusa (422 titulo_cancelado)', async () => {
    const cena = await cenaDeDocumentos();
    const { a, b, c } = idsDoT1(cena.t);
    await baixarParcela(a, '33.33');
    await baixarParcela(b, '33.33');
    await baixarParcela(c, '33.34');
    await levarTituloA(cena.t.id, 'liquidado');

    const liquidado = await anexarOk(cena, {
      arquivoId: await arquivoNa(cena.ref.empresa),
      tipo: 'comprovante',
    });

    expect(liquidado.status).toBe('liquidado');
    expect(liquidado.acoesPermitidas).toEqual(['anexar', 'registrar_nota_fiscal']);
  });

  it('idempotência: replay devolve o mesmo 201 sem novo anexo; outro corpo com a chave → 409', async () => {
    const cena = await cenaDeDocumentos();
    const arquivoId = await arquivoNa(cena.ref.empresa);
    const chave = novaChave('anexo');
    const corpo = { arquivoId, tipo: 'nf' };

    const primeira = await anexar(cena, { id: cena.t.id, corpo, chave });
    const replay = await anexar(cena, { id: cena.t.id, corpo, chave });
    const outra = await anexar(cena, { id: cena.t.id, corpo: { ...corpo, tipo: 'outro' }, chave });

    expect([primeira.status, replay.status]).toEqual([201, 201]);
    expect(replay.body).toEqual(primeira.body);
    expect([outra.status, recusaDe(outra).codigo]).toEqual([409, 'idempotencia_conflito']);
    expect(await linhasDosAnexos(cena.t.id)).toHaveLength(1);
    expect(await auditoriasDosDocumentos(cena.t.id)).toHaveLength(1);
  });

  it('papéis: operador anexa; leitura → 403 sem_permissao; sem titulos.ver → 403', async () => {
    const cena = await cenaDeDocumentos();
    const operador = await entrar(
      cena.app,
      (await criarMembro(cena.ref.empresa, { papel: 'operador' })).email,
    );
    const leitura = await entrar(cena.app, (await criarMembro(cena.ref.empresa, { papel: 'leitura' })).email);
    const cego = await criarMembro(cena.ref.empresa, { papel: 'financeiro', negadas: ['titulos.ver'] });
    const semVer = await entrar(cena.app, cego.email);
    const corpo = async (): Promise<object> => ({ arquivoId: await arquivoNa(cena.ref.empresa), tipo: 'nf' });

    const doOperador = await anexar(cena, { id: cena.t.id, corpo: await corpo(), sessao: operador });
    expect(doOperador.status, JSON.stringify(doOperador.body)).toBe(201);
    expect(tituloDe(doOperador).acoesPermitidas).toEqual(['editar', 'anexar']);
    for (const sessao of [leitura, semVer]) {
      const resposta = await anexar(cena, { id: cena.t.id, corpo: await corpo(), sessao });
      expect([resposta.status, recusaDe(resposta).codigo]).toEqual([403, 'sem_permissao']);
    }
  });

  it('corrida anexar × cancelar: em fila pelo título, sem 5xx; anexo depois do cancelamento nunca entra', async () => {
    const cena = await cenaDeDocumentos();
    const arquivoId = await arquivoNa(cena.ref.empresa);

    const [anexo, cancelamento] = await Promise.all([
      anexar(cena, { id: cena.t.id, corpo: { arquivoId, tipo: 'nf' } }),
      cancelar(cena, { id: cena.t.id, corpo: { versao: cena.t.versao, justificativa: MOTIVO } }),
    ]);

    expect(cancelamento.status, JSON.stringify(cancelamento.body)).toBe(200);
    expect([201, 422]).toContain(anexo.status);
    if (anexo.status === 422) expect(recusaDe(anexo).codigo).toBe('titulo_cancelado');
    const linhas = await linhasDosAnexos(cena.t.id);
    expect(linhas).toHaveLength(anexo.status === 201 ? 1 : 0);
  });
});

describe('Desvincular (D58; RN-05, RN-18)', () => {
  it('200 sem apagar nada: linha com desvinculado_em/por; auditoria com o anexo em antes', async () => {
    const cena = await cenaDeDocumentos();
    const arquivoId = await arquivoNa(cena.ref.empresa);
    const anexoId = (await anexarOk(cena, { arquivoId, tipo: 'boleto' })).anexos[0]?.id ?? '';

    const resposta = await desvincular(cena, { id: cena.t.id, anexoId });

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    const depois = tituloDe(resposta);
    expect(depois.anexos).toEqual([]);
    expect(depois.versao).toBe(cena.t.versao);
    const [linha] = await linhasDosAnexos(cena.t.id);
    expect(linha).toMatchObject({ id: anexoId, desvinculado_por: cena.ref.usuarioId });
    expect(linha?.desvinculado_em).not.toBeNull();
    expect((await auditoriasDosDocumentos(cena.t.id)).map((a) => [a.acao, a.antes, a.depois])).toEqual([
      ['titulo.anexar', null, { anexoId, arquivoId, tipo: 'boleto' }],
      ['titulo.desvincular_anexo', { anexoId, arquivoId, tipo: 'boleto' }, null],
    ]);
  });

  it('ordem (l): 400 params; título 404; cancelado 422; anexo inexistente, de outro título ou já saído 404', async () => {
    const cena = await cenaDeDocumentos();
    const outro = await cenaDeDocumentos();
    const anexoDoOutro =
      (await anexarOk(outro, { arquivoId: await arquivoNa(outro.ref.empresa), tipo: 'nf' })).anexos[0]?.id ??
      '';
    const anexoId =
      (await anexarOk(cena, { arquivoId: await arquivoNa(cena.ref.empresa), tipo: 'nf' })).anexos[0]?.id ??
      '';

    const invalido = await desvincular(cena, { id: cena.t.id, anexoId: 'x' });
    expect([invalido.status, recusaDe(invalido).codigo]).toEqual([400, 'validacao']);
    const semTitulo = await desvincular(cena, { id: FANTASMA, anexoId });
    expect([semTitulo.status, recusaDe(semTitulo).codigo]).toEqual([404, 'nao_encontrado']);
    for (const alvo of [FANTASMA, anexoDoOutro]) {
      const resposta = await desvincular(cena, { id: cena.t.id, anexoId: alvo });
      expect([resposta.status, recusaDe(resposta).codigo]).toEqual([404, 'nao_encontrado']);
    }
    expect((await desvincular(cena, { id: cena.t.id, anexoId })).status).toBe(200);
    const deNovo = await desvincular(cena, { id: cena.t.id, anexoId });
    expect([deNovo.status, recusaDe(deNovo).codigo]).toEqual([404, 'nao_encontrado']);

    const outroAnexo =
      (await anexarOk(cena, { arquivoId: await arquivoNa(cena.ref.empresa), tipo: 'nf' })).anexos[0]?.id ??
      '';
    await cancelarTitulo(cena.t.id);
    const cancelado = await desvincular(cena, { id: cena.t.id, anexoId: outroAnexo });
    expect(recusaDe(cancelado)).toEqual({ status: 422, codigo: 'titulo_cancelado', detalhes: {} });
  });

  it('idempotência: replay devolve o mesmo 200 sem nova auditoria', async () => {
    const cena = await cenaDeDocumentos();
    const anexoId =
      (await anexarOk(cena, { arquivoId: await arquivoNa(cena.ref.empresa), tipo: 'nf' })).anexos[0]?.id ??
      '';
    const chave = novaChave('desvinculo');

    const primeira = await desvincular(cena, { id: cena.t.id, anexoId, chave });
    const replay = await desvincular(cena, { id: cena.t.id, anexoId, chave });

    expect([primeira.status, replay.status]).toEqual([200, 200]);
    expect(replay.body).toEqual(primeira.body);
    expect(await auditoriasDosDocumentos(cena.t.id)).toHaveLength(2);
  });

  it('XML anexado como nf (categoria anexo_titulo aceita qualquer formato da categoria)', async () => {
    const cena = await cenaDeDocumentos();
    const arquivoId = await arquivoNa(cena.ref.empresa, { mime: XML });
    expect((await anexarOk(cena, { arquivoId, tipo: 'nf' })).anexos[0]?.arquivo.mime).toBe(XML);
  });
});
