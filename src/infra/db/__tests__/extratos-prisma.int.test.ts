// S7.2a · migration 09 extratos: o client do Prisma grava com o GRANT por coluna. Ele envia sozinho os
// valores padrão do schema; se um deles ficar fora do GRANT, a API quebra e só o SQL puro passa.
import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import { Banco } from '../banco.js';
import { encerrarPools } from './cenario-de-cadastros.js';
import { criarEmpresaDeExtratos, extratoDe, hashDe } from './cenario-de-extratos.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');

afterAll(async () => {
  await banco.encerrar();
  await encerrarPools();
});

it('importação, prévia, confirmação e desfazer pelo Prisma', async () => {
  const e = await criarEmpresaDeExtratos();
  const { organizacaoId, contaId, arquivoId, usuarioId } = e;
  const id = randomUUID();
  const comum = { id: randomUUID(), organizacaoId, importacaoId: id, posicao: 1, descricao: '' };
  const conteudo = { data: new Date('2026-12-10'), valor: '-1.00', fitid: 'P1' };
  const linha = { ...comum, ...conteudo, impressaoDigital: hashDe('p1'), ocorrencia: 1 };
  await banco.comTenant(e, async (tx) => {
    const nova = { id, organizacaoId, contaId, arquivoId, formato: 'ofx', criadaPor: usuarioId };
    await tx.importacaoExtrato.create({ data: nova });
    await tx.importacaoLinha.createMany({ data: [{ ...linha, situacao: 'nova' }] });
    const contasDoArquivo = { lida: null, outras: [] };
    const lida = { status: 'pronta', contaSituacao: 'confere', contasDoArquivo, novas: 1 };
    await tx.importacaoExtrato.update({ where: { id }, data: { ...lida, updatedAt: new Date() } });
  });
  await banco.comTenant(e, async (tx) => {
    const data = { status: 'confirmada', confirmadaPor: usuarioId };
    await tx.importacaoExtrato.update({ where: { id }, data });
    await tx.extratoLinha.createMany({ data: [{ ...linha, contaId }] });
  });
  expect(await extratoDe(id)).toEqual([{ posicao: 1, valor: '-1.00', fitid: 'P1', anulada: false }]);
  const desfazer = { status: 'desfeita', desfeitaPor: usuarioId, justificativaDesfazer: 'Conta errada' };
  await banco.comTenant(e, async (tx) => tx.importacaoExtrato.update({ where: { id }, data: desfazer }));
  expect(await extratoDe(id)).toMatchObject([{ anulada: true }]);
});

it('mapeamento de CSV: criar e alterar pelo Prisma', async () => {
  const e = await criarEmpresaDeExtratos();
  const { organizacaoId, contaId } = e;
  const id = randomUUID();
  const mapeamento = await banco.comTenant(e, async (tx) => {
    await tx.mapeamentoCsv.create({ data: { id, organizacaoId, contaId, nome: 'Banco Azul', config: {} } });
    const data = { ativo: false, versao: { increment: 1 } };
    return tx.mapeamentoCsv.update({ where: { id }, data });
  });
  expect(mapeamento).toMatchObject({ ativo: false, versao: 2 });
});
