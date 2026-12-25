// S6.4e3 (QA) · quem pede o excesso, a Idempotency-Key e o aviso de quem decide (RN-08, RN-18; D61 g, D73).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { avisosDo, publicar } from '../../aprovacoes/__tests__/apoio-de-avisos-do-excesso.js';
import { esvaziarOutbox } from '../../aprovacoes/__tests__/apoio-do-elenco.js';
import {
  criarUsuario,
  encerrarTudo,
  entrar,
  mudarStatusDaEmpresa,
  novaApp,
  suspenderVinculo,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import type { OpcoesDoMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  desativarRegra,
  gravadoComPedidos,
  novoMembro,
  pedidoDe,
  pedidoRecusado,
  pedir,
  pedirOk,
  regraPara,
} from './apoio-do-pedido-de-excesso.js';
import { corpoDe, novaSala, type Sala, t2 } from './apoio-do-teto.js';
import { pagar, type TituloDaCena, vencerReserva } from './cenario-da-rota-de-baixas.js';

const app = novaApp();
let sala: Sala;
let titulo: TituloDaCena;

beforeEach(async () => {
  sala = await novaSala(app);
  titulo = await t2(sala);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const CORPO = corpoDe(10_000n, 5_000_000n);

describe('Quem pede', () => {
  const SEM_PERMISSAO: readonly (readonly [string, OpcoesDoMembro])[] = [
    ['operador', { papel: 'operador' }],
    ['aprovador', { papel: 'aprovador' }],
    ['leitura', { papel: 'leitura' }],
    ['financeiro sem baixas.registrar', { papel: 'financeiro', negadas: ['baixas.registrar'] }],
    ['financeiro sem titulos.ver', { papel: 'financeiro', negadas: ['titulos.ver'] }],
  ];

  it('403 sem_permissao: papel ou permissão que falta; o financeiro pede', async () => {
    for (const [nome, opcoes] of SEM_PERMISSAO) {
      const { sessao } = await novoMembro(sala, opcoes);
      const recusa = await pedidoRecusado(sala, { titulo, corpo: CORPO }, { sessao });
      expect(recusa, nome).toMatchObject({ status: 403, codigo: 'sem_permissao' });
    }
    const financeiro = await novoMembro(sala, { papel: 'financeiro' });
    expect((await pedirOk(sala, { titulo, corpo: CORPO }, financeiro.sessao)).nova).toBe(true);
  });

  it('sem vínculo, de outra empresa e com o vínculo suspenso: recusado, sem gravar', async () => {
    const alvo = { titulo, corpo: CORPO };
    const semVinculo = await entrar(app, (await criarUsuario()).email);
    const outra = await novaSala(app);
    const suspensa = await novoMembro(sala);
    await suspenderVinculo(sala.empresa, suspensa.usuarioId);

    const recusas = [
      await pedidoRecusado(sala, alvo, { sessao: semVinculo }),
      await pedidoRecusado(sala, alvo, { sessao: outra.sessao }),
      await pedidoRecusado(sala, alvo, { sessao: suspensa.sessao }),
    ];

    expect(recusas.map(({ status, codigo }) => [status, codigo])).toEqual([
      [403, 'sem_organizacao_ativa'],
      [404, 'nao_encontrado'],
      [401, 'sessao_invalida'],
    ]);
  });

  it('empresa suspensa → 401 sessao_invalida; sem CSRF → 403', async () => {
    const alvo = { titulo, corpo: CORPO };
    const semCsrf = { sessao: { ...sala.sessao, csrf: 'outro' } };
    expect(await pedidoRecusado(sala, alvo, semCsrf)).toMatchObject({ status: 403, codigo: 'csrf_invalido' });
    await mudarStatusDaEmpresa(sala.empresa, 'suspensa');
    expect(await pedidoRecusado(sala, alvo)).toMatchObject({ status: 401, codigo: 'sessao_invalida' });
  });
});

describe('Idempotency-Key', () => {
  it('repetida: a mesma resposta, sem gravar; vencida ou nova: o pedido atual, com nova false', async () => {
    const [alvo, chave] = [{ titulo, corpo: CORPO }, novaChave('excesso')];
    const primeira = pedidoDe(await pedir(sala, alvo, { chave }));
    const gravado = await gravadoComPedidos(sala);

    expect(pedidoDe(await pedir(sala, alvo, { chave }))).toEqual(primeira);
    await vencerReserva(chave);
    expect(pedidoDe(await pedir(sala, alvo, { chave }))).toEqual({ ...primeira, nova: false });
    expect(await pedirOk(sala, alvo)).toEqual({ ...primeira, nova: false });

    expect(await gravadoComPedidos(sala)).toEqual(gravado);
  });

  it('409 com outro corpo e com a chave usada na baixa; 400 sem chave válida', async () => {
    const [alvo, chave] = [{ titulo, corpo: CORPO }, novaChave('excesso')];
    pedidoDe(await pedir(sala, alvo, { chave }));
    const outro = { titulo, corpo: corpoDe(10_000n, 5_000_001n) };
    const conflito = { status: 409, codigo: 'idempotencia_conflito' };
    expect(await pedidoRecusado(sala, outro, { chave })).toMatchObject(conflito);
    const naBaixa = novaChave('baixas');
    expect((await pagar(sala, { titulo, corpo: corpoDe(1_000n, 0n) }, { chave: naBaixa })).status).toBe(201);
    expect(await pedidoRecusado(sala, alvo, { chave: naBaixa })).toMatchObject(conflito);
    expect(await pedidoRecusado(sala, alvo, { chave: 'curta' })).toMatchObject({
      status: 400,
      codigo: 'idempotency_key_obrigatoria',
    });
  });
});

describe('D61 g: ninguém pode decidir', () => {
  it('quem pede é o único do nível: abre, e o worker avisa os administradores', async () => {
    await desativarRegra(sala.regra);
    await regraPara(sala, [{ usuarioId: sala.usuarioId }], { valorMinimo: '5000.00' });
    const outro = await novoMembro(sala);
    await esvaziarOutbox();

    const { nova, solicitacao } = await pedirOk(sala, { titulo, corpo: CORPO });
    await publicar();

    expect(nova).toBe(true);
    const avisos = await avisosDo(solicitacao.id);
    expect(avisos.map(({ tipo, usuarioId }) => [tipo, usuarioId]).toSorted()).toEqual(
      [sala.usuarioId, outro.usuarioId].map((id) => ['aprovacao_sem_aprovador', id]).toSorted(),
    );
  });
});
