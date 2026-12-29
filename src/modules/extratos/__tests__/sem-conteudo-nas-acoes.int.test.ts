// S7.4 (QA) · o conteúdo do extrato e a justificativa não vão a log nem a resposta de erro, também quando o banco
// recusa a gravação com um erro que ninguém previu (500), e aí nada fica gravado.
import type { Express } from 'express';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../../app.js';
import { montarServicoDeArquivos } from '../../../composicao/arquivos.js';
import { montarImportacoes } from '../../../composicao/extratos.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { criarLogger } from '../../../infra/logger.js';
import { LogRastreador } from '../../../infra/observabilidade/log-rastreador.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { cenaDoCorte, type NaCena, retratoDa } from './apoio-das-acoes.js';
import {
  type AcaoNaRota,
  aceitarTudo,
  agir,
  auditoriasDe,
  type Bancada,
  encerrarBancadas,
  importar,
  novaBancada,
  ofx,
} from './apoio-das-importacoes.js';

const log: string[] = [];
beforeEach(() => {
  log.length = 0;
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

/** A API de verdade, com o log de erros guardado aqui. */
function comLog(): Bancada {
  const bancada = novaBancada();
  const { container, armazenamento } = bancada;
  const servico = montarServicoDeArquivos(container, armazenamento);
  const rastreador = new LogRastreador(criarLogger('trace', { write: (linha) => void log.push(linha) }));
  const controllers = { ...container.controllers, importacoes: montarImportacoes(container, servico) };
  const app: Express = new App({ ...container, controllers, rastreador }).montar();
  return { ...bancada, app };
}

const LINHA = { valor: -98_765n, fitid: 'CODIGO-SECRETO', memo: 'PIX FULANA SECRETA' };
const JUSTIFICATIVA = 'Motivo reservado da pessoa';

function semConteudo(texto: string): void {
  for (const reservado of ['SECRET', '987.65', '12345-6', 'Motivo reservado']) {
    expect(texto).not.toContain(reservado);
  }
}

async function comDuplicada(): Promise<NaCena> {
  const cena = await cenaDoCorte(comLog());
  return { cena, id: await importar(cena, ofx([LINHA, { ...LINHA, fitid: 'OUTRO-SECRETO' }])) };
}

/** Um CHECK que só a empresa do cenário viola, enquanto `operacao` roda. */
async function comChecagem(tabela: string, condicao: string, operacao: () => Promise<void>): Promise<void> {
  await dono.query(`alter table ${tabela} add constraint teste_acoes_ck check (${condicao}) not valid`);
  try {
    await operacao();
  } finally {
    await dono.query(`alter table ${tabela} drop constraint teste_acoes_ck`);
  }
}

const CONFIRMAR = { versao: 2, duplicadasAceitas: [2], justificativa: JUSTIFICATIVA };

async function erroInterno({ cena, id }: NaCena, acao: AcaoNaRota, corpo: object): Promise<void> {
  const antes = await retratoDa(cena);
  const resposta = await agir(cena, { acao, id, corpo });
  expect(resposta.status).toBe(500);
  expect(resposta.body).toMatchObject({ erro: { codigo: 'erro_interno', detalhes: {} } });
  expect(await retratoDa(cena)).toEqual(antes);
  expect(log).toHaveLength(1);
  semConteudo(log.join('\n'));
}

describe('erro do banco que ninguém previu', () => {
  it('ao levar as linhas: 500, nada gravado e nada do extrato no log', async () => {
    const alvo = await comDuplicada();
    const condicao = `organizacao_id <> '${alvo.cena.organizacaoId}'`;
    await comChecagem('extrato_linhas', condicao, async () => erroInterno(alvo, 'confirmar', CONFIRMAR));
  });

  it('ao desfazer: 500, nada anulado, e nem a conta do arquivo nem a justificativa no log', async () => {
    const alvo = await comDuplicada();
    await aceitarTudo(alvo.cena, alvo.id);
    const condicao = `status <> 'desfeita' or organizacao_id <> '${alvo.cena.organizacaoId}'`;
    const corpo = { versao: 3, justificativa: JUSTIFICATIVA };
    await comChecagem('importacoes_extrato', condicao, async () => erroInterno(alvo, 'desfazer', corpo));
  });
});

it('recusas, respostas e auditoria não trazem linha nenhuma do extrato', async () => {
  const { cena, id } = await comDuplicada();
  const corpos = [
    { versao: 1 },
    { versao: 2 },
    { versao: 2, duplicadasAceitas: [1] },
    { versao: 2, duplicadasAceitas: [2] },
    CONFIRMAR,
  ];
  const respostas: [number, string][] = [];
  for (const corpo of corpos) {
    const { status, text } = await agir(cena, { acao: 'confirmar', id, corpo });
    respostas.push([status, text]);
  }
  expect(respostas.map(([status]) => status)).toEqual([409, 422, 422, 422, 200]);
  for (const [, texto] of respostas) expect(texto).not.toContain('SECRET');
  expect(JSON.stringify(await auditoriasDe(id))).not.toContain('SECRET');
  expect(log).toEqual([]);
});
