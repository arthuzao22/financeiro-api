// S6.2 · migration 08 livro_movimentacoes: RLS entre empresas, somente leitura, plataforma, autor da linha,
// GRANT só de SELECT e INSERT e FKs compostas nas três tabelas do livro.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type ContextoApp,
  comoApp,
  criarUsuario,
  dono,
  encerrarPools,
  inserirCentro,
} from './cenario-de-cadastros.js';
import {
  classificado,
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  esperarRecusa,
  gravar,
  inserirAlocacao,
  inserirClassificacao,
  lancar,
  lancarUm,
  type NovoLancamento,
  recusaCom,
  saldoDe,
} from './cenario-do-livro.js';

const TABELAS = ['movimentacoes', 'movimentacao_alocacoes', 'movimentacao_classificacoes'];
const RLS = recusaCom('42501', 'row-level security');
const SEM_GRANT = recusaCom('42501', 'permission denied');

let a: EmpresaDoLivro;
let b: EmpresaDoLivro;
let daB: string;

const contexto = ({ organizacaoId, usuarioId }: EmpresaDoLivro): ContextoApp => ({
  organizacaoId,
  usuarioId,
});
const pagamentoDa = (empresa: EmpresaDoLivro): NovoLancamento => ({
  tipo: 'pagamento',
  valor: '11.00',
  alocacoes: [{ parcelaId: empresa.aPagar, principal: '10.00', juros: '1.00' }],
  classificacoes: [{ componente: 'juros', valor: '1.00' }],
});

beforeAll(async () => {
  a = await criarEmpresaDoLivro();
  b = await criarEmpresaDoLivro();
  daB = await lancarUm(b, pagamentoDa(b));
});
afterAll(async () => {
  await encerrarPools();
});

async function contar(quem: ContextoApp, tabela: string): Promise<number> {
  const { rows } = await comoApp(quem, async (c) =>
    c.query<{ n: number }>(`select count(*)::int as n from ${tabela} where organizacao_id = $1`, [
      b.organizacaoId,
    ]),
  );
  return rows[0]?.n ?? -1;
}

describe('livro: leitura', () => {
  it.each(TABELAS)('%s: só a empresa, a plataforma e o sistema leem', async (tabela) => {
    expect(await contar(contexto(a), tabela)).toBe(0);
    expect(await contar({}, tabela)).toBe(0);
    expect(await contar(contexto(b), tabela)).toBe(1);
    expect(await contar({ ...contexto(b), somenteLeitura: true }, tabela)).toBe(1);
    expect(await contar({ admin: true }, tabela)).toBe(1);
    expect(await contar({ sistema: true }, tabela)).toBe(1);
  });
});

describe('livro: gravação', () => {
  it('outra empresa, sem empresa, plataforma e somente leitura não gravam; o saldo não anda', async () => {
    const antes = await saldoDe(b.contaId);
    const recusados: ContextoApp[] = [
      contexto(a),
      { organizacaoId: a.organizacaoId, usuarioId: b.usuarioId },
      { usuarioId: b.usuarioId },
      { admin: true, usuarioId: b.usuarioId },
      { ...contexto(b), somenteLeitura: true },
      { sistema: true, somenteLeitura: true },
    ];
    for (const quem of recusados) {
      const tentar = comoApp(quem, async (c) => gravar(b, [classificado({})], c));
      await expect(tentar).rejects.toMatchObject(RLS);
    }
    expect(await saldoDe(b.contaId)).toBe(antes);
  });

  it('alocação e classificação de outra empresa também são recusadas', async () => {
    const alocar = comoApp(contexto(a), async (c) =>
      inserirAlocacao(b, { movimentacaoId: daB, parcelaId: b.aPagar, principal: '1.00' }, c),
    );
    await expect(alocar).rejects.toMatchObject(RLS);
    const classificar = comoApp(contexto(a), async (c) =>
      inserirClassificacao(b, { movimentacaoId: daB, componente: 'juros', valor: '1.00' }, c),
    );
    await expect(classificar).rejects.toMatchObject(RLS);
  });

  it('o autor é o usuário da sessão; outro, só pelo sistema', async () => {
    const criadoPor = await criarUsuario();
    await expect(lancar(b, classificado({ criadoPor }))).rejects.toMatchObject(RLS);
    const peloSistema = comoApp({ sistema: true }, async (c) => gravar(b, [classificado({ criadoPor })], c));
    await expect(peloSistema).resolves.toHaveLength(1);
  });
});

describe('livro: GRANT', () => {
  it.each(TABELAS)(
    '%s: UPDATE, DELETE e TRUNCATE negados à aplicação, inclusive ao sistema',
    async (tabela) => {
      const comandos = [
        `update ${tabela} set created_at = now()`,
        `delete from ${tabela}`,
        `truncate ${tabela} cascade`,
      ];
      for (const comando of comandos) {
        for (const quem of [contexto(b), { sistema: true }]) {
          await expect(comoApp(quem, async (c) => c.query(comando))).rejects.toMatchObject(SEM_GRANT);
        }
      }
    },
  );

  it('as funções dos gatilhos não são executáveis por ninguém além do dono', async () => {
    const { rows } = await dono.query(
      `select proname from pg_proc
        where proname in ('movimentacoes_lancar', 'movimentacao_alocacoes_titulo', 'movimentacoes_par',
                          'movimentacao_fecha', 'contas_financeiras_saldo')
          and prosecdef and not has_function_privilege('zflow_app', oid, 'execute')`,
    );
    expect(rows).toHaveLength(5);
  });
});

describe('livro: FKs compostas (nada mistura empresas)', () => {
  const fk = (constraint: string): object => ({ code: '23503', constraint });

  it('conta, parcela, categoria, centro e original de outra empresa são recusados', async () => {
    const parcela = [{ parcelaId: b.aPagar, principal: '10.00' }];
    const valor = { componente: 'valor', valor: '10.00' };
    const centroCustoId = await inserirCentro({ organizacaoId: b.organizacaoId });
    const casos: [NovoLancamento, string][] = [
      [classificado({ contaId: b.contaId }), 'movimentacoes_conta_fk'],
      [{ tipo: 'pagamento', alocacoes: parcela }, 'movimentacao_alocacoes_parcela_fk'],
      [
        { classificacoes: [{ ...valor, categoriaId: b.categoriaId }] },
        'movimentacao_classificacoes_categoria_fk',
      ],
      [{ classificacoes: [{ ...valor, centroCustoId }] }, 'movimentacao_classificacoes_centro_custo_fk'],
      [{ tipo: 'estorno', sentido: 'entrada', estornoDeId: daB }, 'movimentacoes_estorno_de_fk'],
    ];
    for (const [lancamento, constraint] of casos) await esperarRecusa(a, [lancamento], fk(constraint));
  });
});
