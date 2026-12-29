// S6.4a · as peças da baixa juntas no Postgres real, sem rota: cenários B1, B3 e B6 (em centavos), a
// conferência antecipada e as recusas imediatas traduzidas.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { cancelarTitulo } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { estornoDe, lancarUm, saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { BaixaDaParcela } from '../../../domain/baixas/baixa-da-parcela.js';
import { criarLogger } from '../../../infra/logger.js';
import { mensagemDaChecagem } from '../../../infra/sqlstate/violacao-de-checagem.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { AlocacoesRepository } from '../../movimentacoes/repositories/alocacoes.repository.js';
import { CONFERENCIAS_DA_BAIXA } from '../../movimentacoes/repositories/fechamento-da-baixa.repository.js';
import { MovimentacoesRepository } from '../../movimentacoes/repositories/movimentacoes.repository.js';
import {
  CHECAGENS_DO_LIVRO,
  RECUSAS_DO_LIVRO,
  REPETIDOS_DO_ESTORNO,
  REPETIDOS_DO_LIVRO,
  traduzindoRecusasDoLivro,
} from '../../movimentacoes/services/recusas-do-livro.js';
import { baixar, cenaDaBaixa, type CenaDaBaixa } from './cenario-de-baixa-montada.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const logs: string[] = [];
const logger = criarLogger('warn', { write: (linha: string) => logs.push(linha) });
beforeEach(() => {
  logs.length = 0;
});

const INTEGRAL = { data: '2027-03-01', pago: 100_000n };
const PARCIAL = { data: '2027-03-01', pago: 40_000n };

async function situacaoDe(cena: CenaDaBaixa): Promise<object> {
  const { rows } = await dono.query<object>(
    `select t.status as titulo, p.status as parcela, p.valor_baixado::text as baixado
       from titulos t join parcelas p on p.titulo_id = t.id where t.id = $1`,
    [cena.tituloId],
  );
  return { ...rows[0], saldo: await saldoDe(cena.contaId) };
}

async function classificacoesDe(movimentacaoId: string): Promise<Record<string, string>> {
  const { rows } = await dono.query<{ funcao: string; valor: string }>(
    `select g.funcao, c.valor::text as valor from movimentacao_classificacoes c
       join categorias g on g.id = c.categoria_id
      where c.movimentacao_id = $1 and c.centro_custo_id is null`,
    [movimentacaoId],
  );
  return Object.fromEntries(rows.map(({ funcao, valor }) => [funcao, valor]));
}

/** Uma escrita solta como a aplicação (RLS da empresa do cenário). */
async function executarComo(cena: CenaDaBaixa, sql: Prisma.Sql): Promise<number> {
  return banco.comTenant(cena, async (tx) => tx.$executeRaw(sql));
}

const INTOCADA = { titulo: 'aberto', parcela: 'aberta', baixado: '0.00', saldo: '10000.00' };

describe('baixa montada', () => {
  it('B1: integral no vencimento, sem classificação', async () => {
    const cena = await cenaDaBaixa();
    const id = await baixar(cena, INTEGRAL, logger);
    expect(await situacaoDe(cena)).toEqual({
      titulo: 'liquidado',
      parcela: 'liquidada',
      baixado: '1000.00',
      saldo: '9000.00',
    });
    expect(await classificacoesDe(id)).toEqual({});
  });

  it('B2 e B3: parcial e depois o resto com encargos', async () => {
    const cena = await cenaDaBaixa();
    await baixar(cena, PARCIAL, logger);
    expect(await situacaoDe(cena)).toEqual({
      titulo: 'aberto',
      parcela: 'parcial',
      baixado: '400.00',
      saldo: '9600.00',
    });
    const resto = { data: '2027-03-11', pago: 61_400n, multa: 1_200n, juros: 200n };
    const id = await baixar(cena, resto, logger);
    expect(await situacaoDe(cena)).toEqual({
      titulo: 'liquidado',
      parcela: 'liquidada',
      baixado: '1000.00',
      saldo: '8986.00',
    });
    expect(await classificacoesDe(id)).toEqual({ multa_paga: '12.00', juros_pagos: '2.00' });
  });

  it('B6: multa, juros e desconto na mesma baixa', async () => {
    const cena = await cenaDaBaixa();
    const pedido = { data: '2027-03-11', pago: 101_333n, multa: 2_000n, juros: 333n, desconto: 1_000n };
    const id = await baixar(cena, pedido, logger);
    expect(await situacaoDe(cena)).toEqual({
      titulo: 'liquidado',
      parcela: 'liquidada',
      baixado: '1000.00',
      saldo: '8986.67',
    });
    expect(await classificacoesDe(id)).toEqual({
      multa_paga: '20.00',
      juros_pagos: '3.33',
      desconto_obtido: '10.00',
    });
  });

  it('a receber com encargos: entra na conta, nas categorias de recebimento', async () => {
    const cena = await cenaDaBaixa('receber');
    const pedido = { data: '2027-03-11', pago: 101_333n, multa: 2_000n, juros: 333n, desconto: 1_000n };
    const id = await baixar(cena, pedido, logger);
    expect(await situacaoDe(cena)).toEqual({
      titulo: 'liquidado',
      parcela: 'liquidada',
      baixado: '1000.00',
      saldo: '11013.33',
    });
    expect(await classificacoesDe(id)).toEqual({
      multa_recebida: '20.00',
      juros_recebidos: '3.33',
      desconto_concedido: '10.00',
    });
  });

  it('conferência adiada quebrada: sobe como erro interno, sem aviso, e nada fica', async () => {
    const cena = await cenaDaBaixa();
    const erro: unknown = await baixar(cena, { ...PARCIAL, semParcela: true }, logger).catch(
      (e: unknown) => e,
    );
    expect(mensagemDaChecagem(erro)).toMatch(/^parcelas: valor_baixado diferente/);
    expect(erro).not.toHaveProperty('codigo');
    expect(logs).toEqual([]);
    expect(await situacaoDe(cena)).toEqual(INTOCADA);
  });
});

describe('AlocacoesRepository e MovimentacoesRepository', () => {
  const alocacoes = new AlocacoesRepository();
  const livro = new MovimentacoesRepository();
  const emTexto = ({ principal, multa, juros, data }: BaixaDaParcela): string[] => [
    principal.paraDecimal(),
    multa.paraDecimal(),
    juros.paraDecimal(),
    data.paraTexto(),
  ];

  it('as baixas de cada parcela, sem as estornadas, por data e só da empresa da sessão', async () => {
    const [cena, outra] = [await cenaDaBaixa(), await cenaDaBaixa()];
    const ler = async (ator: CenaDaBaixa): Promise<string[][]> => {
      const { organizacaoId, parcelaId } = cena;
      const parcelas = { organizacaoId, parcelaIds: [parcelaId, outra.parcelaId] };
      const lidas = await banco.comTenant(ator, async (tx) =>
        alocacoes.naoEstornadasPorParcela(tx, parcelas),
      );
      expect(lidas.get(outra.parcelaId)).toEqual([]);
      return (lidas.get(parcelaId) ?? []).map(emTexto);
    };
    await baixar(cena, { data: '2027-03-11', pago: 11_000n, multa: 700n, juros: 300n }, logger);
    await baixar(cena, { data: '2027-03-05', pago: 5_000n }, logger);
    const estornada = await baixar(cena, { data: '2027-03-08', pago: 2_000n }, logger);
    await lancarUm(cena, estornoDe({ id: estornada, valor: '20.00' }, { data: '2027-03-09' }));
    expect(await ler(cena)).toEqual([
      ['50.00', '0.00', '0.00', '2027-03-05'],
      ['100.00', '7.00', '3.00', '2027-03-11'],
    ]);
    expect(await ler(outra)).toEqual([]);
  });

  it('acha a movimentação pela chave, com o que se compara, só na empresa dela', async () => {
    const [cena, outra] = [await cenaDaBaixa(), await cenaDaBaixa()];
    const valores = { pago: 11_000n, multa: 700n, juros: 300n, desconto: 500n };
    const id = await baixar(cena, { data: '2027-03-11', chave: 'chave-da-baixa', ...valores }, logger);
    const buscar = async (ator: CenaDaBaixa, chaveIdempotencia: string): Promise<unknown> => {
      const chave = { organizacaoId: cena.organizacaoId, chaveIdempotencia };
      return banco.comTenant(ator, async (tx) => livro.buscarPorChave(tx, chave));
    };
    const alocacao = { principal: '105.00', multa: '7.00', juros: '3.00', desconto: '5.00' };
    expect(JSON.parse(JSON.stringify(await buscar(cena, 'chave-da-baixa')))).toEqual({
      id,
      tipo: 'pagamento',
      sentido: 'saida',
      contaId: cena.contaId,
      dataEfetiva: '2027-03-11',
      valor: '110.00',
      descricao: 'Baixa',
      pessoaId: cena.pessoaId,
      estornoDeId: null,
      estornoId: null,
      parId: null,
      alocacoes: [{ parcelaId: cena.parcelaId, ...alocacao }],
    });
    expect(await buscar(cena, 'outra-chave')).toBeNull();
    expect(await buscar(outra, 'chave-da-baixa')).toBeNull();
  });
});

describe('o banco tem o que o código cita', () => {
  /** Adiadas das tabelas que a baixa grava e que ela não dispara. */
  const FORA_DA_BAIXA = {
    parcelas_titulo_coerente: 'só INSERT ou DELETE de parcela',
    titulos_cancelado_sem_parcela_viva: 'só título que vai a cancelado',
    titulos_aprovacao_coerente: 'só título que vai a aguardando_aprovacao, rejeitado ou cancelado',
  };

  it('toda conferência adiada das tabelas da baixa é antecipada ou excluída de propósito', async () => {
    const { rows } = await dono.query<{ nome: string }>(
      `select tgname as nome from pg_trigger
        where tginitdeferred and not tgisinternal
          and tgrelid in ('titulos'::regclass, 'parcelas'::regclass, 'movimentacoes'::regclass,
                          'movimentacao_alocacoes'::regclass, 'movimentacao_classificacoes'::regclass)`,
    );
    const conhecidas = [...CONFERENCIAS_DA_BAIXA, ...Object.keys(FORA_DA_BAIXA)];
    expect(rows.map(({ nome }) => nome).sort()).toEqual(conhecidas.sort());
  });

  it('cada texto traduzido está numa função de gatilho, e os índices dos repetidos existem', async () => {
    const { rows } = await dono.query<{ corpo: string }>(
      `select string_agg(prosrc, ' ') as corpo from pg_proc
        where proname in ('movimentacoes_lancar', 'parcelas_baixa', 'movimentacoes_nao_conciliada')`,
    );
    const corpo = rows[0]?.corpo ?? '';
    const textos = [...RECUSAS_DO_LIVRO.keys(), ...CHECAGENS_DO_LIVRO.keys()];
    expect(textos.filter((texto) => !corpo.includes(`'${texto}'`))).toEqual([]);
    const nomes = new Set([...REPETIDOS_DO_LIVRO.keys(), ...REPETIDOS_DO_ESTORNO.keys()]);
    const indices = await dono.query(`select 1 from pg_indexes where indexname = any($1)`, [[...nomes]]);
    expect(indices.rowCount).toBe(nomes.size);
  });
});

describe('recusas imediatas', () => {
  function esperarAviso(cena: CenaDaBaixa, recusa: string): void {
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0] ?? '')).toMatchObject({ level: 40, tituloIds: [cena.tituloId], recusa });
  }

  it('conta inativa → 422 conta_inativa', async () => {
    const cena = await cenaDaBaixa();
    await dono.query('update contas_financeiras set ativo = false where id = $1', [cena.contaId]);
    const erro = { status: 422, codigo: 'conta_inativa' };
    await expect(baixar(cena, PARCIAL, logger)).rejects.toMatchObject(erro);
    expect(await situacaoDe(cena)).toEqual(INTOCADA);
    esperarAviso(cena, 'movimentacoes: conta inativa não recebe movimentação');
  });

  it('antes do saldo inicial da conta → 422 movimentacao_antes_do_corte', async () => {
    const erro = { status: 422, codigo: 'movimentacao_antes_do_corte' };
    const antes = { ...PARCIAL, data: '2025-12-31' };
    const cena = await cenaDaBaixa();
    await expect(baixar(cena, antes, logger)).rejects.toMatchObject(erro);
    esperarAviso(cena, 'movimentacoes: data efetiva anterior ao saldo inicial da conta');
  });

  it('saldo que não cabe → 422 saldo_fora_do_limite', async () => {
    const cena = await cenaDaBaixa();
    const saldoInicial = '-9999999999999.99';
    const contaId = await inserirConta({
      organizacaoId: cena.organizacaoId,
      saldoInicial,
      saldoAtual: saldoInicial,
    });
    const erro = { status: 422, codigo: 'saldo_fora_do_limite' };
    await expect(baixar({ ...cena, contaId }, PARCIAL, logger)).rejects.toMatchObject(erro);
  });

  it('chave repetida na empresa → 409 baixa_ja_registrada; em outra empresa, vale', async () => {
    const [cena, outra] = [await cenaDaBaixa(), await cenaDaBaixa()];
    const pedido = { ...PARCIAL, chave: 'chave-repetida' };
    await baixar(cena, pedido, logger);
    const erro = { status: 409, codigo: 'baixa_ja_registrada' };
    await expect(baixar(cena, pedido, logger)).rejects.toMatchObject(erro);
    expect(await situacaoDe(cena)).toMatchObject({ baixado: '400.00', saldo: '9600.00' });
    await expect(baixar(outra, pedido, logger)).resolves.toBeTypeOf('string');
    expect(logs).toEqual([]);
  });

  /** O executor confere o status antes: o gatilho só é alcançado por SQL direto. */
  it('valor_baixado com o título cancelado → 409 estado_alterado, com aviso', async () => {
    const cena = await cenaDaBaixa();
    await cancelarTitulo(cena.tituloId);
    const subir = Prisma.sql`update parcelas set valor_baixado = 1 where id = ${cena.parcelaId}::uuid`;
    const alvo = { tituloIds: [cena.tituloId] };
    const traducao = { logger, repetidos: REPETIDOS_DO_LIVRO, alvo };
    const gravacao = traduzindoRecusasDoLivro(traducao, async () => executarComo(cena, subir));
    await expect(gravacao).rejects.toMatchObject({ status: 409, codigo: 'estado_alterado' });
    esperarAviso(cena, 'parcelas: valor_baixado só aumenta com o título aberto');
  });
});
