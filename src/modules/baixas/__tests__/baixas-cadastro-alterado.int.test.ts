// S6.4g2 · aviso de cadastro alterado depois da aprovação, no título e na baixa (D60 g, D74 j, D79). Tudo
// pela rota: criar, aprovar, mudar a pessoa, ler e pagar.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { z } from 'zod';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { aprovado, type Mesa, mudarPessoa, novaMesa, situacao } from './apoio-do-cadastro-alterado.js';
import { depoisDe, pagar, registradaDe } from './cenario-da-rota-de-baixas.js';

let sala: Mesa;

beforeAll(async () => {
  sala = await novaMesa(novaApp());
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** A auditoria da baixa e tudo que a empresa guardou de auditoria e idempotência. */
async function guardado(baixaId: string): Promise<{ aviso: unknown; tudo: string }> {
  const { rows } = await dono.query<{ aviso: unknown; tudo: string }>(
    `select (select depois -> 'cadastroAlterado' from auditoria_logs
              where entidade_id = $1 and acao = 'baixa.pagar') as aviso,
            (select string_agg(to_jsonb(a)::text, '') from auditoria_logs a where organizacao_id = $2) ||
            (select string_agg(to_jsonb(i)::text, '') from idempotencia i where usuario_id = $3) as tudo`,
    [baixaId, sala.empresa, sala.usuarioId],
  );
  return z.object({ aviso: z.unknown(), tudo: z.string() }).parse(rows[0]);
}

it('trocar o Pix depois da aprovação avisa no título e na baixa, que paga igual; telefone não', async () => {
  const titulo = await aprovado(sala);
  await mudarPessoa(sala, { telefone: '+5511988887777' });
  expect(await situacao(sala, titulo.tituloId)).toEqual(['aberto', false]);
  const chavePix = 'golpe@exemplo.com.br';
  await mudarPessoa(sala, { dadosBancarios: { tipoChavePix: 'email', chavePix } });
  expect(await situacao(sala, titulo.tituloId)).toEqual(['aberto', true]);

  const parcial = registradaDe(await pagar(sala, { titulo, corpo: { valorPago: '3000.00' } }));
  expect([parcial.cadastroAlterado, parcial.titulo.cadastroAlterado]).toEqual([true, true]);

  const alvo = {
    titulo: depoisDe(titulo, parcial),
    corpo: { parcelaId: titulo.parcelas[1], valorPago: '3000.00' },
  };
  const final = registradaDe(await pagar(sala, alvo));
  expect(final.titulo.status).toBe('liquidado');
  expect([final.cadastroAlterado, final.titulo.cadastroAlterado]).toEqual([true, false]);

  const { aviso, tudo } = await guardado(final.baixa.id);
  expect(aviso).toBe(true);
  expect(tudo).toContain('cadastroAlterado');
  expect(tudo).not.toMatch(/versao_?pagamento|versao_?aprovada|golpe@/i);
});
