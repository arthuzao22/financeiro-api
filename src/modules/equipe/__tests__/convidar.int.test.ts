// S1.7 · POST /equipe/convites (D32 (a), (k), (l)): conta "zerada" com senha '!', vínculo convidado,
// evento do outbox só com ids, auditoria equipe.convidar/equipe.reenviar_convite (RN-18), resposta
// igual com ou sem conta prévia, teto de concessão e ritmo por empresa e por vínculo.
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MARCADOR_SENHA_INUTILIZAVEL } from '../../../domain/autenticacao/politica-de-senha.js';
import {
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  erroDe,
  novaApp,
} from '../../auth/__tests__/cenario-de-auth.js';
import { desativarUsuario, eventosDo, novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  auditoriasDoVinculo,
  cenario,
  contaPeloEmail,
  convidar,
  criarMembro,
  emailNovo,
  gravarConvitesNaAuditoria,
  gravarHistoricoDoConvite,
  gravarVinculo,
  linhaDoVinculo,
  membroDe,
  montarEmailDeConvite,
  vinculoDoUsuario,
} from './cenario-de-equipe.js';

afterAll(encerrarTudo);

const EVENTO = 'equipe.convite_enviado';
const preparador = montarEmailDeConvite();

function corpo(email: string, extra: object = {}): object {
  return { email, nome: 'Pessoa Convidada', papel: 'operador', ...extra };
}

describe('POST /equipe/convites: e-mail novo', () => {
  it('RN-18: 201, conta com senha "!", vínculo convidado, evento só com ids e auditoria equipe.convidar', async () => {
    const app = novaApp();
    const { empresa, ator, sessao } = await cenario(app);
    const email = emailNovo();

    const resposta = await convidar(app, {
      sessao,
      corpo: corpo(email, { permissoesExtra: ['dre.ver'], permissoesNegadas: ['titulos.editar'] }),
    });

    expect(resposta.status).toBe(201);
    const membro = membroDe(resposta);
    expect(membro).toMatchObject({
      usuarioId: null,
      nome: null,
      email,
      papel: 'operador',
      status: 'convidado',
      permissoesExtra: ['dre.ver'],
      permissoesNegadas: ['titulos.editar'],
      versao: 1,
      acoesPermitidas: ['alterar'],
    });
    const conta = await contaPeloEmail(email);
    if (conta === null) throw new Error('conta não criada');
    expect(conta.senhaHash.startsWith(MARCADOR_SENHA_INUTILIZAVEL)).toBe(true);
    expect(conta).toMatchObject({ nome: 'Pessoa Convidada', ativo: true });
    expect(await linhaDoVinculo(membro.id)).toMatchObject({
      organizacaoId: empresa,
      usuarioId: conta.id,
      status: 'convidado',
      papel: 'operador',
      versao: 1,
    });
    const eventos = await eventosDo(membro.id, EVENTO);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({ organizacaoId: empresa, agregadoTipo: 'organizacao_usuario' });
    expect(eventos[0]?.payload).toEqual({ usuarioId: conta.id, organizacaoId: empresa });
    expect(JSON.stringify(eventos[0]?.payload)).not.toContain('@');
    const [auditoria, ...outras] = await auditoriasDoVinculo(membro.id);
    expect(outras).toEqual([]);
    expect(auditoria).toMatchObject({
      acao: 'equipe.convidar',
      organizacaoId: empresa,
      usuarioId: ator.usuarioId,
      entidadeTipo: 'organizacao_usuario',
      antes: null,
      depois: {
        usuarioId: conta.id,
        status: 'convidado',
        papel: 'operador',
        permissoesExtra: ['dre.ver'],
        permissoesNegadas: ['titulos.editar'],
        versao: 1,
      },
    });
  });

  it('e-mail em outra caixa sai em minúsculas (resposta e conta)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const email = emailNovo();

    const resposta = await convidar(app, { sessao, corpo: corpo(`  ${email.toUpperCase()} `) });

    expect(resposta.status).toBe(201);
    expect(membroDe(resposta).email).toBe(email);
    expect(await contaPeloEmail(email)).not.toBeNull();
  });

  it('o worker manda a carta de quem ainda não tem conta (cria a senha)', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const email = emailNovo();
    const membro = membroDe(await convidar(app, { sessao, corpo: corpo(email) }));
    const conta = await contaPeloEmail(email);

    const carta = await preparador.preparar(conta?.id ?? '', empresa);

    expect(carta?.para).toBe(email);
    expect(carta?.assunto).toBe('Convite de "Padaria"');
    expect(carta?.texto).toContain('Crie sua senha');
    expect(membro.status).toBe('convidado');
  });
});

describe('POST /equipe/convites: idempotência', () => {
  it('mesma chave e mesmo corpo → replay com a mesma resposta, sem segundo evento nem auditoria', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const chave = novaChave('equipe');
    const pedido = { sessao, chave, corpo: corpo(emailNovo()) };

    const primeira = await convidar(app, pedido);
    const segunda = await convidar(app, pedido);

    expect(primeira.status).toBe(201);
    expect(segunda.status).toBe(201);
    expect(segunda.headers['idempotent-replayed']).toBe('true');
    expect(segunda.body).toEqual(primeira.body);
    const { id } = membroDe(primeira);
    expect(await eventosDo(id, EVENTO)).toHaveLength(1);
    expect(await auditoriasDoVinculo(id)).toHaveLength(1);
  });

  it('mesma chave com outro corpo → 409 idempotencia_conflito, sem conta nova', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const chave = novaChave('equipe');
    expect((await convidar(app, { sessao, chave, corpo: corpo(emailNovo()) })).status).toBe(201);
    const outro = emailNovo();

    const conflito = await convidar(app, { sessao, chave, corpo: corpo(outro) });

    expect(conflito.status).toBe(409);
    expect(erroDe(conflito).codigo).toBe('idempotencia_conflito');
    expect(await contaPeloEmail(outro)).toBeNull();
  });
});

describe('POST /equipe/convites: conta que já existe', () => {
  it('mesmo formato de resposta (usuarioId e nome null), o nome da conta não muda, carta conviteComConta', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const existente = await criarUsuario();
    const novo = membroDe(await convidar(app, { sessao, corpo: corpo(emailNovo()) }));

    const resposta = await convidar(app, { sessao, corpo: corpo(existente.email, { nome: 'Nome Trocado' }) });

    expect(resposta.status).toBe(201);
    const membro = membroDe(resposta);
    expect(Object.keys(membro).sort()).toEqual(Object.keys(novo).sort());
    expect(membro).toMatchObject({
      usuarioId: null,
      nome: null,
      email: existente.email,
      status: 'convidado',
    });
    expect((await contaPeloEmail(existente.email))?.nome).toBe('Usuário Teste');
    expect(await eventosDo(membro.id, EVENTO)).toHaveLength(1);

    const carta = await preparador.preparar(existente.id, empresa);
    expect(carta?.para).toBe(existente.email);
    expect(carta?.texto).toContain('Entre com a sua conta');
    expect(carta?.texto).not.toContain('Crie sua senha');
  });

  it('conta inativa → 201 com o vínculo convidado, mas nenhum evento (nada é enviado)', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const inativa = await criarUsuario();
    await desativarUsuario(inativa.id);

    const resposta = await convidar(app, { sessao, corpo: corpo(inativa.email) });

    expect(resposta.status).toBe(201);
    const membro = membroDe(resposta);
    expect(membro).toMatchObject({ usuarioId: null, nome: null, status: 'convidado' });
    expect((await vinculoDoUsuario(empresa, inativa.id))?.status).toBe('convidado');
    expect(await eventosDo(membro.id, EVENTO)).toEqual([]);
    expect(await auditoriasDoVinculo(membro.id, 'equipe.convidar')).toHaveLength(1);
  });

  it('RN-18: reenvio do convidado troca papel e listas, versao +1, novo evento e auditoria equipe.reenviar_convite', async () => {
    const app = novaApp();
    const { empresa, ator, sessao } = await cenario(app);
    const usuario = await criarUsuario();
    const vinculo = await gravarVinculo(empresa, usuario.id, {
      status: 'convidado',
      papel: 'operador',
      extras: ['dre.ver'],
    });

    const resposta = await convidar(app, {
      sessao,
      corpo: corpo(usuario.email, {
        papel: 'leitura',
        permissoesExtra: ['titulos.criar'],
        permissoesNegadas: ['dre.ver'],
      }),
    });

    expect(resposta.status).toBe(201);
    expect(membroDe(resposta)).toMatchObject({
      id: vinculo,
      papel: 'leitura',
      permissoesExtra: ['titulos.criar'],
      permissoesNegadas: ['dre.ver'],
      versao: 2,
      status: 'convidado',
    });
    expect(await linhaDoVinculo(vinculo)).toMatchObject({ papel: 'leitura', versao: 2, status: 'convidado' });
    expect(await eventosDo(vinculo, EVENTO)).toHaveLength(1);
    const [auditoria, ...outras] = await auditoriasDoVinculo(vinculo);
    expect(outras).toEqual([]);
    expect(auditoria).toMatchObject({
      acao: 'equipe.reenviar_convite',
      usuarioId: ator.usuarioId,
      antes: { papel: 'operador', permissoesExtra: ['dre.ver'], permissoesNegadas: [], versao: 1 },
      depois: {
        papel: 'leitura',
        permissoesExtra: ['titulos.criar'],
        permissoesNegadas: ['dre.ver'],
        versao: 2,
      },
    });
  });

  it.each(['ativo', 'suspenso'] as const)('vínculo %s → 409 membro_existente e nada muda', async (status) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const membro = await criarMembro(empresa, { status });

    const resposta = await convidar(app, { sessao, corpo: corpo(membro.email, { papel: 'leitura' }) });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('membro_existente');
    expect(await linhaDoVinculo(membro.vinculoId)).toMatchObject({ status, papel: 'operador', versao: 1 });
    expect(await eventosDo(membro.vinculoId, EVENTO)).toEqual([]);
  });

  it('o próprio ator → 409 membro_existente', async () => {
    const app = novaApp();
    const { ator, sessao } = await cenario(app);
    const resposta = await convidar(app, { sessao, corpo: corpo(ator.email, { papel: 'leitura' }) });
    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('membro_existente');
    expect((await linhaDoVinculo(ator.vinculoId)).papel).toBe('admin_empresa');
  });
});

describe('POST /equipe/convites: corpo', () => {
  it.each([
    ['permissão de grupo', { permissoesExtra: ['grupo.consolidado.ver'] }],
    ['permissão desconhecida', { permissoesExtra: ['tudo.pode'] }],
    ['permissão repetida', { permissoesExtra: ['dre.ver', 'dre.ver'] }],
    ['a mesma permissão nas duas listas', { permissoesExtra: ['dre.ver'], permissoesNegadas: ['dre.ver'] }],
    ['papel inválido', { papel: 'gestor_grupo' }],
    ['campo extra', { organizacaoId: '019b0000-0000-7000-8000-000000000001' }],
    ['status no corpo', { status: 'ativo' }],
    ['e-mail inválido', { email: 'nao-e-email' }],
    ['nome vazio', { nome: '   ' }],
  ])('%s → 400 validacao, sem conta', async (_caso, extra) => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const email = emailNovo();

    const resposta = await convidar(app, { sessao, corpo: corpo(email, extra) });

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect(await contaPeloEmail(email)).toBeNull();
  });
});

describe('POST /equipe/convites: ritmo (D32 (l))', () => {
  it('reenvio imediato → 429 limite_excedido com detalhes.motivo reenvio_do_convite', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const email = emailNovo();
    const { id } = membroDe(await convidar(app, { sessao, corpo: corpo(email) }));

    const resposta = await convidar(app, { sessao, corpo: corpo(email, { papel: 'leitura' }) });

    expect(resposta.status).toBe(429);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'limite_excedido',
      detalhes: { motivo: 'reenvio_do_convite' },
    });
    expect(await linhaDoVinculo(id)).toMatchObject({ papel: 'operador', versao: 1 });
    expect(await eventosDo(id, EVENTO)).toHaveLength(1);
  });

  it('reenvio 11 min depois do último passa', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const usuario = await criarUsuario();
    const vinculo = await gravarVinculo(empresa, usuario.id, { status: 'convidado' });
    await gravarHistoricoDoConvite(empresa, vinculo, [{ acao: 'equipe.convidar', minutosAtras: 11 }]);

    expect((await convidar(app, { sessao, corpo: corpo(usuario.email) })).status).toBe(201);
  });

  it('5 reenvios nas últimas 24 h → 429 reenvio_do_convite, mesmo com o último há mais de 10 min', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const usuario = await criarUsuario();
    const vinculo = await gravarVinculo(empresa, usuario.id, { status: 'convidado' });
    await gravarHistoricoDoConvite(
      empresa,
      vinculo,
      [300, 240, 180, 120, 60].map((minutosAtras) => ({ acao: 'equipe.reenviar_convite', minutosAtras })),
    );

    const resposta = await convidar(app, { sessao, corpo: corpo(usuario.email) });

    expect(resposta.status).toBe(429);
    expect(erroDe(resposta).detalhes).toEqual({ motivo: 'reenvio_do_convite' });
  });

  it('30 convites na última hora → o 31º é 429 convites_da_empresa; 29 ainda deixam passar', async () => {
    const app = novaApp();
    const cheia = await cenario(app);
    await gravarConvitesNaAuditoria(cheia.empresa, 30);
    const quase = await cenario(app);
    await gravarConvitesNaAuditoria(quase.empresa, 29);
    const email = emailNovo();

    const recusado = await convidar(app, { sessao: cheia.sessao, corpo: corpo(email) });
    const aceito = await convidar(app, { sessao: quase.sessao, corpo: corpo(emailNovo()) });

    expect(recusado.status).toBe(429);
    expect(erroDe(recusado)).toMatchObject({
      codigo: 'limite_excedido',
      detalhes: { motivo: 'convites_da_empresa' },
    });
    expect(await contaPeloEmail(email)).toBeNull();
    expect(aceito.status).toBe(201);
  });

  it('o teto é por empresa: convites de outra empresa não contam', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const outra = await criarEmpresa();
    await gravarConvitesNaAuditoria(outra, 30);
    expect((await convidar(app, { sessao, corpo: corpo(emailNovo()) })).status).toBe(201);
  });

  it('dois convites simultâneos para o mesmo e-mail: um 201 e o outro 429 (nunca 500), um vínculo só', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const email = emailNovo();

    const respostas = await Promise.all([
      convidar(app, { sessao, corpo: corpo(email) }),
      convidar(app, { sessao, corpo: corpo(email, { papel: 'leitura' }) }),
    ]);

    expect(respostas.map((resposta) => resposta.status).sort()).toEqual([201, 429]);
    const conta = await contaPeloEmail(email);
    const vinculo = await vinculoDoUsuario(empresa, conta?.id ?? '');
    expect(vinculo?.versao).toBe(1);
  });

  it('duas empresas convidando o mesmo e-mail novo ao mesmo tempo: os dois 201 e uma conta só', async () => {
    const app = novaApp();
    const a = await cenario(app);
    const b = await cenario(app);
    const email = emailNovo();

    const respostas = await Promise.all([
      convidar(app, { sessao: a.sessao, corpo: corpo(email) }),
      convidar(app, { sessao: b.sessao, corpo: corpo(email) }),
    ]);

    expect(respostas.map((resposta) => resposta.status)).toEqual([201, 201]);
    const conta = await contaPeloEmail(email);
    if (conta === null) throw new Error('conta não criada');
    expect((await vinculoDoUsuario(a.empresa, conta.id))?.status).toBe('convidado');
    expect((await vinculoDoUsuario(b.empresa, conta.id))?.status).toBe('convidado');
  });
});

describe('POST /equipe/convites: teto de concessão (D32 (k))', () => {
  const Detalhes = z.object({ papel: z.string().optional(), permissoes: z.array(z.string()).optional() });

  it.each([
    ['papel admin_empresa', { papel: 'admin_empresa' }, { papel: 'admin_empresa' }],
    [
      'extra equipe.gerenciar',
      { permissoesExtra: ['equipe.gerenciar'] },
      { permissoes: ['equipe.gerenciar'] },
    ],
    [
      'extra organizacao.gerenciar',
      { permissoesExtra: ['organizacao.gerenciar'] },
      { permissoes: ['organizacao.gerenciar'] },
    ],
    [
      'extra que ele não tem (auditoria.ver)',
      { permissoesExtra: ['auditoria.ver'] },
      { permissoes: ['auditoria.ver'] },
    ],
  ])(
    'financeiro com a extra equipe.gerenciar: %s → 422 concessao_acima_do_proprio',
    async (_caso, extra, detalhes) => {
      const app = novaApp();
      const { sessao } = await cenario(app, { papel: 'financeiro', extras: ['equipe.gerenciar'] });
      const email = emailNovo();

      const resposta = await convidar(app, { sessao, corpo: corpo(email, extra) });

      expect(resposta.status).toBe(422);
      expect(erroDe(resposta).codigo).toBe('concessao_acima_do_proprio');
      expect(Detalhes.parse(erroDe(resposta).detalhes)).toEqual(detalhes);
      expect(await contaPeloEmail(email)).toBeNull();
    },
  );

  it('financeiro com a extra dá uma extra que ele tem (dre.ver) → 201', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app, { papel: 'financeiro', extras: ['equipe.gerenciar'] });
    const resposta = await convidar(app, {
      sessao,
      corpo: corpo(emailNovo(), { permissoesExtra: ['dre.ver'] }),
    });
    expect(resposta.status).toBe(201);
  });

  it('admin com baixas.estornar negada não a concede → 422', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app, { negadas: ['baixas.estornar'] });
    const resposta = await convidar(app, {
      sessao,
      corpo: corpo(emailNovo(), { permissoesExtra: ['baixas.estornar'] }),
    });
    expect(resposta.status).toBe(422);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'concessao_acima_do_proprio',
      detalhes: { permissoes: ['baixas.estornar'] },
    });
  });

  it('admin efetivo atribui admin_empresa e as extras reservadas → 201', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const resposta = await convidar(app, {
      sessao,
      corpo: corpo(emailNovo(), { papel: 'admin_empresa' }),
    });
    const outra = await convidar(app, {
      sessao,
      corpo: corpo(emailNovo(), {
        papel: 'leitura',
        permissoesExtra: ['equipe.gerenciar', 'organizacao.gerenciar'],
      }),
    });
    expect(resposta.status).toBe(201);
    expect(outra.status).toBe(201);
  });

  it('a regra vale no reenvio: financeiro não promove o convidado a admin_empresa', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'financeiro', extras: ['equipe.gerenciar'] });
    const usuario = await criarUsuario();
    const vinculo = await gravarVinculo(empresa, usuario.id, { status: 'convidado' });

    const resposta = await convidar(app, { sessao, corpo: corpo(usuario.email, { papel: 'admin_empresa' }) });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('concessao_acima_do_proprio');
    expect(await linhaDoVinculo(vinculo)).toMatchObject({ papel: 'operador', versao: 1 });
  });

  it('reenvio pelo não-admin mantém uma extra reservada que o convidado já tinha', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'financeiro', extras: ['equipe.gerenciar'] });
    const usuario = await criarUsuario();
    const vinculo = await gravarVinculo(empresa, usuario.id, {
      status: 'convidado',
      extras: ['organizacao.gerenciar'],
    });

    const resposta = await convidar(app, {
      sessao,
      corpo: corpo(usuario.email, { papel: 'leitura', permissoesExtra: ['organizacao.gerenciar'] }),
    });

    expect(resposta.status).toBe(201);
    expect(await linhaDoVinculo(vinculo)).toMatchObject({
      papel: 'leitura',
      permissoesExtra: ['organizacao.gerenciar'],
    });
  });
});
