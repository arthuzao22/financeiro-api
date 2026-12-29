// S7.7a (QA) · as recusas do Postgres de verdade, pelo Prisma e sem a conferência do service: cada texto e cada
// índice que os três tradutores citam sai do gatilho como eles esperam. Um texto mudado na migration, ou um erro
// de digitação no código, viraria 500 na corrida que só o banco pega.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  criarEmpresaDeConciliacoes,
  type EmpresaDeConciliacoes,
  linhaDe,
  movimentacaoDe,
  parConciliado,
} from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import {
  type Colunas,
  desfazendo,
  hashDe,
  importar,
  mudarConta,
  naSessao,
  prepararImportacao,
  statusDe,
} from '../../../infra/db/__tests__/cenario-de-extratos.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { mensagemDaChecagem } from '../../../infra/sqlstate/violacao-de-checagem.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { venceu } from '../../extratos/__tests__/apoio-das-acoes.js';
import { ImportacoesRepository } from '../../extratos/repositories/importacoes.repository.js';
import { traduzindoRecusasDaImportacao } from '../../extratos/services/recusas-da-importacao.js';
import {
  REPETIDOS_DO_ESTORNO,
  traduzindoRecusasDoLivro,
} from '../../movimentacoes/services/recusas-do-livro.js';
import { ConciliacoesRepository } from '../repositories/conciliacoes.repository.js';
import { traduzindoRecusasDaConciliacao } from '../services/recusas-da-conciliacao.js';
import { ativasNa } from './apoio-da-conciliacao.js';

let e: EmpresaDeConciliacoes;
beforeEach(async () => {
  e = await criarEmpresaDeConciliacoes();
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const comoApp = async (escrita: (tx: Tx) => Promise<unknown>): Promise<unknown> =>
  banco.comTenant(e, escrita);

describe('traduzindoRecusasDaConciliacao', () => {
  const conciliacoes = new ConciliacoesRepository(() => novoUuidV7());
  const gravar = async (
    linhaIds: readonly string[],
    movimentacaoIds: readonly string[],
  ): Promise<unknown> => {
    const { organizacaoId, contaId, usuarioId: criadaPor } = e;
    const nova = { id: novoUuidV7(), organizacaoId, contaId, criadaPor, linhaIds, movimentacaoIds };
    return traduzindoRecusasDaConciliacao(async () =>
      comoApp(async (tx) => {
        await conciliacoes.criar(tx, nova);
        await conciliacoes.conferir(tx);
      }),
    );
  };

  it('conta inativa → 422 conta_inativa', async () => {
    const [linha, mov] = [await linhaDe(e, '-1.00'), await movimentacaoDe(e, '-1.00')];
    await mudarConta(e.contaId, { ativo: false }, dono);
    await expect(gravar([linha], [mov])).rejects.toMatchObject({ status: 422, codigo: 'conta_inativa' });
    expect(await ativasNa(e.organizacaoId)).toBe(0);
  });

  it('linha anulada → 422 extrato_linha_anulada, dentro da transação', async () => {
    const importacaoId = await importar(e, [{ valor: '-1.00' }]);
    const { rows } = await dono.query<{ id: string }>(
      'select id from extrato_linhas where importacao_id = $1',
      [importacaoId],
    );
    await naSessao(e, desfazendo(e, importacaoId));
    const gravacao = gravar([rows[0]?.id ?? ''], [await movimentacaoDe(e, '-1.00')]);
    await expect(gravacao).rejects.toMatchObject({ status: 422, codigo: 'extrato_linha_anulada' });
    expect(await ativasNa(e.organizacaoId)).toBe(0);
  });

  it('linha ou movimentação em outra ativa → 409 de cada uma', async () => {
    const { linhas, movimentacaoId } = await parConciliado(e, '-1.00');
    await expect(gravar(linhas, [await movimentacaoDe(e, '-1.00')])).rejects.toMatchObject({
      status: 409,
      codigo: 'linha_ja_conciliada',
    });
    await expect(gravar([await linhaDe(e, '-1.00')], [movimentacaoId])).rejects.toMatchObject({
      status: 409,
      codigo: 'movimentacao_ja_conciliada',
    });
    expect(await ativasNa(e.organizacaoId)).toBe(1);
  });

  it('RN-20: soma diferente é defeito nosso: passa como veio (500), e nada fica', async () => {
    const lados = [[await linhaDe(e, '-1.00')], [await movimentacaoDe(e, '-1.01')]] as const;
    const erro: unknown = await gravar(...lados).catch((recusa: unknown) => recusa);
    expect(mensagemDaChecagem(erro)).toBe(
      'conciliacoes: a soma das linhas do extrato não é igual à das movimentações',
    );
    expect(erro).not.toHaveProperty('codigo');
    expect(await ativasNa(e.organizacaoId)).toBe(0);
  });
});

it('traduzindoRecusasDoLivro: D83 k, estorno de conciliada → 422 movimentacao_conciliada, com aviso', async () => {
  const { movimentacaoId } = await parConciliado(e, '-1.00');
  const avisos: unknown[] = [];
  const logger = { warn: (dados: unknown): number => avisos.push(dados) };
  const gravacao = traduzindoRecusasDoLivro(
    { logger, repetidos: REPETIDOS_DO_ESTORNO, alvo: { movimentacaoId } },
    async () =>
      comoApp(
        async (tx) => tx.$executeRaw`
          insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                     estorno_de_id, origem, chave_idempotencia, criado_por, pessoa_id)
          select gen_random_uuid(), organizacao_id, conta_id, data_efetiva, valor, 'entrada', 'estorno', 'Estorno',
                 id, 'manual', 'estorno de ' || id, criado_por, pessoa_id
            from movimentacoes where id = ${movimentacaoId}::uuid`,
      ),
  );
  await expect(gravacao).rejects.toMatchObject({ status: 422, codigo: 'movimentacao_conciliada' });
  const recusa = 'movimentacoes: movimentação conciliada não se estorna; desfaça a conciliação antes';
  expect(avisos).toEqual([{ movimentacaoId, recusa, codigo: 'movimentacao_conciliada' }]);
});

describe('traduzindoRecusasDaImportacao', () => {
  const repositorio = new ImportacoesRepository();
  const abrir = async (tx: Tx): Promise<void> => {
    const { organizacaoId, contaId, arquivoId, usuarioId: criadaPor } = e;
    const nova = { id: novoUuidV7(), organizacaoId, contaId, arquivoId, criadaPor };
    await repositorio.criar(tx, { ...nova, formato: 'ofx', mapeamento: null });
  };
  const desfazer =
    (id: string) =>
    async (tx: Tx): Promise<unknown> =>
      tx.$executeRaw`update importacoes_extrato
                        set status = 'desfeita', desfeita_por = ${e.usuarioId}::uuid,
                            justificativa_desfazer = 'Importada na conta errada'
                      where id = ${id}::uuid`;
  const confirmar =
    (id: string) =>
    async (tx: Tx): Promise<unknown> => {
      await tx.$executeRaw`update importacoes_extrato
                              set status = 'confirmada', confirmada_por = ${e.usuarioId}::uuid
                            where id = ${id}::uuid`;
      return tx.$executeRaw`
        insert into extrato_linhas (id, organizacao_id, conta_id, importacao_id, posicao, data, valor, descricao,
                                    documento, fitid, impressao_digital, ocorrencia)
        select l.id, l.organizacao_id, i.conta_id, l.importacao_id, l.posicao, l.data, l.valor, l.descricao,
               l.documento, l.fitid, l.impressao_digital, l.ocorrencia
          from importacao_linhas l join importacoes_extrato i on i.id = l.importacao_id
         where l.importacao_id = ${id}::uuid`;
    };
  const recusa = async (escrita: (tx: Tx) => Promise<unknown>): Promise<unknown> =>
    traduzindoRecusasDaImportacao(async () => comoApp(escrita)).then(
      () => 'gravou',
      (erro: unknown) => erro,
    );

  it('D97: linha conciliada → 422 importacao_com_conciliacao, e a importação fica como estava', async () => {
    const { importacaoId } = await parConciliado(e, '-1.00');
    expect(await recusa(desfazer(importacaoId))).toMatchObject({
      status: 422,
      codigo: 'importacao_com_conciliacao',
    });
    expect(await statusDe(importacaoId)).toBe('confirmada');
  });

  it('outra aberta na conta: ao desfazer e ao abrir → 409 importacao_em_andamento', async () => {
    const feita = await importar(e);
    await prepararImportacao(e);
    const emAndamento = { status: 409, codigo: 'importacao_em_andamento' };
    expect(await recusa(desfazer(feita))).toMatchObject(emAndamento);
    expect(await recusa(abrir)).toMatchObject(emAndamento);
  });

  it('a que não venceu não expira → 409; a vencida não se confirma → 422 importacao_expirada', async () => {
    const id = await prepararImportacao(e);
    const expirar = async (tx: Tx): Promise<unknown> =>
      tx.$executeRaw`update importacoes_extrato set status = 'expirada' where id = ${id}::uuid`;
    expect(await recusa(expirar)).toMatchObject({ status: 409, codigo: 'importacao_em_andamento' });
    await venceu(id);
    expect(await recusa(confirmar(id))).toMatchObject({ status: 422, codigo: 'importacao_expirada' });
  });

  it('conta inativa → 422 conta_nao_aceita_extrato', async () => {
    await mudarConta(e.contaId, { ativo: false }, dono);
    expect(await recusa(abrir)).toMatchObject({ status: 422, codigo: 'conta_nao_aceita_extrato' });
  });

  it.each<[string, Colunas]>([
    ['FITID repetido', { fitid: 'F1' }],
    ['impressão digital repetida', { impressao_digital: hashDe('a mesma') }],
    ['antes do corte', { data: '2025-12-31' }],
  ])('%s ao levar ao extrato → 409 previa_desatualizada', async (caso, colunas) => {
    if (caso !== 'antes do corte') await importar(e, [colunas]);
    const id = await prepararImportacao(e, [colunas]);
    expect(await recusa(confirmar(id))).toMatchObject({ status: 409, codigo: 'previa_desatualizada' });
  });
});
