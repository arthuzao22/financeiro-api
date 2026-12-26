// S6.F4 (D88) · a primeira transferência que a conta recebe avisa os outros administradores. A padrão da
// cena é de R$ 1.500,00 da conta A para a B.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { avulsaNa, travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { resultado } from '../../baixas/__tests__/apoio-do-comprovante.js';
import { estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import { novaConta, vencerReserva } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { avisadosEm, primeirasNa } from '../../contas-financeiras/__tests__/apoio-de-avisos-da-conta.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { emOrdem } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  ajuste,
  type Cena,
  lancarOk,
  novaCena,
  transferenciaRecusada,
  transferidaDe,
  transferir,
  transferirOk,
} from './apoio-das-avulsas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** O único evento esperado: a conta B, por quem está logado. */
const soDaB = ({ outraContaId, usuarioId }: Cena): unknown[] => [[outraContaId, { autorId: usuarioId }]];

describe('primeira transferência', () => {
  it('avisa cada administrador uma vez, sem valor nem dado bancário; a segunda, nada', async () => {
    const cena = await novaCena(app);
    const { empresa, usuarioId, outraContaId: contaId } = cena;
    const outros = [
      await criarMembro(empresa, { papel: 'admin_empresa' }),
      await criarMembro(empresa, { papel: 'admin_empresa' }),
    ].map((membro) => membro.usuarioId);
    await transferirOk(cena, { valor: '9000.00' });
    await transferirOk(cena, { valor: '1.00' });

    expect(await primeirasNa(empresa)).toEqual(soDaB(cena));
    const todos = [...outros, usuarioId];
    await avisadosEm(empresa, todos);
    const recebidas = await avisadosEm(empresa, todos);
    expect(recebidas.map((recebida) => recebida.usuarioId).sort()).toEqual([...outros].sort());
    for (const { tipo, titulo, corpo, dados } of recebidas) {
      expect(tipo).toBe('conta_primeira_transferencia');
      expect(titulo).toMatch(/^Conta ".+" recebeu a primeira transferência$/);
      expect(corpo).toBe('Se você não esperava, confira a conta e o extrato dela.');
      expect(dados).toEqual({ contaId, deduplicacao: contaId });
    }
  });

  it('estornada, continua sendo a primeira: a seguinte não avisa', async () => {
    const cena = await novaCena(app);
    const { entrada } = await transferirOk(cena);
    await estornarOk(cena, entrada.id);
    await transferirOk(cena);
    expect(await primeirasNa(cena.empresa)).toEqual(soDaB(cena));
  });

  it('tarifa, ajuste de entrada, saída e estorno da saída antes não contam', async () => {
    const cena = await novaCena(app);
    const { contaId, outraContaId, empresa, usuarioId } = cena;
    const terceira = await novaConta(empresa, '0.00');
    await avulsaNa(cena, { contaId: outraContaId });
    await lancarOk(cena, { ...ajuste(cena, { sentido: 'entrada' }), contaId: outraContaId });
    const { saida } = await transferirOk(cena, { contaOrigemId: outraContaId, contaDestinoId: terceira });
    await estornarOk(cena, saida.id);
    await transferirOk(cena);
    expect(await primeirasNa(empresa)).toEqual([
      [terceira, { autorId: usuarioId }],
      [outraContaId, { autorId: usuarioId }],
    ]);
    await transferirOk(cena, { contaOrigemId: outraContaId, contaDestinoId: contaId });
    expect(await primeirasNa(empresa)).toHaveLength(3);
  });

  it('a mesma chave repetida e a recusada não publicam', async () => {
    const cena = await novaCena(app);
    // `transferenciaRecusada` prova que nada foi gravado, nem evento.
    await transferenciaRecusada(cena, { dataEfetiva: '2099-01-01' });
    const cheia = await novaConta(cena.empresa, '9999999999999.99');
    const recusada = await transferenciaRecusada(cena, { contaDestinoId: cheia, valor: '0.01' });
    expect(recusada).toMatchObject({ codigo: 'saldo_fora_do_limite' });

    const chave = novaChave('transferencia');
    const primeira = transferidaDe(await transferir(cena, {}, { chave }));
    await vencerReserva(chave);
    expect(transferidaDe(await transferir(cena, {}, { chave }))).toEqual(primeira);
    expect(await primeirasNa(cena.empresa)).toEqual(soDaB(cena));
  });
});

describe('duas transferências simultâneas para a mesma conta: um evento só', () => {
  it('em fila na trava da conta que recebe', async () => {
    const cena = await novaCena(app);
    const terceira = await novaConta(cena.empresa, '5000.00');
    const respostas = await emOrdem(
      travaDaConta(cena.outraContaId),
      async () => transferir(cena),
      async () => transferir(cena, { contaOrigemId: terceira }),
    );
    expect(respostas.map(resultado)).toEqual(['201', '201']);
    expect(await primeirasNa(cena.empresa)).toEqual(soDaB(cena));
  });

  it('cinco soltas, de origens diferentes', async () => {
    const cena = await novaCena(app);
    const origens = [cena.contaId];
    for (let i = 0; i < 4; i += 1) origens.push(await novaConta(cena.empresa, '5000.00'));
    const respostas = await Promise.all(
      origens.map(async (contaOrigemId) => transferir(cena, { contaOrigemId })),
    );
    expect(respostas.map(resultado)).toEqual(Array<string>(5).fill('201'));
    expect(await primeirasNa(cena.empresa)).toEqual(soDaB(cena));
  });
});
