// S6.F6 (RN-17) · toda rota que exige justificativa recusa o texto que só parece vazio e aceita o texto comum,
// com acento e emoji, que fica na auditoria.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirAnalitica } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { mesaNa, pendente, postarRejeitar } from '../../aprovacoes/__tests__/apoio-de-decisoes.js';
import { criarEmpresa, encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { ajuste, type Cena, lancar, novaCena } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import {
  criarAdmin,
  encerrarDono,
  entrarComoAdmin,
} from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { manual, parcela, percentual, editar } from '../../titulos/__tests__/apoio-de-edicao.js';
import { criar } from '../../titulos/__tests__/cenario-de-titulos.js';
import { baixarVarias, corpoDaMultipla } from './apoio-da-baixa-multipla.js';
import { tituloAReceber } from './apoio-de-recebimento.js';
import { pedirEstorno } from './apoio-do-estorno.js';
import { pagando } from './apoio-do-lote.js';
import { postarEm } from './apoio-do-teto.js';
import { gravadoNa, novoTitulo, pagar, pagarOk } from './cenario-da-rota-de-baixas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
  await encerrarDono();
});

/** Dois por rota: o limite é de 30 escritas por minuto. Os outros casos estão no teste de unidade. */
const EM_BRANCO = ['\u2800'.repeat(20), 'ok \u200B\u3164 \u115F\u1160\uFFA0\u2800\uFE0F'.repeat(2)];
const COMUM = 'Devolução já combinada com a Zoë: 50% 👍🏽 ❤️';

type Pedir = (justificativa: string) => Promise<Response>;

/** As rotas da empresa, com o status de quem passa e a ação que fica na auditoria. */
async function rotasDa(cena: Cena): Promise<readonly (readonly [acao: string, status: number, Pedir])[]> {
  const { sessao, contaId, pessoaId, empresa: organizacaoId } = cena;
  const [aCancelar, aEstornar] = [await novoTitulo(cena), await novoTitulo(cena)];
  const [aEditar, aReceber] = [await tituloAReceber(cena), await tituloAReceber(cena)];
  const naMultipla = pagando(await tituloAReceber(cena), 0, [100_000n, { desconto: 1n }]);
  const { baixa } = await pagarOk(cena, aEstornar, { valorPago: '1000.00' });
  const categoriaId = await inserirAnalitica({ organizacaoId });
  const encargos = { multa: '0', jurosAoMes: '0', desconto: '0.01', descontoAte: '2026-12-10' };
  const novo = {
    tipo: 'pagar',
    pessoaId,
    descricao: 'Compra repetida',
    competencia: '2026-12',
    parcelamento: manual(parcela('1000.00', '2026-12-01')),
    rateio: percentual([categoriaId, '100']),
    confirmarDuplicidade: true,
  };
  return [
    [
      'titulo.cancelar',
      200,
      async (justificativa) =>
        postarEm(cena, sessao, {
          caminho: `/titulos/${aCancelar.tituloId}/cancelar`,
          corpo: { versao: aCancelar.versao, justificativa },
        }),
    ],
    [
      'titulo.editar',
      200,
      async (justificativa) => {
        const corpo = { versao: aEditar.versao, encargos, justificativa };
        return editar(app, sessao, { id: aEditar.tituloId, corpo });
      },
    ],
    [
      'titulo.confirmar_duplicidade',
      201,
      async (justificativa) => criar(app, sessao, { ...novo, justificativa }),
    ],
    [
      'baixa.estornar',
      201,
      async (justificativa) => pedirEstorno(cena, { id: baixa.id, corpo: { justificativa } }),
    ],
    [
      'baixa.receber',
      201,
      async (justificativa) =>
        pagar(cena, { titulo: aReceber, corpo: { valorPago: '999.99', desconto: '0.01', justificativa } }),
    ],
    [
      'baixa.receber',
      201,
      async (justificativa) =>
        baixarVarias(cena, corpoDaMultipla(cena, [naMultipla], { contaId, justificativa })),
    ],
    [
      'movimentacao.ajustar_saldo',
      201,
      async (justificativa) => lancar(cena, ajuste(cena, { justificativa })),
    ],
  ];
}

/** As ações da empresa auditadas com este texto. */
async function acoesCom(empresa: string, justificativa: string): Promise<string[]> {
  const { rows } = await dono.query<{ acao: string }>(
    `select acao from auditoria_logs where organizacao_id = $1 and coalesce(depois->>'justificativa', depois->>'motivo') = $2 order by acao`,
    [empresa, justificativa],
  );
  return rows.map(({ acao }) => acao);
}

const recusas = async (pedir: Pedir): Promise<string[]> => {
  const respostas: string[] = [];
  for (const texto of EM_BRANCO) {
    const resposta = await pedir(texto);
    respostas.push(`${String(resposta.status)} ${JSON.stringify(erroDe(resposta))}`);
  }
  return respostas;
};
const TODAS_EXIGEM: unknown[] = Array(EM_BRANCO.length).fill(
  expect.stringMatching(/^422 .*justificativa_obrigatoria/),
);

describe('justificativa que só parece ter texto (RN-17)', () => {
  it('as rotas da empresa recusam sem gravar; o texto comum passa e fica inteiro na auditoria', async () => {
    const cena = await novaCena(app);
    const rotas = await rotasDa(cena);
    const antes = await gravadoNa(cena);
    for (const [acao, , pedir] of rotas) expect(await recusas(pedir), acao).toEqual(TODAS_EXIGEM);
    expect(await gravadoNa(cena)).toEqual(antes);

    for (const [acao, status, pedir] of rotas) {
      const resposta = await pedir(COMUM);
      expect(resposta.status, `${acao} ${JSON.stringify(resposta.body)}`).toBe(status);
    }
    expect(await acoesCom(cena.empresa, COMUM)).toEqual(rotas.map(([acao]) => acao).sort());
  });

  it('rejeitar a aprovação de um título', async () => {
    const m = await mesaNa(app);
    const { id } = await pendente(m);
    const pedir: Pedir = async (justificativa) =>
      postarRejeitar(m, { id, por: m.ana, corpo: { versao: 1, justificativa } });
    expect(await recusas(pedir)).toEqual(TODAS_EXIGEM);
    expect(await acoesCom(m.ref.empresa, COMUM)).toEqual([]);
    expect((await pedir(COMUM)).status).toBe(200);
    expect(await acoesCom(m.ref.empresa, COMUM)).not.toEqual([]);
  });

  it('a plataforma: consultar a equipe no suporte e suspender a empresa', async () => {
    const empresa = await criarEmpresa();
    const sessao = await entrarComoAdmin(app, (await criarAdmin()).email);
    const suporte: Pedir = async (motivo) =>
      postarEm({ app }, sessao, { caminho: `/plataforma/suporte/${empresa}/equipe`, corpo: { motivo } });
    const suspender: Pedir = async (justificativa) => {
      const caminho = `/plataforma/organizacoes/${empresa}/suspender`;
      return postarEm({ app }, sessao, { caminho, corpo: { versao: 1, justificativa } });
    };
    for (const pedir of [suporte, suspender]) {
      expect(await recusas(pedir)).toEqual(TODAS_EXIGEM);
      expect((await pedir(COMUM)).status).toBe(200);
    }
    expect(await acoesCom(empresa, COMUM)).toHaveLength(2);
  });
});
