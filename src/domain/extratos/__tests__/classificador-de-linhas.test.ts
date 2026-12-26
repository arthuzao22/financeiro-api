import { describe, expect, it } from 'vitest';
import {
  ClassificadorDeLinhas,
  type LinhaClassificada,
  type PedidoDeClassificacao,
} from '../classificador-de-linhas.js';
import type { Lancamento } from '../leitor-de-extrato.js';
import type { LinhaGravada } from '../linha-gravada.js';
import { centavos, dia } from './apoio.js';

const CONTA = 'conta-1';

type Simples = readonly [data: string, valor: bigint, descricao: string, fitid?: string];

const lancar = (linhas: readonly Simples[]): readonly Lancamento[] =>
  linhas.map(([data, valor, descricao, fitid], indice) => ({
    linha: indice + 1,
    posicao: indice + 1,
    data: dia(data),
    valor: centavos(valor),
    descricao,
    documento: null,
    fitid: fitid ?? null,
    avisos: [],
  }));

const classificar = (
  linhas: readonly Simples[],
  gravadas: PedidoDeClassificacao['gravadas'] = [],
): readonly LinhaClassificada[] =>
  ClassificadorDeLinhas.classificar({ contaId: CONTA, lancamentos: lancar(linhas), gravadas });

const gravar = (linhas: readonly LinhaClassificada[]): readonly LinhaGravada[] =>
  linhas.map(({ lancamento: { data, valor }, fitid, impressaoDigital, ocorrencia }) => ({
    data,
    valor,
    fitid,
    impressaoDigital,
    ocorrencia,
  }));

/** O extrato depois de importar as linhas e aceitar todas. */
const gravadasDe = (linhas: readonly Simples[]): readonly LinhaGravada[] => gravar(classificar(linhas));

const situacoes = (linhas: readonly LinhaClassificada[]): readonly string[] =>
  linhas.map(({ situacao, motivo }) => (motivo === null ? situacao : `${situacao}:${motivo}`));

const CAFE: Simples = ['2026-12-10', -500n, 'CAFE'];
const cafeCom = (fitid: string): Simples => ['2026-12-10', -500n, 'CAFE', fitid];

describe('Classificador de linhas (RN-07c)', () => {
  it('21: o mesmo OFX de 30 linhas pela segunda vez: 30 já importadas', () => {
    const ofx = Array.from({ length: 30 }, (_, i): Simples => ['2026-12-10', -1000n, 'PIX', `f${String(i)}`]);
    const denovo = classificar(ofx, gravadasDe(ofx));
    expect(situacoes(denovo)).toEqual(ofx.map(() => 'ja_importada'));
    expect(denovo[29]?.fitid).toBe('f29');
  });

  it('22: duas iguais no dia: a segunda é possível duplicada, com ocorrências 1 e 2', () => {
    const linhas = classificar([CAFE, CAFE]);
    expect(situacoes(linhas)).toEqual(['nova', 'possivel_duplicada:repetida_no_arquivo']);
    expect(linhas.map(({ ocorrencia }) => ocorrencia)).toEqual([1, 2]);
  });

  it('23: reimportar as duas do 22', () => {
    const linhas = classificar([CAFE, CAFE], gravadasDe([CAFE, CAFE]));
    expect(situacoes(linhas)).toEqual(['ja_importada', 'ja_importada']);
    expect(linhas.map(({ ocorrencia }) => ocorrencia)).toEqual([1, 2]);
  });

  it('24: dia parcial: uma gravada e duas no arquivo', () => {
    const linhas = classificar([CAFE, CAFE], gravadasDe([CAFE]));
    expect(situacoes(linhas)).toEqual(['ja_importada', 'possivel_duplicada:repetida_no_arquivo']);
    expect(linhas[1]?.ocorrencia).toBe(2);
  });

  it('25: período sobreposto', () => {
    const dias = (de: number, ate: number): readonly Simples[] =>
      Array.from({ length: ate - de + 1 }, (_, i) => [
        `2026-12-${String(de + i).padStart(2, '0')}`,
        -1000n,
        'PIX',
      ]);
    const linhas = situacoes(classificar(dias(10, 20), gravadasDe(dias(1, 15))));
    expect(linhas).toEqual([...dias(10, 15).map(() => 'ja_importada'), ...dias(16, 20).map(() => 'nova')]);
  });

  it('26: OFX depois CSV, com o mesmo texto e com outro', () => {
    const gravadas = gravadasDe([['2026-12-10', -1290n, 'TARIFA PIX', 'f1']]);
    const csv = (texto: string): readonly string[] =>
      situacoes(classificar([['2026-12-10', -1290n, texto]], gravadas));
    expect(csv('Tarifa Pix')).toEqual(['ja_importada']);
    expect(csv('TAR PIX')).toEqual(['possivel_duplicada:mesma_data_e_valor']);
  });

  it('26 ao contrário: CSV depois OFX', () => {
    const gravadas = gravadasDe([['2026-12-10', -1290n, 'TARIFA PIX']]);
    expect(situacoes(classificar([['2026-12-10', -1290n, 'TARIFA PIX', 'f1']], gravadas))).toEqual([
      'ja_importada',
    ]);
  });

  it('27: FITID repetido no arquivo não identifica: vira nulo', () => {
    const ofx: readonly Simples[] = [
      ['2026-12-10', -1000n, 'A', '1'],
      ['2026-12-10', -2000n, 'B', '1'],
    ];
    const linhas = classificar(ofx);
    expect(situacoes(linhas)).toEqual(['nova', 'nova']);
    expect(linhas.map(({ fitid }) => fitid)).toEqual([null, null]);
    expect(situacoes(classificar(ofx, gravar(linhas)))).toEqual(['ja_importada', 'ja_importada']);
  });

  it('28: FITID reaproveitado: a pessoa decide, e o código sai nulo', () => {
    const gravadas = gravadasDe([['2026-11-05', -1000n, 'PIX', '77']]);
    const dezembro: readonly Simples[] = [['2026-12-05', -8000n, 'PIX', '77']];
    const linhas = classificar(dezembro, gravadas);
    expect(situacoes(linhas)).toEqual(['possivel_duplicada:codigo_reaproveitado']);
    expect(linhas[0]?.fitid).toBeNull();
    expect(situacoes(classificar(dezembro, [...gravadas, ...gravar(linhas)]))).toEqual(['ja_importada']);
  });

  it('28: o código reaproveitado não ocupa a gravada, que ainda casa com a linha antiga reenviada', () => {
    const gravadas = gravadasDe([['2026-11-05', -1000n, 'PIX', '77']]);
    const arquivo: readonly Simples[] = [
      ['2026-12-05', -8000n, 'PIX', '77'],
      ['2026-11-05', -1000n, 'PIX', '99'],
    ];
    const linhas = classificar(arquivo, gravadas);
    expect(situacoes(linhas)).toEqual([
      'possivel_duplicada:codigo_reaproveitado',
      'possivel_duplicada:mesmo_conteudo_com_outro_codigo',
    ]);
    expect(linhas.map(({ fitid }) => fitid)).toEqual([null, '99']);
    expect(situacoes(classificar(arquivo, [...gravadas, ...gravar(linhas)]))).toEqual([
      'ja_importada',
      'ja_importada',
    ]);
  });

  it('passo 1: mesmo código, data e valor basta, mesmo com outra descrição', () => {
    const gravadas = gravadasDe([['2026-12-10', -1000n, 'PIX', 'f1']]);
    expect(situacoes(classificar([['2026-12-10', -1000n, 'PIX JOAO', 'f1']], gravadas))).toEqual([
      'ja_importada',
    ]);
  });

  it('passo 4: o banco trocou o código; se aceita, guarda o novo e a ocorrência seguinte', () => {
    const [linha] = classificar([cafeCom('f2')], gravadasDe([cafeCom('f1')]));
    expect(linha).toMatchObject({
      situacao: 'possivel_duplicada',
      motivo: 'mesmo_conteudo_com_outro_codigo',
      fitid: 'f2',
      ocorrencia: 2,
    });
  });

  it('passo 5 não vale quando os dois lados têm código', () => {
    const gravadas = gravadasDe([['2026-12-10', -1000n, 'A', 'f1']]);
    expect(situacoes(classificar([['2026-12-10', -1000n, 'B', 'f2']], gravadas))).toEqual(['nova']);
  });

  it('passo 6: repetidas com códigos distintos têm motivo próprio', () => {
    const motivo = (primeira: Simples): readonly string[] =>
      situacoes(classificar([primeira, cafeCom('f2')]));
    expect(motivo(cafeCom('f1'))).toEqual(['nova', 'possivel_duplicada:repetida_com_outro_codigo']);
    expect(motivo(CAFE)).toEqual(['nova', 'possivel_duplicada:repetida_no_arquivo']);
  });

  it('a linha só parecida não toma a gravada da linha igual que vem depois', () => {
    const linhas = classificar([['2026-12-10', -500n, 'LANCHE'], CAFE], gravadasDe([CAFE]));
    expect(situacoes(linhas)).toEqual(['nova', 'ja_importada']);
  });

  it('a linha sem código deixa a gravada sem código para a linha que tem', () => {
    const gravadas = [...gravadasDe([CAFE]), ...gravadasDe([cafeCom('f1')])];
    expect(situacoes(classificar([CAFE, cafeCom('f2')], gravadas))).toEqual(['ja_importada', 'ja_importada']);
  });

  it('28: vale o mesmo quando a gravada já casou com outra linha', () => {
    const gravadas = gravadasDe([cafeCom('f1')]);
    const linhas = classificar([CAFE, ['2026-12-20', -900n, 'OUTRA', 'f1']], gravadas);
    expect(situacoes(linhas)).toEqual(['ja_importada', 'possivel_duplicada:codigo_reaproveitado']);
    expect(linhas[1]?.fitid).toBeNull();
  });

  it('D97: a ocorrência segue a maior gravada, mesmo com a primeira anulada', () => {
    const soASegunda = gravadasDe([CAFE, CAFE]).slice(1);
    expect(classificar([CAFE, CAFE], soASegunda).map(({ ocorrencia }) => ocorrencia)).toEqual([2, 3]);
  });

  // Comparar cada linha com cada gravada levaria 100 milhões de comparações por passo.
  it('10.000 linhas iguais contra 10.000 gravadas iguais', { timeout: 10_000 }, () => {
    const dezMil = (fitid: string): readonly Simples[] =>
      Array.from({ length: 10_000 }, (_, i): Simples => cafeCom(`${fitid}${String(i)}`));
    const linhas = classificar(dezMil('b'), gravadasDe(dezMil('a')));
    expect(new Set(situacoes(linhas))).toEqual(
      new Set(['possivel_duplicada:mesmo_conteudo_com_outro_codigo']),
    );
    expect(linhas.at(-1)?.ocorrencia).toBe(20_000);
  });
});
