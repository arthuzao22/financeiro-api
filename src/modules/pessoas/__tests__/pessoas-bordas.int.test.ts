// S3.4 · /pessoas: bordas (concorrência do documento único, sigilo dos dados bancários,
// PATCH sem mudança, trava otimista, máquina ativa/inativa, listagem, idempotência e acesso).
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarTudo, entrar, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenario, criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  agir,
  alterar,
  auditoriaDaEmpresaComoTexto,
  auditoriasDa,
  BASE,
  copiarCifrado,
  CNPJ_ALFANUMERICO,
  CPF,
  criada,
  criar,
  DetalhadaResposta,
  escrita,
  idempotenciaDoUsuarioComoTexto,
  linhaDa,
  listaDe,
  listar,
  obter,
  observacoesDa,
  pessoaDe,
  pessoasDaEmpresa,
  respostaGuardada,
  ROTA,
} from './cenario-de-pessoas.js';

afterAll(encerrarTudo);

/** Valores fáceis de achar numa busca textual (nenhum deles pode vazar). */
const CONTA_SECRETA = { banco: '237', agencia: '4321-x', conta: '7777123456-9', tipoConta: 'poupanca' };
const PIX_SECRETO = { tipoChavePix: 'aleatoria', chavePix: '0193a2b4-7c1d-7e2f-8a9b-5ec2e7a0c0de' };
const SEGREDOS = ['7777123456', '4321-X', '4321-x', '5ec2e7a0c0de'];

function semSegredo(texto: string): void {
  for (const segredo of SEGREDOS) expect(texto).not.toContain(segredo);
}

describe('documento único por empresa (entre ativas e inativas)', () => {
  it('dois POST simultâneos com o mesmo documento → um 201 e um 409 pessoa_documento_existente', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const corpo = { ...BASE, documento: CPF };

    const respostas = await Promise.all([criar(app, sessao, corpo), criar(app, sessao, corpo)]);

    expect(respostas.map((r) => r.status).sort()).toEqual([201, 409]);
    const recusada = respostas.find((r) => r.status === 409);
    expect(recusada === undefined ? null : erroDe(recusada).codigo).toBe('pessoa_documento_existente');
    expect(await pessoasDaEmpresa(empresa)).toBe(1);
  });

  it('CNPJ com e sem máscara é o mesmo documento; contra inativa também → 409', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const pj = { tipoPessoa: 'pj', nome: 'Fornecedor', ehCliente: false, ehFornecedor: true };
    const { id } = await criada(app, sessao, { ...pj, documento: CNPJ_ALFANUMERICO });
    await agir(app, sessao, { id, acao: 'desativar', versao: 1 });

    const repetida = await criar(app, sessao, { ...pj, documento: '12abc34501de35' });

    expect(repetida.status).toBe(409);
    expect(erroDe(repetida)).toMatchObject({ codigo: 'pessoa_documento_existente', detalhes: {} });
  });

  it('PATCH para o documento de uma inativa → 409 e nada muda', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const inativa = await criada(app, sessao, { ...BASE, documento: CPF });
    await agir(app, sessao, { id: inativa.id, acao: 'desativar', versao: 1 });
    const { id } = await criada(app, sessao);

    const resposta = await alterar(app, sessao, id).send({ versao: 1, tipoPessoa: 'pf', documento: CPF });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('pessoa_documento_existente');
    expect((await linhaDa(id)).versao).toBe(1);
    expect(await auditoriasDa(id)).toHaveLength(1);
  });

  it('mesmo documento em outra empresa → 201; documento null em várias pessoas → 201', async () => {
    const app = novaApp();
    const a = await cenario(app);
    const b = await cenario(app, { nomeDaEmpresa: 'Outra' });
    await criada(app, a.sessao, { ...BASE, documento: CPF });

    expect((await criar(app, b.sessao, { ...BASE, documento: CPF })).status).toBe(201);
    expect((await criar(app, a.sessao, BASE)).status).toBe(201);
    expect((await criar(app, a.sessao, BASE)).status).toBe(201);
  });
});

describe('sigilo dos dados bancários', () => {
  it('conta e chave Pix nunca aparecem em respostas de escrita, listagem, idempotencia.resposta nem auditoria_logs', async () => {
    const app = novaApp();
    const { empresa, ator, sessao } = await cenario(app);
    const criacao = await criar(app, sessao, {
      ...BASE,
      dadosBancarios: { ...CONTA_SECRETA, ...PIX_SECRETO },
    });
    const { id } = pessoaDe(criacao);
    const outraConta = { ...CONTA_SECRETA, conta: '7777123456-0' };
    const alteracao = await alterar(app, sessao, id).send({ versao: 1, dadosBancarios: outraConta });
    const desativacao = await agir(app, sessao, { id, acao: 'desativar', versao: 2 });
    const lista = await listar(app, sessao);

    for (const resposta of [criacao, alteracao, desativacao, lista]) {
      semSegredo(JSON.stringify(resposta.body));
    }
    const idempotencia = await idempotenciaDoUsuarioComoTexto(ator.usuarioId);
    expect(idempotencia.linhas).toBeGreaterThanOrEqual(3);
    semSegredo(idempotencia.texto);
    const auditoria = await auditoriaDaEmpresaComoTexto(empresa);
    expect(auditoria).toContain('pessoa.alterar');
    semSegredo(auditoria);
    expect(auditoria).not.toContain((await linhaDa(id)).dados_bancarios_cifrados);
  });

  it('idempotencia.resposta do POST e do PATCH com dados bancários não contém a conta nem a chave Pix', async () => {
    const app = novaApp();
    const { ator, sessao } = await cenario(app);
    const chaveDoPost = novaChave('pessoas');
    const chaveDoPatch = novaChave('pessoas');
    const dados = { ...CONTA_SECRETA, ...PIX_SECRETO };
    const post = await escrita(request(app).post(ROTA), sessao, chaveDoPost).send({
      ...BASE,
      dadosBancarios: dados,
    });
    const { id } = pessoaDe(post);
    const patch = await escrita(request(app).patch(`${ROTA}/${id}`), sessao, chaveDoPatch).send({
      versao: 1,
      dadosBancarios: { ...dados, conta: '7777123456-0' },
    });
    expect([post.status, patch.status]).toEqual([201, 200]);

    for (const chave of [chaveDoPost, chaveDoPatch]) {
      const resposta = await respostaGuardada(ator.usuarioId, chave);
      expect(resposta).toContain(id);
      expect(resposta).toContain('"temDadosBancarios": true');
      expect(resposta).not.toContain('7777123456');
      expect(resposta).not.toContain('4321-');
      expect(resposta).not.toContain(PIX_SECRETO.chavePix);
      expect(resposta).not.toContain('dadosBancarios"');
    }
  });

  it('a coluna guarda só v1:<iv>:<tag>:<dado> em base64url, e a GET com gerenciar devolve normalizado', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao, {
      ...BASE,
      dadosBancarios: { ...CONTA_SECRETA, ...PIX_SECRETO },
    });

    const { dados_bancarios_cifrados: cifrado } = await linhaDa(id);

    expect(cifrado).toMatch(/^v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
    const detalhe = DetalhadaResposta.parse((await obter(app, sessao, id)).body).dados;
    expect(detalhe.dadosBancarios).toEqual({ ...CONTA_SECRETA, agencia: '4321-X', ...PIX_SECRETO });
  });

  it('operador (só cadastros.ver): GET :id com dadosBancarios null e temDadosBancarios true, sem ações', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const { id } = await criada(app, sessao, { ...BASE, dadosBancarios: PIX_SECRETO });
    const operador = await entrar(app, (await criarMembro(empresa, { papel: 'operador' })).email);

    const resposta = await obter(app, operador, id);

    expect(resposta.status).toBe(200);
    expect(DetalhadaResposta.parse(resposta.body).dados).toMatchObject({
      dadosBancarios: null,
      temDadosBancarios: true,
      acoesPermitidas: [],
    });
    semSegredo(JSON.stringify(resposta.body));
    semSegredo(JSON.stringify((await listar(app, operador)).body));
  });

  it('mesmo conteúdo em outra grafia (x minúsculo, e-mail maiúsculo) não muda versao nem o cifrado', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const dados = { ...CONTA_SECRETA, tipoChavePix: 'email', chavePix: 'pix@exemplo.com' };
    const { id } = await criada(app, sessao, { ...BASE, dadosBancarios: dados });
    const antes = await linhaDa(id);

    const resposta = await alterar(app, sessao, id).send({
      versao: 1,
      dadosBancarios: { ...dados, agencia: '4321-X', chavePix: 'PIX@Exemplo.com' },
    });

    expect(pessoaDe(resposta).versao).toBe(1);
    const depois = await linhaDa(id);
    expect(depois.dados_bancarios_cifrados).toBe(antes.dados_bancarios_cifrados);
    expect(depois.updated_at).toEqual(antes.updated_at);
    expect(await auditoriasDa(id)).toHaveLength(1);
  });

  it('dadosBancarios null em quem não tem → sem mudança (mesma versao, sem auditoria)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao);

    const resposta = await alterar(app, sessao, id).send({ versao: 1, dadosBancarios: null });

    expect(pessoaDe(resposta)).toMatchObject({ versao: 1, temDadosBancarios: false });
    expect(await auditoriasDa(id)).toHaveLength(1);
  });

  it('objeto novo substitui inteiro (sem merge): só Pix apaga a conta antiga', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao, { ...BASE, dadosBancarios: CONTA_SECRETA });

    await alterar(app, sessao, id).send({ versao: 1, dadosBancarios: PIX_SECRETO });

    const detalhe = DetalhadaResposta.parse((await obter(app, sessao, id)).body).dados;
    expect(detalhe.dadosBancarios).toEqual({
      banco: null,
      agencia: null,
      conta: null,
      tipoConta: null,
      ...PIX_SECRETO,
    });
  });
});

describe('dados bancários que não decifram (AAD de outra pessoa ou chave perdida)', () => {
  it('GET :id com gerenciar → 500 sem vazar o cifrado; PATCH com objeto novo → 200, versao +1, e o GET seguinte decifra o novo', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const a = await criada(app, sessao, { ...BASE, nome: 'A', dadosBancarios: CONTA_SECRETA });
    const b = await criada(app, sessao, { ...BASE, nome: 'B', dadosBancarios: PIX_SECRETO });
    await copiarCifrado(a.id, b.id);
    const copiado = (await linhaDa(b.id)).dados_bancarios_cifrados;

    const quebrado = await obter(app, sessao, b.id);

    expect(quebrado.status).toBe(500);
    expect(JSON.stringify(quebrado.body)).not.toContain(copiado);
    semSegredo(JSON.stringify(quebrado.body));
    const novos = { tipoChavePix: 'email', chavePix: 'novo@exemplo.com' };
    const regravada = await alterar(app, sessao, b.id).send({ versao: 1, dadosBancarios: novos });
    expect(regravada.status).toBe(200);
    expect(pessoaDe(regravada)).toMatchObject({ versao: 2, temDadosBancarios: true });
    expect((await linhaDa(b.id)).dados_bancarios_cifrados).not.toBe(copiado);
    const detalhe = DetalhadaResposta.parse((await obter(app, sessao, b.id)).body).dados;
    expect(detalhe.dadosBancarios).toMatchObject(novos);
    const [, alteracao] = await auditoriasDa(b.id);
    expect(alteracao).toMatchObject({
      acao: 'pessoa.alterar',
      depois: { dadosBancariosAlterados: true, versao: 2 },
    });
  });

  it('com o cifrado quebrado: operador lê (dadosBancarios null), listagem e PATCH sem dados bancários seguem 200', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const a = await criada(app, sessao, { ...BASE, nome: 'A', dadosBancarios: CONTA_SECRETA });
    const b = await criada(app, sessao, { ...BASE, nome: 'B', dadosBancarios: PIX_SECRETO });
    await copiarCifrado(a.id, b.id);
    const operador = await entrar(app, (await criarMembro(empresa, { papel: 'operador' })).email);

    expect(DetalhadaResposta.parse((await obter(app, operador, b.id)).body).dados.dadosBancarios).toBeNull();
    expect((await listar(app, sessao)).status).toBe(200);
    const renomeada = await alterar(app, sessao, b.id).send({ versao: 1, nome: 'B2' });
    expect(pessoaDe(renomeada)).toMatchObject({ nome: 'B2', versao: 2, temDadosBancarios: true });
  });
});

describe('observações', () => {
  it('\\r\\n (texto colado do Windows) no POST → 201 e gravado com \\n', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);

    const resposta = await criar(app, sessao, { ...BASE, observacoes: 'linha 1\r\nlinha 2\r\nlinha 3' });

    expect(resposta.status).toBe(201);
    expect(pessoaDe(resposta).observacoes).toBe('linha 1\nlinha 2\nlinha 3');
    expect(await observacoesDa(pessoaDe(resposta).id)).toBe('linha 1\nlinha 2\nlinha 3');
  });

  it('\\r\\n no PATCH com o mesmo texto já gravado com \\n → sem mudança (mesma versao)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao, { ...BASE, observacoes: 'linha 1\nlinha 2' });

    const resposta = await alterar(app, sessao, id).send({ versao: 1, observacoes: 'linha 1\r\nlinha 2' });

    expect(pessoaDe(resposta).versao).toBe(1);
    expect(await auditoriasDa(id)).toHaveLength(1);
  });

  it('\\r solto continua recusado → 400', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const resposta = await criar(app, sessao, { ...BASE, observacoes: 'linha 1\rlinha 2' });
    expect(resposta.status).toBe(400);
  });
});

describe('PATCH: sem mudança, trava otimista e pessoa inativa', () => {
  it('PATCH com os mesmos valores (documento com máscara) → 200 mesma versao, sem auditoria nem updated_at novo', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const corpo = { ...BASE, documento: CPF, cidade: 'Campinas', observacoes: 'linha 1\nlinha 2' };
    const { id } = await criada(app, sessao, corpo);
    const antes = await linhaDa(id);

    const resposta = await alterar(app, sessao, id).send({ versao: 1, ...corpo, documento: '52998224725' });

    expect(resposta.status).toBe(200);
    expect(pessoaDe(resposta).versao).toBe(1);
    expect((await linhaDa(id)).updated_at).toEqual(antes.updated_at);
    expect((await auditoriasDa(id)).map((linha) => linha.acao)).toEqual(['pessoa.criar']);
  });

  it('versao velha → 409 estado_alterado, sem gravar', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao);
    await alterar(app, sessao, id).send({ versao: 1, nome: 'Segunda' });

    const velha = await alterar(app, sessao, id).send({ versao: 1, nome: 'Terceira' });

    expect(velha.status).toBe(409);
    expect(erroDe(velha).codigo).toBe('estado_alterado');
    expect(DetalhadaResposta.parse((await obter(app, sessao, id)).body).dados).toMatchObject({
      nome: 'Segunda',
      versao: 2,
    });
  });

  it('versao velha com conteúdo igual ao atual também → 409 (a trava vem antes da comparação)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao);
    await alterar(app, sessao, id).send({ versao: 1, nome: 'Segunda' });

    const resposta = await alterar(app, sessao, id).send({ versao: 1, nome: 'Segunda' });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('estado_alterado');
  });

  it('dois PATCH simultâneos com a mesma versao → um 200 e um 409 estado_alterado', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao);

    const respostas = await Promise.all([
      alterar(app, sessao, id).send({ versao: 1, nome: 'Uma' }),
      alterar(app, sessao, id).send({ versao: 1, nome: 'Outra' }),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await linhaDa(id)).versao).toBe(2);
    expect(await auditoriasDa(id)).toHaveLength(2);
  });

  it('pessoa inativa pode ser editada (continua inativa) e trocar PF→PJ com CNPJ vale', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao, { ...BASE, documento: CPF });
    await agir(app, sessao, { id, acao: 'desativar', versao: 1 });

    const resposta = await alterar(app, sessao, id).send({
      versao: 2,
      tipoPessoa: 'pj',
      documento: CNPJ_ALFANUMERICO,
    });

    expect(pessoaDe(resposta)).toMatchObject({
      tipoPessoa: 'pj',
      documento: '12ABC34501DE35',
      ativo: false,
      versao: 3,
      acoesPermitidas: ['alterar', 'ativar'],
    });
    const [, , alteracao] = await auditoriasDa(id);
    expect(alteracao).toMatchObject({
      antes: { documento: '[redigido]' },
      depois: { documento: '[redigido]' },
    });
  });

  it('documento null limpa o documento (tipoPessoa junto)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao, { ...BASE, documento: CPF });

    const resposta = await alterar(app, sessao, id).send({ versao: 1, tipoPessoa: 'pf', documento: null });

    expect(pessoaDe(resposta)).toMatchObject({ documento: null, versao: 2 });
    expect((await criar(app, sessao, { ...BASE, documento: CPF })).status).toBe(201);
  });
});

describe('ativar e desativar', () => {
  it('ativar quem já está ativa → 409 transicao_invalida (de ativa), sem versao nova nem auditoria', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao);

    const resposta = await agir(app, sessao, { id, acao: 'ativar', versao: 1 });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'transicao_invalida',
      detalhes: { maquina: 'pessoa', acao: 'ativar', de: 'ativa' },
    });
    expect((await linhaDa(id)).versao).toBe(1);
    expect(await auditoriasDa(id)).toHaveLength(1);
  });

  it('desativar com versao velha → 409 estado_alterado (antes da transição)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao);
    await alterar(app, sessao, id).send({ versao: 1, nome: 'Outra' });

    const resposta = await agir(app, sessao, { id, acao: 'desativar', versao: 1 });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('estado_alterado');
    expect((await linhaDa(id)).ativo).toBe(true);
  });

  it('dois desativar simultâneos com a mesma versao → um 200 e um 409', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao);

    const respostas = await Promise.all([
      agir(app, sessao, { id, acao: 'desativar', versao: 1 }),
      agir(app, sessao, { id, acao: 'desativar', versao: 1 }),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await linhaDa(id)).toMatchObject({ ativo: false, versao: 2 });
    expect(await auditoriasDa(id)).toHaveLength(2);
  });

  it('id inexistente → 404 nao_encontrado', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const resposta = await agir(app, sessao, {
      id: '0193a2b4-7c1d-7e2f-8a9b-000000000000',
      acao: 'desativar',
      versao: 1,
    });
    expect(resposta.status).toBe(404);
    expect(erroDe(resposta).codigo).toBe('nao_encontrado');
  });
});

describe('GET /pessoas', () => {
  it('cinco pessoas em páginas de 2: três páginas sem repetição, mais recentes primeiro, sem as de outra empresa', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const outra = await cenario(app, { nomeDaEmpresa: 'Outra' });
    await criada(app, outra.sessao, { ...BASE, nome: 'Intrusa' });
    const ids: string[] = [];
    for (const nome of ['P1', 'P2', 'P3', 'P4', 'P5']) {
      ids.push((await criada(app, sessao, { ...BASE, nome })).id);
    }

    const p1 = listaDe(await listar(app, sessao, { limite: 2 }));
    const p2 = listaDe(await listar(app, sessao, { limite: 2, cursor: p1.meta.proximoCursor }));
    const p3 = listaDe(await listar(app, sessao, { limite: 2, cursor: p2.meta.proximoCursor }));

    const vistos = [...p1.dados, ...p2.dados, ...p3.dados].map((pessoa) => pessoa.id);
    expect(vistos).toEqual([...ids].reverse());
    expect(p3.meta.proximoCursor).toBeNull();
  });

  it('busca: nome sem acento de caixa, fantasia, CNPJ com máscara parcial, curinga literal', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    await criada(app, sessao, { ...BASE, nome: 'Ana Souza' });
    await criada(app, sessao, {
      tipoPessoa: 'pj',
      documento: CNPJ_ALFANUMERICO,
      nome: 'Comercial Beta Ltda',
      nomeFantasia: 'Mercadinho 100%',
      ehCliente: false,
      ehFornecedor: true,
    });
    const nomes = async (busca: string): Promise<string[]> =>
      listaDe(await listar(app, sessao, { busca })).dados.map((pessoa) => pessoa.nome);

    expect(await nomes('ANA SOU')).toEqual(['Ana Souza']);
    expect(await nomes('mercadinho')).toEqual(['Comercial Beta Ltda']);
    expect(await nomes('12.abc.345/01')).toEqual(['Comercial Beta Ltda']);
    expect(await nomes('100%')).toEqual(['Comercial Beta Ltda']);
    expect(await nomes('%')).toEqual(['Comercial Beta Ltda']);
    expect(await nomes('_')).toEqual([]);
    expect(await nomes('inexistente')).toEqual([]);
  });

  it('papel: quem é os dois aparece em cliente e em fornecedor; ativo filtra a situação', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    await criada(app, sessao, { ...BASE, nome: 'Cliente' });
    await criada(app, sessao, { ...BASE, nome: 'Fornecedor', ehCliente: false, ehFornecedor: true });
    const ambos = await criada(app, sessao, { ...BASE, nome: 'Ambos', ehFornecedor: true });
    await agir(app, sessao, { id: ambos.id, acao: 'desativar', versao: 1 });
    const nomes = async (query: object): Promise<string[]> =>
      listaDe(await listar(app, sessao, query)).dados.map((pessoa) => pessoa.nome);

    expect(await nomes({ papel: 'cliente' })).toEqual(['Ambos', 'Cliente']);
    expect(await nomes({ papel: 'fornecedor' })).toEqual(['Ambos', 'Fornecedor']);
    expect(await nomes({ ativo: 'true' })).toEqual(['Fornecedor', 'Cliente']);
    expect(await nomes({ ativo: 'false' })).toEqual(['Ambos']);
    expect(await nomes({ papel: 'fornecedor', ativo: 'true' })).toEqual(['Fornecedor']);
    expect(await nomes({})).toEqual(['Ambos', 'Fornecedor', 'Cliente']);
  });
});

describe('idempotência das escritas', () => {
  it('mesma Idempotency-Key e mesmo corpo → mesma resposta, uma pessoa só', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const chave = novaChave('pessoas');
    const enviar = async (): Promise<request.Response> =>
      escrita(request(app).post(ROTA), sessao, chave).send({ ...BASE, documento: CPF });

    const primeira = await enviar();
    const replay = await enviar();

    expect([primeira.status, replay.status]).toEqual([201, 201]);
    expect(replay.body).toEqual(primeira.body);
    expect(await pessoasDaEmpresa(empresa)).toBe(1);
  });

  it('mesma chave com outro corpo → 409 idempotencia_conflito, sem segunda pessoa', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const chave = novaChave('pessoas');
    await escrita(request(app).post(ROTA), sessao, chave).send(BASE);

    const conflito = await escrita(request(app).post(ROTA), sessao, chave).send({ ...BASE, nome: 'Outra' });

    expect(conflito.status).toBe(409);
    expect(erroDe(conflito).codigo).toBe('idempotencia_conflito');
    expect(await pessoasDaEmpresa(empresa)).toBe(1);
  });

  it('replay do PATCH não sobe a versao de novo', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const { id } = await criada(app, sessao);
    const chave = novaChave('pessoas');
    const enviar = async (): Promise<request.Response> =>
      escrita(request(app).patch(`${ROTA}/${id}`), sessao, chave).send({ versao: 1, nome: 'Nova' });

    const primeira = await enviar();
    const replay = await enviar();

    expect([primeira.status, replay.status]).toEqual([200, 200]);
    expect((await linhaDa(id)).versao).toBe(2);
  });

  it('sem Idempotency-Key → 400 idempotency_key_obrigatoria', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const resposta = await request(app)
      .post(ROTA)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('X-CSRF-Token', sessao.csrf)
      .send(BASE);
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('idempotency_key_obrigatoria');
    expect(await pessoasDaEmpresa(empresa)).toBe(0);
  });
});

describe('acesso', () => {
  it('operador (sem cadastros.gerenciar) → 403 sem_permissao em criar, alterar, desativar e ativar, sem efeito', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const { id } = await criada(app, sessao);
    const operador = await entrar(app, (await criarMembro(empresa, { papel: 'operador' })).email);

    const respostas = [
      await criar(app, operador, BASE),
      await alterar(app, operador, id).send({ versao: 1, nome: 'Outra' }),
      await agir(app, operador, { id, acao: 'desativar', versao: 1 }),
      await agir(app, operador, { id, acao: 'ativar', versao: 1 }),
    ];

    for (const resposta of respostas) {
      expect(resposta.status).toBe(403);
      expect(erroDe(resposta)).toMatchObject({
        codigo: 'sem_permissao',
        detalhes: { permissao: 'cadastros.gerenciar' },
      });
    }
    expect(await pessoasDaEmpresa(empresa)).toBe(1);
    expect(await linhaDa(id)).toMatchObject({ ativo: true, versao: 1 });
  });

  it('sem cadastros.ver (negada) → 403 na listagem e no :id', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const { id } = await criada(app, sessao);
    const membro = await criarMembro(empresa, { papel: 'leitura', negadas: ['cadastros.ver'] });
    const semVer = await entrar(app, membro.email);

    for (const resposta of [await listar(app, semVer), await obter(app, semVer, id)]) {
      expect(resposta.status).toBe(403);
      expect(erroDe(resposta).codigo).toBe('sem_permissao');
    }
  });

  it('sem X-CSRF-Token → 403 csrf_invalido nas escritas, sem efeito', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const { id } = await criada(app, sessao);
    const semCsrf = (teste: request.Test): request.Test =>
      teste.set('Cookie', `sid=${sessao.sid}`).set('Idempotency-Key', novaChave('pessoas'));

    const respostas = [
      await semCsrf(request(app).post(ROTA)).send(BASE),
      await semCsrf(request(app).patch(`${ROTA}/${id}`)).send({ versao: 1, nome: 'Outra' }),
      await semCsrf(request(app).post(`${ROTA}/${id}/desativar`)).send({ versao: 1 }),
    ];

    for (const resposta of respostas) {
      expect(resposta.status).toBe(403);
      expect(erroDe(resposta).codigo).toBe('csrf_invalido');
    }
    expect(await pessoasDaEmpresa(empresa)).toBe(1);
    expect((await linhaDa(id)).versao).toBe(1);
  });

  it('sem sessão → 401', async () => {
    const app = novaApp();
    expect((await request(app).get(ROTA)).status).toBe(401);
  });

  it('pessoa de outra empresa → 404 nao_encontrado em PATCH, desativar e ativar, sem efeito', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const outra = await cenario(app, { nomeDaEmpresa: 'Outra' });
    const { id } = await criada(app, outra.sessao, { ...BASE, documento: CPF });

    const respostas = [
      await alterar(app, sessao, id).send({ versao: 1, nome: 'Invadida' }),
      await agir(app, sessao, { id, acao: 'desativar', versao: 1 }),
      await agir(app, sessao, { id, acao: 'ativar', versao: 1 }),
    ];

    for (const resposta of respostas) {
      expect(resposta.status).toBe(404);
      expect(erroDe(resposta).codigo).toBe('nao_encontrado');
    }
    expect(await linhaDa(id)).toMatchObject({ ativo: true, versao: 1 });
    expect(listaDe(await listar(app, sessao, { busca: '529.982' })).dados).toEqual([]);
  });
});
