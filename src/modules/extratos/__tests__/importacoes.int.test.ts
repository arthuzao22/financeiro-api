// S7.3b · POST /importacoes e GET /importacoes/:id pela rota, com o job rodado à mão (RN-07c, D98, D100).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { inserirArquivo } from '../../../infra/db/__tests__/cenario-de-anexos.js';
import { abrirVencida, statusDe } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo, erroSemRequestId } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  auditoriasDe,
  type Bancada,
  confirmarOk,
  criar,
  criarOk,
  encerrarBancadas,
  enviar,
  eventosDe,
  importar,
  novaBancada,
  novaCena,
  ofx,
  previa,
  processar,
  sessaoCom,
  ver,
} from './apoio-das-importacoes.js';

let bancada: Bancada;
beforeAll(() => {
  bancada = novaBancada();
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

const SALDO = (valor: string, data: string): string =>
  `<LEDGERBAL>\n<BALAMT>${valor}\n<DTASOF>${data}\n</LEDGERBAL>\n`;
const PENDENTE = '<STMTTRNP>\n<TRNAMT>-5.00\n</STMTTRNP>\n';

describe('caminho feliz', () => {
  it('cria, processa e mostra a prévia, com a conta, o saldo e os pendentes', async () => {
    const cena = await novaCena(bancada);
    const texto = ofx(
      [
        { valor: 150_000n, fitid: 'A1', memo: 'PIX CLIENTE' },
        { valor: -1_290n, fitid: 'A2', memo: 'TARIFA' },
        { valor: -1_290n, fitid: 'A3', memo: 'TARIFA' },
        { valor: 5_000n, fitid: 'A4', data: '20251231', memo: 'ANTES DO CORTE' },
      ],
      { resto: SALDO('2500.00', '20261215') },
    );
    const arquivoId = await enviar(cena, texto);
    const criada = await criarOk(cena, { arquivoId });
    expect(criada).toMatchObject({
      contaId: cena.contaId,
      arquivoId,
      formato: 'ofx',
      status: 'processando',
      falha: null,
      contaDoArquivo: null,
      vencida: false,
      criadaPor: cena.usuarioId,
      versao: 1,
      acoesPermitidas: ['descartar'],
    });
    await processar(cena, criada.id);

    const { dados, meta } = await previa(cena, criada.id);
    expect(dados).toMatchObject({
      status: 'pronta',
      contaDoArquivo: { situacao: 'confere', lida: { banco: '999', numero: '12345-6' }, outras: [] },
      contadores: { novas: 2, jaImportadas: 0, possiveisDuplicadas: 1, ignoradas: 1 },
      pendentes: 0,
      avisos: [],
      versao: 2,
      acoesPermitidas: ['confirmar', 'descartar'],
      // 1.000,00 + 1.500,00 - 12,90; a possível duplicada fica de fora.
      saldoInformado: { valor: '2500.00', data: '2026-12-15', calculado: '2487.10', diferenca: '12.90' },
    });
    expect(dados.linhas.map(({ id: _id, ...linha }) => linha)).toEqual([
      expect.objectContaining({
        posicao: 1,
        situacao: 'nova',
        motivo: null,
        data: '2026-12-10',
        valor: '1500.00',
        descricao: 'PIX CLIENTE',
      }),
      expect.objectContaining({ posicao: 2, situacao: 'nova', valor: '-12.90' }),
      expect.objectContaining({ situacao: 'possivel_duplicada', motivo: 'repetida_com_outro_codigo' }),
      expect.objectContaining({
        situacao: 'ignorada',
        motivo: 'antes_do_corte',
        descricao: 'ANTES DO CORTE',
      }),
    ]);
    expect(meta.proximoCursor).toBeNull();
  });

  it('RN-18: audita só a criação, sem nada do extrato; o evento leva só ids', async () => {
    const cena = await novaCena(bancada);
    const arquivoId = await enviar(cena, ofx([{ valor: 100n, memo: 'SEGREDO DO EXTRATO' }]));
    const { id } = await criarOk(cena, { arquivoId });
    await processar(cena, id);
    expect(await auditoriasDe(id)).toEqual([
      {
        acao: 'importacao.criar',
        usuario: cena.usuarioId,
        antes: null,
        depois: { status: 'processando', contaId: cena.contaId, arquivoId, formato: 'ofx' },
      },
    ]);
    const eventos = await eventosDe(id);
    expect(eventos).toEqual([
      { tipo: 'importacao.criada', payload: { usuarioId: cena.usuarioId } },
      {
        tipo: 'importacao.status_alterado',
        payload: { acao: 'concluir_leitura', de: 'processando', para: 'pronta' },
      },
    ]);
  });

  it('RN-07c: o mesmo arquivo, com a primeira confirmada, vem todo como já importado', async () => {
    const cena = await novaCena(bancada);
    const texto = ofx([
      { valor: 100n, fitid: 'A1' },
      { valor: 200n, memo: 'SEM CODIGO' },
    ]);
    await confirmarOk(cena, await importar(cena, texto));
    const { dados } = await previa(cena, await importar(cena, texto));
    expect(dados.contadores).toEqual({ novas: 0, jaImportadas: 2, possiveisDuplicadas: 0, ignoradas: 0 });
    expect(dados.linhas.map(({ situacao }) => situacao)).toEqual(['ja_importada', 'ja_importada']);
  });

  it('D98: conta divergente avisa e não tira o confirmar; os pendentes contam', async () => {
    const cena = await novaCena(bancada);
    const id = await importar(cena, ofx([{ valor: 100n }], { conta: '99999-9', resto: PENDENTE }));
    const { dados } = await previa(cena, id);
    expect(dados).toMatchObject({
      status: 'pronta',
      contaDoArquivo: { situacao: 'diverge', lida: { numero: '99999-9' } },
      pendentes: 1,
      avisos: ['lancamentos_pendentes'],
      saldoInformado: null,
    });
    expect(dados.acoesPermitidas).toContain('confirmar');
  });
});

describe('páginas da prévia', () => {
  it('anda por cursor na ordem do arquivo, com filtro por situação', async () => {
    const cena = await novaCena(bancada);
    const linhas = Array.from({ length: 5 }, (_, i) => ({
      valor: BigInt(i + 1),
      data: i % 2 === 0 ? '20261210' : '20251201',
    }));
    const id = await importar(cena, ofx(linhas));
    const primeira = await previa(cena, id, { limite: 2 });
    expect(primeira.dados.linhas.map(({ posicao }) => posicao)).toEqual([1, 2]);
    const cursor = primeira.meta.proximoCursor;
    const segunda = await previa(cena, id, { limite: 3, cursor });
    expect(segunda.dados.linhas.map(({ posicao }) => posicao)).toEqual([3, 4, 5]);
    expect(segunda.meta.proximoCursor).toBeNull();

    const novas = await previa(cena, id, { situacao: 'nova', limite: 2 });
    expect(novas.dados.linhas.map(({ posicao }) => posicao)).toEqual([1, 3]);
    const resto = await previa(cena, id, { situacao: 'nova', cursor: novas.meta.proximoCursor });
    expect(resto.dados.linhas.map(({ posicao }) => posicao)).toEqual([5]);
    expect(resto.dados.contadores).toMatchObject({ novas: 3, ignoradas: 2 });
  });

  it('cursor estranho, situação desconhecida e campo a mais → 400', async () => {
    const cena = await novaCena(bancada);
    const { id } = await criarOk(cena, { arquivoId: await enviar(cena, ofx([{ valor: 100n }])) });
    expect(erroSemRequestId(await ver(cena, id, { cursor: 'abc' })).codigo).toBe('cursor_invalido');
    // A posição é int4: acima disso o banco recusaria a consulta (22003 → 500).
    const noCursor = (posicao: number): string =>
      Buffer.from(JSON.stringify({ posicao })).toString('base64url');
    const alem = await ver(cena, id, { cursor: noCursor(2_147_483_648) });
    expect([alem.status, erroSemRequestId(alem).codigo]).toEqual([400, 'cursor_invalido']);
    expect((await previa(cena, id, { cursor: noCursor(2_147_483_647) })).dados.linhas).toEqual([]);
    expect(erroSemRequestId(await ver(cena, id, { situacao: 'com_erro' })).codigo).toBe('validacao');
    expect(erroSemRequestId(await ver(cena, id, { outro: '1' })).codigo).toBe('validacao');
  });
});

describe('acesso', () => {
  it('403 sem extratos.importar e com o módulo bancário inativo, nas duas rotas', async () => {
    const cena = await novaCena(bancada);
    const arquivoId = await enviar(cena, ofx([{ valor: 100n }]));
    const { id } = await criarOk(cena, { arquivoId });
    const sessao = await sessaoCom(cena, { papel: 'operador' });
    for (const resposta of [
      await criar(cena, { arquivoId }, { sessao }),
      await ver({ ...cena, sessao }, id),
    ]) {
      expect([resposta.status, erroSemRequestId(resposta).codigo]).toEqual([403, 'sem_permissao']);
    }
    const semModulo = await novaCena(bancada, []);
    const recusas = [await criar(semModulo, { arquivoId }), await ver(semModulo, id)];
    for (const resposta of recusas) {
      expect([resposta.status, erroSemRequestId(resposta).codigo]).toEqual([403, 'modulo_inativo']);
    }
  });

  it('importação, conta e arquivo de outra empresa: 404 e 422', async () => {
    const [cena, outra] = [await novaCena(bancada), await novaCena(bancada)];
    const [arquivoId, deFora] = [
      await enviar(cena, ofx([{ valor: 100n }])),
      await enviar(outra, ofx([{ valor: 100n }])),
    ];
    const { id } = await criarOk(outra, { arquivoId: deFora });
    const alheia = await ver(cena, id);
    expect([alheia.status, erroSemRequestId(alheia).codigo]).toEqual([404, 'nao_encontrado']);
    expect(erroSemRequestId(await criar(cena, { arquivoId: deFora }))).toMatchObject({
      codigo: 'arquivo_inexistente',
      detalhes: { arquivoId: deFora },
    });
    expect(erroSemRequestId(await criar(cena, { arquivoId, contaId: outra.contaId }))).toMatchObject({
      codigo: 'conta_inexistente',
      detalhes: { contaId: outra.contaId },
    });
  });
});

describe('recusas ao criar', () => {
  it('400 com campo desconhecido ou sem chave de idempotência', async () => {
    const cena = await novaCena(bancada);
    const arquivoId = await enviar(cena, ofx([{ valor: 100n }]));
    const comMais = await criar(cena, { arquivoId, mapeamento: {} });
    expect([comMais.status, erroSemRequestId(comMais).codigo]).toEqual([400, 'validacao']);
    const semChave = await criar(cena, { arquivoId }, { chave: '' });
    expect([semChave.status, erroSemRequestId(semChave).codigo]).toEqual([
      400,
      'idempotency_key_obrigatoria',
    ]);
  });

  it('422: arquivo pendente ou de outra categoria; conta inativa ou caixa', async () => {
    const cena = await novaCena(bancada);
    const { organizacaoId } = cena;
    const arquivoId = await enviar(cena, ofx([{ valor: 100n }]));
    const pendente = await enviar(cena, ofx([{ valor: 100n }]), { confirmadoEm: null });
    const anexo = await inserirArquivo(organizacaoId);
    const caixa = await inserirConta({ organizacaoId });
    await dono.query('update contas_financeiras set ativo = false where id = $1', [cena.outraContaId]);
    const codigos = [
      await criar(cena, { arquivoId: pendente }),
      await criar(cena, { arquivoId: anexo }),
      await criar(cena, { arquivoId, contaId: cena.outraContaId }),
      await criar(cena, { arquivoId, contaId: caixa }),
    ].map((resposta) => [resposta.status, erroSemRequestId(resposta).codigo]);
    expect(codigos).toEqual([
      [422, 'arquivo_nao_confirmado'],
      [422, 'arquivo_de_outra_categoria'],
      [422, 'conta_inativa'],
      [422, 'conta_nao_aceita_extrato'],
    ]);
  });

  it('409 com outra aberta na conta, também depois de pronta; a outra conta segue livre', async () => {
    const cena = await novaCena(bancada);
    const arquivoId = await enviar(cena, ofx([{ valor: 100n }]));
    const { id } = await criarOk(cena, { arquivoId });
    const esperado = { codigo: 'importacao_em_andamento', detalhes: { importacaoId: id } };
    expect(erroSemRequestId(await criar(cena, { arquivoId }))).toMatchObject(esperado);
    await processar(cena, id);
    const depois = await criar(cena, { arquivoId });
    expect(depois.status).toBe(409);
    expect(erroSemRequestId(depois)).toMatchObject(esperado);
    await criarOk(cena, { arquivoId, contaId: cena.outraContaId });
  });

  it('duas simultâneas: uma entra, a outra recebe 409 com o id dela', async () => {
    const cena = await novaCena(bancada);
    const arquivoId = await enviar(cena, ofx([{ valor: 100n }]));
    const respostas = await Promise.all([criar(cena, { arquivoId }), criar(cena, { arquivoId })]);
    expect(respostas.map(({ status }) => status).sort()).toEqual([201, 409]);
    const { rows } = await dono.query<{ id: string }>(
      'select id from importacoes_extrato where conta_id = $1',
      [cena.contaId],
    );
    expect(rows).toHaveLength(1);
    const recusada = respostas.find(({ status }) => status === 409);
    expect(recusada && erroSemRequestId(recusada).detalhes).toEqual({ importacaoId: rows[0]?.id });
  });

  it('a vencida expira, sem auditoria, e dá lugar à nova', async () => {
    const cena = await novaCena(bancada);
    const arquivoId = await enviar(cena, ofx([{ valor: 100n }]));
    const velha = await abrirVencida({ ...cena, arquivoId });
    const vista = await previa(cena, velha);
    expect(vista.dados).toMatchObject({ vencida: true, acoesPermitidas: ['descartar'] });
    await criarOk(cena, { arquivoId });
    expect(await statusDe(velha)).toBe('expirada');
    expect(await auditoriasDe(velha)).toEqual([]);
  });

  it('a mesma chave devolve a mesma importação; com outro corpo, 409', async () => {
    const cena = await novaCena(bancada);
    const arquivoId = await enviar(cena, ofx([{ valor: 100n }]));
    const chave = novaChave('importacao');
    const primeira = await criar(cena, { arquivoId }, { chave });
    const repetida = await criar(cena, { arquivoId }, { chave });
    expect([repetida.status, repetida.body]).toEqual([201, primeira.body]);
    const outra = await criar(cena, { arquivoId, contaId: cena.outraContaId }, { chave });
    expect([outra.status, erroSemRequestId(outra).codigo]).toEqual([409, 'idempotencia_conflito']);
  });
});
