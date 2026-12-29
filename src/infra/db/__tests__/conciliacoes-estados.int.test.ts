// S7.2b · migration 09b conciliacoes: desfazer (RN-17, RN-19), e o que a conciliação ativa trava: o estorno da
// movimentação (D83 k) e o desfazer da importação (D97).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comoApp, dono, encerrarPools } from './cenario-de-cadastros.js';
import { desfazendo, extratoDe, mudarConta, naSessao, statusDe } from './cenario-de-extratos.js';
import {
  conciliar,
  criarEmpresaDeConciliacoes,
  desfazendoConciliacao,
  type EmpresaDeConciliacoes,
  estornando,
  importarValores,
  inserirConciliacao,
  linhaDe,
  movimentacaoDe,
  parConciliado,
  situacaoDe,
} from './cenario-de-conciliacoes.js';
import { lancar, recusaCom, saldoDe, transferencia } from './cenario-do-livro.js';

const VALOR = '-12.90';
const NAO_ESTORNA = recusaCom(
  '42501',
  'movimentacoes: movimentação conciliada não se estorna; desfaça a conciliação antes',
);
const NAO_ANULA = recusaCom(
  '42501',
  'extrato_linhas: linha conciliada não se anula; desfaça a conciliação antes',
);

let e: EmpresaDeConciliacoes;
beforeAll(async () => {
  e = await criarEmpresaDeConciliacoes();
});
afterAll(async () => {
  await encerrarPools();
});

describe('desfazer a conciliação', () => {
  it('RN-19: solta os itens, guarda quem, quando e por quê, e não mexe no livro nem no saldo', async () => {
    const { id, linhas, movimentacaoId } = await parConciliado(e);
    const saldo = await saldoDe(e.contaId);
    expect(await naSessao(e, desfazendoConciliacao(e, id))).toBe(1);
    expect(await situacaoDe(id)).toEqual({ status: 'desfeita', itens: 2, ativos: 0 });
    const { rows } = await dono.query(
      `select desfeita_por, desfeita_em = updated_at and desfeita_em > created_at as datada,
              justificativa_desfazer, versao
         from conciliacoes where id = $1`,
      [id],
    );
    const justificativa_desfazer = 'Linha do outro pagamento';
    expect(rows).toEqual([{ desfeita_por: e.usuarioId, datada: true, justificativa_desfazer, versao: 2 }]);
    expect(await saldoDe(e.contaId)).toBe(saldo);
    const denovo = await conciliar(e, { linhas, movimentacoes: [movimentacaoId] });
    expect(await situacaoDe(denovo)).toMatchObject({ status: 'ativa', ativos: 2 });
  });

  it('uma vez só, e a desfeita não volta', async () => {
    const { id } = await parConciliado(e);
    await naSessao(e, desfazendoConciliacao(e, id));
    const recusa = recusaCom('42501', 'conciliacoes: a conciliação já foi desfeita');
    const outra = 'Outra justificativa';
    await expect(naSessao(e, desfazendoConciliacao(e, id, outra))).rejects.toMatchObject(recusa);
    const voltando = dono.query(
      `update conciliacoes set status = 'ativa', desfeita_por = null, desfeita_em = null,
                               justificativa_desfazer = null where id = $1`,
      [id],
    );
    await expect(voltando).rejects.toMatchObject(recusa);
  });

  it('RN-17: exige justificativa de 10 a 500 caracteres', async () => {
    const { id } = await parConciliado(e);
    for (const texto of [null, ' 123456789 ', 'x'.repeat(501)]) {
      const mudando = naSessao(e, desfazendoConciliacao(e, id, texto));
      const constraint = 'conciliacoes_desfeita_ck';
      await expect(mudando).rejects.toMatchObject({ code: '23514', constraint });
    }
    await naSessao(e, desfazendoConciliacao(e, id, 'x'.repeat(500)));
  });

  it('quem desfaz é o usuário da sessão', async () => {
    const { id } = await parConciliado(e);
    const outro = await criarEmpresaDeConciliacoes();
    const sessao = { organizacaoId: e.organizacaoId, usuarioId: outro.usuarioId };
    const recusa = recusaCom('42501', 'quem desfaz é o usuário da sessão');
    await expect(comoApp(sessao, desfazendoConciliacao(e, id))).rejects.toMatchObject(recusa);
  });

  it('conta inativada: não concilia, mas desfaz', async () => {
    const propria = await criarEmpresaDeConciliacoes();
    const { id } = await parConciliado(propria);
    await naSessao(propria, async (x) => mudarConta(propria.contaId, { ativo: false }, x));
    const abrindo = naSessao(propria, async (x) => inserirConciliacao(propria, x));
    await expect(abrindo).rejects.toMatchObject(recusaCom('42501', 'conta inativa não se concilia'));
    await naSessao(propria, desfazendoConciliacao(propria, id));
    expect(await situacaoDe(id)).toMatchObject({ status: 'desfeita', ativos: 0 });
  });

  it('a conciliação não nasce desfeita', async () => {
    const abrindo = naSessao(e, async (x) => inserirConciliacao(e, x, { status: 'desfeita' }));
    await expect(abrindo).rejects.toMatchObject(recusaCom('42501', 'a conciliação nasce ativa'));
  });
});

const PAGO = '-150.00';

/** Saída de R$ 150,00 estornada, e as duas linhas do extrato: a saída e a devolução. */
async function devolvido(): Promise<Record<'original' | 'estorno' | 'saida' | 'volta', string>> {
  const original = await movimentacaoDe(e, PAGO);
  await naSessao(e, estornando(e, original, PAGO));
  const { rows } = await dono.query<{ id: string }>(`select id from movimentacoes where estorno_de_id = $1`, [
    original,
  ]);
  const { linhas } = await importarValores(e, [PAGO, '150.00']);
  const [saida = '', volta = ''] = linhas;
  return { original, estorno: rows[0]?.id ?? '', saida, volta };
}

describe('estorno × conciliação', () => {
  it('D83 k: movimentação conciliada não se estorna; desfeita a conciliação, sim', async () => {
    const { id, movimentacaoId } = await parConciliado(e);
    const estorno = estornando(e, movimentacaoId, VALOR);
    await expect(naSessao(e, estorno)).rejects.toMatchObject(NAO_ESTORNA);
    await naSessao(e, desfazendoConciliacao(e, id));
    await expect(naSessao(e, estorno)).resolves.toHaveLength(1);
  });

  it('uma perna conciliada segura o estorno da transferência inteira', async () => {
    const pernas = transferencia({ ...e, aPagar: '', aReceber: '' });
    const [saida = ''] = await lancar(e, ...pernas);
    await conciliar(e, { linhas: [await linhaDe(e, '-10.00')], movimentacoes: [saida] });
    const par = { tipo: 'estorno', parId: crypto.randomUUID() };
    const estornos = pernas.map(({ id = '', contaId = '', sentido }) => ({
      ...par,
      contaId,
      estornoDeId: id,
      sentido: sentido === 'saida' ? 'entrada' : 'saida',
    }));
    await expect(lancar(e, ...estornos.toReversed())).rejects.toMatchObject(NAO_ESTORNA);
  });

  it('D83 k: pagamento devolvido, a original e o estorno cada um com a sua linha', async () => {
    const { original, estorno, saida, volta } = await devolvido();
    const daSaida = await conciliar(e, { linhas: [saida], movimentacoes: [original] });
    const daVolta = await conciliar(e, { linhas: [volta], movimentacoes: [estorno] });
    expect(await situacaoDe(daSaida)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
    expect(await situacaoDe(daVolta)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
  });

  it('D83 k: ou os dois juntos, numa conciliação de soma zero', async () => {
    const { original, estorno, saida, volta } = await devolvido();
    const id = await conciliar(e, { linhas: [saida, volta], movimentacoes: [original, estorno] });
    expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens: 4, ativos: 4 });
  });

  it('D83 k: desconciliar, estornar e conciliar a original de novo', async () => {
    const { id, linhas, movimentacaoId } = await parConciliado(e, PAGO);
    await naSessao(e, desfazendoConciliacao(e, id));
    await naSessao(e, estornando(e, movimentacaoId, PAGO));
    const denovo = await conciliar(e, { linhas, movimentacoes: [movimentacaoId] });
    expect(await situacaoDe(denovo)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
  });
});

describe('importação × conciliação', () => {
  it('D97: uma linha conciliada segura a importação inteira; desfeita a conciliação, desfaz', async () => {
    const { importacaoId, linhas } = await importarValores(e, [VALOR, '-1.00']);
    const movimentacoes = [await movimentacaoDe(e, VALOR)];
    const id = await conciliar(e, { linhas: linhas.slice(0, 1), movimentacoes });
    await expect(naSessao(e, desfazendo(e, importacaoId))).rejects.toMatchObject(NAO_ANULA);
    expect(await statusDe(importacaoId)).toBe('confirmada');
    expect(await extratoDe(importacaoId)).toMatchObject([{ anulada: false }, { anulada: false }]);
    await naSessao(e, desfazendoConciliacao(e, id));
    await naSessao(e, desfazendo(e, importacaoId));
    expect(await extratoDe(importacaoId)).toMatchObject([{ anulada: true }, { anulada: true }]);
  });

  it('linha anulada não se concilia', async () => {
    const { importacaoId, linhas } = await importarValores(e, [VALOR]);
    await naSessao(e, desfazendo(e, importacaoId));
    const conciliacao = conciliar(e, { linhas, movimentacoes: [await movimentacaoDe(e, VALOR)] });
    await expect(conciliacao).rejects.toMatchObject(recusaCom('42501', 'linha de extrato anulada não se'));
  });
});
