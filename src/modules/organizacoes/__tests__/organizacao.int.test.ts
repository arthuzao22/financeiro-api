// S1.6 · GET e PATCH /organizacao (docs/04 P07): leitura para todo vínculo ativo, alteração só com
// `organizacao.gerenciar`, campos da plataforma recusados, fuso IANA canônico, PATCH parcial com
// FOR UPDATE, auditoria `organizacao.atualizar` (RN-18) e idempotência por empresa.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import {
  auditoriasDo,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  trocar,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  alterar,
  cenario,
  cenarioComDocumento,
  comDvInvalido,
  cpfMascarado,
  dadosDe,
  gravarEmailDireto,
  ler,
  linhaDa,
  novoCpf,
  ROTA,
} from './cenario-de-organizacao.js';

afterAll(encerrarTudo);

const PAPEIS_SEM_GERENCIAR: readonly Papel[] = ['financeiro', 'aprovador', 'operador', 'leitura'];
const TODOS_OS_PAPEIS: readonly Papel[] = ['admin_empresa', ...PAPEIS_SEM_GERENCIAR];

describe('GET /organizacao', () => {
  it.each(TODOS_OS_PAPEIS)('%s lê a empresa ativa (200), no formato do contrato', async (papel) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel });

    const resposta = await ler(app, sessao);

    expect(resposta.status).toBe(200);
    const dados = dadosDe(resposta);
    expect(dados).toMatchObject({
      id: empresa,
      razaoSocial: 'Loja Centro Ltda',
      nomeFantasia: 'Loja Centro',
      fuso: 'America/Sao_Paulo',
      status: 'ativa',
      grupoId: null,
      versao: 1,
      email: null,
      uf: null,
    });
    expect(dados.documento).toMatch(/^\d{14}$/);
  });

  it('DTO: sem origemCadastro, aprovadoPor, aprovadoEm (nem datas internas)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app, { papel: 'leitura' });

    const resposta = await ler(app, sessao);
    const { dados } = z.object({ dados: z.record(z.string(), z.unknown()) }).parse(resposta.body);

    expect(Object.keys(dados).sort()).toEqual(
      [
        'id',
        'razaoSocial',
        'nomeFantasia',
        'documento',
        'email',
        'telefone',
        'cep',
        'logradouro',
        'numero',
        'complemento',
        'bairro',
        'cidade',
        'uf',
        'fuso',
        'status',
        'grupoId',
        'versao',
      ].sort(),
    );
    expect(dados).not.toHaveProperty('origemCadastro');
    expect(dados).not.toHaveProperty('aprovadoPor');
    expect(dados).not.toHaveProperty('aprovadoEm');
  });

  it('sem empresa ativa (usuário sem vínculo) → 403 sem_organizacao_ativa', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const sessao = await entrar(app, usuario.email);

    const resposta = await ler(app, sessao);

    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_organizacao_ativa');
  });

  it('sem sessão → 401 nao_autenticado', async () => {
    const resposta = await request(novaApp()).get(ROTA);
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('nao_autenticado');
  });

  it('isolamento: o GET traz só a empresa ativa; depois da troca, só a outra', async () => {
    const app = novaApp();
    const { empresa: a, usuarioId, sessao } = await cenario(app, { papel: 'admin_empresa' });
    const b = await criarEmpresa({ nome: 'Filial Norte' });
    await vincular(b, usuarioId, { papel: 'leitura' });

    const daA = dadosDe(await ler(app, sessao));
    expect(daA.id).toBe(a);
    expect(daA.nomeFantasia).toBe('Loja Centro');

    expect((await trocar(app, sessao, b)).status).toBe(200);
    const daB = dadosDe(await ler(app, sessao));
    expect(daB.id).toBe(b);
    expect(daB.nomeFantasia).toBe('Filial Norte');
  });
});

describe('PATCH /organizacao: acesso', () => {
  it('admin_empresa altera (200) e a resposta já traz o valor novo e a versão 2', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await alterar(app, { sessao, corpo: { nomeFantasia: 'Loja Nova' } });

    expect(resposta.status).toBe(200);
    expect(dadosDe(resposta)).toMatchObject({ id: empresa, nomeFantasia: 'Loja Nova', versao: 2 });
    expect(await linhaDa(empresa)).toMatchObject({ nomeFantasia: 'Loja Nova', versao: 2 });
  });

  it.each(PAPEIS_SEM_GERENCIAR)('%s → 403 sem_permissao e nada muda', async (papel) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel });

    const resposta = await alterar(app, { sessao, corpo: { nomeFantasia: 'Invasão' } });

    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_permissao');
    expect(await linhaDa(empresa)).toMatchObject({ nomeFantasia: 'Loja Centro', versao: 1 });
  });

  it('admin com organizacao.gerenciar negada → 403 sem_permissao', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, {
      papel: 'admin_empresa',
      negadas: ['organizacao.gerenciar'],
    });

    const resposta = await alterar(app, { sessao, corpo: { nomeFantasia: 'Invasão' } });

    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_permissao');
    expect((await linhaDa(empresa)).versao).toBe(1);
  });

  it('financeiro com organizacao.gerenciar como extra → 200', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, {
      papel: 'financeiro',
      extras: ['organizacao.gerenciar'],
    });

    const resposta = await alterar(app, { sessao, corpo: { cidade: 'Campinas' } });

    expect(resposta.status).toBe(200);
    expect((await linhaDa(empresa)).cidade).toBe('Campinas');
  });

  it('sem token CSRF → 403 csrf_invalido', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await request(app)
      .patch(ROTA)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('Idempotency-Key', novaChave('org'))
      .send({ nomeFantasia: 'Sem CSRF' });

    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('csrf_invalido');
    expect((await linhaDa(empresa)).versao).toBe(1);
  });

  it('sem Idempotency-Key → 400 idempotency_key_obrigatoria', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await request(app)
      .patch(ROTA)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('X-CSRF-Token', sessao.csrf)
      .send({ nomeFantasia: 'Sem chave' });

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('idempotency_key_obrigatoria');
    expect((await linhaDa(empresa)).versao).toBe(1);
  });

  it('sem sessão → 401', async () => {
    const resposta = await request(novaApp())
      .patch(ROTA)
      .set('Idempotency-Key', novaChave('org'))
      .send({ nomeFantasia: 'X' });
    expect(resposta.status).toBe(401);
  });
});

describe('PATCH /organizacao: campos que só a plataforma muda e corpo inválido → 400', () => {
  it.each([
    ['documento', { documento: '11222333000181' }],
    ['status', { status: 'suspensa' }],
    ['grupoId', { grupoId: '0195f0c2-7b3a-7000-8000-000000000001' }],
    ['origemCadastro', { origemCadastro: 'autocadastro' }],
    ['aprovadoPor', { aprovadoPor: '0195f0c2-7b3a-7000-8000-000000000001' }],
    ['versao', { versao: 99 }],
    ['id', { id: '0195f0c2-7b3a-7000-8000-000000000001' }],
    ['corpo vazio', {}],
    ['campo desconhecido', { apelido: 'X' }],
    ['protegido junto com campo válido', { nomeFantasia: 'Ok', status: 'ativa' }],
  ])('%s → 400 validacao e a empresa fica intacta', async (...[, corpo]) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });
    const antes = await linhaDa(empresa);

    const resposta = await alterar(app, { sessao, corpo });

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect(await linhaDa(empresa)).toEqual(antes);
  });
});

describe('PATCH /organizacao: fuso IANA (grafia IANA + reconhecido pelo Intl)', () => {
  it.each([
    ['inexistente', 'Marte/Base'],
    ['em outra caixa', 'america/sao_paulo'],
    ['deslocamento', '+03:00'],
    ['acima de 64 caracteres', `America/${'X'.repeat(60)}`],
  ])('%s (%s) → 400', async (...[, fuso]) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await alterar(app, { sessao, corpo: { fuso } });

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect((await linhaDa(empresa)).fuso).toBe('America/Sao_Paulo');
  });

  it.each([
    'UTC',
    'Etc/UTC',
    'Etc/GMT+3',
    'America/Manaus',
    'America/Argentina/Buenos_Aires',
    'Asia/Kolkata',
    'Asia/Calcutta',
    'Europe/Kyiv',
    'Brazil/East',
    'AMERICA/SAO_PAULO',
  ])('%s → 200 e gravado como veio', async (fuso) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await alterar(app, { sessao, corpo: { fuso } });

    expect(resposta.status).toBe(200);
    expect(dadosDe(resposta).fuso).toBe(fuso);
    expect((await linhaDa(empresa)).fuso).toBe(fuso);
  });
});

describe('PATCH /organizacao: formatos', () => {
  it.each([
    ['UF inexistente', { uf: 'XX' }],
    ['UF com 1 letra', { uf: 'S' }],
    ['UF com 3 letras', { uf: 'SPX' }],
    ['CEP curto', { cep: '0131010' }],
    ['CEP com letra', { cep: '01310-10A' }],
    ['telefone com letras', { telefone: 'ligue-me já' }],
    ['telefone curto', { telefone: '1234' }],
    ['telefone com 7 dígitos', { telefone: '1234567' }],
    ['telefone só pontuação', { telefone: '((((((((--' }],
    ['U+200B (largura zero) no nome', { nomeFantasia: 'Lo\u200Bja' }],
    ['U+202E (inversão bidi) na cidade', { cidade: 'Santos\u202Esotnas' }],
    ['U+FEFF (BOM) no meio do bairro', { bairro: 'Cen\uFEFFtro' }],
    ['U+2028 (separador de linha) no logradouro', { logradouro: 'Rua A\u2028Rua B' }],
    ['U+00AD (hífen invisível) no complemento', { complemento: 'Sa\u00ADla 1' }],
    ['U+E0001 (tag de idioma) na razão social', { razaoSocial: 'Loja\u{E0001} Ltda' }],
    ['quebra de linha na razão social', { razaoSocial: 'Loja\nNova' }],
    ['tab no logradouro', { logradouro: 'Rua\tA' }],
    ['razão social acima de 150', { razaoSocial: 'R'.repeat(151) }],
    ['número acima de 20', { numero: '1'.repeat(21) }],
    ['razão social só com espaços', { razaoSocial: '   ' }],
    ['razaoSocial null (obrigatória)', { razaoSocial: null }],
    ['nomeFantasia null (obrigatório)', { nomeFantasia: null }],
    ['fuso null (obrigatório)', { fuso: null }],
    ['e-mail inválido', { email: 'nao-e-email' }],
    ['tipo errado', { cidade: 123 }],
  ])('%s → 400 validacao', async (...[, corpo]) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await alterar(app, { sessao, corpo });

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect((await linhaDa(empresa)).versao).toBe(1);
  });

  it('telefone com exatamente 8 dígitos → 200', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await alterar(app, { sessao, corpo: { telefone: '12345678' } });

    expect(resposta.status).toBe(200);
    expect((await linhaDa(empresa)).telefone).toBe('12345678');
  });

  it('acento e emoji comum passam e são gravados como vieram', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await alterar(app, {
      sessao,
      corpo: { nomeFantasia: 'Açaí da Praça 😀', cidade: 'São João del-Rei' },
    });

    expect(resposta.status).toBe(200);
    expect(await linhaDa(empresa)).toMatchObject({
      nomeFantasia: 'Açaí da Praça 😀',
      cidade: 'São João del-Rei',
    });
  });

  it("normaliza: uf 'sp' → 'SP', CEP com hífen → 8 dígitos, e-mail em minúsculas, textos aparados", async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await alterar(app, {
      sessao,
      corpo: {
        uf: 'sp',
        cep: '01310-100',
        email: '  Financeiro@Loja.COM ',
        telefone: '(11) 3333-4444',
        cidade: '  São Paulo  ',
      },
    });

    expect(resposta.status).toBe(200);
    expect(dadosDe(resposta)).toMatchObject({
      uf: 'SP',
      cep: '01310100',
      email: 'financeiro@loja.com',
      telefone: '(11) 3333-4444',
      cidade: 'São Paulo',
    });
    expect(await linhaDa(empresa)).toMatchObject({
      uf: 'SP',
      cep: '01310100',
      email: 'financeiro@loja.com',
      cidade: 'São Paulo',
      versao: 2,
    });
  });

  it('null limpa campo opcional (email)', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });
    expect((await alterar(app, { sessao, corpo: { email: 'contato@loja.com' } })).status).toBe(200);

    const resposta = await alterar(app, { sessao, corpo: { email: null } });

    expect(resposta.status).toBe(200);
    expect(dadosDe(resposta).email).toBeNull();
    expect(await linhaDa(empresa)).toMatchObject({ email: null, versao: 3 });
  });

  it('campo ausente não muda (PATCH parcial)', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });
    expect((await alterar(app, { sessao, corpo: { email: 'a@loja.com', cidade: 'Santos' } })).status).toBe(
      200,
    );

    expect((await alterar(app, { sessao, corpo: { cidade: 'Campinas' } })).status).toBe(200);

    expect(await linhaDa(empresa)).toMatchObject({ email: 'a@loja.com', cidade: 'Campinas', versao: 3 });
  });
});

describe('PATCH /organizacao: auditoria (RN-18)', () => {
  it('RN-18: organizacao.atualizar com antes/depois só dos campos alterados + versao', async () => {
    const app = novaApp();
    const { empresa, usuarioId, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await alterar(app, {
      sessao,
      // razaoSocial igual à gravada: não entra no antes/depois.
      corpo: { razaoSocial: 'Loja Centro Ltda', nomeFantasia: 'Loja Nova', uf: 'rj', email: 'x@loja.com' },
    });

    expect(resposta.status).toBe(200);
    const auditorias = await auditoriasDo(usuarioId, 'organizacao.atualizar');
    expect(auditorias).toHaveLength(1);
    expect(auditorias[0]).toMatchObject({
      organizacaoId: empresa,
      entidadeTipo: 'organizacao',
      entidadeId: empresa,
    });
    expect(auditorias[0]?.antes).toEqual({ nomeFantasia: 'Loja Centro', uf: null, email: null, versao: 1 });
    expect(auditorias[0]?.depois).toEqual({
      nomeFantasia: 'Loja Nova',
      uf: 'RJ',
      email: 'x@loja.com',
      versao: 2,
    });
  });

  it('RN-18: limpar com null audita o valor antigo e o null', async () => {
    const app = novaApp();
    const { usuarioId, sessao } = await cenario(app, { papel: 'admin_empresa' });
    expect((await alterar(app, { sessao, corpo: { email: 'contato@loja.com' } })).status).toBe(200);
    expect((await alterar(app, { sessao, corpo: { email: null } })).status).toBe(200);

    const auditorias = await auditoriasDo(usuarioId, 'organizacao.atualizar');

    expect(auditorias).toHaveLength(2);
    expect(auditorias[1]?.antes).toEqual({ email: 'contato@loja.com', versao: 2 });
    expect(auditorias[1]?.depois).toEqual({ email: null, versao: 3 });
  });

  it('PATCH sem mudança (valores iguais aos gravados) → 200, não audita e não sobe a versao', async () => {
    const app = novaApp();
    const { empresa, usuarioId, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await alterar(app, {
      sessao,
      corpo: { razaoSocial: 'Loja Centro Ltda', nomeFantasia: '  Loja Centro ', email: null },
    });

    expect(resposta.status).toBe(200);
    expect(dadosDe(resposta).versao).toBe(1);
    expect((await linhaDa(empresa)).versao).toBe(1);
    expect(await auditoriasDo(usuarioId, 'organizacao.atualizar')).toEqual([]);
  });

  it('e-mail que só muda de caixa não é mudança: 200, sem subir a versao e sem auditoria', async () => {
    const app = novaApp();
    const { empresa, usuarioId, sessao } = await cenario(app, { papel: 'admin_empresa' });
    await gravarEmailDireto(empresa, 'CONTATO@X.COM');

    const resposta = await alterar(app, { sessao, corpo: { email: 'contato@x.com' } });

    expect(resposta.status).toBe(200);
    expect(dadosDe(resposta).versao).toBe(1);
    expect(await linhaDa(empresa)).toMatchObject({ email: 'CONTATO@X.COM', versao: 1 });
    expect(await auditoriasDo(usuarioId, 'organizacao.atualizar')).toEqual([]);
  });

  it('PATCH recusado (403/400) não audita', async () => {
    const app = novaApp();
    const leitor = await cenario(app, { papel: 'leitura' });
    const admin = await cenario(app, { papel: 'admin_empresa' });
    await alterar(app, { sessao: leitor.sessao, corpo: { nomeFantasia: 'X' } });
    await alterar(app, { sessao: admin.sessao, corpo: { status: 'suspensa' } });

    expect(await auditoriasDo(leitor.usuarioId, 'organizacao.atualizar')).toEqual([]);
    expect(await auditoriasDo(admin.usuarioId, 'organizacao.atualizar')).toEqual([]);
  });
});

describe('PATCH /organizacao: idempotência', () => {
  it('mesma chave e mesmo corpo → mesma resposta com idempotent-replayed, sem nova versão nem auditoria', async () => {
    const app = novaApp();
    const { empresa, usuarioId, sessao } = await cenario(app, { papel: 'admin_empresa' });
    const chave = novaChave('org');

    const primeira = await alterar(app, { sessao, chave, corpo: { cidade: 'Santos' } });
    const segunda = await alterar(app, { sessao, chave, corpo: { cidade: 'Santos' } });

    expect(primeira.status).toBe(200);
    expect(primeira.headers['idempotent-replayed']).toBeUndefined();
    expect(segunda.status).toBe(200);
    expect(segunda.headers['idempotent-replayed']).toBe('true');
    expect(segunda.body).toEqual(primeira.body);
    expect((await linhaDa(empresa)).versao).toBe(2);
    expect(await auditoriasDo(usuarioId, 'organizacao.atualizar')).toHaveLength(1);
  });

  it('mesma chave com outro corpo → 409 idempotencia_conflito e nada muda', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'admin_empresa' });
    const chave = novaChave('org');
    expect((await alterar(app, { sessao, chave, corpo: { cidade: 'Santos' } })).status).toBe(200);

    const conflito = await alterar(app, { sessao, chave, corpo: { cidade: 'Campinas' } });

    expect(conflito.status).toBe(409);
    expect(erroDe(conflito).codigo).toBe('idempotencia_conflito');
    expect(await linhaDa(empresa)).toMatchObject({ cidade: 'Santos', versao: 2 });
  });
});

describe('PATCH /organizacao: isolamento e concorrência', () => {
  it('o PATCH de A não altera B (B intacta, versao 1), mesmo para quem tem vínculo nas duas', async () => {
    const app = novaApp();
    const { empresa: a, usuarioId, sessao } = await cenario(app, { papel: 'admin_empresa' });
    const b = await criarEmpresa({ nome: 'Filial Norte' });
    await vincular(b, usuarioId, { papel: 'admin_empresa' });
    const bAntes = await linhaDa(b);

    const resposta = await alterar(app, { sessao, corpo: { nomeFantasia: 'Só A', cidade: 'Recife' } });

    expect(resposta.status).toBe(200);
    expect(dadosDe(resposta).id).toBe(a);
    expect(await linhaDa(a)).toMatchObject({ nomeFantasia: 'Só A', cidade: 'Recife', versao: 2 });
    expect(await linhaDa(b)).toEqual(bAntes);
    expect((await linhaDa(b)).versao).toBe(1);
  });

  it('a mesma chave de idempotência em outra empresa → 409 idempotencia_conflito (nunca replay de A em B)', async () => {
    const app = novaApp();
    const { empresa: a, usuarioId, sessao } = await cenario(app, { papel: 'admin_empresa' });
    const b = await criarEmpresa({ nome: 'Filial Norte' });
    await vincular(b, usuarioId, { papel: 'admin_empresa' });
    const chave = novaChave('org');
    expect((await alterar(app, { sessao, chave, corpo: { cidade: 'Recife' } })).status).toBe(200);
    expect((await trocar(app, sessao, b)).status).toBe(200);

    const emB = await alterar(app, { sessao, chave, corpo: { cidade: 'Recife' } });

    expect(emB.status).toBe(409);
    expect(erroDe(emB).codigo).toBe('idempotencia_conflito');
    expect(emB.headers['idempotent-replayed']).toBeUndefined();
    expect(JSON.stringify(emB.body)).not.toContain(a);
    expect(await linhaDa(b)).toMatchObject({ cidade: null, versao: 1 });
    expect(await linhaDa(a)).toMatchObject({ cidade: 'Recife', versao: 2 });
  });

  it('dois PATCHes simultâneos em campos diferentes: nenhum campo se perde (FOR UPDATE)', async () => {
    const app = novaApp();
    const { empresa, usuarioId, sessao } = await cenario(app, { papel: 'admin_empresa' });

    const [um, dois] = await Promise.all([
      alterar(app, { sessao, corpo: { cidade: 'Curitiba' } }),
      alterar(app, { sessao, corpo: { telefone: '(41) 3333-4444' } }),
    ]);

    expect([um.status, dois.status]).toEqual([200, 200]);
    expect(await linhaDa(empresa)).toMatchObject({
      cidade: 'Curitiba',
      telefone: '(41) 3333-4444',
      versao: 3,
    });
    const versoes = (await auditoriasDo(usuarioId, 'organizacao.atualizar')).map((linha) => linha.depois);
    expect(versoes).toHaveLength(2);
    expect(versoes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ versao: 2 }),
        expect.objectContaining({ versao: 3 }),
      ]),
    );
  });
});

describe('documento por papel (D31)', () => {
  it('admin_empresa vê o CPF em claro no GET e na resposta do PATCH', async () => {
    const app = novaApp();
    const cpf = novoCpf();
    const { sessao } = await cenarioComDocumento(app, cpf, { papel: 'admin_empresa' });

    expect(dadosDe(await ler(app, sessao)).documento).toBe(cpf);
    expect(dadosDe(await alterar(app, { sessao, corpo: { cidade: 'Natal' } })).documento).toBe(cpf);
  });

  it.each(PAPEIS_SEM_GERENCIAR)('%s vê o CPF mascarado (***.xxx.xxx-**)', async (papel) => {
    const app = novaApp();
    const cpf = novoCpf();
    const { sessao } = await cenarioComDocumento(app, cpf, { papel });

    const resposta = await ler(app, sessao);

    expect(resposta.status).toBe(200);
    expect(dadosDe(resposta).documento).toBe(cpfMascarado(cpf));
    expect(JSON.stringify(resposta.body)).not.toContain(cpf);
  });

  it.each(TODOS_OS_PAPEIS)('%s vê o CNPJ em claro', async (papel) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel });

    const resposta = await ler(app, sessao);

    expect(dadosDe(resposta).documento).toBe((await linhaDa(empresa)).documento);
  });

  it('organizacao.gerenciar como extra (financeiro) → CPF em claro', async () => {
    const app = novaApp();
    const cpf = novoCpf();
    const { sessao } = await cenarioComDocumento(app, cpf, {
      papel: 'financeiro',
      extras: ['organizacao.gerenciar'],
    });

    expect(dadosDe(await ler(app, sessao)).documento).toBe(cpf);
  });

  it('organizacao.gerenciar negada ao admin → CPF mascarado', async () => {
    const app = novaApp();
    const cpf = novoCpf();
    const { sessao } = await cenarioComDocumento(app, cpf, {
      papel: 'admin_empresa',
      negadas: ['organizacao.gerenciar'],
    });

    expect(dadosDe(await ler(app, sessao)).documento).toBe(cpfMascarado(cpf));
  });

  it('CPF gravado com DV inválido → ***.***.***-** para quem não gerencia', async () => {
    const app = novaApp();
    const cpf = comDvInvalido(novoCpf());
    const { sessao } = await cenarioComDocumento(app, cpf, { papel: 'leitura' });

    const resposta = await ler(app, sessao);

    expect(dadosDe(resposta).documento).toBe('***.***.***-**');
    expect(JSON.stringify(resposta.body)).not.toContain(cpf);
  });
});
