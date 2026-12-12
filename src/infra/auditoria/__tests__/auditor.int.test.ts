// S0.9 · Auditor (docs/04 P04): grava na transação da ação, sem RETURNING, dentro do que o RLS aceita.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco } from '../../db/banco.js';
import { Auditor, type RegistroDeAuditoria } from '../auditor.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });
const auditor = new Auditor();

afterAll(async () => {
  await banco.encerrar();
  await dono.end();
});

function novoAtor(): { organizacaoId: string; usuarioId: string } {
  return { organizacaoId: randomUUID(), usuarioId: randomUUID() };
}

function registro(extra: Partial<RegistroDeAuditoria> = {}): RegistroDeAuditoria {
  return {
    organizacaoId: null,
    usuarioId: null,
    acao: 'teste.atualizar',
    entidadeTipo: 'teste',
    entidadeId: randomUUID(),
    origem: null,
    ...extra,
  };
}

async function linhasDa(entidadeId: string | null): Promise<Record<string, unknown>[]> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `select organizacao_id, usuario_id, acao, entidade_tipo, antes, depois, acesso_excepcional,
            host(ip) as ip, family(ip) as familia, user_agent, request_id
       from auditoria_logs where entidade_id = $1`,
    [entidadeId],
  );
  return rows;
}

describe('Auditor.registrar', () => {
  it('sob comTenant grava antes, depois e a origem (ip vira inet)', async () => {
    const ator = novoAtor();
    const dados = registro({
      ...ator,
      antes: { status: 'aberto', valor: '10.00' },
      depois: { status: 'cancelado', valor: '10.00', motivo: null },
      origem: { ip: '203.0.113.7', userAgent: 'vitest', requestId: 'req-auditoria-1' },
    });

    await banco.comTenant(ator, async (tx) => auditor.registrar(tx, dados));

    expect(await linhasDa(dados.entidadeId)).toEqual([
      {
        organizacao_id: ator.organizacaoId,
        usuario_id: ator.usuarioId,
        acao: 'teste.atualizar',
        entidade_tipo: 'teste',
        antes: { status: 'aberto', valor: '10.00' },
        depois: { status: 'cancelado', valor: '10.00', motivo: null },
        acesso_excepcional: false,
        ip: '203.0.113.7',
        familia: 4,
        user_agent: 'vitest',
        request_id: 'req-auditoria-1',
      },
    ]);
  });

  it('IPv6 também vira inet; origem null e antes/depois ausentes ficam nulos', async () => {
    const ator = novoAtor();
    const comIpv6 = registro({ ...ator, origem: { ip: '2001:db8::1', userAgent: null, requestId: null } });
    const semOrigem = registro({ ...ator });

    await banco.comTenant(ator, async (tx) => {
      await auditor.registrar(tx, comIpv6);
      await auditor.registrar(tx, semOrigem);
    });

    expect(await linhasDa(comIpv6.entidadeId)).toMatchObject([{ ip: '2001:db8::1', familia: 6 }]);
    expect(await linhasDa(semOrigem.entidadeId)).toMatchObject([
      { antes: null, depois: null, ip: null, user_agent: null, request_id: null },
    ]);
  });

  it('desfaz junto com a transação da ação', async () => {
    const ator = novoAtor();
    const dados = registro({ ...ator });
    const sentinela = new Error('ação falhou');

    const acao = banco.comTenant(ator, async (tx) => {
      await auditor.registrar(tx, dados);
      throw sentinela;
    });

    await expect(acao).rejects.toBe(sentinela);
    expect(await linhasDa(dados.entidadeId)).toEqual([]);
  });

  it('recusa organização diferente da do contexto (RLS)', async () => {
    const ator = novoAtor();
    const dados = registro({ ...ator, organizacaoId: randomUUID() });

    await expect(banco.comTenant(ator, async (tx) => auditor.registrar(tx, dados))).rejects.toThrow(
      /row-level security/i,
    );
    expect(await linhasDa(dados.entidadeId)).toEqual([]);
  });

  it('recusa usuário diferente do do contexto (RLS)', async () => {
    const ator = novoAtor();
    const dados = registro({ ...ator, usuarioId: randomUUID() });

    await expect(banco.comTenant(ator, async (tx) => auditor.registrar(tx, dados))).rejects.toThrow(
      /row-level security/i,
    );
    expect(await linhasDa(dados.entidadeId)).toEqual([]);
  });

  it('aceita organizacaoId null sob comUsuario (prova de que não usa RETURNING)', async () => {
    const usuarioId = randomUUID();
    const dados = registro({ usuarioId, acao: 'sessao.entrar' });

    await banco.comUsuario(usuarioId, async (tx) => auditor.registrar(tx, dados));

    expect(await linhasDa(dados.entidadeId)).toMatchObject([
      { organizacao_id: null, usuario_id: usuarioId, acao: 'sessao.entrar' },
    ]);
  });

  it('grava acessoExcepcional quando informado', async () => {
    const ator = novoAtor();
    const dados = registro({ ...ator, acessoExcepcional: true });

    await banco.comTenant(ator, async (tx) => auditor.registrar(tx, dados));

    expect(await linhasDa(dados.entidadeId)).toMatchObject([{ acesso_excepcional: true }]);
  });

  it('mascara campos sensíveis de antes/depois (aninhados e em listas) antes de gravar', async () => {
    const ator = novoAtor();
    const dados = registro({
      ...ator,
      antes: { nome: 'Fornecedor', cnpj: '11222333000181', contas: [{ agencia: '0001', conta: '999-9' }] },
      depois: { nome: 'Fornecedor', dadosBancarios: { chavePix: 'pix@x' }, Senha: 'x' },
    });

    await banco.comTenant(ator, async (tx) => auditor.registrar(tx, dados));

    const [linha] = await linhasDa(dados.entidadeId);
    expect(linha?.antes).toEqual({
      nome: 'Fornecedor',
      cnpj: '[redigido]',
      contas: [{ agencia: '[redigido]', conta: '[redigido]' }],
    });
    expect(linha?.depois).toEqual({ nome: 'Fornecedor', dadosBancarios: '[redigido]', Senha: '[redigido]' });
    expect(JSON.stringify(linha)).not.toMatch(/11222333000181|0001|999-9|pix@x/);
  });

  it('corta o user_agent em 512 caracteres', async () => {
    const ator = novoAtor();
    const dados = registro({ ...ator, origem: { ip: null, userAgent: 'u'.repeat(2000), requestId: null } });

    await banco.comTenant(ator, async (tx) => auditor.registrar(tx, dados));

    const [linha] = await linhasDa(dados.entidadeId);
    expect(linha?.user_agent).toBe('u'.repeat(512));
  });
});
