// S6.4b · QA: muitas baixas ao mesmo tempo e as corridas da chave de idempotência. As esperas são por trava.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, entrar, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { type Comando, comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { livroGravadoNa, perderReserva } from './apoio-do-livro-gravado.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  movimentacoesNa,
  novoTitulo,
  pagar,
  registradaDe,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool, e o Postgres tem 100 conexões. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const INTEGRAL = { valorPago: '1000.00' };

const naConta = ({ contaId }: CenaDePagamento): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];

const resultado = (resposta: Response): string =>
  resposta.status < 400 ? String(resposta.status) : `${String(resposta.status)} ${erroDe(resposta).codigo}`;

/** Quantas respostas de cada resultado. */
function contagem(respostas: readonly Response[]): Record<string, number> {
  const total: Record<string, number> = {};
  for (const daVez of respostas.map(resultado)) total[daVez] = (total[daVez] ?? 0) + 1;
  return total;
}

async function aoMesmoTempo(quantas: number, acao: (n: number) => Promise<Response>): Promise<Response[]> {
  return Promise.all(Array.from({ length: quantas }, async (_, n) => acao(n)));
}

/** Como o painel: `estado_alterado` → tenta outra vez com a versão que a recusa trouxe. */
async function insistir(cena: CenaDePagamento, titulo: TituloDaCena, corpo: object): Promise<Response> {
  const resposta = await pagar(cena, { titulo, corpo });
  if (resposta.status !== 409) return resposta;
  const { codigo, detalhes } = erroDe(resposta);
  if (codigo !== 'estado_alterado') return resposta;
  return insistir(cena, { ...titulo, versao: Number(detalhes.versao) }, corpo);
}

describe('RN-13: baixas simultâneas', () => {
  it('oito na mesma parcela com a mesma versão → uma 201 e sete 409', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const respostas = await aoMesmoTempo(8, async () =>
      pagar(cena, { titulo, corpo: { valorPago: '100.00' } }),
    );
    expect(contagem(respostas)).toEqual({ '201': 1, '409 estado_alterado': 7 });
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({
      parcelas: ['100.00 parcial 2'],
      titulos: ['aberto 3'],
      contas: ['9900.00'],
    });
  });

  it('seis de R$ 300,00 que insistem na parcela de R$ 1.000,00 → três cabem', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const respostas = await aoMesmoTempo(6, async () => insistir(cena, titulo, { valorPago: '300.00' }));
    expect(contagem(respostas)).toEqual({ '201': 3, '422 baixa_acima_do_saldo': 3 });
    expect(await movimentacoesNa(cena.empresa)).toBe(3);
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({
      parcelas: ['900.00 parcial 4'],
      titulos: ['aberto 5'],
      contas: ['9100.00'],
    });
  });

  it('dez títulos na mesma conta, com encargos → todas passam e o saldo fecha no centavo', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulos: TituloDaCena[] = [];
    for (let n = 0; n < 10; n += 1) titulos.push(await novoTitulo(cena));
    const respostas = await Promise.all(
      titulos.map(async (titulo, n) => {
        const valorPago = Dinheiro.deCentavos(BigInt(10_001 + n)).paraDecimal();
        return pagar(cena, { titulo, corpo: { valorPago, juros: '0.01' } });
      }),
    );
    expect(contagem(respostas)).toEqual({ '201': 10 });
    // 10 × R$ 100,01 + (0 + 1 + … + 9) centavos = R$ 1.000,55.
    expect(await saldoDe(cena.contaId)).toBe('8999.45');
    expect(await movimentacoesNa(cena.empresa)).toBe(10);
  });
});

describe('a mesma chave em paralelo nunca paga duas vezes', () => {
  it('requisicao_em_andamento enquanto a primeira corre; depois, a mesma resposta', async () => {
    const cena = await cenaDePagamento({}, app);
    const alvo = { titulo: await novoTitulo(cena), corpo: INTEGRAL };
    const chave = novaChave('baixas');
    const primeira = await comPausa([naConta(cena)], async ({ pid, soltar }) => {
      const emCurso = pagar(cena, alvo, { chave });
      await quemEspera(pid);
      expect(resultado(await pagar(cena, alvo, { chave }))).toBe('409 requisicao_em_andamento');
      await soltar();
      return emCurso;
    });
    const repetida = await pagar(cena, alvo, { chave });
    expect(repetida.headers['idempotent-replayed']).toBe('true');
    expect(registradaDe(repetida)).toEqual(registradaDe(primeira));
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
  });

  it('oito de uma vez → toda 201 é a mesma baixa, e o livro tem uma', async () => {
    const cena = await cenaDePagamento({}, app);
    const alvo = { titulo: await novoTitulo(cena), corpo: INTEGRAL };
    const chave = novaChave('baixas');
    const respostas = await aoMesmoTempo(8, async () => pagar(cena, alvo, { chave }));
    const pagas = respostas.filter(({ status }) => status === 201);
    const outras = respostas.filter(({ status }) => status !== 201);
    expect(new Set(pagas.map((resposta) => registradaDe(resposta).baixa.id)).size).toBe(1);
    expect(outras.map(resultado).filter((daVez) => daVez !== '409 requisicao_em_andamento')).toEqual([]);
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
    expect(await saldoDe(cena.contaId)).toBe('9000.00');
  });

  it('a reserva some com a primeira em curso → a segunda espera e recebe a mesma baixa', async () => {
    const cena = await cenaDePagamento({}, app);
    const alvo = { titulo: await novoTitulo(cena), corpo: INTEGRAL };
    const chave = novaChave('baixas');
    const baixar = async (): Promise<Response> => pagar(cena, alvo, { chave });
    const [primeira, segunda] = await emOrdem(naConta(cena), baixar, async () => {
      await perderReserva(chave);
      return baixar();
    });
    expect(registradaDe(segunda)).toEqual(registradaDe(primeira));
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
  });

  it('a reserva some e a chave paga outro título na mesma hora → 409 baixa_ja_registrada', async () => {
    const cena = await cenaDePagamento({}, app);
    const [t1, t2] = [await novoTitulo(cena), await novoTitulo(cena)];
    const chave = novaChave('baixas');
    const baixar = async (titulo: TituloDaCena): Promise<Response> =>
      pagar(cena, { titulo, corpo: INTEGRAL }, { chave });
    const respostas = await emOrdem(
      naConta(cena),
      async () => baixar(t1),
      async () => {
        await perderReserva(chave);
        return baixar(t2);
      },
    );
    expect(respostas.map(resultado)).toEqual(['201', '409 baixa_ja_registrada']);
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
    expect(await saldoDe(cena.contaId)).toBe('9000.00');
  });

  it('duas pessoas com a mesma chave são dois pagamentos', async () => {
    const cena = await cenaDePagamento({}, app);
    const { email } = await criarMembro(cena.empresa, { papel: 'financeiro' });
    const outraPessoa = await entrar(cena.app, email);
    const chave = novaChave('baixas');
    const primeira = await pagar(cena, { titulo: await novoTitulo(cena), corpo: INTEGRAL }, { chave });
    const alvo = { titulo: await novoTitulo(cena), corpo: INTEGRAL };
    const segunda = await pagar(cena, alvo, { chave, sessao: outraPessoa });
    expect([primeira, segunda].map(resultado)).toEqual(['201', '201']);
    expect(await saldoDe(cena.contaId)).toBe('8000.00');
  });
});

describe('a conta muda enquanto a baixa espera por ela', () => {
  it.each([
    ['desativada', 'ativo = false', '422 conta_inativa'],
    ['corte adiantado', `data_saldo_inicial = '2026-12-02'`, '422 movimentacao_antes_do_corte'],
  ])('%s → 422 e nada no livro', async (_caso, mudanca, esperado) => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const mudar: Comando = [`update contas_financeiras set ${mudanca} where id = $1`, [cena.contaId]];
    const resposta = await comPausa([mudar], async ({ pid, soltar }) => {
      const emCurso = pagar(cena, { titulo, corpo: INTEGRAL });
      await quemEspera(pid);
      await soltar();
      return emCurso;
    });
    expect(resultado(resposta)).toBe(esperado);
    expect(await movimentacoesNa(cena.empresa)).toBe(0);
    const { rows } = await dono.query('select versao from titulos where id = $1', [titulo.tituloId]);
    expect(rows).toEqual([{ versao: titulo.versao }]);
  });
});
