// S7.8a (QA) · RN-07c: linhas da mesma importação, conta errada, conta inativa, N:N, isolamento, mais de 100
// soltos e a ordem das recusas. Em cada caso `acoesPermitidas` diz o mesmo que a rota. Valores em centavos.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { conciliar as conciliarNoBanco } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { abrir, mudarConta } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { classificado, lancar } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { livroDa } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { centavosEm, incoerenciasNa, pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import {
  avulsa,
  conciliarOk,
  desfazerConciliacao,
  desfazerImportacao,
  importacaoDa,
  linhas,
  resumo,
} from '../../conciliacao/__tests__/apoio-da-conciliacao.js';
import { criarOk } from '../../conciliacao/__tests__/apoio-da-criacao.js';
import {
  type Cena,
  decimal,
  noExtrato,
  novaCenaDeConciliacao,
} from '../../conciliacao/__tests__/apoio-das-sugestoes.js';
import { agir as agirNaConta, contaDe, obter } from '../../contas-financeiras/__tests__/cenario-de-contas.js';
import { agir } from './apoio-das-importacoes.js';
import {
  acoesNa,
  desfeitaOk,
  estornarNoDia,
  passarPor,
  presaPor,
  recusadaEFora,
  SALDO,
  soltaDe,
  TARIFA,
  umaLinha,
} from './apoio-do-lancamento-solto.js';

const app = novaApp();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('RN-07c: as saídas da recusa', () => {
  it('22: com outra linha da mesma importação, a recusa segue o lançamento até o estorno', async () => {
    const [linha = '', irma = ''] = await linhas(cena, TARIFA, TARIFA);
    const id = await soltaDe(cena, linha);
    const conciliada = await conciliarOk(cena, { linhas: [irma], movs: [id] });
    await recusadaEFora(cena, linha, '422 importacao_com_conciliacao');
    await desfazerConciliacao(cena, conciliada.id);
    await presaPor(cena, linha, [id]);
    await estornarNoDia(cena, id);
    await desfeitaOk(cena, linha);
    expect(await centavosEm(cena.contaId)).toBe(SALDO);
  });

  it('25, D102: em conta inativa também recusa; a saída é reativar e estornar', async () => {
    const linha = await umaLinha(cena);
    const id = await soltaDe(cena, linha);
    const { sessao, contaId } = cena;
    await mudarConta(contaId, { ativo: false }, dono);
    await presaPor(cena, linha, [id]);
    expect(resumo(await pedirEstorno(cena, { id }))).toBe('422 conta_inativa');

    const { versao } = contaDe(await obter(app, sessao, contaId));
    expect((await agirNaConta(app, sessao, { id: contaId, acao: 'ativar', versao })).status).toBe(200);
    await estornarNoDia(cena, id);
    await desfeitaOk(cena, linha);
    expect(await centavosEm(contaId)).toBe(SALDO);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });

  it('a conta inativa, com o lançamento já estornado, não impede desfazer', async () => {
    const linha = await umaLinha(cena);
    await estornarNoDia(cena, await soltaDe(cena, linha));
    await mudarConta(cena.contaId, { ativo: false }, dono);
    await desfeitaOk(cena, linha);
  });
});

describe('24: importado e lançado na conta errada', () => {
  const VALORES = [-1_290n, -5_000n, 7_750n];

  async function comContas(): Promise<Cena & { readonly certaId: string }> {
    const banco = { organizacaoId: cena.empresa, tipo: 'banco', bancoCodigo: '756', agencia: '1' };
    const contaId = await inserirConta({ ...banco, conta: '33', saldoInicial: '10000.00' });
    const certaId = await inserirConta({ ...banco, conta: '44', saldoInicial: '5000.00' });
    return { ...cena, contaId, certaId };
  }

  const tipoDe = (indice: number): object => ((VALORES[indice] ?? 0n) > 0n ? { tipo: 'rendimento' } : {});

  it('só se desfaz com os três estornados; na certa, cada um entra uma vez', async () => {
    const errada = await comContas();
    const doExtrato = await linhas(errada, ...VALORES);
    const ids: string[] = [];
    for (const [i, linha] of doExtrato.entries()) ids.push(await soltaDe(errada, linha, tipoDe(i)));
    const [primeira = ''] = doExtrato;
    expect(await centavosEm(errada.contaId)).toBe(1_001_460n);

    for (const [i, id] of ids.entries()) {
      await presaPor(errada, primeira, ids.slice(i));
      await estornarNoDia(errada, id);
    }
    expect(await centavosEm(errada.contaId)).toBe(1_000_000n);
    expect(await acoesNa(errada, primeira)).toEqual(['desfazer']);
    const desfeita = await desfazerImportacao(errada, primeira);
    expect(desfeita.status).toBe(200);
    expect(desfeita.body).toMatchObject({ dados: { linhasAnuladas: 3 } });

    const naCerta = await noExtrato(
      errada,
      VALORES.map((centavos) => ({ centavos })),
      errada.certaId,
    );
    for (const [i, linha] of naCerta.entries()) await criarOk(errada, linha, tipoDe(i));
    expect(await centavosEm(errada.contaId)).toBe(1_000_000n);
    expect(await centavosEm(errada.certaId)).toBe(501_460n);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });
});

describe('N:N', () => {
  it('uma movimentação com linhas de duas importações segura as duas, e a de origem', async () => {
    const [origem, parte, resto] = [
      await umaLinha(cena),
      await umaLinha(cena, -1_000n),
      await umaLinha(cena, -290n),
    ];
    const id = await soltaDe(cena, origem);
    await passarPor(cena, [parte, resto], [id]);
    for (const linha of [origem, parte, resto]) await presaPor(cena, linha, [id]);
    await estornarNoDia(cena, id);
    for (const linha of [origem, parte, resto]) await desfeitaOk(cena, linha);
  });

  it('de quatro que passaram pela linha, conta só a criada pelo extrato, viva e livre', async () => {
    const valores = [-100n, -200n, -300n];
    const [estornada = '', ligada = '', livre = ''] = await linhas(cena, ...valores);
    const ids = [await soltaDe(cena, estornada), await soltaDe(cena, ligada), await soltaDe(cena, livre)];
    const [daEstornada = '', daLigada = '', daLivre = ''] = ids;
    const alvo = await umaLinha(cena, -1_000n);
    await passarPor(cena, [alvo], [...ids, await avulsa(cena, -400n)]);
    await presaPor(cena, alvo, ids);

    await estornarNoDia(cena, daEstornada);
    await presaPor(cena, alvo, [daLigada, daLivre]);
    await conciliarOk(cena, { linhas: [ligada], movs: [daLigada] });
    await presaPor(cena, alvo, [daLivre]);
    await conciliarOk(cena, { linhas: [livre], movs: [daLivre] });
    await desfeitaOk(cena, alvo);
  });
});

describe('isolamento', () => {
  it('o solto da outra conta da empresa não segura nem entra na contagem', async () => {
    const outra: Cena = { ...cena, contaId: cena.outraContaId };
    const [daqui, livre, deLa] = [await umaLinha(cena), await umaLinha(cena), await umaLinha(outra)];
    const [id, idDeLa] = [await soltaDe(cena, daqui), await soltaDe(outra, deLa)];
    await presaPor(cena, daqui, [id]);
    await presaPor(outra, deLa, [idDeLa]);
    await desfeitaOk(cena, livre);
  });

  it('o solto de outra empresa não segura nem entra na contagem', async () => {
    const outra = await novaCenaDeConciliacao(app);
    const [daqui, livre, deLa] = [await umaLinha(cena), await umaLinha(cena), await umaLinha(outra)];
    const [id, idDeLa] = [await soltaDe(cena, daqui), await soltaDe(outra, deLa)];
    await presaPor(cena, daqui, [id]);
    await presaPor(outra, deLa, [idDeLa]);
    await desfeitaOk(cena, livre);
  });
});

it('mais de 100 soltas: a quantidade é a real e os ids são 100, sem repetir', async () => {
  const valores = Array.from({ length: 103 }, (_, i) => -BigInt(i + 1));
  const doExtrato = await linhas(cena, ...valores);
  const lancamentos = valores.map((valor) => classificado({ valor: decimal(-valor), origem: 'conciliacao' }));
  const ids = await lancar(livroDa(cena), ...lancamentos);
  // Duas conciliações com as mesmas: cada uma conta uma vez.
  for (let vez = 0; vez < 2; vez += 1) {
    await desfazerConciliacao(cena, await conciliarNoBanco(cena, { linhas: doExtrato, movimentacoes: ids }));
  }
  const [alvo = ''] = doExtrato;
  const ordenados = [...ids].sort();
  const recusa = '422 importacao_com_lancamento';
  expect(await recusadaEFora(cena, alvo, recusa)).toEqual({
    quantidade: 103,
    movimentacaoIds: ordenados.slice(0, 100),
  });
  for (const id of ordenados.slice(0, 3)) await estornarNoDia(cena, id);
  await presaPor(cena, alvo, ordenados.slice(3));
}, 60_000);

it('com outra importação aberta: o solto vem antes; estornado, sobra a outra', async () => {
  const linha = await umaLinha(cena);
  const id = await soltaDe(cena, linha);
  const abertaId = await abrir(cena, dono);
  await presaPor(cena, linha, [id]);
  await estornarNoDia(cena, id);
  expect(await recusadaEFora(cena, linha, '409 importacao_em_andamento')).toEqual({ importacaoId: abertaId });
});

it('a versão que não é a atual vem antes do lançamento solto', async () => {
  const linha = await umaLinha(cena);
  await soltaDe(cena, linha);
  const { id, versao } = await importacaoDa(linha);
  const corpo = { versao: versao + 1, justificativa: 'Importada na conta errada' };
  const resposta = await agir(cena, { acao: 'desfazer', id, corpo });
  expect(resumo(resposta)).toBe('409 estado_alterado');
  expect(erroDe(resposta).detalhes).toEqual({ versao });
});
