// S1.7 · função equipe_emails_convidados(uuid[]) (migration equipe_convidados): SECURITY DEFINER que
// devolve só o e-mail do convite pendente, da empresa do contexto. Chamada pelo usuário da aplicação.
import { afterAll, describe, expect, it } from 'vitest';
import {
  banco,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
} from '../../../modules/auth/__tests__/cenario-de-auth.js';
import { gravarVinculo } from '../../../modules/equipe/__tests__/cenario-de-equipe.js';
import type { Tx } from '../banco.js';

afterAll(encerrarTudo);

interface Linha {
  readonly vinculo_id: string;
  readonly email: string;
}

async function chamar(tx: Tx, vinculos: readonly string[]): Promise<Linha[]> {
  return tx.$queryRaw<Linha[]>`
    SELECT vinculo_id::text AS vinculo_id, email::text AS email FROM equipe_emails_convidados(${[...vinculos]}::uuid[])`;
}

interface Montagem {
  readonly a: string;
  readonly atorDeA: string;
  readonly convidadoDeA: { vinculo: string; email: string };
  readonly ativoDeA: string;
  readonly convidadoDeB: string;
}

async function montar(): Promise<Montagem> {
  const a = await criarEmpresa();
  const b = await criarEmpresa();
  const ator = await criarUsuario();
  await gravarVinculo(a, ator.id, { papel: 'admin_empresa' });
  const convidado = await criarUsuario();
  const vinculo = await gravarVinculo(a, convidado.id, { status: 'convidado' });
  const ativo = await criarUsuario();
  const ativoDeA = await gravarVinculo(a, ativo.id);
  const deB = await criarUsuario();
  const convidadoDeB = await gravarVinculo(b, deB.id, { status: 'convidado' });
  return { a, atorDeA: ator.id, convidadoDeA: { vinculo, email: convidado.email }, ativoDeA, convidadoDeB };
}

describe('equipe_emails_convidados', () => {
  it('A vê só o e-mail do próprio convidado; nada do vínculo ativo nem do convidado de B', async () => {
    const m = await montar();

    const linhas = await banco.comTenant({ organizacaoId: m.a, usuarioId: m.atorDeA }, async (tx) =>
      chamar(tx, [m.convidadoDeA.vinculo, m.ativoDeA, m.convidadoDeB]),
    );

    expect(linhas).toEqual([{ vinculo_id: m.convidadoDeA.vinculo, email: m.convidadoDeA.email }]);
  });

  it('o RLS de usuarios esconde o convidado da empresa (por isso a função existe)', async () => {
    const m = await montar();
    const visiveis = await banco.comTenant({ organizacaoId: m.a, usuarioId: m.atorDeA }, async (tx) =>
      tx.usuario.findMany({ where: { email: m.convidadoDeA.email }, select: { id: true } }),
    );
    expect(visiveis).toEqual([]);
  });

  it('sem empresa no contexto (comUsuario) → vazio', async () => {
    const m = await montar();
    const linhas = await banco.comUsuario(m.atorDeA, async (tx) => chamar(tx, [m.convidadoDeA.vinculo]));
    expect(linhas).toEqual([]);
  });

  it('lista vazia → vazio', async () => {
    const m = await montar();
    const linhas = await banco.comTenant({ organizacaoId: m.a, usuarioId: m.atorDeA }, async (tx) =>
      chamar(tx, []),
    );
    expect(linhas).toEqual([]);
  });

  it('B pedindo o vínculo convidado de A → vazio', async () => {
    const m = await montar();
    const b = await criarEmpresa();
    const atorDeB = await criarUsuario();
    await gravarVinculo(b, atorDeB.id, { papel: 'admin_empresa' });
    const linhas = await banco.comTenant({ organizacaoId: b, usuarioId: atorDeB.id }, async (tx) =>
      chamar(tx, [m.convidadoDeA.vinculo]),
    );
    expect(linhas).toEqual([]);
  });
});
