import { describe, expect, it } from 'vitest';
import { ErroConflito } from '../../../shared/errors/index.js';
import type { DadosDoCentroDeCusto } from '../repositories/centros-de-custo.repository.js';
import {
  conflitoDoCentroDeCusto,
  traduzindoConflitosDoCentro,
} from '../services/conflitos-do-centro-de-custo.js';
import {
  camposMudadosDoCentro,
  retratoDoCentro,
  retratoDosCamposDoCentro,
} from '../services/retratos-do-centro-de-custo.js';

const PAI = '019b0000-0000-7000-8000-0000000000c1';

const ATUAL: DadosDoCentroDeCusto = {
  id: '019b0000-0000-7000-8000-000000000001',
  codigo: 'ADM.RH',
  nome: 'Recursos humanos',
  paiId: PAI,
  ativo: true,
  versao: 3,
};

describe('camposMudadosDoCentro (ordem do cadastro: codigo, nome, paiId, ativo)', () => {
  it.each([
    ['nada', ATUAL, []],
    ['só o nome', { ...ATUAL, nome: 'RH' }, ['nome']],
    ['código e nome', { ...ATUAL, nome: 'RH', codigo: 'RH' }, ['codigo', 'nome']],
    ['o pai para a raiz', { ...ATUAL, paiId: null }, ['paiId']],
    ['a situação', { ...ATUAL, ativo: false }, ['ativo']],
  ])('%s', (_caso, novo, mudados) => {
    expect(camposMudadosDoCentro(ATUAL, novo)).toEqual(mudados);
  });
});

describe('retratos da auditoria (RN-18)', () => {
  it('retratoDosCamposDoCentro: só os campos dados e a versão', () => {
    expect(retratoDosCamposDoCentro(ATUAL, ['nome'])).toEqual({ nome: 'Recursos humanos', versao: 3 });
    expect(retratoDosCamposDoCentro({ ...ATUAL, paiId: null }, ['paiId'])).toEqual({
      paiId: null,
      versao: 3,
    });
  });

  it('retratoDoCentro: o centro inteiro, sem o id', () => {
    expect(retratoDoCentro(ATUAL)).toEqual({
      codigo: 'ADM.RH',
      nome: 'Recursos humanos',
      paiId: PAI,
      ativo: true,
      versao: 3,
    });
  });
});

const doAdapter = (originalCode: string, index: string): Error =>
  Object.assign(new Error('falha do banco'), {
    meta: { driverAdapterError: { cause: { originalCode, constraint: { index } } } },
  });

describe('conflitos do centro de custo (rede de segurança do 23505)', () => {
  it('centros_custo_codigo_uk → 409 centro_custo_codigo_existente', () => {
    expect(conflitoDoCentroDeCusto(doAdapter('23505', 'centros_custo_codigo_uk'))).toMatchObject({
      status: 409,
      codigo: 'centro_custo_codigo_existente',
    });
  });

  it.each([
    ['outro índice único', doAdapter('23505', 'categorias_codigo_uk')],
    ['o 23514 do gatilho', doAdapter('23514', 'centros_custo_codigo_uk')],
    ['Error comum', new Error('x')],
  ])('%s → null (segue como veio)', (_caso, erro) => {
    expect(conflitoDoCentroDeCusto(erro)).toBeNull();
  });

  it('traduzindoConflitosDoCentro troca o 23505 conhecido e repassa o resto', async () => {
    await expect(
      traduzindoConflitosDoCentro(async () => Promise.reject(doAdapter('23505', 'centros_custo_codigo_uk'))),
    ).rejects.toBeInstanceOf(ErroConflito);
    const outro = new Error('outro');
    await expect(traduzindoConflitosDoCentro(async () => Promise.reject(outro))).rejects.toBe(outro);
    await expect(traduzindoConflitosDoCentro(async () => Promise.resolve(7))).resolves.toBe(7);
  });
});
