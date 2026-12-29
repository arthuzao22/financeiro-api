// S7.4 (QA) · bordas de confirmar e desfazer pela rota: tamanho da justificativa (RN-17), prazo exato, ocorrência da
// duplicada aceita depois, reimportação dos dois arquivos (D97) e de quem é o aviso `reimportar`. Em centavos.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { comPausa, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  ARQUIVO_A,
  ARQUIVO_B,
  ativasDa,
  cenaDoCorte,
  comPrevia,
  pedir,
  resumo,
  retratoDa,
  vencerEm,
} from './apoio-das-acoes.js';
import {
  aceitarTudo,
  agir,
  auditoriasDe,
  type Bancada,
  type Cena,
  confirmarOk,
  desfazerOk,
  encerrarBancadas,
  importar,
  novaBancada,
  ofx,
} from './apoio-das-importacoes.js';

let bancada: Bancada;
beforeAll(() => {
  bancada = novaBancada();
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

describe('4: RN-17: justificativa da duplicada aceita', () => {
  it('9 caracteres (com espaços em volta) e 501 não passam nem gravam', async () => {
    const { cena, id } = await comPrevia(bancada);
    const antes = await retratoDa(cena);
    const resultados: string[] = [];
    for (const justificativa of ['x'.repeat(9), `  ${'x'.repeat(9)}  `, 'x'.repeat(501)]) {
      const corpo = { versao: 2, duplicadasAceitas: [4], justificativa };
      resultados.push(resumo(await agir(cena, { acao: 'confirmar', id, corpo })));
    }
    expect(resultados).toEqual([
      '422 justificativa_obrigatoria',
      '422 justificativa_obrigatoria',
      '400 validacao',
    ]);
    expect(await retratoDa(cena)).toEqual(antes);
  });

  it.each([10, 500])('%i caracteres passam e ficam inteiros', async (tamanho) => {
    const { cena, id } = await comPrevia(bancada);
    const justificativa = 'x'.repeat(tamanho);
    await confirmarOk(cena, id, { duplicadasAceitas: [4], justificativa });
    expect((await auditoriasDe(id)).at(-1)).toMatchObject({
      depois: { justificativa_duplicadas: justificativa },
    });
    expect(await ativasDa(cena)).toEqual({ soma: 33_020, linhas: 4 });
  });
});

/**
 * Confirma com o prazo a `intervalo` do começo da transação dela: a confirmação para na trava da conta, e só então
 * o prazo é gravado. Sem depender da velocidade da máquina.
 */
async function confirmarComPrazo(intervalo: string): Promise<string> {
  const alvo = await comPrevia(bancada);
  const trava = 'select 1 from contas_financeiras where id = $1 for update';
  return comPausa([[trava, [alvo.cena.contaId]]], async ({ pid, soltar }) => {
    const confirmando = pedir(alvo, { acao: 'confirmar', versao: 2 });
    const { rows } = await dono.query<{ prazo: string }>(
      'select (xact_start + $2::interval)::text as prazo from pg_stat_activity where pid = $1',
      [await quemEspera(pid), intervalo],
    );
    await vencerEm(alvo.id, rows[0]?.prazo ?? '');
    await soltar();
    return resumo(await confirmando);
  });
}

describe('18: prazo', () => {
  it.each([
    ['0 seconds', '422 importacao_expirada'],
    ['1 microsecond', '200'],
    ['1 second', '200'],
  ])('vence %s depois do começo da confirmação: %s', async (intervalo, esperado) => {
    expect(await confirmarComPrazo(intervalo)).toBe(esperado);
  });
});

async function ocorrenciasDe(importacaoId: string): Promise<unknown[]> {
  const { rows } = await dono.query<object>(
    'select fitid, ocorrencia from extrato_linhas where importacao_id = $1 order by posicao',
    [importacaoId],
  );
  return rows;
}

describe('reimportar o mesmo arquivo', () => {
  it('8: a duplicada recusada antes entra como a 2ª ocorrência', async () => {
    const { cena, id } = await comPrevia(bancada);
    await confirmarOk(cena, id);
    const outra = await importar(cena, ARQUIVO_A);
    const { contadores, resultado } = await aceitarTudo(cena, outra);
    expect(contadores).toEqual({ novas: 0, jaImportadas: 3, possiveisDuplicadas: 1, ignoradas: 1 });
    expect(resultado).toEqual({ novas: 0, duplicadasAceitas: 1, duplicadasRecusadas: 0 });
    expect(await ocorrenciasDe(outra)).toEqual([{ fitid: 'A4', ocorrencia: 2 }]);
    expect(await ativasDa(cena)).toEqual({ soma: 33_020, linhas: 4 });
  });

  it('14: D97: desfeita A, reimportar B e depois A traz tudo de volta uma vez só', async () => {
    const { cena, id } = await comPrevia(bancada);
    await aceitarTudo(cena, id);
    await confirmarOk(cena, await importar(cena, ARQUIVO_B));
    await desfazerOk(cena, id);
    const b = await aceitarTudo(cena, await importar(cena, ARQUIVO_B));
    expect(b.contadores).toEqual({ novas: 2, jaImportadas: 1, possiveisDuplicadas: 1, ignoradas: 0 });
    expect(await ativasDa(cena)).toEqual({ soma: 41_020, linhas: 4 });
    const a = await confirmarOk(cena, await importar(cena, ARQUIVO_A));
    expect(a.contadores).toEqual({ novas: 1, jaImportadas: 3, possiveisDuplicadas: 0, ignoradas: 1 });
    expect(await ativasDa(cena)).toEqual({ soma: 26_020, linhas: 5 });
  });
});

/** O arquivo duas vezes na conta: a segunda só com já importadas. */
async function duasVezes(cena: Cena, texto: string): Promise<{ primeira: string; segunda: string }> {
  const primeira = await importar(cena, texto);
  await aceitarTudo(cena, primeira);
  const segunda = await importar(cena, texto);
  await confirmarOk(cena, segunda);
  return { primeira, segunda };
}

describe('D97: reimportar é só da conta e da empresa', () => {
  it('as mesmas linhas em outra conta e em outra empresa não aparecem', async () => {
    const cena = await cenaDoCorte(bancada);
    const { primeira, segunda } = await duasVezes(cena, ARQUIVO_A);
    const naOutraConta = { ...cena, contaId: cena.outraContaId };
    await duasVezes(naOutraConta, ARQUIVO_A.replace('12345-6', '777-0'));
    await duasVezes(await cenaDoCorte(bancada), ARQUIVO_A);
    const { linhasAnuladas, reimportar } = await desfazerOk(cena, primeira);
    expect(linhasAnuladas).toBe(4);
    expect(reimportar.map(({ importacaoId, linhas }) => [importacaoId, linhas])).toEqual([[segunda, 4]]);
  });

  it('a que também já foi desfeita não aparece', async () => {
    const cena = await cenaDoCorte(bancada);
    const { primeira, segunda } = await duasVezes(cena, ARQUIVO_A);
    await desfazerOk(cena, segunda);
    expect((await desfazerOk(cena, primeira)).reimportar).toEqual([]);
  });

  it('duplicada recusada com outra data ou outro valor não aparece', async () => {
    const cena = await cenaDoCorte(bancada);
    const tarifa = { valor: -990n, memo: 'TARIFA' };
    const primeira = await importar(cena, ofx([tarifa]));
    await confirmarOk(cena, primeira);
    const outroDia = { ...tarifa, data: '20261211' };
    const outroValor = { ...tarifa, valor: -991n };
    const segunda = await importar(cena, ofx([outroDia, outroDia, outroValor, outroValor]));
    expect((await confirmarOk(cena, segunda)).resultado).toMatchObject({ duplicadasRecusadas: 2 });
    expect((await desfazerOk(cena, primeira)).reimportar).toEqual([]);
  });
});
