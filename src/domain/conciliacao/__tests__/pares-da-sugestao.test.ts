import { expect, it } from 'vitest';
import type { Candidata } from '../candidata.js';
import { paresQueMudaram } from '../pares-da-sugestao.js';
import type { Confianca, SugestoesDaLinha } from '../pontuador-de-conciliacao.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';

const candidata = (id: string, origem: Candidata['origem'] = 'movimentacao'): Candidata => ({
  id,
  origem,
  grupo: origem,
  datas: [DataDeNegocio.deCampos(2026, 12, 10)],
  pessoa: null,
  sugerivel: true,
  aceitaAlta: true,
  valoresEm: () => [],
});
const avaliada = (
  linhaId: string,
  ...sugeridas: readonly (readonly [string, Confianca, Candidata['origem']?])[]
): SugestoesDaLinha => ({
  linhaId,
  sugestoes: sugeridas.map(([id, confianca, origem]) => ({
    candidata: candidata(id, origem),
    pontos: 80,
    confianca,
  })),
});
const par = (linhaId: string, movimentacaoId: string): { linhaId: string; movimentacaoId: string } => ({
  linhaId,
  movimentacaoId,
});

it('só passa a alta daquela linha; as outras saem todas, na ordem recebida', () => {
  const avaliadas = [
    avaliada('l1', ['m1', 'alta'], ['m2', 'media']),
    avaliada('l2', ['m2', 'media']),
    avaliada('l3'),
    avaliada('l4', ['p4', 'alta', 'parcela']),
  ];
  const mudaram = [par('l9', 'm9'), par('l4', 'p4'), par('l2', 'm2'), par('l3', 'm3')];
  expect(paresQueMudaram([...mudaram.slice(0, 2), par('l1', 'm1'), ...mudaram.slice(2)], avaliadas)).toEqual(
    mudaram,
  );
  expect(paresQueMudaram([par('l1', 'm2')], avaliadas)).toEqual([par('l1', 'm2')]);
  expect(paresQueMudaram([par('l1', 'm1')], avaliadas)).toEqual([]);
});
