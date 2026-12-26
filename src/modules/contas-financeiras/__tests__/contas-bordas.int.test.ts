// S3.6 · /contas: bordas (unicidade contra inativa e sem diferenciar maiúsculas, corridas, PATCH
// sem mudança, máquina ativa/inativa, desativar com centavo de saldo, data de corte na virada do
// dia no fuso da empresa, cenários 16, 17 e 19 do parecer, idempotência, acesso e RLS).
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { PoliticaDaConta } from '../../../domain/contas-financeiras/politica-da-conta.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { banco, encerrarTudo, entrar, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenario, criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { ContaMapper } from '../mappers/conta.mapper.js';
import { UsoDasContasRepository } from '../../movimentacoes/repositories/uso-das-contas.repository.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { ContasRepository } from '../repositories/contas.repository.js';
import { AvisosDaContaService } from '../services/avisos-da-conta.service.js';
import { ContasService } from '../services/contas.service.js';
import {
  acoesAuditadasDaEmpresa,
  agir,
  alterar,
  auditoriasDa,
  BANCO,
  CAIXA,
  contaDe,
  contasDaEmpresa,
  criada,
  criar,
  escrita,
  eventosDaEmpresa,
  linhaDa,
  ListaResposta,
  listar,
  moverSaldoAtual,
  obter,
  ROTA,
  TRIO,
} from './cenario-de-contas.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const ORIGEM = { ip: null, userAgent: null, requestId: null } as const;

/** Service da composição real com o relógio fixo (a composição usa `new Date()`). */
function serviceNoInstante(instante: string): ContasService {
  return new ContasService({
    banco,
    contas: new ContasRepository(),
    fuso: new FusoDaEmpresaRepository(),
    verificadorDeUso: new UsoDasContasRepository(),
    politica: new PoliticaDaConta(),
    mapper: new ContaMapper(),
    auditor: new Auditor(),
    avisos: new AvisosDaContaService(new OutboxPublisher()),
    agora: () => new Date(instante),
  });
}

function atorAdmin(usuarioId: string, organizacaoId: string): Ator {
  const vinculo = { usuarioId, organizacaoId, papel: 'admin_empresa' } as const;
  return Ator.doVinculo(vinculo, ModulosAtivos.semAssinatura());
}

async function mudarFusoDaEmpresa(organizacaoId: string, fuso: string): Promise<void> {
  await banco.comSistema(
    async (tx) => tx.$executeRaw`UPDATE organizacoes SET fuso = ${fuso} WHERE id = ${organizacaoId}::uuid`,
  );
}

describe('unicidade do nome e do trio (entre ativas e inativas)', () => {
  it('nome de conta inativa, em maiúsculas → 409 conta_nome_existente, sem gravar', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const inativa = await criada(app, sessao, CAIXA);
    await agir(app, sessao, { id: inativa.id, acao: 'desativar', versao: 1 });

    const repetida = await criar(app, sessao, { ...CAIXA, nome: 'CAIXA DA LOJA' });

    expect(repetida.status).toBe(409);
    expect(erroDe(repetida).codigo).toBe('conta_nome_existente');
    expect(await contasDaEmpresa(empresa)).toBe(1);
  });

  it('PATCH para o nome de outra conta (com outra caixa) → 409 e nada muda', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    await criada(app, sessao, CAIXA);
    const { id } = await criada(app, sessao, { ...CAIXA, nome: 'Cofre' });

    const resposta = await alterar(app, sessao, id).send({ versao: 1, nome: 'caixa da LOJA' });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('conta_nome_existente');
    expect((await linhaDa(id)).versao).toBe(1);
    expect(await auditoriasDa(id)).toHaveLength(1);
  });

  it('trio de conta inativa no mesmo tipo → 409 conta_bancaria_existente', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const itau = await criada(app, sessao, { ...BANCO, saldoInicial: '0.00' });
    await agir(app, sessao, { id: itau.id, acao: 'desativar', versao: 1 });

    const repetida = await criar(app, sessao, { ...BANCO, nome: 'Itaú nova' });

    expect(repetida.status).toBe(409);
    expect(erroDe(repetida).codigo).toBe('conta_bancaria_existente');
  });

  it('mesmo nome e mesmo trio em outra empresa → 201', async () => {
    const app = novaApp();
    const a = await cenario(app);
    const b = await cenario(app, { nomeDaEmpresa: 'Outra' });
    await criada(app, a.sessao, BANCO);

    const naOutra = await criar(app, b.sessao, BANCO);

    expect(naOutra.status).toBe(201);
  });

  it('dois POST simultâneos com o mesmo nome → um 201 e um 409 conta_nome_existente', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);

    const respostas = await Promise.all([criar(app, sessao, CAIXA), criar(app, sessao, CAIXA)]);

    expect(respostas.map((r) => r.status).sort()).toEqual([201, 409]);
    const recusada = respostas.find((r) => r.status === 409);
    expect(recusada === undefined ? null : erroDe(recusada).codigo).toBe('conta_nome_existente');
    expect(await contasDaEmpresa(empresa)).toBe(1);
  });
});

describe('PATCH: sem mudança e trava otimista', () => {
  it('mesmos valores (saldo "100" = "100.00", mesmo trio) → 200 mesma versao, sem auditoria', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, { ...BANCO, saldoInicial: '100.00' });

    const resposta = await alterar(app, sessao, conta.id).send({
      versao: 1,
      nome: 'Itaú',
      tipo: 'banco',
      ...TRIO,
      saldoInicial: '100',
      dataSaldoInicial: '2026-12-01',
    });

    expect(resposta.status).toBe(200);
    expect(contaDe(resposta)).toEqual(conta);
    expect(await linhaDa(conta.id)).toMatchObject({
      versao: 1,
      saldo_inicial: '100.00',
      saldo_atual: '100.00',
    });
    expect((await auditoriasDa(conta.id)).map((linha) => linha.acao)).toEqual(['conta.criar']);
  });

  it('cenário 18: dois PATCH simultâneos com a mesma versao → um 200 e um 409 estado_alterado', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, { ...CAIXA, saldoInicial: '100.00' });

    const respostas = await Promise.all([
      alterar(app, sessao, conta.id).send({ versao: 1, saldoInicial: '200.00' }),
      alterar(app, sessao, conta.id).send({ versao: 1, saldoInicial: '300.00' }),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    const recusada = respostas.find((r) => r.status === 409);
    expect(recusada === undefined ? null : erroDe(recusada).codigo).toBe('estado_alterado');
    const linha = await linhaDa(conta.id);
    expect(linha.versao).toBe(2);
    expect(linha.saldo_atual).toBe(linha.saldo_inicial);
    expect(await auditoriasDa(conta.id)).toHaveLength(2);
  });

  it('versao velha → 409 estado_alterado com a versao atual, sem gravar', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, CAIXA);
    await alterar(app, sessao, conta.id).send({ versao: 1, nome: 'Segundo' });

    const velha = await alterar(app, sessao, conta.id).send({ versao: 1, saldoInicial: '10.00' });

    expect(velha.status).toBe(409);
    expect(erroDe(velha)).toMatchObject({ codigo: 'estado_alterado', detalhes: { versao: 2 } });
    expect(await linhaDa(conta.id)).toMatchObject({ versao: 2, saldo_inicial: '0.00' });
  });

  it('conta inativa pode ser editada e continua inativa', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, CAIXA);
    await agir(app, sessao, { id: conta.id, acao: 'desativar', versao: 1 });

    const resposta = await alterar(app, sessao, conta.id).send({ versao: 2, nome: 'Caixa antigo' });

    expect(contaDe(resposta)).toMatchObject({ nome: 'Caixa antigo', ativo: false, versao: 3 });
  });
});

describe('desativar e ativar (D48 e)', () => {
  it.each([
    ['0.01', '0.01'],
    ['-0.01', '-0.01'],
  ])(
    'cenário 15: saldo %s → 422 conta_com_saldo com detalhes.saldoAtual, sem gravar',
    async (saldo, esperado) => {
      const app = novaApp();
      const { sessao } = await cenario(app);
      const conta = await criada(app, sessao, { ...CAIXA, saldoInicial: saldo });
      expect(conta.acoesPermitidas).toEqual(['alterar']);

      const resposta = await agir(app, sessao, { id: conta.id, acao: 'desativar', versao: 1 });

      expect(resposta.status).toBe(422);
      expect(erroDe(resposta)).toMatchObject({
        codigo: 'conta_com_saldo',
        detalhes: { saldoAtual: esperado },
      });
      expect(await linhaDa(conta.id)).toMatchObject({ ativo: true, versao: 1 });
      expect(await auditoriasDa(conta.id)).toHaveLength(1);
    },
  );

  it('o que vale é o saldoAtual: inicial 0.00 com 0.01 movido pelo livro → 422 com "0.01"', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, CAIXA);
    await moverSaldoAtual(conta.id, '0.01');

    const resposta = await agir(app, sessao, { id: conta.id, acao: 'desativar', versao: 1 });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).detalhes).toEqual({ saldoAtual: '0.01' });
  });

  it('cenário 16: 100.00 → PATCH saldo "0.00" → desativar 200 com saldoAtual "0.00" auditado', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, { ...CAIXA, saldoInicial: '100.00' });

    const zerada = await alterar(app, sessao, conta.id).send({ versao: 1, saldoInicial: '0.00' });
    const desativada = await agir(app, sessao, { id: conta.id, acao: 'desativar', versao: 2 });

    expect(contaDe(zerada)).toMatchObject({
      saldoInicial: '0.00',
      saldoAtual: '0.00',
      acoesPermitidas: ['alterar', 'desativar'],
    });
    expect(desativada.status).toBe(200);
    expect(await linhaDa(conta.id)).toMatchObject({ ativo: false, versao: 3, saldo_atual: '0.00' });
  });

  it('desativar conta inativa → 409 transicao_invalida (de inativa), sem versao nova nem auditoria', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, CAIXA);
    await agir(app, sessao, { id: conta.id, acao: 'desativar', versao: 1 });

    const resposta = await agir(app, sessao, { id: conta.id, acao: 'desativar', versao: 2 });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'transicao_invalida',
      detalhes: { maquina: 'conta', acao: 'desativar', de: 'inativa' },
    });
    expect((await linhaDa(conta.id)).versao).toBe(2);
    expect(await auditoriasDa(conta.id)).toHaveLength(2);
  });

  it('ativar conta ativa → 409 transicao_invalida (de ativa)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, CAIXA);

    const resposta = await agir(app, sessao, { id: conta.id, acao: 'ativar', versao: 1 });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'transicao_invalida',
      detalhes: { maquina: 'conta', acao: 'ativar', de: 'ativa' },
    });
    expect(await auditoriasDa(conta.id)).toHaveLength(1);
  });

  it('ativar inativa com saldo é livre (L3)', async () => {
    const app = novaApp();
    const { sessao, empresa } = await cenario(app);
    const id = await inserirConta({ organizacaoId: empresa, ativo: false, saldoInicial: '-50.00' });

    const resposta = await agir(app, sessao, { id, acao: 'ativar', versao: 1 });

    expect(contaDe(resposta)).toMatchObject({
      ativo: true,
      saldoAtual: '-50.00',
      acoesPermitidas: ['alterar'],
    });
  });

  it('dois desativar simultâneos com a mesma versao → um 200 e um 409', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, CAIXA);

    const respostas = await Promise.all([
      agir(app, sessao, { id: conta.id, acao: 'desativar', versao: 1 }),
      agir(app, sessao, { id: conta.id, acao: 'desativar', versao: 1 }),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await linhaDa(conta.id)).toMatchObject({ ativo: false, versao: 2 });
    expect(await auditoriasDa(conta.id)).toHaveLength(2);
  });
});

describe('cenários 17 e 19 do parecer', () => {
  it('cenário 17: tipo caixa → banco com o trio (200) e banco → caixa com o trio null (200)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, { ...CAIXA, saldoInicial: '15.00' });

    const paraBanco = await alterar(app, sessao, conta.id).send({ versao: 1, tipo: 'banco', ...TRIO });
    const paraCaixa = await alterar(app, sessao, conta.id).send({
      versao: 2,
      tipo: 'caixa',
      bancoCodigo: null,
      agencia: null,
      conta: null,
    });

    expect(contaDe(paraBanco)).toMatchObject({ tipo: 'banco', ...TRIO, saldoAtual: '15.00', versao: 2 });
    expect(contaDe(paraCaixa)).toMatchObject({
      tipo: 'caixa',
      bancoCodigo: null,
      agencia: null,
      conta: null,
      saldoAtual: '15.00',
      versao: 3,
    });
  });

  it('trio ausente no PATCH mantém os dados bancários (nome e saldo mudam, trio fica)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, BANCO);

    const nome = await alterar(app, sessao, conta.id).send({ versao: 1, nome: 'Itaú PJ' });
    const saldo = await alterar(app, sessao, conta.id).send({ versao: 2, saldoInicial: '14000.00' });

    expect(contaDe(nome)).toMatchObject({ tipo: 'banco', ...TRIO, versao: 2 });
    expect(contaDe(saldo)).toMatchObject({ tipo: 'banco', ...TRIO, saldoAtual: '14000.00', versao: 3 });
    expect(contaDe(await obter(app, sessao, conta.id))).toMatchObject({ ...TRIO });
  });

  it('trio novo com o mesmo tipo → 200; aplicacao com trio → trio null limpa (tipo opcional)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, { ...BANCO, tipo: 'aplicacao', nome: 'CDB' });
    const outroTrio = { bancoCodigo: '001', agencia: '4321', conta: '11111-1' };

    const trocado = await alterar(app, sessao, conta.id).send({ versao: 1, tipo: 'aplicacao', ...outroTrio });
    const limpo = await alterar(app, sessao, conta.id).send({
      versao: 2,
      tipo: 'aplicacao',
      bancoCodigo: null,
      agencia: null,
      conta: null,
    });

    expect(contaDe(trocado)).toMatchObject({ tipo: 'aplicacao', ...outroTrio, versao: 2 });
    expect(contaDe(limpo)).toMatchObject({ bancoCodigo: null, agencia: null, conta: null, versao: 3 });
    const [, troca] = await auditoriasDa(conta.id);
    expect(troca?.depois).toEqual({
      tipo: 'aplicacao',
      bancoCodigo: '001',
      agencia: '[redigido]',
      conta: '[redigido]',
      versao: 2,
    });
  });

  it('RN-01 · cenário 19: criar conta com saldo só gera a auditoria e o evento do aviso (D88)', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const eventosAntes = await eventosDaEmpresa(empresa);
    const auditoriaAntes = await acoesAuditadasDaEmpresa(empresa);

    await criada(app, sessao, { ...BANCO, saldoInicial: '15000.00' });

    expect(await acoesAuditadasDaEmpresa(empresa)).toEqual([...auditoriaAntes, 'conta.criar']);
    expect(await eventosDaEmpresa(empresa)).toBe(eventosAntes + 1);
  });
});

describe('D48 b · data de corte no fuso da empresa (relógio fixo no service)', () => {
  it('23:59:59 em São Paulo (02:59:59Z do dia seguinte): hoje é 2026-12-16; 2026-12-17 → 422', async () => {
    const app = novaApp();
    const { ator, empresa } = await cenario(app);
    const service = serviceNoInstante('2026-12-17T02:59:59Z');
    const pedido = { ator: atorAdmin(ator.usuarioId, empresa), origem: ORIGEM };
    const entrada = { ...CAIXA, tipo: 'caixa', bancoCodigo: null, agencia: null, conta: null } as const;

    const amanha = service.criar({
      ...pedido,
      entrada: { ...entrada, saldoInicial: Dinheiro.deCentavos(0n), dataSaldoInicial: '2026-12-17' },
    });
    await expect(amanha).rejects.toMatchObject({
      codigo: 'data_saldo_inicial_futura',
      detalhes: { hoje: '2026-12-16' },
    });
    const hoje = await service.criar({
      ...pedido,
      entrada: { ...entrada, saldoInicial: Dinheiro.deCentavos(0n), dataSaldoInicial: '2026-12-16' },
    });
    expect(hoje.dataSaldoInicial).toBe('2026-12-16');
  });

  it('00:00:00 em São Paulo (03:00:00Z): 2026-12-17 já é hoje → aceita; PATCH para 2026-12-18 → 422', async () => {
    const app = novaApp();
    const { ator, empresa } = await cenario(app);
    const service = serviceNoInstante('2026-12-17T03:00:00Z');
    const atorDaEmpresa = atorAdmin(ator.usuarioId, empresa);

    const criadaHoje = await service.criar({
      ator: atorDaEmpresa,
      origem: ORIGEM,
      entrada: {
        ...CAIXA,
        tipo: 'caixa',
        bancoCodigo: null,
        agencia: null,
        conta: null,
        saldoInicial: Dinheiro.deCentavos(0n),
        dataSaldoInicial: '2026-12-17',
      },
    });
    const futura = service.alterar({
      ator: atorDaEmpresa,
      origem: ORIGEM,
      id: criadaHoje.id,
      entrada: { versao: 1, dataSaldoInicial: '2026-12-18' },
    });

    expect(criadaHoje.dataSaldoInicial).toBe('2026-12-17');
    await expect(futura).rejects.toMatchObject({
      codigo: 'data_saldo_inicial_futura',
      detalhes: { hoje: '2026-12-17' },
    });
    expect((await linhaDa(criadaHoje.id)).versao).toBe(1);
  });

  it('o fuso é o da empresa: Asia/Tokyo às 15:00Z já é 2026-12-17 → aceita a data que em SP seria futura', async () => {
    const app = novaApp();
    const { ator, empresa } = await cenario(app);
    await mudarFusoDaEmpresa(empresa, 'Asia/Tokyo');
    const service = serviceNoInstante('2026-12-16T15:00:00Z');

    const conta = await service.criar({
      ator: atorAdmin(ator.usuarioId, empresa),
      origem: ORIGEM,
      entrada: {
        ...CAIXA,
        tipo: 'caixa',
        bancoCodigo: null,
        agencia: null,
        conta: null,
        saldoInicial: Dinheiro.deCentavos(0n),
        dataSaldoInicial: '2026-12-17',
      },
    });

    expect(conta.dataSaldoInicial).toBe('2026-12-17');
  });

  it('pela rota: data bem no futuro → 422 data_saldo_inicial_futura, sem gravar', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);

    const resposta = await criar(app, sessao, { ...CAIXA, dataSaldoInicial: '2099-01-01' });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('data_saldo_inicial_futura');
    expect(await contasDaEmpresa(empresa)).toBe(0);
  });
});

describe('idempotência das escritas', () => {
  it('mesma Idempotency-Key e mesmo corpo → mesma resposta, uma conta só, uma auditoria', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const chave = novaChave('contas');
    const enviar = async (): Promise<request.Response> =>
      escrita(request(app).post(ROTA), sessao, chave).send(BANCO);

    const primeira = await enviar();
    const replay = await enviar();

    expect([primeira.status, replay.status]).toEqual([201, 201]);
    expect(replay.body).toEqual(primeira.body);
    expect(await contasDaEmpresa(empresa)).toBe(1);
    expect(await auditoriasDa(contaDe(primeira).id)).toHaveLength(1);
  });

  it('mesma chave com outro corpo → 409 idempotencia_conflito, sem segunda conta', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const chave = novaChave('contas');
    await escrita(request(app).post(ROTA), sessao, chave).send(CAIXA);

    const conflito = await escrita(request(app).post(ROTA), sessao, chave).send({ ...CAIXA, nome: 'Outro' });

    expect(conflito.status).toBe(409);
    expect(erroDe(conflito).codigo).toBe('idempotencia_conflito');
    expect(await contasDaEmpresa(empresa)).toBe(1);
  });

  it('replay do PATCH de saldo não aplica o delta duas vezes', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, { ...CAIXA, saldoInicial: '100.00' });
    const chave = novaChave('contas');
    const enviar = async (): Promise<request.Response> =>
      escrita(request(app).patch(`${ROTA}/${conta.id}`), sessao, chave).send({
        versao: 1,
        saldoInicial: '40.00',
      });

    const primeira = await enviar();
    const replay = await enviar();

    expect([primeira.status, replay.status]).toEqual([200, 200]);
    expect(replay.body).toEqual(primeira.body);
    expect(await linhaDa(conta.id)).toMatchObject({
      versao: 2,
      saldo_inicial: '40.00',
      saldo_atual: '40.00',
    });
  });
});

describe('acesso', () => {
  it('operador (sem cadastros.gerenciar) → 403 sem_permissao em criar, alterar, desativar e ativar, sem efeito', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const conta = await criada(app, sessao, CAIXA);
    const operador = await entrar(app, (await criarMembro(empresa, { papel: 'operador' })).email);

    const respostas = [
      await criar(app, operador, { ...CAIXA, nome: 'Outro' }),
      await alterar(app, operador, conta.id).send({ versao: 1, saldoInicial: '999.00' }),
      await agir(app, operador, { id: conta.id, acao: 'desativar', versao: 1 }),
      await agir(app, operador, { id: conta.id, acao: 'ativar', versao: 1 }),
    ];

    for (const resposta of respostas) {
      expect(resposta.status).toBe(403);
      expect(erroDe(resposta)).toMatchObject({
        codigo: 'sem_permissao',
        detalhes: { permissao: 'cadastros.gerenciar' },
      });
    }
    expect(await contasDaEmpresa(empresa)).toBe(1);
    expect(await linhaDa(conta.id)).toMatchObject({ ativo: true, versao: 1, saldo_inicial: '0.00' });
  });

  it('quem só vê: lista e obtém com saldos, acoesPermitidas vazias', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    await criada(app, sessao, CAIXA);
    await criada(app, sessao, { ...BANCO, saldoInicial: '-1500.00' });
    const operador = await entrar(app, (await criarMembro(empresa, { papel: 'operador' })).email);

    const lista = ListaResposta.parse((await listar(app, operador)).body).dados;

    expect(lista).toHaveLength(2);
    for (const conta of lista) expect(conta.acoesPermitidas).toEqual([]);
    expect(lista.map((conta) => conta.saldoAtual)).toEqual(['0.00', '-1500.00']);
  });

  it('sem cadastros.ver (negada) → 403 na listagem e no :id', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const conta = await criada(app, sessao, CAIXA);
    const membro = await criarMembro(empresa, { papel: 'leitura', negadas: ['cadastros.ver'] });
    const semVer = await entrar(app, membro.email);

    for (const resposta of [await listar(app, semVer), await obter(app, semVer, conta.id)]) {
      expect(resposta.status).toBe(403);
      expect(erroDe(resposta)).toMatchObject({
        codigo: 'sem_permissao',
        detalhes: { permissao: 'cadastros.ver' },
      });
    }
  });

  it('sem sessão → 401', async () => {
    const app = novaApp();
    expect((await request(app).get(ROTA)).status).toBe(401);
  });

  it('RLS: a listagem de B não mostra contas de A; escritas de B na conta de A → 404 sem efeito', async () => {
    const app = novaApp();
    const a = await cenario(app);
    const b = await cenario(app, { nomeDaEmpresa: 'Outra' });
    const deA = await criada(app, a.sessao, { ...BANCO, saldoInicial: '0.00' });
    const deB = await criada(app, b.sessao, { ...CAIXA, nome: 'Caixa de B' });

    const listaDeB = ListaResposta.parse((await listar(app, b.sessao)).body).dados;
    const respostas = [
      await alterar(app, b.sessao, deA.id).send({ versao: 1, saldoInicial: '1.00' }),
      await agir(app, b.sessao, { id: deA.id, acao: 'desativar', versao: 1 }),
      await agir(app, b.sessao, { id: deA.id, acao: 'ativar', versao: 1 }),
    ];

    expect(listaDeB.map((conta) => conta.id)).toEqual([deB.id]);
    for (const resposta of respostas) {
      expect(resposta.status).toBe(404);
      expect(erroDe(resposta).codigo).toBe('nao_encontrado');
    }
    expect(await linhaDa(deA.id)).toMatchObject({ ativo: true, versao: 1, saldo_inicial: '0.00' });
  });
});

describe('GET /contas: filtros e ordenação', () => {
  it('ordena por nome; ?ativo e ?tipo filtram (e combinam)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const zeta = await criada(app, sessao, { ...CAIXA, nome: 'Zeta caixa' });
    const alfa = await criada(app, sessao, { ...BANCO, nome: 'alfa banco', saldoInicial: '0.00' });
    const meio = await criada(app, sessao, { ...CAIXA, tipo: 'gateway', nome: 'Meio gateway' });
    await agir(app, sessao, { id: alfa.id, acao: 'desativar', versao: 1 });
    const ids = async (query: object): Promise<string[]> =>
      ListaResposta.parse((await listar(app, sessao, query)).body).dados.map((conta) => conta.id);

    expect(await ids({})).toEqual([alfa.id, meio.id, zeta.id]);
    expect(await ids({ ativo: 'true' })).toEqual([meio.id, zeta.id]);
    expect(await ids({ ativo: 'false' })).toEqual([alfa.id]);
    expect(await ids({ tipo: 'banco' })).toEqual([alfa.id]);
    expect(await ids({ tipo: 'banco', ativo: 'true' })).toEqual([]);
    expect(await ids({ tipo: 'aplicacao' })).toEqual([]);
  });
});
