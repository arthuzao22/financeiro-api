// S6.6c, S6.6d · POST /baixas: a repetição da chave e o comprovante em cada título (D82 h, i;
// cenários 21 e 22).
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  auditadasEm,
  baixarOk,
  baixarVarias,
  corpoDaMultipla,
  multiplaDe,
  multiplaRecusada,
} from './apoio-da-baixa-multipla.js';
import { anexar, anexoDo, comprovanteNa, vinculosDe } from './apoio-do-comprovante.js';
import type { Pagamento } from './apoio-do-nucleo.js';
import { pagando } from './apoio-do-lote.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  movimentacoesNa,
  novoTitulo,
  type TituloDaCena,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const CONFLITO = { status: 409, codigo: 'idempotencia_conflito' };

interface Mesa extends CenaDePagamento {
  readonly t1: TituloDaCena;
  readonly t2: TituloDaCena;
  /** As duas parcelas do T1 e a do T2. */
  readonly itens: readonly [Pagamento, Pagamento, Pagamento];
}

/** T1 com parcelas de R$ 1.000,00 e R$ 500,00, e T2 com uma de R$ 333,33. */
async function mesa(): Promise<Mesa> {
  const cena = await cenaDePagamento({}, app);
  const de = (valor: string): { valor: string; vencimento: string } => ({ valor, vencimento: '2026-12-10' });
  const parcelas = [de('1000.00'), de('500.00')];
  const t1 = await novoTitulo(cena, { total: '1500.00', parcelas, aprovado: false });
  const t2 = await novoTitulo(cena, { total: '333.33', parcelas: [de('333.33')], aprovado: false });
  const itens = [pagando(t1, 0, [100_000n]), pagando(t1, 1, [50_000n]), pagando(t2, 0, [33_333n])] as const;
  return { ...cena, t1, t2, itens };
}

describe('22: a mesma chave outra vez', () => {
  it('igual repete a resposta; em outra ordem, 409 enquanto guardada e a mesma baixa depois', async () => {
    const sala = await mesa();
    const chave = novaChave('multipla');
    const corpo = corpoDaMultipla(sala, sala.itens);
    const primeira = multiplaDe(await baixarVarias(sala, corpo, { chave }));
    expect(multiplaDe(await baixarVarias(sala, corpo, { chave }))).toEqual(primeira);
    const emOutraOrdem = corpoDaMultipla(sala, sala.itens.toReversed());
    expect(await multiplaRecusada(sala, emOutraOrdem, { chave })).toMatchObject(CONFLITO);

    await vencerReserva(chave);
    const repetida = multiplaDe(await baixarVarias(sala, emOutraOrdem, { chave }));
    expect(repetida).toEqual({
      baixa: { ...primeira.baixa, parcelas: primeira.baixa.parcelas.toReversed() },
      titulos: primeira.titulos.toReversed(),
    });
    expect(await saldoDe(sala.contaId)).toBe('8166.67');
    expect(await movimentacoesNa(sala.empresa)).toBe(1);
    expect(await auditadasEm(primeira.baixa.id)).toHaveLength(3);
  });

  it('reserva vencida e outro conteúdo → 409: um centavo, uma parcela a menos, a descrição', async () => {
    const sala = await mesa();
    const chave = novaChave('multipla');
    multiplaDe(await baixarVarias(sala, corpoDaMultipla(sala, sala.itens), { chave }));
    const [p1, p2, p3] = sala.itens;
    const outros = [
      corpoDaMultipla(sala, [p1, { ...p2, principal: 49_999n }, p3]),
      corpoDaMultipla(sala, [p1, { ...p2, principal: 49_999n }, { ...p3, principal: 33_334n }]),
      corpoDaMultipla(sala, [p1, p2]),
      corpoDaMultipla(sala, sala.itens, { descricao: 'Pix' }),
    ];
    for (const outro of outros) {
      await vencerReserva(chave);
      expect(await multiplaRecusada(sala, outro, { chave })).toMatchObject(CONFLITO);
    }
  });
});

describe('21: um comprovante, um anexo por título', () => {
  it('liga aos dois na mesma movimentação; repete com ele ou sem ele, e com outro é 409', async () => {
    const sala = await mesa();
    const chave = novaChave('multipla');
    const arquivoId = await comprovanteNa(sala);
    const corpo = corpoDaMultipla(sala, sala.itens, { comprovanteArquivoId: arquivoId });
    const { baixa } = multiplaDe(await baixarVarias(sala, corpo, { chave }));
    const ligado = [{ arquivo: arquivoId, baixa: baixa.id, ativo: true }];
    for (const { tituloId } of [sala.t1, sala.t2]) {
      expect(await vinculosDe(tituloId)).toMatchObject(ligado);
    }
    for (const mesmo of [corpo, corpoDaMultipla(sala, sala.itens)]) {
      await vencerReserva(chave);
      expect(multiplaDe(await baixarVarias(sala, mesmo, { chave })).baixa).toEqual(baixa);
    }
    await vencerReserva(chave);
    const outro = { comprovanteArquivoId: await comprovanteNa(sala) };
    const comOutro = corpoDaMultipla(sala, sala.itens, outro);
    expect(await multiplaRecusada(sala, comOutro, { chave })).toMatchObject(CONFLITO);
  });

  it('já ativo em um dos títulos → 409 anexo_ja_vinculado, direto, e nada é gravado', async () => {
    const sala = await mesa();
    const { baixa } = await baixarOk(sala, [{ ...sala.itens[2], principal: 10_000n }]);
    const comprovanteArquivoId = await comprovanteNa(sala);
    const anexado = await anexar(sala, sala.t2.tituloId, {
      arquivoId: comprovanteArquivoId,
      tipo: 'comprovante',
      movimentacaoId: baixa.id,
    });
    expect(anexado.status, JSON.stringify(anexado.body)).toBe(201);
    const anexoId = await anexoDo(sala.t2.tituloId, comprovanteArquivoId);
    const [p1] = sala.itens;
    const t2 = { ...sala.t2, versao: sala.t2.versao + 1 };
    const itens = [p1, pagando(t2, 0, [10_000n])];
    expect(await multiplaRecusada(sala, corpoDaMultipla(sala, itens, { comprovanteArquivoId }))).toEqual({
      status: 409,
      codigo: 'anexo_ja_vinculado',
      detalhes: { anexoId },
    });
  });
});
