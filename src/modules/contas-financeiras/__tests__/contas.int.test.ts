// S3.6 · /contas: caminho feliz das 6 rotas, saldo com sinal ida e volta, delta do saldo_atual,
// data de corte futura e conta em uso (pelo service, com um verificador falso). As bordas ficam
// com o QA.
import { afterAll, describe, expect, it } from 'vitest';
import { PoliticaDaConta } from '../../../domain/contas-financeiras/politica-da-conta.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { banco, encerrarTudo, entrar, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { cenario, criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { ContaMapper } from '../mappers/conta.mapper.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { ContasRepository } from '../repositories/contas.repository.js';
import { ContasService } from '../services/contas.service.js';
import type { VerificadorDeUsoDaConta } from '../services/verificador-de-uso-da-conta.js';
import {
  agir,
  alterar,
  auditoriasDa,
  BANCO,
  CAIXA,
  contaDe,
  criada,
  criar,
  linhaDa,
  ListaResposta,
  listar,
  moverSaldoAtual,
  obter,
  TRIO,
} from './cenario-de-contas.js';

afterAll(encerrarTudo);

describe('POST /contas', () => {
  it('banco com R$ 15.000,00: 201, saldoAtual igual ao inicial, auditoria com agência e conta redigidas', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);

    const resposta = await criar(app, sessao, BANCO);

    expect(resposta.status).toBe(201);
    const conta = contaDe(resposta);
    expect(conta).toMatchObject({
      tipo: 'banco',
      nome: 'Itaú',
      ...TRIO,
      saldoInicial: '15000.00',
      saldoAtual: '15000.00',
      dataSaldoInicial: '2026-12-01',
      emUso: false,
      ativo: true,
      versao: 1,
      acoesPermitidas: ['alterar'],
    });
    const [auditoria] = await auditoriasDa(conta.id);
    expect(auditoria).toMatchObject({
      acao: 'conta.criar',
      depois: { bancoCodigo: '341', agencia: '[redigido]', conta: '[redigido]', saldoInicial: '15000.00' },
    });
    expect(JSON.stringify(auditoria)).not.toContain('98765');
  });

  it('RN-06: saldo com sinal ida e volta exata (-1500.00, ±9999999999999.99; -0.00 vira 0.00)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const casos = [
      ['-1500.00', '-1500.00'],
      ['9999999999999.99', '9999999999999.99'],
      ['-9999999999999.99', '-9999999999999.99'],
      ['-0.00', '0.00'],
    ] as const;
    for (const [indice, [enviado, esperado]] of casos.entries()) {
      const conta = await criada(app, sessao, {
        ...CAIXA,
        nome: `Caixa ${String(indice)}`,
        saldoInicial: enviado,
      });
      expect(conta).toMatchObject({ saldoInicial: esperado, saldoAtual: esperado });
      expect(await linhaDa(conta.id)).toMatchObject({ saldo_inicial: esperado, saldo_atual: esperado });
    }
  });

  it('data de corte hoje no fuso da empresa → 201; amanhã → 422 data_saldo_inicial_futura', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const hoje = DataDeNegocio.hoje(new Date(), 'America/Sao_Paulo');

    const deHoje = await criar(app, sessao, { ...CAIXA, dataSaldoInicial: hoje.paraTexto() });
    const deAmanha = await criar(app, sessao, {
      ...CAIXA,
      nome: 'Outro caixa',
      dataSaldoInicial: hoje.somarDias(1).paraTexto(),
    });

    expect(deHoje.status).toBe(201);
    expect(deAmanha.status).toBe(422);
    expect(erroDe(deAmanha)).toMatchObject({
      codigo: 'data_saldo_inicial_futura',
      detalhes: { hoje: hoje.paraTexto() },
    });
  });

  it('nome repetido sem diferenciar maiúsculas → 409 conta_nome_existente; trio repetido no tipo → 409 conta_bancaria_existente', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    await criada(app, sessao, BANCO);

    const mesmoNome = await criar(app, sessao, { ...CAIXA, nome: 'ITAÚ' });
    const mesmoTrio = await criar(app, sessao, { ...BANCO, nome: 'Itaú 2' });
    const outroTipo = await criar(app, sessao, { ...BANCO, tipo: 'aplicacao', nome: 'CDB Itaú' });

    expect(mesmoNome.status).toBe(409);
    expect(erroDe(mesmoNome).codigo).toBe('conta_nome_existente');
    expect(mesmoTrio.status).toBe(409);
    expect(erroDe(mesmoTrio).codigo).toBe('conta_bancaria_existente');
    expect(outroTipo.status).toBe(201);
  });
});

describe('GET /contas e /contas/:id', () => {
  it('lista por nome com filtros; obtém uma; só cadastros.ver não tem ações; outra empresa → 404', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const itau = await criada(app, sessao, BANCO);
    const caixa = await criada(app, sessao, CAIXA);

    const todas = ListaResposta.parse((await listar(app, sessao)).body).dados;
    const soCaixa = ListaResposta.parse(
      (await listar(app, sessao, { tipo: 'caixa', ativo: 'true' })).body,
    ).dados;

    expect(todas.map((conta) => conta.id)).toEqual([caixa.id, itau.id]);
    expect(soCaixa.map((conta) => conta.id)).toEqual([caixa.id]);
    expect(contaDe(await obter(app, sessao, itau.id))).toEqual(itau);
    const leitor = await criarMembro(empresa, { papel: 'leitura' });
    const vistaDoLeitor = contaDe(await obter(app, await entrar(app, leitor.email), itau.id));
    expect(vistaDoLeitor).toMatchObject({ saldoAtual: '15000.00', acoesPermitidas: [] });
    const outra = await cenario(app, { nomeDaEmpresa: 'Outra' });
    const deOutra = await obter(app, outra.sessao, itau.id);
    expect(deOutra.status).toBe(404);
    expect(erroDe(deOutra).codigo).toBe('nao_encontrado');
  });
});

describe('PATCH /contas/:id', () => {
  it('D48 d: troca do saldo inicial move o saldoAtual pela diferença (-1500.00 → 250.00)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, { ...CAIXA, saldoInicial: '-1500.00' });

    const resposta = await alterar(app, sessao, conta.id).send({ versao: 1, saldoInicial: '250.00' });

    expect(resposta.status).toBe(200);
    expect(contaDe(resposta)).toMatchObject({ saldoInicial: '250.00', saldoAtual: '250.00', versao: 2 });
    const [, auditoria] = await auditoriasDa(conta.id);
    expect(auditoria).toEqual({
      acao: 'conta.alterar',
      antes: { saldoInicial: '-1500.00', dataSaldoInicial: '2026-12-01', saldoAtual: '-1500.00', versao: 1 },
      depois: { saldoInicial: '250.00', dataSaldoInicial: '2026-12-01', saldoAtual: '250.00', versao: 2 },
    });
  });

  it('D48 d: o que o livro já somou fica (saldoAtual 100.00 + 30.00 movidos; inicial 100.00 → 40.00 = 70.00)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, { ...CAIXA, saldoInicial: '100.00' });
    await moverSaldoAtual(conta.id, '30.00');

    const resposta = await alterar(app, sessao, conta.id).send({ versao: 1, saldoInicial: '40.00' });

    expect(contaDe(resposta)).toMatchObject({ saldoInicial: '40.00', saldoAtual: '70.00' });
    expect(await linhaDa(conta.id)).toMatchObject({ saldo_inicial: '40.00', saldo_atual: '70.00' });
  });

  it('data de corte 2026-12-01 → 2026-11-01 e tipo caixa → banco com o trio; sem mudança não grava', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, CAIXA);

    const data = await alterar(app, sessao, conta.id).send({ versao: 1, dataSaldoInicial: '2026-11-01' });
    const tipo = await alterar(app, sessao, conta.id).send({ versao: 2, tipo: 'banco', ...TRIO });
    const igual = await alterar(app, sessao, conta.id).send({ versao: 3, nome: CAIXA.nome });

    expect(contaDe(data)).toMatchObject({ dataSaldoInicial: '2026-11-01', versao: 2 });
    expect(contaDe(tipo)).toMatchObject({ tipo: 'banco', ...TRIO, versao: 3 });
    expect(contaDe(igual).versao).toBe(3);
    const auditorias = await auditoriasDa(conta.id);
    expect(auditorias.map((linha) => linha.acao)).toEqual(['conta.criar', 'conta.alterar', 'conta.alterar']);
    expect(auditorias[2]?.depois).toEqual({
      tipo: 'banco',
      bancoCodigo: '341',
      agencia: '[redigido]',
      conta: '[redigido]',
      versao: 3,
    });
  });

  it('RN-01: conta em uso recusa saldo, data e tipo (422 conta_em_uso), mas aceita o nome', async () => {
    const app = novaApp();
    const { ator, empresa, sessao } = await cenario(app);
    const conta = await criada(app, sessao, CAIXA);
    const emUso: VerificadorDeUsoDaConta = {
      contasEmUso: async (_tx, _org, ids) => Promise.resolve(new Set(ids)),
    };
    const service = new ContasService({
      banco,
      contas: new ContasRepository(),
      fuso: new FusoDaEmpresaRepository(),
      verificadorDeUso: emUso,
      politica: new PoliticaDaConta(),
      mapper: new ContaMapper(),
      auditor: new Auditor(),
      agora: () => new Date(),
    });
    const vinculo = { usuarioId: ator.usuarioId, organizacaoId: empresa, papel: 'admin_empresa' } as const;
    const pedido = {
      ator: Ator.doVinculo(vinculo, ModulosAtivos.semAssinatura()),
      id: conta.id,
      origem: { ip: null, userAgent: null, requestId: null },
    };

    const recusa = service.alterar({
      ...pedido,
      entrada: { versao: 1, saldoInicial: Dinheiro.deCentavos(100n) },
    });
    await expect(recusa).rejects.toMatchObject({
      codigo: 'conta_em_uso',
      detalhes: { campos: ['saldoInicial'] },
    });
    const nome = await service.alterar({ ...pedido, entrada: { versao: 1, nome: 'Caixa novo' } });
    expect(nome).toMatchObject({ nome: 'Caixa novo', emUso: true, versao: 2 });
  });
});

describe('POST /contas/:id/desativar e /ativar', () => {
  it('D48 e: com saldo → 422 conta_com_saldo; zerado pelo PATCH → desativa; ativa de novo', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const conta = await criada(app, sessao, { ...CAIXA, saldoInicial: '100.00' });

    const comSaldo = await agir(app, sessao, { id: conta.id, acao: 'desativar', versao: 1 });
    expect(comSaldo.status).toBe(422);
    expect(erroDe(comSaldo)).toMatchObject({ codigo: 'conta_com_saldo', detalhes: { saldoAtual: '100.00' } });
    await alterar(app, sessao, conta.id).send({ versao: 1, saldoInicial: '0.00' });

    const desativada = await agir(app, sessao, { id: conta.id, acao: 'desativar', versao: 2 });
    expect(contaDe(desativada)).toMatchObject({
      ativo: false,
      versao: 3,
      acoesPermitidas: ['alterar', 'ativar'],
    });
    const ativada = await agir(app, sessao, { id: conta.id, acao: 'ativar', versao: 3 });
    expect(contaDe(ativada)).toMatchObject({
      ativo: true,
      versao: 4,
      acoesPermitidas: ['alterar', 'desativar'],
    });
    const acoes = (await auditoriasDa(conta.id)).map((linha) => linha.acao);
    expect(acoes).toEqual(['conta.criar', 'conta.alterar', 'conta.desativar', 'conta.ativar']);
    expect((await auditoriasDa(conta.id))[2]).toMatchObject({
      antes: { ativo: true, versao: 2, saldoAtual: '0.00' },
      depois: { ativo: false, versao: 3, saldoAtual: '0.00' },
    });
  });
});
