// S6.2 · migration 08 livro_movimentacoes: CHECKs da linha, estorno (RN-04), conta (ativa e corte),
// idempotência e imutabilidade, para a aplicação e para o dono do schema.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TIPOS_DE_MOVIMENTACAO } from '../../../domain/baixas/movimentacao.js';
import { dono, encerrarPools, inserirConta } from './cenario-de-cadastros.js';
import {
  classificado,
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  esperarRecusa,
  estornoDe,
  lancar,
  lancarUm,
  type NovoLancamento,
  recusaCom,
  saldoDe,
  transferencia,
} from './cenario-do-livro.js';

let empresa: EmpresaDoLivro;

beforeAll(async () => {
  empresa = await criarEmpresaDoLivro();
});
afterAll(async () => {
  await encerrarPools();
});

const recusa = (constraint: string): object => ({ code: '23514', constraint });

describe('movimentacoes: CHECKs da linha', () => {
  it.each<[string, NovoLancamento, string]>([
    ['valor zero', { valor: '0.00' }, 'movimentacoes_valor_ck'],
    ['valor que arredonda para zero', { valor: '0.004' }, 'movimentacoes_valor_ck'],
    ['valor negativo', { valor: '-1.00' }, 'movimentacoes_valor_ck'],
    ['descrição só de espaço', { descricao: ' \t' }, 'movimentacoes_descricao_ck'],
    ['chave só de espaço', { chave: ' ' }, 'movimentacoes_chave_idempotencia_ck'],
    ['sentido desconhecido', { tipo: 'ajuste_saldo', sentido: 'ambos' }, 'movimentacoes_sentido_ck'],
    ['intragrupo (só na S9)', { tipo: 'intragrupo' }, 'movimentacoes_tipo_ck'],
    ['origem desconhecida', { origem: 'planilha' }, 'movimentacoes_origem_ck'],
    ['pagamento que entra', { tipo: 'pagamento', sentido: 'entrada' }, 'movimentacoes_tipo_sentido_ck'],
    ['tarifa que entra', { tipo: 'tarifa', sentido: 'entrada' }, 'movimentacoes_tipo_sentido_ck'],
    ['recebimento que sai', { tipo: 'recebimento', sentido: 'saida' }, 'movimentacoes_tipo_sentido_ck'],
    ['rendimento que sai', { tipo: 'rendimento', sentido: 'saida' }, 'movimentacoes_tipo_sentido_ck'],
    ['estorno sem original', { tipo: 'estorno' }, 'movimentacoes_estorno_ck'],
    ['tarifa com original', { estornoDeId: randomUUID() }, 'movimentacoes_estorno_ck'],
    ['transferência sem par', { tipo: 'transferencia' }, 'movimentacoes_par_ck'],
    ['tarifa com par', { parId: randomUUID() }, 'movimentacoes_par_ck'],
  ])('%s é recusado', async (_caso, dados, constraint) => {
    await esperarRecusa(empresa, [dados], recusa(constraint));
  });

  it.each<[string, string]>([
    ['tarifa', 'saida'],
    ['rendimento', 'entrada'],
    ['ajuste_saldo', 'entrada'],
    ['ajuste_saldo', 'saida'],
  ])('%s de %s é aceito', async (tipo, sentido) => {
    await expect(lancar(empresa, classificado({ tipo, sentido }))).resolves.toHaveLength(1);
  });

  it('o CHECK aceita os tipos do domínio, menos intragrupo (S9)', async () => {
    const { rows } = await dono.query<{ regra: string }>(
      `select pg_get_constraintdef(oid) as regra from pg_constraint where conname = 'movimentacoes_tipo_ck'`,
    );
    const doBanco = [...(rows[0]?.regra ?? '').matchAll(/'(\w+)'/g)].map(([, tipo]) => tipo).sort();
    expect(doBanco).toEqual(TIPOS_DE_MOVIMENTACAO.filter((tipo) => tipo !== 'intragrupo').sort());
  });

  it('a chave de idempotência não se repete na empresa; em outra, sim', async () => {
    const chave = randomUUID();
    await lancar(empresa, classificado({ chave }));
    const repetida = { code: '23505', constraint: 'movimentacoes_chave_idempotencia_uk' };
    await esperarRecusa(empresa, [classificado({ chave })], repetida);
    await expect(lancar(await criarEmpresaDoLivro(), classificado({ chave }))).resolves.toHaveLength(1);
  });
});

describe('movimentacoes: estorno (RN-04)', () => {
  async function novaTarifa(): Promise<NovoLancamento> {
    const tarifa = classificado({ id: randomUUID(), valor: '10.00' });
    await lancar(empresa, tarifa);
    return tarifa;
  }

  it('desfaz a original no mesmo dia e devolve o saldo', async () => {
    const antes = await saldoDe(empresa.contaId);
    const tarifa = await novaTarifa();
    await lancar(empresa, estornoDe(tarifa));
    expect(await saldoDe(empresa.contaId)).toBe(antes);
  });

  it('o segundo estorno da mesma linha é recusado', async () => {
    const tarifa = await novaTarifa();
    await lancar(empresa, estornoDe(tarifa));
    const repetido = { code: '23505', constraint: 'movimentacoes_estorno_de_uk' };
    await esperarRecusa(empresa, [estornoDe(tarifa)], repetido);
  });

  it('estorno de estorno é recusado', async () => {
    const estorno = { ...estornoDe(await novaTarifa()), id: randomUUID() };
    await lancar(empresa, estorno);
    await esperarRecusa(empresa, [estornoDe(estorno)], recusaCom('42501', 'estorno não se estorna'));
  });

  it.each<[string, () => NovoLancamento, string]>([
    ['outra conta', () => ({ contaId: empresa.outraContaId }), 'repete a conta e o valor'],
    ['outro valor', () => ({ valor: '9.99' }), 'repete a conta e o valor'],
    ['mesmo sentido', () => ({ sentido: 'saida' }), 'repete a conta e o valor'],
    ['data anterior', () => ({ data: '2026-12-09' }), 'não pode ser anterior'],
    ['par em quem não é transferência', () => ({ parId: randomUUID() }), 'só o estorno de transferência'],
  ])('com %s é recusado', async (_caso, dados, texto) => {
    const tarifa = await novaTarifa();
    await esperarRecusa(empresa, [estornoDe(tarifa, dados())], recusaCom('23514', texto));
  });

  it('estorno de uma perna sem par é recusado', async () => {
    const [saida, entrada] = transferencia(empresa);
    await lancar(empresa, saida, entrada);
    await esperarRecusa(empresa, [estornoDe(saida)], recusaCom('23514', 'só o estorno de transferência'));
  });
});

describe('movimentacoes: a conta', () => {
  it('data igual ao corte é aceita; um dia antes, recusada', async () => {
    await expect(lancar(empresa, classificado({ data: '2026-01-01' }))).resolves.toHaveLength(1);
    const antes = classificado({ data: '2025-12-31' });
    await esperarRecusa(empresa, [antes], recusaCom('23514', 'anterior ao saldo inicial'));
  });

  it('conta inativa não recebe nem estorno', async () => {
    const contaId = await inserirConta({ organizacaoId: empresa.organizacaoId });
    const tarifa = classificado({ id: randomUUID(), contaId });
    await lancar(empresa, tarifa);
    await dono.query(`update contas_financeiras set ativo = false where id = $1`, [contaId]);
    const inativa = recusaCom('42501', 'conta inativa');
    await esperarRecusa(empresa, [classificado({ contaId })], inativa);
    await esperarRecusa(empresa, [estornoDe(tarifa)], inativa);
  });

  it.each([0, 1])('na transferência, corte e inativa valem para as duas contas (perna %i)', async (perna) => {
    const nova = await criarEmpresaDoLivro();
    const contaId = [nova.contaId, nova.outraContaId][perna];
    const doPar = transferencia(nova).map((p) => ({ ...p, data: '2026-02-01' }));
    await dono.query(`update contas_financeiras set data_saldo_inicial = '2026-02-02' where id = $1`, [
      contaId,
    ]);
    await esperarRecusa(nova, doPar, recusaCom('23514', 'anterior ao saldo inicial'));
    await dono.query(
      `update contas_financeiras set data_saldo_inicial = '2026-01-01', ativo = false where id = $1`,
      [contaId],
    );
    await esperarRecusa(nova, doPar, recusaCom('42501', 'conta inativa'));
  });
});

describe('livro: imutável até para o dono', () => {
  it.each(['movimentacoes', 'movimentacao_alocacoes', 'movimentacao_classificacoes'])(
    '%s recusa UPDATE, DELETE e TRUNCATE',
    async (tabela) => {
      const alocacoes = [{ parcelaId: empresa.aPagar, principal: '10.00', juros: '1.00' }];
      const classificacoes = [{ componente: 'juros', valor: '1.00' }];
      const id = await lancarUm(empresa, { tipo: 'pagamento', valor: '11.00', alocacoes, classificacoes });
      const coluna = tabela === 'movimentacoes' ? 'id' : 'movimentacao_id';
      const imutavel = recusaCom('42501', `tabela ${tabela} é imutável`);
      const comandos = [
        `update ${tabela} set created_at = now() where ${coluna} = '${id}'`,
        `delete from ${tabela} where ${coluna} = '${id}'`,
        `truncate ${tabela} cascade`,
      ];
      for (const comando of comandos) await expect(dono.query(comando)).rejects.toMatchObject(imutavel);
    },
  );
});
