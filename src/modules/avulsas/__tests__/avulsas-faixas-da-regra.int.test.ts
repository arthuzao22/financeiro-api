// S6.8 (QA) · D84 f: as condições da regra de aprovação na saída avulsa (faixa com máximo, sem mínimo, categoria,
// centro e as duas juntas), o que nunca a consulta, e o módulo de aprovações retirado durante a espera.
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirCentro } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { resultado } from '../../baixas/__tests__/apoio-do-comprovante.js';
import { centavosEm, estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import { type Comando, comPausa, EXCLUSIVA, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  ajuste,
  avulsaRecusada,
  cenaComAprovacoes,
  type Cena,
  lancar,
  lancarOk,
  novaPatrimonial,
  novaRegra,
  transferirOk,
} from './apoio-das-avulsas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const EXIGE = { status: 422, codigo: 'saida_exige_aprovacao', detalhes: {} };

/** Entrada, transferência e estorno passam com qualquer regra. */
async function livresNa(cena: Cena, valor: string): Promise<void> {
  const antes = await centavosEm(cena.contaId);
  const { id } = await lancarOk(cena, { tipo: 'rendimento', valor });
  await estornarOk(cena, id);
  const entrada = await lancarOk(cena, ajuste(cena, { sentido: 'entrada', valor }));
  await estornarOk(cena, entrada.id);
  const { saida } = await transferirOk(cena, { valor });
  await estornarOk(cena, saida.id);
  expect(await centavosEm(cena.contaId)).toBe(antes);
}

describe('as condições da regra', () => {
  it('faixa de 100,00 a 200,00: os dois limites contam, e fora dela passa', async () => {
    const cena = await cenaComAprovacoes(app);
    await novaRegra(cena, { valorMinimo: '100.00', valorMaximo: '200.00' });
    for (const valor of ['100.00', '150.00', '200.00']) {
      expect(await avulsaRecusada(cena, { valor })).toEqual(EXIGE);
      expect(await avulsaRecusada(cena, ajuste(cena, { valor }))).toEqual(EXIGE);
    }
    for (const valor of ['99.99', '200.01']) await lancarOk(cena, { valor });
    expect(await centavosEm(cena.contaId)).toBe(970_000n);
    await livresNa(cena, '150.00');
  });

  it('só com o máximo: do primeiro centavo até ele', async () => {
    const cena = await cenaComAprovacoes(app);
    await novaRegra(cena, { valorMinimo: null, valorMaximo: '200.00' });
    for (const valor of ['0.01', '200.00']) expect(await avulsaRecusada(cena, { valor })).toEqual(EXIGE);
    await lancarOk(cena, { valor: '200.01' });
    await livresNa(cena, '0.01');
  });

  it('sem limite nenhum: toda saída, e só ela', async () => {
    const cena = await cenaComAprovacoes(app);
    await novaRegra(cena, { valorMinimo: null });
    for (const valor of ['0.01', '9999999999999.99']) {
      expect(await avulsaRecusada(cena, { valor })).toEqual(EXIGE);
    }
    await livresNa(cena, '5000.00');
  });

  it('por categoria: só a da regra', async () => {
    const cena = await cenaComAprovacoes(app);
    await novaRegra(cena, { valorMinimo: null, categoriaIds: [cena.categoriaId] });
    expect(await avulsaRecusada(cena)).toEqual(EXIGE);
    await lancarOk(cena, ajuste(cena));
    await livresNa(cena, '10.90');
  });

  it('por categoria e centro: só com os dois; com um ou sem centro, passa', async () => {
    const cena = await cenaComAprovacoes(app);
    const { empresa: organizacaoId, patrimonialId } = cena;
    const [daRegra, outro] = [await inserirCentro({ organizacaoId }), await inserirCentro({ organizacaoId })];
    const condicoes = { categoriaIds: [patrimonialId], centroCustoIds: [daRegra] };
    await novaRegra(cena, { valorMinimo: null, ...condicoes });
    expect(await avulsaRecusada(cena, ajuste(cena, { centroDeCustoId: daRegra }))).toEqual(EXIGE);
    await lancarOk(cena, ajuste(cena, { centroDeCustoId: outro }));
    await lancarOk(cena, ajuste(cena));
    const outraCategoria = await novaPatrimonial(organizacaoId);
    await lancarOk(cena, ajuste(cena, { centroDeCustoId: daRegra, categoriaId: outraCategoria }));
    await lancarOk(cena, { centroDeCustoId: daRegra });
    const entrada = ajuste(cena, { centroDeCustoId: daRegra, sentido: 'entrada' });
    await lancarOk(cena, entrada);
  });

  it('duas regras: basta uma alcançar', async () => {
    const cena = await cenaComAprovacoes(app);
    await novaRegra(cena, { valorMinimo: '5000.00', prioridade: 9 });
    await novaRegra(cena, { valorMinimo: '10.00', valorMaximo: '20.00' });
    for (const valor of ['10.90', '5000.00']) expect(await avulsaRecusada(cena, { valor })).toEqual(EXIGE);
    await lancarOk(cena, { valor: '4999.99' });
  });
});

describe('o módulo de aprovações retirado enquanto a saída espera', () => {
  const retirar = ({ assinaturaId }: Cena): Comando => [
    `delete from plano_modulos where modulo = 'aprovacoes'
      and plano_id = (select plano_id from assinaturas_plataforma where id = $1)`,
    [assinaturaId],
  ];

  it('na trava do módulo: a retirada confirmada libera; a desfeita ainda barra', async () => {
    const cena = await cenaComAprovacoes(app);
    await novaRegra(cena, { valorMinimo: null });
    const comRetirada = async (fim: 'commit' | 'rollback'): Promise<string> =>
      comPausa([EXCLUSIVA, retirar(cena)], async ({ pid, soltar }) => {
        const pedido = lancar(cena);
        await quemEspera(pid);
        await soltar(fim);
        return resultado(await pedido);
      });
    expect(await comRetirada('rollback')).toBe('422 saida_exige_aprovacao');
    expect(await comRetirada('commit')).toBe('201');
    expect(await centavosEm(cena.contaId)).toBe(998_910n);
  });

  it('na conta: a regra que ficou não barra mais', async () => {
    const cena = await cenaComAprovacoes(app);
    await novaRegra(cena, { valorMinimo: null });
    const resposta = await comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
      const pedido = lancar(cena);
      await quemEspera(pid);
      await dono.query(...retirar(cena));
      await soltar();
      return pedido;
    });
    expect(resultado(resposta)).toBe('201');
  });
});
