// S6.4g2 · QA: o `cadastroAlterado` do título pela API (D60 g, D74 j, D79): o que conta, os estados, os ciclos de
// aprovação, as outras rotas que devolvem o título e o isolamento. O nível de banco é da S6.4g1.
import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { marcaDo } from '../../../infra/db/__tests__/cena-de-dados-de-pagamento.js';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { obter } from '../../pessoas/__tests__/cenario-de-pessoas.js';
import {
  agirNaPessoa,
  aprovado,
  aprovarNivel,
  comFornecedor,
  lancar,
  type Mesa,
  mudarPessoa,
  novaMesa,
  situacao,
  solicitacaoDo,
  tituloAgora,
  trocarPix,
} from '../../baixas/__tests__/apoio-do-cadastro-alterado.js';
import {
  aprovar,
  novoMembro,
  pedirOk,
  regraPara,
  rejeitar,
} from '../../baixas/__tests__/apoio-do-pedido-de-excesso.js';
import { corpoDe, postarEm } from '../../baixas/__tests__/apoio-do-teto.js';
import {
  novoTitulo,
  pagar,
  pagarOk,
  type TituloDaCena,
} from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { statusDe } from './apoio-de-corridas.js';
import { arquivoNa, desvincular, registrarNota } from './apoio-de-documentos.js';
import { editar, manual, parcela } from './apoio-de-edicao.js';
import { type Titulo, tituloDe } from './cenario-de-titulos.js';

/** Um app no arquivo todo; dois logins por empresa. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const JUSTIFICATIVA = 'Fornecedor refez a cobrança';

const editarNa = async (mesa: Mesa, t: Pick<Titulo, 'id' | 'versao'>, corpo: object): Promise<Response> =>
  editar(app, mesa.sessao, { id: t.id, corpo: { versao: t.versao, ...corpo } });

describe('D79 g, h: o que conta como mudança', () => {
  const CONTA = { banco: '341', agencia: '1234', conta: '567890', tipoConta: 'corrente' };
  const PIX = { tipoChavePix: 'email', chavePix: 'fornecedor@exemplo.com.br' };
  const BANCARIOS = { ...CONTA, ...PIX };
  let empresa: Mesa;

  beforeAll(async () => {
    empresa = await novaMesa(app);
  });

  /** Fornecedor com conta e Pix gravados antes da aprovação: ela já parte da segunda versão do cadastro. */
  async function comAprovado(): Promise<{ readonly mesa: Mesa; readonly tituloId: string }> {
    const mesa = await comFornecedor(empresa);
    await mudarPessoa(mesa, { dadosBancarios: BANCARIOS });
    const { tituloId } = await aprovado(mesa);
    expect(await situacao(mesa, tituloId)).toEqual(['aberto', false]);
    return { mesa, tituloId };
  }

  it.each<[string, readonly object[]]>([
    ['nome, só uma maiúscula', [{ nome: 'PEssoa' }]],
    ['documento', [{ tipoPessoa: 'pj', documento: '12.ABC.345/01DE-35' }]],
    ['só o número da conta', [{ dadosBancarios: { ...BANCARIOS, conta: '567891' } }]],
    ['só o Pix', [{ dadosBancarios: { ...BANCARIOS, chavePix: 'outro@exemplo.com.br' } }]],
    ['dados bancários apagados', [{ dadosBancarios: null }]],
    [
      'mudou e desfez',
      [{ dadosBancarios: { ...BANCARIOS, conta: '567891' } }, { dadosBancarios: BANCARIOS }],
    ],
  ])('%s → avisa', async (_caso, mudancas) => {
    const { mesa, tituloId } = await comAprovado();
    for (const mudanca of mudancas) await mudarPessoa(mesa, mudanca);
    expect(await situacao(mesa, tituloId)).toEqual(['aberto', true]);
  });

  it.each<[string, object]>([
    ['os mesmos dados bancários', { dadosBancarios: BANCARIOS }],
    ['o mesmo nome', { nome: 'Pessoa', observacoes: 'Conferido por telefone' }],
    ['nome fantasia', { nomeFantasia: 'Padaria Nova' }],
    ['e-mail', { email: 'novo@exemplo.com.br' }],
    ['endereço', { cep: '01001-000', logradouro: 'Praça da Sé', numero: '1', cidade: 'São Paulo', uf: 'SP' }],
  ])('%s → não avisa', async (_caso, mudanca) => {
    const { mesa, tituloId } = await comAprovado();
    await mudarPessoa(mesa, mudanca);
    expect(await situacao(mesa, tituloId)).toEqual(['aberto', false]);
  });

  it('desativar e ativar → não avisa', async () => {
    const { mesa, tituloId } = await comAprovado();
    await agirNaPessoa(mesa, 'desativar');
    expect(await situacao(mesa, tituloId)).toEqual(['aberto', false]);
    await agirNaPessoa(mesa, 'ativar');
    expect(await situacao(mesa, tituloId)).toEqual(['aberto', false]);
  });
});

describe('D79 b, e, f: em que título', () => {
  let mesa: Mesa;

  beforeEach(async () => {
    mesa = await novaMesa(app);
  });

  it('nunca aprovado, dispensado, aguardando e rejeitado → não avisam', async () => {
    const nunca = await lancar(mesa, 100_000n);
    const dispensado = await lancar(mesa, 600_000n);
    const abaixo = { parcelamento: manual(parcela('1500.00', '2026-12-01')), justificativa: JUSTIFICATIVA };
    statusDe(await editarNa(mesa, dispensado, abaixo), 200);
    const aguardando = await lancar(mesa, 700_000n);
    const rejeitado = await lancar(mesa, 800_000n);
    statusDe(await rejeitar(mesa, { id: await solicitacaoDo(rejeitado.id), por: mesa.por }), 200);

    await trocarPix(mesa);

    expect(await situacao(mesa, nunca.id)).toEqual(['aberto', false]);
    expect(await situacao(mesa, dispensado.id)).toEqual(['aberto', false]);
    expect(await situacao(mesa, aguardando.id)).toEqual(['aguardando_aprovacao', false]);
    expect(await situacao(mesa, rejeitado.id)).toEqual(['rejeitado', false]);
    // D79 b: a troca foi antes da primeira aprovação.
    await aprovarNivel(mesa, aguardando.id);
    expect(await situacao(mesa, aguardando.id)).toEqual(['aberto', false]);
  });

  /** Grava um estado que os gatilhos não deixam nascer; eles voltam antes do COMMIT. */
  async function forcar(id: string, mudanca: string, gatilhos: readonly string[]): Promise<void> {
    await comoDonoEmTransacao(async (x) => {
      for (const gatilho of gatilhos) await x.query(`alter table titulos disable trigger ${gatilho}`);
      await x.query(`update titulos set ${mudanca} where id = $1`, [id]);
      for (const gatilho of gatilhos) await x.query(`alter table titulos enable trigger ${gatilho}`);
    });
  }

  it('a receber e liquidado, mesmo aprovados e com o cadastro mudado → não avisam', async () => {
    const aReceber = await novoTitulo(mesa, { tipo: 'receber', aprovado: false });
    // O banco não aprova título a receber: sem forçar, o filtro do tipo nunca seria exercido.
    await forcar(aReceber.tituloId, 'aprovado_em = now()', ['titulos_aprovacao']);
    const liquidado = await novoTitulo(mesa);
    const aPagar = await novoTitulo(mesa);
    await pagarOk(mesa, liquidado, { valorPago: '1000.00' });
    await trocarPix(mesa);
    // O banco reconhece a mudança nos três; o tipo e o status é que calam o aviso.
    for (const { tituloId } of [aReceber, liquidado, aPagar]) {
      expect(await marcaDo(tituloId)).toMatchObject({ avisa: true });
    }
    expect(await situacao(mesa, aReceber.tituloId)).toEqual(['aberto', false]);
    expect(await situacao(mesa, liquidado.tituloId)).toEqual(['liquidado', false]);
    expect(await situacao(mesa, aPagar.tituloId)).toEqual(['aberto', true]);
  });

  it('cancelado antes da 08f (aprovado_em com a marca nula) → não avisa', async () => {
    const { tituloId, versao } = await aprovado(mesa);
    const corpo = { versao, justificativa: JUSTIFICATIVA };
    statusDe(await postarEm(mesa, mesa.sessao, { caminho: `/titulos/${tituloId}/cancelar`, corpo }), 200);
    await forcar(tituloId, 'pessoa_versao_aprovada = null', [
      'titulos_proteger',
      'titulos_dados_de_pagamento',
    ]);
    expect(await marcaDo(tituloId)).toEqual({ marca: null, avisa: true });
    const lido = await tituloAgora(mesa, tituloId);
    expect([lido.status, lido.cadastroAlterado]).toEqual(['cancelado', false]);
    expect(lido.aprovadoEm).not.toBeNull();
  });
});

describe('D79 a: qual aprovação vale', () => {
  let mesa: Mesa;

  beforeEach(async () => {
    mesa = await novaMesa(app);
  });

  it('dois níveis: a troca entre o 1º e o 2º avisa', async () => {
    const segunda = await novoMembro(mesa, { papel: 'aprovador' });
    await regraPara(mesa, [mesa.aprovadora, segunda], { valorMinimo: '20000.00' });
    const [comTroca, semTroca] = [await lancar(mesa, 2_500_000n), await lancar(mesa, 2_600_000n)];
    const outra = await comFornecedor(mesa);
    const deOutra = await lancar(outra, 2_700_000n);
    for (const { id } of [comTroca, deOutra]) await aprovarNivel(mesa, id);
    await trocarPix(mesa);
    await aprovarNivel(mesa, semTroca.id);
    for (const { id } of [comTroca, semTroca, deOutra]) {
      expect(await situacao(mesa, id)).toEqual(['aguardando_aprovacao', false]);
      await aprovarNivel(mesa, id, { por: segunda.sessao, versao: 2 });
    }
    expect(await situacao(mesa, comTroca.id)).toEqual(['aberto', true]);
    expect(await situacao(mesa, semTroca.id)).toEqual(['aberto', false]);
    expect(await situacao(mesa, deOutra.id)).toEqual(['aberto', false]);
  });

  it('edição sensível e nova aprovação limpam; a troca seguinte volta a avisar', async () => {
    const { id } = await lancar(mesa, 600_000n);
    await aprovarNivel(mesa, id);
    await trocarPix(mesa);
    const antes = await tituloAgora(mesa, id);
    expect(antes.cadastroAlterado).toBe(true);
    const novoValor = {
      parcelamento: manual(parcela('6500.00', '2026-12-01')),
      justificativa: JUSTIFICATIVA,
    };
    const editado = tituloDe(statusDe(await editarNa(mesa, antes, novoValor), 200));
    expect([editado.status, editado.cadastroAlterado]).toEqual(['aguardando_aprovacao', false]);
    await aprovarNivel(mesa, id);
    expect(await situacao(mesa, id)).toEqual(['aberto', false]);
    await trocarPix(mesa, 'terceiro@exemplo.com.br');
    expect(await situacao(mesa, id)).toEqual(['aberto', true]);
  });

  it('outra pessoa no título e nova aprovação limpam; só a pessoa de agora conta', async () => {
    const { id } = await lancar(mesa, 600_000n);
    await aprovarNivel(mesa, id);
    await trocarPix(mesa);
    const outra = await comFornecedor(mesa);
    const troca = { pessoaId: outra.pessoaId, justificativa: JUSTIFICATIVA };
    const trocado = tituloDe(statusDe(await editarNa(mesa, await tituloAgora(mesa, id), troca), 200));
    expect([trocado.status, trocado.cadastroAlterado]).toEqual(['aguardando_aprovacao', false]);
    await aprovarNivel(mesa, id);
    await trocarPix(mesa, 'terceiro@exemplo.com.br');
    expect(await situacao(mesa, id)).toEqual(['aberto', false]);
    await trocarPix(outra);
    expect(await situacao(mesa, id)).toEqual(['aberto', true]);
  });

  it('aprovar o excesso de multa e juros não liga nem apaga o aviso', async () => {
    const outra = await comFornecedor(mesa);
    const [mudado, igual] = [await aprovado(mesa), await aprovado(outra)];
    await trocarPix(mesa);
    const corpo = corpoDe(300_000n, 90_000n);
    const excessoAprovado = async (titulo: TituloDaCena): Promise<void> => {
      const { id } = (await pedirOk(mesa, { titulo, corpo })).solicitacao;
      statusDe(await aprovar(mesa, { id, por: mesa.por }), 200);
    };
    await excessoAprovado(mudado);
    await excessoAprovado(igual);
    expect(await situacao(mesa, mudado.tituloId)).toEqual(['aberto', true]);
    expect(await situacao(mesa, igual.tituloId)).toEqual(['aberto', false]);
    await trocarPix(outra);
    expect(await situacao(mesa, igual.tituloId)).toEqual(['aberto', true]);
  });
});

describe('as outras rotas que devolvem o título', () => {
  /** A resposta inteira é a do GET, com este aviso. */
  async function comoNoGet(mesa: Mesa, resposta: Response, aviso: boolean): Promise<Titulo> {
    expect(resposta.status, JSON.stringify(resposta.body)).toBeLessThan(300);
    const titulo = tituloDe(resposta);
    expect(titulo.cadastroAlterado).toBe(aviso);
    expect(await tituloAgora(mesa, titulo.id)).toEqual(titulo);
    return titulo;
  }

  const refDe = (mesa: Mesa): Parameters<typeof registrarNota>[0] => {
    const { empresa, usuarioId, sessao, pessoaId, contaId, categoriaId } = mesa;
    const categorias = [categoriaId, categoriaId] as const;
    return { app, ref: { empresa, usuarioId, sessao, pessoaId, contaId, categorias, centroId: '' } };
  };

  it('com aviso: editar, editar sem mudar, anexar, tirar anexo e nota → true; cancelar → false', async () => {
    const mesa = await novaMesa(app);
    const { rowCount } = await dono.query(
      `insert into plano_modulos (plano_id, modulo)
       select plano_id, 'fiscal' from assinaturas_plataforma where organizacao_id = $1`,
      [mesa.empresa],
    );
    expect(rowCount).toBe(1);
    const { tituloId: id, versao } = await aprovado(mesa);
    await trocarPix(mesa);
    const postar = async (acao: string, corpo: object): Promise<Response> =>
      postarEm(mesa, mesa.sessao, { caminho: `/titulos/${id}/${acao}`, corpo });

    const descricao = 'Compra de insumos de dezembro';
    const editado = await comoNoGet(mesa, await editarNa(mesa, { id, versao }, { descricao }), true);
    await comoNoGet(mesa, await editarNa(mesa, editado, { descricao }), true);
    const arquivoId = await arquivoNa(mesa.empresa);
    const anexado = await comoNoGet(mesa, await postar('anexos', { arquivoId, tipo: 'outro' }), true);
    const anexoId = anexado.anexos[0]?.id ?? '';
    await comoNoGet(mesa, await desvincular(refDe(mesa), { id, anexoId }), true);
    const nota = { numero: '123', emitidaEm: '2026-12-01' };
    const comNota = await comoNoGet(mesa, await registrarNota(refDe(mesa), { id, corpo: nota }), true);
    const cancelamento = { versao: comNota.versao, justificativa: JUSTIFICATIVA };
    await comoNoGet(mesa, await postar('cancelar', cancelamento), false);
  });

  it('criar, reaplicar a regra e reenviar, com a pessoa já mudada → false', async () => {
    const mesa = await novaMesa(app);
    await trocarPix(mesa);
    const criado = await lancar(mesa, 600_000n);
    expect(criado.cadastroAlterado).toBe(false);
    expect(await tituloAgora(mesa, criado.id)).toEqual(criado);
    const postar = async (acao: string, corpo: object): Promise<Response> =>
      postarEm(mesa, mesa.sessao, { caminho: `/titulos/${criado.id}/${acao}`, corpo });

    const daSolicitacao = { solicitacaoId: await solicitacaoDo(criado.id), versao: 1 };
    await comoNoGet(mesa, await postar('reaplicar-aprovacao', daSolicitacao), false);
    statusDe(await rejeitar(mesa, { id: await solicitacaoDo(criado.id), por: mesa.por }), 200);
    const { versao } = await tituloAgora(mesa, criado.id);
    const reenviado = await comoNoGet(mesa, await postar('reenviar-aprovacao', { versao }), false);
    expect(reenviado.status).toBe('aguardando_aprovacao');
  });
});

describe('isolamento entre empresas', () => {
  it('mudar a pessoa de uma não avisa na outra; ninguém lê nem paga o título alheio', async () => {
    const [a, b] = [await novaMesa(app), await novaMesa(app)];
    const [deA, deB] = [await aprovado(a), await aprovado(b)];
    await trocarPix(b);
    expect(await situacao(a, deA.tituloId)).toEqual(['aberto', false]);
    expect(await situacao(b, deB.tituloId)).toEqual(['aberto', true]);
    const paga = await pagarOk(a, deA, { valorPago: '3000.00' });
    expect([paga.cadastroAlterado, paga.titulo.cadastroAlterado]).toEqual([false, false]);

    const pessoaDeB = await obter(app, a.sessao, b.pessoaId);
    const alheia = await pagar({ ...a, sessao: a.sessao }, { titulo: deB, corpo: { valorPago: '3000.00' } });
    for (const resposta of [pessoaDeB, alheia]) {
      expect([resposta.status, erroDe(resposta).codigo]).toEqual([404, 'nao_encontrado']);
      expect(JSON.stringify(resposta.body)).not.toMatch(/cadastroAlterado/);
    }
    expect(await situacao(b, deB.tituloId)).toEqual(['aberto', true]);
  });
});
