// S6.6c (QA) · POST /baixas ao mesmo tempo que outra baixa, pela rota (cenário 24; RN-13, RN-22, D82 i). O
// núcleo tem as próprias corridas: aqui entram a reserva da chave e o status que o cliente recebe. As esperas
// são por trava.
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { type Comando, comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { baixarVarias, corpoDaMultipla, loteRecusado, multiplaDe } from './apoio-da-baixa-multipla.js';
import { resultado } from './apoio-do-comprovante.js';
import { perderReserva } from './apoio-do-livro-gravado.js';
import { pagando } from './apoio-do-lote.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  movimentacoesNa,
  novaConta,
  novoTitulo,
  pagar,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();
let empresa: CenaDePagamento;

beforeAll(async () => {
  empresa = await cenaDePagamento({}, app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

interface Corrida {
  readonly cena: CenaDePagamento;
  readonly t1: TituloDaCena;
  readonly t2: TituloDaCena;
  /** Para quem já tem os títulos e vai mexer no saldo. */
  readonly naConta: Comando;
  /** Quantas movimentações nasceram desde o começo da corrida. */
  readonly novas: () => Promise<number>;
}

/** Dois títulos de R$ 1.000,00 e uma conta só da corrida, com R$ 10.000,00. */
async function corrida(): Promise<Corrida> {
  const cena = { ...empresa, contaId: await novaConta(empresa.empresa, '10000.00') };
  const antes = await movimentacoesNa(cena.empresa);
  return {
    cena,
    t1: await novoTitulo(cena, { aprovado: false }),
    t2: await novoTitulo(cena, { aprovado: false }),
    naConta: ['select 1 from contas_financeiras where id = $1 for update', [cena.contaId]],
    novas: async () => (await movimentacoesNa(cena.empresa)) - antes,
  };
}

const lote = async (
  cena: CenaDePagamento,
  titulos: readonly TituloDaCena[],
  chave = novaChave('multipla'),
): Promise<Response> => {
  const itens = titulos.map((titulo) => pagando(titulo, 0, [100_000n]));
  return baixarVarias(cena, corpoDaMultipla(cena, itens), { chave });
};

const recusaDe = (resposta: Response): object => {
  const { codigo, detalhes } = erroDe(resposta);
  return { status: resposta.status, codigo, detalhes };
};

const alterados = (...titulos: readonly TituloDaCena[]): object =>
  loteRecusado(
    ...titulos.map(({ tituloId, versao }) => ({ tituloId, codigo: 'estado_alterado', versao: versao + 1 })),
  );

describe('24: duas baixas nos mesmos títulos', () => {
  it('{T1, T2} × {T2, T1} → uma 201, a outra recusada nos dois por versão, e a conta anda uma vez', async () => {
    const { cena, t1, t2, naConta, novas } = await corrida();
    const [primeira, segunda] = await emOrdem(
      naConta,
      async () => lote(cena, [t1, t2]),
      async () => lote(cena, [t2, t1]),
    );
    multiplaDe(primeira);
    expect(recusaDe(segunda)).toEqual(alterados(t2, t1));
    expect([await saldoDe(cena.contaId), await novas()]).toEqual(['8000.00', 1]);
  });

  it('o lote antes da simples → 409 na simples; a simples antes → o lote cai inteiro', async () => {
    const { cena, t1, t2, naConta, novas } = await corrida();
    const simples = async (): Promise<Response> =>
      pagar(cena, { titulo: t2, corpo: { valorPago: '1000.00' } });
    const [daSimples, doLote] = await emOrdem(naConta, simples, async () => lote(cena, [t1, t2]));
    expect(resultado(daSimples)).toBe('201');
    expect(recusaDe(doLote)).toEqual(alterados(t2));
    expect([await saldoDe(cena.contaId), await novas()]).toEqual(['9000.00', 1]);

    const outra = await corrida();
    const [antes, depois] = await emOrdem(
      outra.naConta,
      async () => lote(outra.cena, [outra.t1, outra.t2]),
      async () => pagar(outra.cena, { titulo: outra.t2, corpo: { valorPago: '1000.00' } }),
    );
    expect([antes, depois].map(resultado)).toEqual(['201', '409 estado_alterado']);
    expect([await saldoDe(outra.cena.contaId), await outra.novas()]).toEqual(['8000.00', 1]);
  });
});

describe('RN-22: a mesma chave ao mesmo tempo, com títulos diferentes', () => {
  it('com a reserva de pé → 409 na hora, sem esperar a primeira', async () => {
    const { cena, t1, t2, naConta, novas } = await corrida();
    const chave = novaChave('multipla');
    const primeira = await comPausa([naConta], async ({ pid, soltar }) => {
      const emCurso = lote(cena, [t1], chave);
      await quemEspera(pid);
      expect(resultado(await lote(cena, [t2], chave))).toBe('409 idempotencia_conflito');
      expect(resultado(await lote(cena, [t1], chave))).toBe('409 requisicao_em_andamento');
      await soltar();
      return emCurso;
    });
    multiplaDe(primeira);
    expect([await saldoDe(cena.contaId), await novas()]).toEqual(['9000.00', 1]);
  });

  it.each([
    ['nenhum título em comum', '409 baixa_ja_registrada', false],
    ['um título em comum', '409 idempotencia_conflito', true],
  ])('sem a reserva, %s → %s, pelo livro', async (_caso, esperado, emComum) => {
    const { cena, t1, t2, naConta, novas } = await corrida();
    const chave = novaChave('multipla');
    const respostas = await emOrdem(
      naConta,
      async () => lote(cena, [t1], chave),
      async () => {
        await perderReserva(chave);
        return lote(cena, emComum ? [t2, t1] : [t2], chave);
      },
    );
    expect(respostas.map(resultado)).toEqual(['201', esperado]);
    expect([await saldoDe(cena.contaId), await novas()]).toEqual(['9000.00', 1]);
  });

  it('a chave já usada na baixa simples paga outra coisa no lote: são duas operações', async () => {
    const { cena, t1, t2, novas } = await corrida();
    const chave = novaChave('multipla');
    const simples = { titulo: t1, corpo: { valorPago: '1000.00', dataEfetiva: '2026-12-09' } };
    expect(resultado(await pagar(cena, simples, { chave }))).toBe('201');
    await perderReserva(chave);
    multiplaDe(await lote(cena, [t2], chave));
    expect([await saldoDe(cena.contaId), await novas()]).toEqual(['8000.00', 2]);
  });
});
