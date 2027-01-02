// S8.2 · migration 10 recorrencias: o client do Prisma grava com o GRANT por coluna. Ele envia sozinho os
// valores padrão do schema; se um deles ficar fora do GRANT, a API quebra e só o SQL puro passa.
import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import { Banco } from '../banco.js';
import { encerrarPools } from './cenario-de-cadastros.js';
import { criarEmpresaDeTitulos, situacaoDe } from './cenario-de-recorrencias.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');

afterAll(async () => {
  await banco.encerrar();
  await encerrarPools();
});

it('criar com rateio e valor, trocar o rateio, corrigir o valor e pausar pelo Prisma', async () => {
  const e = await criarEmpresaDeTitulos();
  const { organizacaoId, pessoaId, categoriaId, contaId, usuarioId } = e;
  const id = randomUUID();
  const inicio = new Date('2027-02-10');
  const parte = { organizacaoId, recorrenciaId: id };
  const destino = { ...parte, categoriaId, percentual: '100' };
  await banco.comTenant(e, async (tx) => {
    const quando = { frequencia: 'mensal', inicio, proximaData: inicio, antecedenciaDias: 5 };
    const modelo = { tipoTitulo: 'pagar', pessoaId, descricao: 'Aluguel', contaPrevistaId: contaId };
    await tx.recorrencia.create({ data: { id, organizacaoId, criadoPor: usuarioId, ...quando, ...modelo } });
    await tx.recorrenciaRateio.createMany({ data: [{ id: randomUUID(), ...destino }] });
    const valor = { ...parte, valor: '100.00', vigenteDesde: inicio, criadoPor: usuarioId };
    await tx.recorrenciaValor.create({ data: { id: randomUUID(), ...valor } });
  });
  await banco.comTenant(e, async (tx) => {
    await tx.recorrenciaRateio.deleteMany({ where: parte });
    await tx.recorrenciaRateio.create({ data: { id: randomUUID(), ...destino } });
    await tx.recorrenciaValor.updateMany({ where: parte, data: { valor: '120.00' } });
    const data = { status: 'pausada', versao: { increment: 1 }, updatedAt: new Date() };
    await tx.recorrencia.update({ where: { id }, data });
  });
  expect(await situacaoDe(id)).toMatchObject({ status: 'pausada', proxima: '2027-02-10', editores: [] });
});
