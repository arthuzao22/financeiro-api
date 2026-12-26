// S6.5b2 (QA) · a prévia no meio da decisão do pedido de excesso e da troca de regra, pela rota: não espera nem
// falha, mostra o que está confirmado e, depois do COMMIT, o novo limite. Pausas por trava, sem sleep fixo.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { alterar } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { encerrarTudo, entrar, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Comando, comPausa, quemEspera, statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { preverOk, type Previa } from './apoio-da-previa.js';
import { noMaximo } from './apoio-do-maximo.js';
import { aprovar } from './apoio-do-pedido-de-excesso.js';
import { DIA_11, novaSala, pedirTeto, type Sala, semAprovacao } from './apoio-do-teto.js';
import type { TituloDaCena } from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo: cada app abre o próprio pool no Postgres. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const NO_DIA_11 = { dataEfetiva: DIA_11 };
/** Quem decide ou troca a regra para aqui, com a mudança já gravada e ainda sem COMMIT. */
const NA_AUDITORIA: Comando = ['lock table auditoria_logs in share mode'];

/** A conexão já gravou em `tabela`, na transação em curso. */
async function gravouEm(pid: number, tabela: string): Promise<boolean> {
  const { rowCount } = await dono.query(
    `select 1 from pg_locks
      where pid = $1 and relation = $2::regclass and mode = 'RowExclusiveLock' and granted`,
    [pid, tabela],
  );
  return rowCount === 1;
}

interface Mudanca {
  readonly tabela: string;
  readonly mudar: () => Promise<Response>;
}

interface AntesEDepois {
  readonly antes: Previa;
  readonly depois: Previa;
}

/** Prevê antes, durante e depois da mudança. Se a prévia esperasse, a transação dela cairia em 5 s. */
async function aoLongoDa(
  sala: Sala,
  titulo: TituloDaCena,
  { tabela, mudar }: Mudanca,
): Promise<AntesEDepois> {
  const antes = await preverOk(sala, titulo, NO_DIA_11);
  await comPausa([NA_AUDITORIA], async ({ pid, soltar }) => {
    const mudanca = mudar();
    expect(await gravouEm(await quemEspera(pid), tabela)).toBe(true);
    expect(await preverOk(sala, titulo, NO_DIA_11)).toEqual(antes);
    await soltar();
    statusDe(await mudanca, 200);
  });
  return { antes, depois: await preverOk(sala, titulo, NO_DIA_11) };
}

describe('prévia no meio de outra transação', () => {
  it('decisão do pedido de excesso: o limite de antes; confirmada, o teto, que a baixa aceita', async () => {
    const sala = await novaSala(app);
    const por = await entrar(app, sala.aprovadora.email);
    const titulo = await semAprovacao(sala, [499_000n]);
    const id = await pedirTeto(sala, titulo, { teto: 5_000n });
    const { antes, depois } = await aoLongoDa(sala, titulo, {
      tabela: 'solicitacoes_aprovacao',
      mudar: async () => aprovar(sala, { id, por }),
    });
    expect(antes.limite).toEqual({ maximo: '9.99', acima: null });
    expect(depois).toEqual({ ...antes, limite: { maximo: '50.00', acima: null } });
    await noMaximo(sala, titulo, { maximo: 5_000n, limite: 5_000n, total: 504_001n });
  });

  it.each([
    ['mudar o mínimo', { valorMinimo: '4995.00' }, { maximo: '4.99', acima: null }],
    ['desativar', { ativo: false }, null],
  ])('regra, %s: o limite de antes; confirmada, o novo', async (_nome, mudancas, limite) => {
    const sala = await novaSala(app);
    const titulo = await semAprovacao(sala, [499_000n]);
    const { antes, depois } = await aoLongoDa(sala, titulo, {
      tabela: 'regras_aprovacao',
      mudar: async () => alterar(sala, { id: sala.regra.id, corpo: { versao: 1, ...mudancas } }),
    });
    expect(antes.limite).toEqual({ maximo: '9.99', acima: null });
    expect(depois).toEqual({ ...antes, limite });
  });
});

it('soltas, com a regra indo e voltando: sempre 200, com um dos dois limites', async () => {
  const sala = await novaSala(app);
  const titulo = await semAprovacao(sala, [499_000n]);
  const trocar = async (): Promise<void> => {
    for (let versao = 1; versao <= 8; versao += 1) {
      const valorMinimo = versao % 2 === 1 ? '4995.00' : '5000.00';
      statusDe(await alterar(sala, { id: sala.regra.id, corpo: { versao, valorMinimo } }), 200);
    }
  };
  const previas = Array.from({ length: 24 }, async () => preverOk(sala, titulo, NO_DIA_11));
  const [vistas] = await Promise.all([Promise.all(previas), trocar()]);
  for (const { limite } of vistas) expect(['9.99', '4.99']).toContain(limite?.maximo);
  expect((await preverOk(sala, titulo, NO_DIA_11)).limite?.maximo).toBe('9.99');
});
