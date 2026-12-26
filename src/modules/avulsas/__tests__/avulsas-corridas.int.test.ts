// S6.8c e S6.8d · corridas: A→B com B→A (cenário 22), a mesma chave ao mesmo tempo, o lançamento com o estorno e
// o acesso perdido durante a espera. Nenhuma pode dar 5xx (impasse). As esperas são por trava.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  encerrarAssinatura,
  encerrarTudo,
  mudarStatusDaEmpresa,
  novaApp,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { linhasNa, travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { resultado } from '../../baixas/__tests__/apoio-do-comprovante.js';
import { incoerenciasNa, pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import { gravadoNa, vencerReserva } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { type Cena, lancar, novaCena, saldos, transferir, transferirOk } from './apoio-das-avulsas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const deVolta = ({ contaId, outraContaId }: Cena): object => ({
  contaOrigemId: outraContaId,
  contaDestinoId: contaId,
  valor: '50.00',
});

describe('22: A→B 100,00 e B→A 50,00 ao mesmo tempo', () => {
  it('soltas, várias vezes: as duas passam', async () => {
    const cena = await novaCena(app);
    for (let rodada = 1n; rodada <= 5n; rodada += 1n) {
      const respostas = await Promise.all([
        transferir(cena, { valor: '100.00' }),
        transferir(cena, deVolta(cena)),
      ]);
      expect(respostas.map(resultado)).toEqual(['201', '201']);
      expect(await saldos(cena)).toEqual([1_000_000n - 5_000n * rodada, 50_000n + 5_000n * rodada]);
    }
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });

  it('em fila, parando em cada conta', async () => {
    const cena = await novaCena(app);
    for (const conta of [cena.contaId, cena.outraContaId]) {
      const respostas = await emOrdem(
        travaDaConta(conta),
        async () => transferir(cena, { valor: '100.00' }),
        async () => transferir(cena, deVolta(cena)),
      );
      expect(respostas.map(resultado)).toEqual(['201', '201']);
    }
    expect(await saldos(cena)).toEqual([990_000n, 60_000n]);
  });

  it('com o estorno de outra e uma tarifa em cada conta', async () => {
    const cena = await novaCena(app);
    const { saida } = await transferirOk(cena);
    const respostas = await Promise.all([
      pedirEstorno(cena, { id: saida.id }),
      transferir(cena, { valor: '100.00' }),
      transferir(cena, deVolta(cena)),
      lancar(cena),
      lancar(cena, { contaId: cena.outraContaId }),
    ]);
    expect(respostas.map(resultado)).toEqual(Array<string>(5).fill('201'));
    expect(await saldos(cena)).toEqual([993_910n, 53_910n]);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });
});

type Pedir = (cena: Cena, corpo?: object, opcoes?: { readonly chave?: string }) => Promise<Response>;
const ROTAS: readonly (readonly [string, Pedir, number])[] = [
  ['transferência', transferir, 2],
  ['avulsa', lancar, 1],
];

describe.each(ROTAS)('%s', (_nome, pedir, linhas) => {
  it('a mesma chave ao mesmo tempo: grava uma vez só', async () => {
    const cena = await novaCena(app);
    const chave = novaChave('avulsa');
    const respostas = await Promise.all([1, 2, 3].map(async () => pedir(cena, {}, { chave })));
    const aceitas = ['201', '409 requisicao_em_andamento'];
    expect(respostas.map(resultado).filter((r) => !aceitas.includes(r))).toEqual([]);
    expect(await linhasNa(cena.empresa)).toHaveLength(linhas);
  });

  it('a mesma chave com a reserva vencida no meio: o livro recusa a segunda', async () => {
    const cena = await novaCena(app);
    const chave = novaChave('avulsa');
    const respostas = await comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
      const primeira = pedir(cena, {}, { chave });
      const daPrimeira = await quemEspera(pid);
      await vencerReserva(chave);
      const segunda = pedir(cena, {}, { chave });
      await quemEspera(daPrimeira);
      await soltar();
      return Promise.all([primeira, segunda]);
    });
    expect(respostas.map(resultado)).toEqual(['201', '409 idempotencia_conflito']);
    expect(await linhasNa(cena.empresa)).toHaveLength(linhas);
  });

  type Perda = (cena: Cena) => Promise<unknown>;
  const noVinculo =
    (mudanca: string): Perda =>
    async ({ empresa }) =>
      dono.query(`update organizacao_usuarios set ${mudanca} where organizacao_id = $1`, [empresa]);
  const PERDAS: readonly (readonly [string, Perda, string])[] = [
    ['módulo desligado', async (cena) => encerrarAssinatura(cena.assinaturaId), '403 modulo_inativo'],
    ['permissão', noVinculo(`permissoes_negadas = '{bancario.movimentar}'`), '403 sem_permissao'],
    ['vínculo suspenso', noVinculo(`status = 'suspenso'`), '403 sem_permissao'],
    ['empresa suspensa', async (cena) => mudarStatusDaEmpresa(cena.empresa, 'suspensa'), '403 sem_permissao'],
  ];

  it.each(PERDAS)('perdeu durante a espera: %s → 403, e nada gravado', async (_caso, perda, esperado) => {
    const cena = await novaCena(app);
    const antes = await gravadoNa(cena);
    const resposta = await comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
      const pedido = pedir(cena);
      await quemEspera(pid);
      await perda(cena);
      await soltar();
      return pedido;
    });
    expect(resultado(resposta)).toBe(esperado);
    expect(await gravadoNa(cena)).toEqual(antes);
  });
});
