// S6.8d · D84 f: a saída avulsa que cai numa regra de aprovação é recusada (cenários 16 e 17 do parecer), por
// valor, categoria-pai e centro, com a regra lida com trava e a recusa só depois de conferir o acesso.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  dono,
  encerrarPools,
  inserirCategoria,
  inserirCentro,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { resultado } from '../../baixas/__tests__/apoio-do-comprovante.js';
import { centavosEm, estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import { vencerReserva } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { comPausa, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  ajuste,
  avulsaRecusada,
  cenaComAprovacoes,
  type Cena,
  lancadaDe,
  lancar,
  lancarOk,
  novaCena,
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

const desativar = async (regraId: string): Promise<unknown> =>
  dono.query('update regras_aprovacao set ativo = false where id = $1', [regraId]);

/** O pedido para na conta; `durante` acontece e é confirmado; o pedido segue. */
async function enquantoEspera(cena: Cena, corpo: object, durante: () => Promise<unknown>): Promise<Response> {
  return comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
    const pedido = lancar(cena, corpo);
    await quemEspera(pid);
    await durante();
    await soltar();
    return pedido;
  });
}

it('16: 4.999,99 passa e 5.000,00 é recusado, no ajuste e na tarifa; o estorno não é barrado', async () => {
  const cena = await cenaComAprovacoes(app);
  await novaRegra(cena);
  expect(await avulsaRecusada(cena, ajuste(cena, { valor: '5000.00' }))).toEqual(EXIGE);
  expect(await avulsaRecusada(cena, { valor: '5000.00' })).toEqual(EXIGE);
  expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
  await lancarOk(cena, ajuste(cena, { valor: '4999.99' }));
  expect(await centavosEm(cena.contaId)).toBe(500_001n);

  const { id } = await lancarOk(cena, ajuste(cena, { valor: '5000.00', sentido: 'entrada' }));
  await estornarOk(cena, id);
  expect(await centavosEm(cena.contaId)).toBe(500_001n);
});

it('17: ajuste de entrada, rendimento e transferência não consultam a regra', async () => {
  const cena = await cenaComAprovacoes(app);
  await novaRegra(cena, { valorMinimo: null });
  await lancarOk(cena, ajuste(cena, { valor: '5000.00', sentido: 'entrada' }));
  await lancarOk(cena, { tipo: 'rendimento', valor: '5000.00' });
  await transferirOk(cena, { valor: '5000.00' });
  expect(await avulsaRecusada(cena, { valor: '0.01' })).toEqual(EXIGE);
});

it('regra por categoria-pai e por centro-pai, só para quem está embaixo', async () => {
  const cena = await cenaComAprovacoes(app);
  const { empresa: organizacaoId } = cena;
  const pai = await inserirCategoria({ organizacaoId, natureza: 'patrimonial' });
  const filha = await novaPatrimonial(organizacaoId, pai);
  await novaRegra(cena, { valorMinimo: null, categoriaIds: [pai] });
  expect(await avulsaRecusada(cena, ajuste(cena, { categoriaId: filha }))).toEqual(EXIGE);
  await lancarOk(cena, ajuste(cena));

  const centroPai = await inserirCentro({ organizacaoId });
  const centroDeCustoId = await inserirCentro({ organizacaoId, paiId: centroPai });
  await novaRegra(cena, { valorMinimo: null, centroCustoIds: [centroPai] });
  expect(await avulsaRecusada(cena, ajuste(cena, { centroDeCustoId }))).toEqual(EXIGE);
  const outroCentro = await inserirCentro({ organizacaoId });
  await lancarOk(cena, ajuste(cena, { centroDeCustoId: outroCentro }));
});

it('regra inativa ou com o módulo de aprovações desligado não barra', async () => {
  const [ligada, desligada] = [await cenaComAprovacoes(app), await novaCena(app)];
  await novaRegra(ligada, { valorMinimo: null, ativo: false });
  await novaRegra(desligada, { valorMinimo: null });
  await lancarOk(ligada, { valor: '9000.00' });
  await lancarOk(desligada, { valor: '9000.00' });
});

describe('durante a espera', () => {
  it('a regra criada barra e a desativada deixa passar', async () => {
    const cena = await cenaComAprovacoes(app);
    const corpo = { valor: '5000.00' };
    let regraId = '';
    const criada = await enquantoEspera(cena, corpo, async () => {
      regraId = await novaRegra(cena);
    });
    expect(resultado(criada)).toBe('422 saida_exige_aprovacao');
    const desativada = await enquantoEspera(cena, corpo, async () => desativar(regraId));
    expect(resultado(desativada)).toBe('201');
    expect(await centavosEm(cena.contaId)).toBe(500_000n);
  });

  it('quem mexe na regra já travada espera o lançamento, que decide pela regra de antes', async () => {
    const cena = await cenaComAprovacoes(app);
    const regraId = await novaRegra(cena);
    // O pedido para no próprio vínculo, com as regras já travadas.
    const noVinculo = 'select 1 from organizacao_usuarios where organizacao_id = $1 for update';
    const resposta = await comPausa([[noVinculo, [cena.empresa]]], async ({ pid, soltar }) => {
      const pedido = lancar(cena, { valor: '5000.00' });
      const doPedido = await quemEspera(pid);
      const mudanca = desativar(regraId);
      await quemEspera(doPedido);
      await soltar();
      await mudanca;
      return pedido;
    });
    expect(resultado(resposta)).toBe('422 saida_exige_aprovacao');
  });

  it('quem perde a permissão recebe 403, e não a recusa da regra', async () => {
    const cena = await cenaComAprovacoes(app);
    await novaRegra(cena);
    const negar = `update organizacao_usuarios set permissoes_negadas = '{bancario.movimentar}'
                    where organizacao_id = $1`;
    const resposta = await enquantoEspera(cena, { valor: '5000.00' }, async () =>
      dono.query(negar, [cena.empresa]),
    );
    expect(resultado(resposta)).toBe('403 sem_permissao');
  });
});

it('a regra criada depois não muda a repetição do que já foi lançado', async () => {
  const cena = await cenaComAprovacoes(app);
  const chave = novaChave('avulsa');
  const primeira = lancadaDe(await lancar(cena, {}, { chave }));
  await novaRegra(cena, { valorMinimo: null });
  await vencerReserva(chave);
  expect(lancadaDe(await lancar(cena, {}, { chave }))).toEqual(primeira);
});
