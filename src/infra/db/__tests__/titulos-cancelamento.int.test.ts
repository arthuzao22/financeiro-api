// S4.7 · migration titulos_cancelamento (docs/04 P11; RN-05, D57): o banco recusa cancelar título
// com parcela com principal baixado (gatilho BEFORE, 42501) e, no COMMIT, título cancelado com
// parcela não cancelada (constraint trigger adiável, 42501). Vale como zflow_app e como dono.
import { afterAll, describe, expect, it } from 'vitest';
import { decidirPendente, pendenteDe } from './cenario-de-aprovacoes.js';
import {
  comoApp,
  comoDonoEmTransacao,
  type ContextoApp,
  dono,
  encerrarPools,
} from './cenario-de-cadastros.js';
import {
  baixarParcela,
  criarEmpresaDeTitulos,
  type EmpresaDeTitulos,
  inserirParcela,
  inserirTituloDa,
  levarTituloA,
} from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const COM_BAIXA = { code: '42501', message: 'titulos: título com baixa não pode ser cancelado' };
const PARCELA_VIVA = { code: '42501', message: 'titulos: título cancelado com parcela não cancelada' };

interface Cenario extends EmpresaDeTitulos {
  readonly tituloId: string;
  readonly parcelas: readonly string[];
}

/** Título aberto de R$ 100,00 em duas parcelas de R$ 50,00. */
async function cenario(): Promise<Cenario> {
  const empresa = await criarEmpresaDeTitulos();
  const tituloId = await inserirTituloDa(empresa);
  const base = { organizacaoId: empresa.organizacaoId, tituloId, valor: '50.00' };
  const parcelas = [
    await inserirParcela({ ...base, numero: 1 }),
    await inserirParcela({ ...base, numero: 2, vencimento: '2027-01-10' }),
  ];
  return { ...empresa, tituloId, parcelas };
}

const daEmpresa = (c: Cenario): ContextoApp => ({ organizacaoId: c.organizacaoId, usuarioId: c.usuarioId });

type Conexao = Parameters<Parameters<typeof comoDonoEmTransacao>[0]>[0];
type Rodar = (c: Cenario, operacao: (conexao: Conexao) => Promise<void>) => Promise<void>;

/** A mesma transação como zflow_app (com o RLS da empresa) e como dono do schema. */
const COMO: readonly (readonly [string, Rodar])[] = [
  ['app', async (c, operacao) => comoApp(daEmpresa(c), operacao)],
  ['dono', async (_c, operacao) => comoDonoEmTransacao(operacao)],
];

const cancelarTitulo = async (conexao: Conexao, id: string): Promise<void> => {
  await conexao.query(
    `update titulos set status = 'cancelado', cancelado_motivo = 'Lançado em duplicidade',
                        versao = versao + 1 where id = $1`,
    [id],
  );
};

const cancelarParcelas = async (conexao: Conexao, tituloId: string): Promise<void> => {
  await conexao.query(
    `update parcelas set status = 'cancelada', versao = versao + 1
      where titulo_id = $1 and status <> 'cancelada'`,
    [tituloId],
  );
};

async function situacao(c: Cenario): Promise<{ titulo: string; parcelas: string[] }> {
  const t = await dono.query<{ status: string }>(`select status from titulos where id = $1`, [c.tituloId]);
  const p = await dono.query<{ status: string }>(
    `select status from parcelas where titulo_id = $1 order by numero, id`,
    [c.tituloId],
  );
  return { titulo: t.rows[0]?.status ?? '', parcelas: p.rows.map((linha) => linha.status) };
}

describe.each(COMO)('titulos_cancelamento como %s (RN-05, D57)', (_quem, rodar) => {
  it('D57: título sem baixa cancelado antes das parcelas, na mesma transação → passa', async () => {
    const c = await cenario();
    await rodar(c, async (conexao) => {
      await cancelarTitulo(conexao, c.tituloId);
      await cancelarParcelas(conexao, c.tituloId);
    });
    expect(await situacao(c)).toEqual({ titulo: 'cancelado', parcelas: ['cancelada', 'cancelada'] });
  });

  it('D57: parcelas canceladas antes do título, na mesma transação → passa', async () => {
    const c = await cenario();
    await rodar(c, async (conexao) => {
      await cancelarParcelas(conexao, c.tituloId);
      await cancelarTitulo(conexao, c.tituloId);
    });
    expect(await situacao(c)).toEqual({ titulo: 'cancelado', parcelas: ['cancelada', 'cancelada'] });
  });

  it('RN-05: título com parcela com principal baixado (R$ 0,01) não vai a cancelado (42501), sem efeito', async () => {
    const c = await cenario();
    await baixarParcela(c.parcelas[1] ?? '', '0.01');
    await expect(rodar(c, async (conexao) => cancelarTitulo(conexao, c.tituloId))).rejects.toMatchObject(
      COM_BAIXA,
    );
    expect(await situacao(c)).toEqual({ titulo: 'aberto', parcelas: ['aberta', 'parcial'] });
  });

  it('RN-05: parcela liquidada também impede o cancelamento (42501)', async () => {
    const c = await cenario();
    await baixarParcela(c.parcelas[0] ?? '', '50.00');
    await expect(rodar(c, async (conexao) => cancelarTitulo(conexao, c.tituloId))).rejects.toMatchObject(
      COM_BAIXA,
    );
    expect(await situacao(c)).toEqual({ titulo: 'aberto', parcelas: ['liquidada', 'aberta'] });
  });

  it('D57: título cancelado deixando uma parcela aberta → recusa no COMMIT (42501), nada fica', async () => {
    const c = await cenario();
    await expect(
      rodar(c, async (conexao) => {
        await conexao.query(`update parcelas set status = 'cancelada' where id = $1`, [c.parcelas[0]]);
        await cancelarTitulo(conexao, c.tituloId);
      }),
    ).rejects.toMatchObject(PARCELA_VIVA);
    expect(await situacao(c)).toEqual({ titulo: 'aberto', parcelas: ['aberta', 'aberta'] });
  });

  it('D57: título cancelado sem tocar nas parcelas → recusa no COMMIT (42501)', async () => {
    const c = await cenario();
    await expect(rodar(c, async (conexao) => cancelarTitulo(conexao, c.tituloId))).rejects.toMatchObject(
      PARCELA_VIVA,
    );
    expect(await situacao(c)).toEqual({ titulo: 'aberto', parcelas: ['aberta', 'aberta'] });
  });

  it('parcela cancelada antes (edição da S4.5) não atrapalha: cancela só as que restam', async () => {
    const c = await cenario();
    await dono.query(`update parcelas set status = 'cancelada' where id = $1`, [c.parcelas[0]]);
    await rodar(c, async (conexao) => {
      await cancelarTitulo(conexao, c.tituloId);
      await cancelarParcelas(conexao, c.tituloId);
    });
    expect(await situacao(c)).toEqual({ titulo: 'cancelado', parcelas: ['cancelada', 'cancelada'] });
  });

  it('título sem parcelas cancela; outros estados do título não disparam a conferência', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const semParcelas = await inserirTituloDa(empresa);
    const c: Cenario = { ...empresa, tituloId: semParcelas, parcelas: [] };
    await rodar(c, async (conexao) => cancelarTitulo(conexao, semParcelas));
    expect(await situacao(c)).toEqual({ titulo: 'cancelado', parcelas: [] });

    const outro = await cenario();
    await baixarParcela(outro.parcelas[0] ?? '', '50.00');
    await levarTituloA(outro.tituloId, 'aguardando_aprovacao');
    // RN-08: quem rejeita é o aprovador, não o criador (o contexto do app é o dele).
    const { aprovadorId } = await pendenteDe(outro.tituloId);
    await rodar({ ...outro, usuarioId: aprovadorId }, async (conexao) => {
      await decidirPendente(outro.tituloId, 'rejeitar', conexao);
      await conexao.query(`update titulos set status = 'rejeitado' where id = $1`, [outro.tituloId]);
    });
    expect(await situacao(outro)).toEqual({ titulo: 'rejeitado', parcelas: ['liquidada', 'aberta'] });
  });
});

describe('titulos_cancelamento: catálogo', () => {
  it('as funções são SECURITY DEFINER e zflow_app não as executa direto', async () => {
    const { rows } = await dono.query<{ nome: string; definer: boolean; app: boolean }>(
      `select proname as nome, prosecdef as definer,
              has_function_privilege('zflow_app', oid, 'EXECUTE') as app
         from pg_proc
        where proname in ('titulos_cancelar_sem_baixa', 'titulos_cancelado_sem_parcela_viva')
        order by proname`,
    );
    expect(rows).toEqual([
      { nome: 'titulos_cancelado_sem_parcela_viva', definer: true, app: false },
      { nome: 'titulos_cancelar_sem_baixa', definer: true, app: false },
    ]);
  });

  it('os gatilhos de COMMIT são adiáveis e começam adiados', async () => {
    const { rows } = await dono.query<{ nome: string; adiavel: boolean; adiado: boolean }>(
      `select tgname as nome, tgdeferrable as adiavel, tginitdeferred as adiado
         from pg_trigger
        where tgname in ('titulos_cancelado_sem_parcela_viva', 'parcelas_cancelado_sem_parcela_viva')
        order by tgname`,
    );
    expect(rows).toEqual([
      { nome: 'parcelas_cancelado_sem_parcela_viva', adiavel: true, adiado: true },
      { nome: 'titulos_cancelado_sem_parcela_viva', adiavel: true, adiado: true },
    ]);
  });
});
