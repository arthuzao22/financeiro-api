// S6.4e3 (QA) · corridas do pedido de excesso com o módulo, a regra e a perda de permissão, e tudo solto (RN-08,
// RN-18; D64 a, D76 b). Nunca 5xx, nunca dois pendentes na parcela, nunca quem pediu decidindo. As esperas são por
// trava, sem sleep fixo.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { alterar } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { postar } from '../../assinaturas/__tests__/cenario-de-assinaturas.js';
import { criarPlano, encerrarTudo, novaApp, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { criarAdmin, entrarComoAdmin } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import {
  type Comando,
  comPausa,
  emOrdem,
  NA_ABERTURA,
  quemEspera,
} from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  cenaDeCorrida,
  type CenaDeCorrida,
  DESNECESSARIO,
  falhas,
  incoerentes,
  noTitulo,
  pedirPor,
  quitar,
  resultado,
  statusDo,
  TETO,
  trocar,
  umTitulo,
} from './apoio-de-corridas-do-excesso.js';
import { aprovar, gravadoComPedidos, pedidoDe, pedirOk } from './apoio-do-pedido-de-excesso.js';
import { corpoDe } from './apoio-do-teto.js';

const app = novaApp();
let cena: CenaDeCorrida;

beforeEach(async () => {
  cena = await cenaDeCorrida(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('Pedido × retirar o módulo', () => {
  interface Plataforma {
    readonly admin: SessaoWeb;
    readonly planoId: string;
  }
  const plataforma = async (): Promise<Plataforma> => ({
    admin: await entrarComoAdmin(app, (await criarAdmin()).email),
    planoId: await criarPlano(['cobranca']),
  });
  const desligar = async ({ admin, planoId }: Plataforma): Promise<Response> =>
    postar(app, admin, { caminho: `/organizacoes/${cena.empresa}/assinaturas`, corpo: { planoId } });

  it('o pedido antes: retirar espera e é recusado; o pedido segue pendente', async () => {
    const [titulo, daPlataforma] = [await umTitulo(cena), await plataforma()];
    const [pedido, retirada] = await emOrdem(
      NA_ABERTURA,
      async () => pedirPor(cena, titulo, cena.ana),
      async () => desligar(daPlataforma),
    );
    expect(await statusDo(pedidoDe(pedido).solicitacao.id)).toBe('pendente');
    expect(resultado(retirada)).toEqual([409, 'titulos_aguardando_aprovacao']);
  });

  it('retirar antes: o pedido espera, relê os módulos e não é mais necessário', async () => {
    const [titulo, daPlataforma] = [await umTitulo(cena), await plataforma()];
    const noPlano: Comando = ['select 1 from planos where id = $1 for update', [daPlataforma.planoId]];
    const respostas = await emOrdem(
      noPlano,
      async () => desligar(daPlataforma),
      async () => pedirPor(cena, titulo, cena.ana),
    );
    expect(respostas.map(resultado)).toEqual([200, DESNECESSARIO]);
  });
});

describe('Pedido × mudança de regra', () => {
  /** Dois níveis: Bia e, depois, quem paga. */
  const mudarNiveis = async (): Promise<Response> => {
    const niveis = [cena.bia.usuarioId, cena.usuarioId].map((id) => ({
      aprovacoesMinimas: 1,
      usuarioIds: [id],
    }));
    return alterar(cena, { id: cena.regra.id, corpo: { versao: 1, niveis } });
  };

  it('o pedido antes: a regra espera, e ele fica com os níveis antigos; pedir de novo o substitui', async () => {
    const titulo = await umTitulo(cena);
    const [pedido, mudanca] = await emOrdem(
      NA_ABERTURA,
      async () => pedirPor(cena, titulo, cena.ana),
      mudarNiveis,
    );
    expect(resultado(mudanca)).toBe(200);
    expect(pedidoDe(pedido).solicitacao.quantidadeDeNiveis).toBe(1);

    const denovo = pedidoDe(await pedirPor(cena, titulo, cena.ana));
    expect([denovo.nova, denovo.solicitacao.quantidadeDeNiveis]).toEqual([true, 2]);
  });

  it('a regra antes: o pedido espera e nasce com os níveis novos', async () => {
    const titulo = await umTitulo(cena);
    // A mudança para aqui com a regra e os níveis já gravados e travados.
    const naAuditoria: Comando = ['lock table auditoria_logs in share mode'];
    const [mudanca, pedido] = await emOrdem(naAuditoria, mudarNiveis, async () =>
      pedirPor(cena, titulo, cena.ana),
    );
    expect(resultado(mudanca)).toBe(200);
    expect(pedidoDe(pedido).solicitacao.quantidadeDeNiveis).toBe(2);
  });
});

describe('Pedido × perda de permissão', () => {
  it.each([
    ['baixas.registrar negada', `permissoes_negadas = '{baixas.registrar}'`],
    ['titulos.ver negada', `permissoes_negadas = '{titulos.ver}'`],
    ['vínculo suspenso', `status = 'suspenso'`],
  ])('%s enquanto o pedido espera → 403, sem gravar', async (_nome, mudanca) => {
    const titulo = await umTitulo(cena);
    const antes = await gravadoComPedidos(cena);
    const resposta = await comPausa([noTitulo(titulo)], async ({ pid, soltar }) => {
      const pedido = pedirPor(cena, titulo, cena.ana);
      await quemEspera(pid);
      await dono.query(`update organizacao_usuarios set ${mudanca} where id = $1`, [cena.ana.vinculoId]);
      await soltar();
      return pedido;
    });
    expect(resultado(resposta)).toEqual([403, 'sem_permissao']);
    expect(await gravadoComPedidos(cena)).toEqual(antes);
  });
});

describe('Tudo solto', () => {
  it('pedir, aprovar, pagar, trocar a parcela e mudar a regra: nenhum 5xx, e o banco fica coerente', async () => {
    const respostas: Response[] = [];
    for (const rodada of [1n, 2n, 3n]) {
      const titulo = await umTitulo(cena);
      const { solicitacao } = await pedirOk(cena, { titulo, corpo: corpoDe(100_000n, TETO) });
      respostas.push(
        ...(await Promise.all([
          pedirPor(cena, titulo, { ...cena.ana, teto: TETO + rodada }),
          pedirPor(cena, titulo, cena.bia),
          aprovar(cena, { id: solicitacao.id, por: cena.ana.sessao }),
          quitar(cena, titulo, TETO),
          quitar(cena, titulo),
          trocar(cena, titulo),
          alterar(cena, { id: cena.regra.id, corpo: { versao: Number(rodada), prioridade: Number(rodada) } }),
        ])),
      );
      expect(await incoerentes(cena), `rodada ${String(rodada)}`).toEqual([]);
    }
    expect(falhas(respostas)).toEqual([]);
  });
});
