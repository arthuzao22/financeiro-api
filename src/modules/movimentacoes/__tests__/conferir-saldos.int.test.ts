// S6.10 · job `saldos.conferir` da composição real (D86; cenários 12 a 14). O job passa por todas as empresas
// do banco de teste: tudo aqui filtra as do teste.
import { afterAll, describe, expect, it } from 'vitest';
import {
  montarConferenciaDeSaldos,
  type OpcoesDaConferencia,
} from '../../../composicao/conferencia-de-saldos.js';
import {
  app,
  comoDonoEmTransacao,
  dono,
  encerrarPools,
  iniciarComo,
  inserirConta,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  classificado,
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  gravar,
  lancar,
  type NovoLancamento,
  saldoDe,
  transferencia,
} from '../../../infra/db/__tests__/cenario-do-livro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { criarLogger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { criarAdmin, encerrarDono } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { ConferenciaDeSaldosRepository } from '../repositories/conferencia-de-saldos.repository.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarDono();
  await encerrarPools();
});

/** Quarta-feira, às 03h de Brasília; e a segunda seguinte. */
const QUARTA = '2026-12-23T06:00:00Z';
const QUINTA = '2026-12-24T06:00:00Z';
const SEGUNDA = '2026-12-28T06:00:00Z';

interface Rodada {
  /** As quantidades dos alertas de cada empresa pedida, na ordem dela. */
  readonly alertas: unknown[][];
  readonly log: string;
}

/** Roda o job uma vez, sem falha. */
async function conferir(
  empresas: readonly Pick<EmpresaDoLivro, 'organizacaoId'>[],
  dia = QUARTA,
  opcoes: OpcoesDaConferencia = {},
): Promise<Rodada> {
  const rastreador = new RastreadorEmMemoria();
  const log: string[] = [];
  const logger = criarLogger('info', { write: (linha) => void log.push(linha) });
  const base = { banco, logger, rastreador };
  await montarConferenciaDeSaldos(base, { agora: () => new Date(dia), ...opcoes }).executar();
  const alertasDa = (id: string): unknown[] =>
    rastreador.alertas
      .filter(({ contexto }) => contexto.organizacaoId === id)
      .map(({ contexto }) => contexto.quantidade);
  return { alertas: empresas.map(({ organizacaoId }) => alertasDa(organizacaoId)), log: log.join('') };
}

interface Aviso {
  readonly organizacaoId: string | null;
  readonly titulo: string;
  readonly corpo: string | null;
  readonly dados: Record<string, string>;
}

/** Os avisos sobre a empresa que o admin recebeu, na ordem. */
async function avisosDe(adminId: string, { organizacaoId }: EmpresaDoLivro): Promise<Aviso[]> {
  const { rows } = await dono.query<Aviso>(
    `select organizacao_id as "organizacaoId", titulo, corpo, dados from notificacoes
      where usuario_id = $1 and tipo = 'saldo_divergente' and dados ->> 'organizacaoId' = $2
      order by created_at, id`,
    [adminId, organizacaoId],
  );
  return rows;
}

/** Burla o gatilho do saldo só nesta transação: `DISABLE TRIGGER` travaria a tabela para os outros testes. */
async function forcarSaldo(contaId: string, saldo: string): Promise<void> {
  await comoDonoEmTransacao(async (c) => {
    await c.query(`set local session_replication_role = 'replica'`);
    await c.query('update contas_financeiras set saldo_atual = $2 where id = $1', [contaId, saldo]);
  });
}

const baixa = ({ aPagar }: EmpresaDoLivro): NovoLancamento => ({
  tipo: 'pagamento',
  valor: '1020.00',
  alocacoes: [{ parcelaId: aPagar, principal: '1000.00', multa: '20.00' }],
  classificacoes: [{ componente: 'multa', valor: '20.00' }],
});

/** Tarifa e transferência: o livro da conta C fica em -30,00 e o da D em 20,00. */
async function comLivro(): Promise<EmpresaDoLivro> {
  const empresa = await criarEmpresaDoLivro();
  await lancar(empresa, classificado({ valor: '10.00' }), ...transferencia(empresa, '20.00'));
  return empresa;
}

/**
 * A transação que, assim que a primeira consulta volta, deixa outra conexão confirmar algo: uma segunda consulta já
 * o veria.
 */
function confirmandoDepoisDaPrimeira(tx: Tx, confirmar: () => Promise<unknown>): Tx {
  let consultas = 0;
  const consultar = async (...consulta: Parameters<Tx['$queryRaw']>): Promise<unknown> => {
    const linhas = await tx.$queryRaw(...consulta);
    consultas += 1;
    if (consultas === 1) await confirmar();
    return linhas;
  };
  return new Proxy(tx, {
    get: (alvo, chave): unknown => (chave === '$queryRaw' ? consultar : Reflect.get(alvo, chave)),
  });
}

describe('12: livro íntegro', () => {
  it('baixa aberta durante o job, e depois confirmada, não é divergência', async () => {
    const empresa = await comLivro();
    const { organizacaoId, usuarioId, contaId } = empresa;
    const antes = await saldoDe(contaId);
    const aberta = await app.connect();
    try {
      await iniciarComo(aberta, { organizacaoId, usuarioId });
      await gravar(empresa, [baixa(empresa)], aberta);
      expect((await conferir([empresa])).alertas).toEqual([[]]);
      await aberta.query('commit');
    } finally {
      aberta.release(true);
    }
    expect(await saldoDe(contaId)).not.toBe(antes);
    expect((await conferir([empresa])).alertas).toEqual([[]]);
  });

  it('o saldo e a soma saem de um comando só: o lançamento confirmado logo depois dele não é divergência', async () => {
    const empresa = await comLivro();
    const { organizacaoId, contaId } = empresa;
    const antes = await saldoDe(contaId);
    const confirmar = async (): Promise<unknown> => lancar(empresa, classificado({ valor: '5.00' }));
    const achadas = await banco.comSistema(async (tx) => {
      const vigiada = confirmandoDepoisDaPrimeira(tx, confirmar);
      return new ConferenciaDeSaldosRepository().divergentes(vigiada, organizacaoId);
    });
    expect(achadas).toEqual([]);
    expect(await saldoDe(contaId)).not.toBe(antes);
  });

  it('o corte adiante de um lançamento, que o banco não deixa mudar, é divergência: o livro conta desde ele', async () => {
    const empresa = await comLivro();
    await comoDonoEmTransacao(async (c) => {
      await c.query(`set local session_replication_role = 'replica'`);
      const corte = `update contas_financeiras set data_saldo_inicial = '2026-12-11' where id = $1`;
      await c.query(corte, [empresa.contaId]);
    });
    expect((await conferir([empresa])).alertas).toEqual([[1]]);
  });
});

describe('13: um centavo a mais no saldo', () => {
  it('um aviso na semana, outro na seguinte; o saldo e o livro ficam como estão', async () => {
    const admin = await criarAdmin();
    const empresa = await comLivro();
    const { organizacaoId, contaId } = empresa;
    await forcarSaldo(contaId, '-29.99');

    const primeira = await conferir([empresa]);
    expect(primeira.alertas).toEqual([[1]]);
    expect(primeira.log).toContain(contaId);
    expect(primeira.log).not.toMatch(/29\.99|0\.01/);
    const [aviso, ...outros] = await avisosDe(admin.id, empresa);
    expect(outros).toEqual([]);
    expect(aviso).toMatchObject({ organizacaoId: null, dados: { organizacaoId, quantidade: '1' } });
    expect(JSON.stringify(aviso)).not.toMatch(/29\.99|0\.01/);

    // Um lançamento novo muda o saldo, mas não a diferença.
    await lancar(empresa, classificado({ valor: '5.00' }));
    const segunda = await conferir([empresa], QUINTA);
    expect(segunda.alertas).toEqual([[]]);
    expect(segunda.log).toContain(contaId);
    expect(await avisosDe(admin.id, empresa)).toHaveLength(1);

    expect((await conferir([empresa], SEGUNDA)).alertas).toEqual([[1]]);
    expect(await avisosDe(admin.id, empresa)).toHaveLength(2);
    expect(await saldoDe(contaId)).toBe('-34.99');
  });
});

describe('14: divergência nova e plataforma sem admin', () => {
  it('a conta que passou a divergir avisa no mesmo dia', async () => {
    const admin = await criarAdmin();
    const empresa = await comLivro();
    await forcarSaldo(empresa.contaId, '-29.99');
    await conferir([empresa]);
    await forcarSaldo(empresa.outraContaId, '0.00');
    expect((await conferir([empresa])).alertas).toEqual([[2]]);
    const quantidades = (await avisosDe(admin.id, empresa)).map(({ dados }) => dados.quantidade);
    expect(quantidades).toEqual(['1', '2']);
  });

  it('sem admin, o rastreador alerta a cada conferência', async () => {
    const empresa = await comLivro();
    await forcarSaldo(empresa.contaId, '-29.99');
    const admins = { adminsDaPlataforma: async () => Promise.resolve([]) };
    expect((await conferir([empresa], QUARTA, { admins })).alertas).toEqual([[1]]);
    expect((await conferir([empresa], QUINTA, { admins })).alertas).toEqual([[1]]);
  });
});

describe('quem entra na conferência', () => {
  it('várias empresas: cada uma com o seu aviso, a suspensa também, e a íntegra sem nenhum', async () => {
    const admin = await criarAdmin();
    const [ativa, suspensa, integra] = [await comLivro(), await comLivro(), await comLivro()];
    await forcarSaldo(ativa.contaId, '0.00');
    await forcarSaldo(suspensa.outraContaId, '0.00');
    const { organizacaoId: id } = suspensa;
    await banco.comSistema(async (tx) =>
      tx.organizacao.updateMany({ where: { id }, data: { status: 'suspensa' } }),
    );

    expect((await conferir([ativa, suspensa, integra])).alertas).toEqual([[1], [1], []]);
    const avisos = [ativa, suspensa, integra].map(async (empresa) => avisosDe(admin.id, empresa));
    expect((await Promise.all(avisos)).map((lista) => lista.length)).toEqual([1, 1, 0]);
  });

  it('conta inativa e sem movimento, com o saldo diferente do inicial', async () => {
    const empresa = await criarEmpresaDoLivro();
    const { organizacaoId } = empresa;
    const inativa = await inserirConta({ organizacaoId, saldoInicial: '7.00', ativo: false });
    expect((await conferir([empresa])).alertas).toEqual([[]]);
    await forcarSaldo(inativa, '7.01');
    const { alertas, log } = await conferir([empresa]);
    expect(alertas).toEqual([[1]]);
    expect(log).toContain(inativa);
  });
});
