// S6.4d2 (QA) · desligar o módulo `aprovacoes` com pedido de excesso de multa e juros pendente (D64 a, e; RN-09,
// RN-23): 409 pelas vias da empresa, do grupo e do plano, com os totais certos; decidido ou encerrado, desliga; com a
// assinatura vencida, o pedido segue na central e decidível.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { porPessoas, type RegraDoCenario } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  assinar,
  criarGrupo,
  criarPlano,
  encerrarAssinatura,
  encerrarTudo,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { criarAdmin, entrarComoAdmin } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { cenaDaAlcada, regraNa } from '../../titulos/__tests__/apoio-de-alcada.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import { idsNaCentral } from './apoio-da-central.js';
import { aprovar, type Aprovadora, novaPessoa, ok as decidido, rejeitar } from './apoio-de-decisoes.js';
import { cancelarTitulo, editarPor, excessosDe } from './apoio-de-encerramento.js';
import { deDuasParcelas, nuncaAprovado, regraDoExcesso, valorNovo } from './apoio-de-excesso.js';
import { loteOk } from './apoio-de-lote.js';
import {
  acessoDe,
  assinarPelaRota,
  type CenaDaRetirada,
  COM_ACESSO,
  desligar,
  editarPlano,
  type EmpresaNosDetalhes,
  incluirNoGrupo,
  ok,
  OUTRO,
  pendente,
  recusadaPorPendentes,
  retirarDoGrupo,
  SEM_ACESSO,
} from './apoio-de-retirada.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Um app e um administrador da plataforma no arquivo todo. */
const app = novaApp();
let plataforma: { readonly admin: SessaoWeb; readonly adminId: string; readonly planoSem: string };

beforeAll(async () => {
  const { id: adminId, email } = await criarAdmin();
  plataforma = { adminId, admin: await entrarComoAdmin(app, email), planoSem: await criarPlano([OUTRO]) };
});

interface Empresa extends CenaDaRetirada {
  readonly ana: Aprovadora;
  readonly regraDele: RegraDoCenario;
}

/** Empresa com o módulo e a regra a partir de R$ 5.000,00; Caio lança e pede, Ana decide. */
async function novaEmpresa(): Promise<Empresa> {
  const cena = await cenaDaAlcada(app);
  const ana = await novaPessoa(cena);
  const nivel = porPessoas(1, 1, [ana.usuarioId]);
  await regraNa(cena, { niveis: [nivel] });
  const regraDele = await regraDoExcesso(cena, nivel);
  return { ...cena, ...plataforma, empresa: cena.ref.empresa, ana, regraDele };
}

interface ComPedidos {
  readonly t: Titulo;
  readonly ids: readonly string[];
}

/** Um pedido de Caio em cada parcela do título. */
async function pedidosNo(c: Empresa, t: Titulo): Promise<ComPedidos> {
  return { t, ids: await excessosDe(c, t, { regra: c.regraDele, por: { usuarioId: c.ref.usuarioId } }) };
}
const comUm = async (c: Empresa): Promise<ComPedidos> => pedidosNo(c, await nuncaAprovado(c));
const comDois = async (c: Empresa): Promise<ComPedidos> =>
  pedidosNo(c, await deDuasParcelas(c, valorNovo(1000), valorNovo(2000)));

const doExcesso = ({ empresa }: Empresa, titulos = 1, excessos = 1): EmpresaNosDetalhes => ({
  organizacaoId: empresa,
  titulos,
  excessos,
});

describe('D64 a: só com excesso pendente → 409, sem efeito', () => {
  it('empresa: título com dois conta uma vez; misturado com a normal; o de outra empresa não conta', async () => {
    const [c, outra] = [await novaEmpresa(), await novaEmpresa()];
    await comUm(outra);
    await comDois(c);
    await recusadaPorPendentes(c, async () => desligar(c), { empresas: [doExcesso(c, 1, 2)] });

    await comUm(c);
    await pendente(c, valorNovo(9000));
    await recusadaPorPendentes(c, async () => desligar(c), { empresas: [doExcesso(c, 3, 3)] });

    expect(await acessoDe(c)).toEqual(COM_ACESSO);
  });

  it('empresa sem nenhum pedido desliga, mesmo com outra empresa pendente', async () => {
    const [c, outra] = [await novaEmpresa(), await novaEmpresa()];
    await comUm(outra);

    await ok(desligar(c));

    expect([await acessoDe(c), await acessoDe(outra)]).toEqual([SEM_ACESSO, COM_ACESSO]);
  });

  it('grupo: assinatura nova sem o módulo, incluir em grupo sem ele e retirar de quem só o tem pelo grupo', async () => {
    const c = await novaEmpresa();
    const { grupoId: semModulo } = await criarGrupo();
    await assinar({ grupoId: semModulo }, { modulos: [OUTRO] });
    const { grupoId } = await criarGrupo();
    await assinar({ grupoId }, { modulos: ['aprovacoes'] });
    await comUm(c);
    const recusa = { ids: [grupoId, semModulo], empresas: [doExcesso(c)] };

    await recusadaPorPendentes(c, async () => incluirNoGrupo(c, semModulo), recusa);
    await ok(incluirNoGrupo(c, grupoId));
    const semPlano = async (): ReturnType<typeof desligar> =>
      assinarPelaRota(c, `/grupos/${grupoId}`, { planoId: c.planoSem });
    await recusadaPorPendentes(c, semPlano, recusa);
    await encerrarAssinatura(c.assinaturaId);
    await recusadaPorPendentes(c, async () => retirarDoGrupo(c, grupoId), recusa);
  });

  it('plano de duas empresas: a de mais títulos primeiro, cada uma com os seus; decididos, o plano muda', async () => {
    const [c, outra] = [await novaEmpresa(), await novaEmpresa()];
    const plano = await criarPlano(['aprovacoes']);
    for (const { empresa } of [c, outra]) {
      await ok(assinarPelaRota(c, `/organizacoes/${empresa}`, { planoId: plano }));
    }
    const mudar = async (): ReturnType<typeof desligar> =>
      editarPlano(c, plano, { versao: 1, modulos: [OUTRO], confirmarImpacto: true });
    const daPrimeira = await comDois(c);
    const daOutra = [await comUm(outra), await comUm(outra)];
    const empresas = [doExcesso(outra, 2, 2), doExcesso(c, 1, 2)];
    await recusadaPorPendentes(c, mudar, { ids: [plano], empresas });

    await loteOk(c, c.ana, ...daPrimeira.ids.map((id) => [{ id }] as const));
    await recusadaPorPendentes(c, mudar, { ids: [plano], empresas: [doExcesso(outra, 2, 2)] });
    for (const { ids } of daOutra) await decidido(aprovar(outra, ids[0] ?? '', outra.ana));
    await ok(mudar());

    expect([await acessoDe(c), await acessoDe(outra)]).toEqual([SEM_ACESSO, SEM_ACESSO]);
  });
});

describe('Decidido ou encerrado, desliga', () => {
  const FINS: readonly (readonly [string, (c: Empresa, p: ComPedidos) => Promise<unknown>])[] = [
    ['aprovado', async (c, { ids }) => decidido(aprovar(c, ids[0] ?? '', c.ana))],
    ['rejeitado', async (c, { ids }) => decidido(rejeitar(c, ids[0] ?? '', c.ana))],
    ['encerrado pela edição', async (c, { t }) => statusDe(await editarOVencimento(c, t), 200)],
    ['encerrado pelo cancelamento', async (c, { t }) => statusDe(await cancelarTitulo(c, t), 200)],
  ];

  it('cada desfecho tira o pedido da conta; sem nenhum, a mesma ação passa', async () => {
    const c = await novaEmpresa();
    const pedidos = [await comUm(c), await comUm(c), await comUm(c), await comUm(c)];

    for (const [indice, [, encerrar]] of FINS.entries()) {
      const restantes = FINS.length - indice;
      const empresas = [doExcesso(c, restantes, restantes)];
      await recusadaPorPendentes(c, async () => desligar(c), { empresas });
      await encerrar(c, pedidos[indice] ?? (await comUm(c)));
    }

    await ok(desligar(c));
    expect(await acessoDe(c)).toEqual(SEM_ACESSO);
  });
});

/** Caio muda o vencimento, um campo sensível. */
async function editarOVencimento(c: Empresa, t: Titulo): ReturnType<typeof desligar> {
  const [unica] = t.parcelas;
  const parcelas = [{ id: unica?.id, valor: t.valorTotal, vencimento: '2027-04-20' }];
  const caio = { usuarioId: c.ref.usuarioId, sessao: c.ref.sessao };
  return editarPor(c, { t, por: caio }, { parcelamento: { modo: 'manual', parcelas } });
}

describe('D64 e: assinatura vencida só com excesso pendente', () => {
  it('a central o mostra; decidido sozinho e em lote; o módulo some só com o último', async () => {
    const c = await novaEmpresa();
    const [sozinho, dois] = [await comUm(c), await comDois(c)];
    await encerrarAssinatura(c.assinaturaId);

    expect(await acessoDe(c)).toEqual(COM_ACESSO);
    expect((await idsNaCentral(c, c.ana)).toSorted()).toEqual([...sozinho.ids, ...dois.ids].toSorted());

    await decidido(aprovar(c, sozinho.ids[0] ?? '', c.ana));
    expect(await acessoDe(c)).toEqual(COM_ACESSO);
    const dados = await loteOk(c, c.ana, ...dois.ids.map((id) => [{ id }] as const));
    expect(dados.map((s) => s.status)).toEqual(['aprovada', 'aprovada']);
    expect(await acessoDe(c)).toEqual(SEM_ACESSO);
  });

  it('a edição sensível também encerra o pedido, e o módulo some', async () => {
    const c = await novaEmpresa();
    const { t } = await comUm(c);
    await encerrarAssinatura(c.assinaturaId);

    statusDe(await editarOVencimento(c, t), 200);

    expect(await acessoDe(c)).toEqual(SEM_ACESSO);
  });
});
