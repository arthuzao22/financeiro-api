// S7.5 · /mapeamentos-csv pela rota: cadastro, nome repetido, recusas, acesso e auditoria.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MODELO_GENERICO } from '../../../domain/extratos/csv/modelo-generico.js';
import { dono, encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroSemRequestId } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { MapeamentoCsvSchema } from '../openapi/mapeamentos-csv.respostas.js';
import {
  auditoriasDe,
  type Bancada,
  type Cena,
  encerrarBancadas,
  novaBancada,
  novaCena,
  sessaoCom,
} from './apoio-das-importacoes.js';
import {
  alterarModelo,
  alterarModeloOk,
  criarModelo,
  criarModeloOk,
  GENERICO,
  lerModelos,
  modeloDe,
} from './apoio-do-csv.js';

let bancada: Bancada;
beforeAll(() => {
  bancada = novaBancada();
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

const quantos = async ({ organizacaoId }: Cena): Promise<number> => {
  const { rows } = await dono.query<{ n: number }>(
    'select count(*)::int as n from mapeamentos_csv where organizacao_id = $1',
    [organizacaoId],
  );
  return rows[0]?.n ?? -1;
};

const nomes = async (cena: Cena, consulta: string): Promise<unknown> => {
  const resposta = await lerModelos(cena, consulta);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  const { dados } = z.object({ dados: z.array(MapeamentoCsvSchema) }).parse(resposta.body);
  return dados.map(({ nome }) => nome);
};

describe('cadastro', () => {
  it('cria, lê, altera e desativa, com a versão e a auditoria do que mudou (RN-18)', async () => {
    const cena = await novaCena(bancada);
    const criado = await criarModeloOk(cena, { contaId: cena.contaId });
    expect(criado).toMatchObject({
      contaId: cena.contaId,
      nome: 'Banco fictício',
      config: GENERICO,
      ativo: true,
      versao: 1,
      acoesPermitidas: ['alterar', 'desativar'],
    });
    const { id } = criado;
    expect(modeloDe(await lerModelos(cena, `/${id}`))).toEqual(criado);

    const config = { ...GENERICO, separador: '\t' };
    const alterado = await alterarModeloOk(cena, { id, versao: 1, nome: 'Outro', config });
    expect(alterado).toMatchObject({ nome: 'Outro', config, versao: 2 });
    const inativo = await alterarModeloOk(cena, { id, versao: 2, ativo: false });
    expect(inativo).toMatchObject({ ativo: false, versao: 3, acoesPermitidas: ['alterar', 'ativar'] });

    const usuario = cena.usuarioId;
    const daCriacao = { contaId: cena.contaId, nome: 'Banco fictício', config: GENERICO, ativo: true };
    expect(await auditoriasDe(id)).toEqual([
      { acao: 'mapeamento_csv.criar', usuario, antes: null, depois: { ...daCriacao, versao: 1 } },
      {
        acao: 'mapeamento_csv.alterar',
        usuario,
        antes: { nome: 'Banco fictício', config: GENERICO, versao: 1 },
        depois: { nome: 'Outro', config, versao: 2 },
      },
      {
        acao: 'mapeamento_csv.alterar',
        usuario,
        antes: { ativo: true, versao: 2 },
        depois: { ativo: false, versao: 3 },
      },
    ]);
  });

  it('sem mudança real devolve o atual, sem gravar nem auditar', async () => {
    const cena = await novaCena(bancada);
    const criado = await criarModeloOk(cena);
    const { id, nome } = criado;
    expect(await alterarModeloOk(cena, { id, versao: 1, nome, config: GENERICO, ativo: true })).toEqual(
      criado,
    );
    expect(await auditoriasDe(id)).toHaveLength(1);
  });

  it('o genérico vem do código e não grava nada na empresa', async () => {
    const cena = await novaCena(bancada);
    const resposta = await lerModelos(cena, '/generico');
    expect([resposta.status, resposta.body]).toEqual([200, { dados: MODELO_GENERICO }]);
    expect(await quantos(cena)).toBe(0);
  });

  it('lista por nome; com contaId, os da conta e os gerais; com ativo, só a situação', async () => {
    const cena = await novaCena(bancada);
    const geral = await criarModeloOk(cena, { nome: 'geral' });
    await criarModeloOk(cena, { nome: 'Da conta', contaId: cena.contaId });
    await criarModeloOk(cena, { nome: 'Alheia', contaId: cena.outraContaId });
    await alterarModeloOk(cena, { id: geral.id, versao: 1, ativo: false });
    expect(await nomes(cena, '')).toEqual(['Alheia', 'Da conta', 'geral']);
    expect(await nomes(cena, `?contaId=${cena.contaId}`)).toEqual(['Da conta', 'geral']);
    expect(await nomes(cena, `?contaId=${cena.contaId}&ativo=true`)).toEqual(['Da conta']);
    expect(await nomes(cena, '?ativo=false')).toEqual(['geral']);
  });

  it('a mesma chave devolve o mesmo modelo', async () => {
    const cena = await novaCena(bancada);
    const chave = novaChave('mapeamento');
    const primeira = await criarModelo(cena, {}, { chave });
    const repetida = await criarModelo(cena, {}, { chave });
    expect([repetida.status, repetida.body]).toEqual([201, primeira.body]);
    expect(await quantos(cena)).toBe(1);
  });
});

describe('recusas', () => {
  it('409 com nome repetido entre os ativos da mesma conta, também ao renomear e reativar', async () => {
    const cena = await novaCena(bancada);
    const { id } = await criarModeloOk(cena, { nome: 'Extrato' });
    const existente = [409, 'mapeamento_csv_nome_existente'];
    const repetido = await criarModelo(cena, { nome: 'EXTRATO' });
    expect([repetido.status, erroSemRequestId(repetido).codigo]).toEqual(existente);
    // O mesmo nome serve numa conta e entre os gerais.
    await criarModeloOk(cena, { nome: 'Extrato', contaId: cena.contaId });

    const outro = await criarModeloOk(cena, { nome: 'Outro' });
    const renomeado = await alterarModelo(cena, { id: outro.id, versao: 1, nome: 'extrato' });
    expect([renomeado.status, erroSemRequestId(renomeado).codigo]).toEqual(existente);

    await alterarModeloOk(cena, { id, versao: 1, ativo: false });
    await criarModeloOk(cena, { nome: 'Extrato' });
    const reativado = await alterarModelo(cena, { id, versao: 2, ativo: true });
    expect([reativado.status, erroSemRequestId(reativado).codigo]).toEqual(existente);
  });

  it('422: conta inexistente, de outra empresa, inativa ou caixa', async () => {
    const [cena, outra] = [await novaCena(bancada), await novaCena(bancada)];
    const caixa = await inserirConta({ organizacaoId: cena.organizacaoId });
    await dono.query('update contas_financeiras set ativo = false where id = $1', [cena.outraContaId]);
    const casos = [
      [cena.organizacaoId, 'conta_inexistente'],
      [outra.contaId, 'conta_inexistente'],
      [cena.outraContaId, 'conta_inativa'],
      [caixa, 'conta_nao_aceita_extrato'],
    ];
    for (const [contaId, codigo] of casos) {
      const resposta = await criarModelo(cena, { contaId });
      expect(resposta.status).toBe(422);
      expect(erroSemRequestId(resposta)).toMatchObject({ codigo, detalhes: { contaId } });
    }
    expect(await quantos(cena)).toBe(0);
  });

  it('422 com a coluna em dois papéis, ao criar e ao alterar; 400 com a config fora do formato', async () => {
    const cena = await novaCena(bancada);
    const config = { ...GENERICO, valor: { modo: 'com_sinal', coluna: 'Data' } };
    const { id } = await criarModeloOk(cena);
    for (const resposta of [
      await criarModelo(cena, { nome: 'B', config }),
      await alterarModelo(cena, { id, versao: 1, config }),
    ]) {
      expect(resposta.status).toBe(422);
      expect(erroSemRequestId(resposta)).toMatchObject({
        codigo: 'mapeamento_csv_coluna_em_conflito',
        detalhes: { coluna: 'Data' },
      });
    }
    const invalida = await criarModelo(cena, { nome: 'B', config: { ...GENERICO, separador: '#' } });
    expect([invalida.status, erroSemRequestId(invalida).codigo]).toEqual([400, 'validacao']);
  });

  it('409 com versão velha; duas alterações simultâneas: só uma grava', async () => {
    const cena = await novaCena(bancada);
    const { id } = await criarModeloOk(cena);
    const respostas = await Promise.all(
      ['A', 'B'].map(async (nome) => alterarModelo(cena, { id, versao: 1, nome })),
    );
    expect(respostas.map(({ status }) => status).sort()).toEqual([200, 409]);
    const velha = await alterarModelo(cena, { id, versao: 1, nome: 'C' });
    expect(erroSemRequestId(velha)).toMatchObject({ codigo: 'estado_alterado', detalhes: { versao: 2 } });
  });
});

describe('acesso', () => {
  it('403 sem extratos.importar e sem o módulo bancário', async () => {
    const cena = await novaCena(bancada);
    const sessao = await sessaoCom(cena, { papel: 'operador' });
    const { id } = await criarModeloOk(cena);
    for (const resposta of [
      await lerModelos(cena, '', { sessao }),
      await lerModelos(cena, '/generico', { sessao }),
      await lerModelos(cena, `/${id}`, { sessao }),
      await criarModelo(cena, {}, { sessao }),
      await alterarModelo(cena, { id, versao: 1, ativo: false }, { sessao }),
    ]) {
      expect([resposta.status, erroSemRequestId(resposta).codigo]).toEqual([403, 'sem_permissao']);
    }
    const semModulo = await criarModelo(await novaCena(bancada, []));
    expect([semModulo.status, erroSemRequestId(semModulo).codigo]).toEqual([403, 'modulo_inativo']);
  });

  it('o modelo de outra empresa não aparece: 404 e fora da lista', async () => {
    const [cena, outra] = [await novaCena(bancada), await novaCena(bancada)];
    const { id } = await criarModeloOk(outra);
    for (const resposta of [
      await lerModelos(cena, `/${id}`),
      await alterarModelo(cena, { id, versao: 1, ativo: false }),
    ]) {
      expect([resposta.status, erroSemRequestId(resposta).codigo]).toEqual([404, 'nao_encontrado']);
    }
    expect(await nomes(cena, '')).toEqual([]);
    expect(modeloDe(await lerModelos(outra, `/${id}`)).versao).toBe(1);
  });
});
