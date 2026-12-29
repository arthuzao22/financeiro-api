// S7.5 (QA) · corridas dos modelos de CSV e da importação que os copia, com a ordem forçada por trava, sem espera
// fixa: a trava da conta para a importação antes de ler o modelo; a do arquivo, depois de copiá-lo.
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe } from '../../auth/__tests__/cenario-de-auth.js';
import { type Comando, comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { resumo, retratoDa } from './apoio-das-acoes.js';
import {
  auditoriasDe,
  type Bancada,
  type Cena,
  criar,
  encerrarBancadas,
  enviar,
  novaBancada,
  novaCena,
  ofx,
  previa,
  processar,
} from './apoio-das-importacoes.js';
import {
  alterarModelo,
  alterarModeloOk,
  criarModelo,
  criarModeloOk,
  csv,
  enviarCsv,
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

const naConta = ({ contaId }: Cena): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];
const noArquivo = (id: string): Comando => ['select 1 from arquivos where id = $1 for update', [id]];
const noModelo = (id: string): Comando => ['select 1 from mapeamentos_csv where id = $1 for update', [id]];

interface Disputa {
  readonly cena: Cena;
  readonly modeloId: string;
  readonly arquivoId: string;
}

async function disputa(): Promise<Disputa> {
  const cena = await novaCena(bancada);
  const { id: modeloId } = await criarModeloOk(cena);
  return { cena, modeloId, arquivoId: await enviarCsv(cena, csv([{ valor: -1_290n }])) };
}

/** A importação para na trava, a mudança do modelo grava inteira, e só então a importação segue. */
async function mudandoNoMeio(
  { cena, modeloId, arquivoId }: Disputa,
  trava: Comando,
  mudanca: object,
): Promise<Response> {
  return comPausa([trava], async ({ pid, soltar }) => {
    const importando = criar(cena, { arquivoId, mapeamentoId: modeloId });
    await quemEspera(pid);
    await alterarModeloOk(cena, { id: modeloId, versao: 1, ...mudanca });
    await soltar();
    return importando;
  });
}

const importacaoDe = (resposta: Response): string => {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return z.object({ dados: z.object({ id: z.uuid() }) }).parse(resposta.body).dados.id;
};

const NOVA = { ...GENERICO, colunaDaData: 'Dia' };

describe('POST /importacoes com PATCH do modelo', () => {
  it('modelo mudado antes da cópia: a importação leva a config nova', async () => {
    const alvo = await disputa();
    const resposta = await mudandoNoMeio(alvo, naConta(alvo.cena), { config: NOVA });
    const id = importacaoDe(resposta);
    await processar(alvo.cena, id);
    expect((await previa(alvo.cena, id)).dados).toMatchObject({
      mapeamento: NOVA,
      status: 'falhou',
      falha: { codigo: 'coluna_ausente' },
    });
  });

  it('modelo mudado e desativado depois da cópia: a importação segue com a config antiga', async () => {
    const alvo = await disputa();
    const mudanca = { config: NOVA, ativo: false };
    const id = importacaoDe(await mudandoNoMeio(alvo, noArquivo(alvo.arquivoId), mudanca));
    await processar(alvo.cena, id);
    const { dados } = await previa(alvo.cena, id);
    expect(dados).toMatchObject({ mapeamento: GENERICO, status: 'pronta', contadores: { novas: 1 } });
    expect(modeloDe(await lerModelos(alvo.cena, `/${alvo.modeloId}`))).toMatchObject({
      config: NOVA,
      ativo: false,
    });
  });

  it('modelo desativado antes da cópia: 422, sem importação', async () => {
    const alvo = await disputa();
    const resposta = await mudandoNoMeio(alvo, naConta(alvo.cena), { ativo: false });
    expect(resumo(resposta)).toBe('422 mapeamento_csv_inativo');
    expect((await retratoDa(alvo.cena)).importacoes).toBeNull();
  });

  it('PATCH ainda sem COMMIT não segura a importação, que usa a config gravada', async () => {
    const { cena, modeloId, arquivoId } = await disputa();
    await comPausa([noModelo(modeloId)], async ({ pid, soltar }) => {
      const alterando = alterarModelo(cena, { id: modeloId, versao: 1, config: NOVA });
      await quemEspera(pid);
      const resposta = await criar(cena, { arquivoId, mapeamentoId: modeloId });
      expect(resposta.body).toMatchObject({ dados: { mapeamento: GENERICO } });
      await soltar();
      expect(resumo(await alterando)).toBe('200');
    });
  });
});

describe('o mesmo modelo, ou o mesmo nome', () => {
  it('cinco POST com o mesmo nome: um grava, os outros recebem 409', async () => {
    const cena = await novaCena(bancada);
    const nomes = ['Extrato', 'EXTRATO', 'extrato', 'Extrato', ' Extrato '];
    const respostas = await Promise.all(nomes.map(async (nome) => criarModelo(cena, { nome })));
    const repetidos = Array.from({ length: 4 }, () => '409 mapeamento_csv_nome_existente');
    expect(respostas.map(resumo).sort()).toEqual(['201', ...repetidos]);
    expect((await lerModelos(cena)).body).toMatchObject({ dados: [{ versao: 1 }] });
  });

  it('dois PATCH com a mesma versão: o segundo espera e recebe 409 com a versão nova', async () => {
    const cena = await novaCena(bancada);
    const { id } = await criarModeloOk(cena);
    const [primeira, segunda] = await emOrdem(
      noModelo(id),
      async () => alterarModelo(cena, { id, versao: 1, nome: 'Primeiro' }),
      async () => alterarModelo(cena, { id, versao: 1, config: NOVA }),
    );
    expect([resumo(primeira), resumo(segunda)]).toEqual(['200', '409 estado_alterado']);
    expect(erroDe(segunda).detalhes).toEqual({ versao: 2 });
    const { nome, config, versao } = modeloDe(await lerModelos(cena, `/${id}`));
    expect({ nome, config, versao }).toEqual({ nome: 'Primeiro', config: GENERICO, versao: 2 });
    expect(await auditoriasDe(id)).toHaveLength(2);
  });

  it('reativar e criar com o mesmo nome ao mesmo tempo: só um fica ativo', async () => {
    const cena = await novaCena(bancada);
    const { id } = await criarModeloOk(cena, { nome: 'Extrato' });
    await alterarModeloOk(cena, { id, versao: 1, ativo: false });
    const respostas = await Promise.all([
      alterarModelo(cena, { id, versao: 2, ativo: true }),
      criarModelo(cena, { nome: 'Extrato' }),
    ]);
    const resumos = respostas.map(resumo);
    expect(resumos.filter((r) => r === '409 mapeamento_csv_nome_existente')).toHaveLength(1);
    expect(resumos.filter((r) => r === '200' || r === '201')).toHaveLength(1);
    const ativos = await lerModelos(cena, '?ativo=true');
    expect(ativos.body).toMatchObject({ dados: [{ nome: 'Extrato', ativo: true }] });
  });
});

it('CSV e OFX pedidos juntos na mesma conta: um abre, o outro recebe 409', async () => {
  const { cena, modeloId, arquivoId } = await disputa();
  const emOfx = await enviar(cena, ofx([{ valor: -1_290n }]));
  const [primeira, segunda] = await emOrdem(
    naConta(cena),
    async () => criar(cena, { arquivoId, mapeamentoId: modeloId }),
    async () => criar(cena, { arquivoId: emOfx }),
  );
  expect([resumo(primeira), resumo(segunda)]).toEqual(['201', '409 importacao_em_andamento']);
  expect(erroDe(segunda).detalhes).toEqual({ importacaoId: importacaoDe(primeira) });
});
