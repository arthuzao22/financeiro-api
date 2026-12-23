// S4.5 · o 42501 da gravação da edição: só a recusa dos gatilhos de proteção vira 409. Confere no
// Postgres real os textos dos gatilhos e o erro como o driver entrega (RLS passa como veio).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Prisma } from '../../../infra/db/generated/client.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { criarLogger } from '../../../infra/logger.js';
import { mensagemDaRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { cancelarTitulo } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { banco, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { gravandoSemCorrida, RECUSAS_POR_CORRIDA } from '../services/conflitos-do-titulo.js';
import { cenaT1 } from './apoio-de-edicao.js';
import { existente } from './apoio-de-titulos.js';
import { referencias } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
  await encerrarTudo();
});

const logs: string[] = [];
const logger = criarLogger('warn', { write: (linha: string) => logs.push(linha) });
const TITULO = 'titulo-gravado';
beforeEach(() => {
  logs.length = 0;
});

/** Uma escrita como a aplicação (RLS da empresa do ator), com a conversão da edição. */
async function gravarComo(
  ator: { readonly organizacaoId: string; readonly usuarioId: string },
  sql: Prisma.Sql,
): Promise<number> {
  return banco.comTenant(ator, async (tx) =>
    gravandoSemCorrida({ logger, tituloId: TITULO }, async () => tx.$executeRaw(sql)),
  );
}

describe('42501 na gravação da edição', () => {
  it('cada texto da lista existe nas funções dos gatilhos do banco', async () => {
    const { rows } = await dono.query<{ corpo: string }>(
      `select string_agg(prosrc, ' ') as corpo from pg_proc
        where proname in ('titulos_proteger', 'parcelas_proteger', 'titulo_rateios_proteger')`,
    );
    const corpo = rows[0]?.corpo ?? '';
    expect([...RECUSAS_POR_CORRIDA].filter((texto) => !corpo.includes(`'${texto}'`))).toEqual([]);
  });

  it('gatilho: mudar título cancelado → 409 estado_alterado', async () => {
    const { ref, t } = await cenaT1();
    await cancelarTitulo(t.id, 'teste do gatilho');
    const ator = { organizacaoId: ref.empresa, usuarioId: ref.usuarioId };

    const gravacao = gravarComo(
      ator,
      Prisma.sql`update titulos set descricao = 'x' where id = ${t.id}::uuid`,
    );

    await expect(gravacao).rejects.toMatchObject({ status: 409, codigo: 'estado_alterado' });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('titulos: título cancelado não muda');
    expect(logs[0]).toContain(TITULO);
  });

  it('RLS: gravar parcela com a empresa de outro → passa como veio, com o texto do Postgres', async () => {
    const app = novaApp();
    const [minha, outra] = [await referencias(app), await referencias(app)];
    const { tituloId } = await existente(outra);
    const ator = { organizacaoId: minha.empresa, usuarioId: minha.usuarioId };

    const insercao = Prisma.sql`
      insert into parcelas (id, organizacao_id, titulo_id, numero, valor, vencimento, status)
      values (${novoUuidV7()}::uuid, ${outra.empresa}::uuid, ${tituloId}::uuid, 2, 1, '2027-01-10', 'aberta')`;

    const erro = await gravarComo(ator, insercao).catch((e: unknown) => e);

    expect(mensagemDaRecusa(erro)).toMatch(/row-level security/);
    expect(logs).toEqual([]);
  });
});
