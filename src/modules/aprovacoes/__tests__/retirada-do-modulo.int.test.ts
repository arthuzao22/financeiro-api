// S5.4c · desligar o módulo `aprovacoes` (D64 a, e, f; RN-09, RN-23), pelas rotas reais da plataforma:
// as vias que tiram o módulo hoje são recusadas com título aguardando, sem efeito nem auditoria; data
// futura e encerramento passam; com a assinatura vencida, o que está pendente segue aprovável.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  criarUsuario,
  encerrarPools,
  inserirPessoa,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { inserirTitulo, levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { hoje, postar } from '../../assinaturas/__tests__/cenario-de-assinaturas.js';
import {
  assinar,
  criarEmpresa,
  criarGrupo,
  criarPlano,
  encerrarAssinatura,
  encerrarTudo,
  erroDe,
} from '../../auth/__tests__/cenario-de-auth.js';
import { planoDaAssinatura } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { lancarOk } from '../../titulos/__tests__/apoio-de-alcada.js';
import { cancelarOk } from '../../titulos/__tests__/apoio-de-cancelamento.js';
import {
  acessoDe,
  assinarPelaRota,
  type CenaDaRetirada,
  cenaDaRetirada,
  COM_ACESSO,
  desligar,
  editarPlano,
  empresaComRegra,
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

const um = (organizacaoId: string): { organizacaoId: string; titulos: number } => ({
  organizacaoId,
  titulos: 1,
});

interface NoGrupo {
  readonly c: CenaDaRetirada;
  readonly grupoId: string;
  readonly planoDoGrupo: string;
}

/** A empresa num grupo cujo plano tem o módulo, com um título aguardando. */
async function pendenteNoGrupo(): Promise<NoGrupo> {
  const c = await cenaDaRetirada();
  const { grupoId } = await criarGrupo();
  const assinatura = await assinar({ grupoId }, { modulos: ['aprovacoes'] });
  await ok(incluirNoGrupo(c, grupoId));
  await pendente(c);
  return { c, grupoId, planoDoGrupo: await planoDaAssinatura(assinatura) };
}

describe('D64 a: tirar o módulo hoje com título aguardando → 409, sem efeito', () => {
  it('assinatura nova da empresa: sem data, com a data de hoje e perdendo os extras', async () => {
    const c = await cenaDaRetirada();
    const titular = `/organizacoes/${c.empresa}` as const;
    await ok(assinarPelaRota(c, titular, { planoId: c.planoSem, modulosExtra: ['aprovacoes'] }));
    await pendente(c);
    await pendente(c, '9000.01');
    const recusa = { empresas: [{ organizacaoId: c.empresa, titulos: 2 }] };

    await recusadaPorPendentes(c, async () => desligar(c), recusa);
    const comData = { planoId: c.planoSem, vigenteDe: hoje().paraTexto() };
    await recusadaPorPendentes(c, async () => assinarPelaRota(c, titular, comData), recusa);

    expect(await acessoDe(c)).toEqual(COM_ACESSO);
  });

  it('assinatura nova do grupo', async () => {
    const { c, grupoId } = await pendenteNoGrupo();

    await recusadaPorPendentes(
      c,
      async () => assinarPelaRota(c, `/grupos/${grupoId}`, { planoId: c.planoSem }),
      { ids: [grupoId], empresas: [um(c.empresa)] },
    );
  });

  it('PATCH do plano: sem confirmar → plano_com_assinaturas; confirmado → recusado do mesmo jeito', async () => {
    const c = await cenaDaRetirada();
    await pendente(c);
    const plano = await planoDaAssinatura(c.assinaturaId);
    const corpo = { versao: 1, modulos: [OUTRO] };

    const semConfirmar = await editarPlano(c, plano, corpo);
    await recusadaPorPendentes(c, async () => editarPlano(c, plano, { ...corpo, confirmarImpacto: true }), {
      ids: [plano],
      empresas: [um(c.empresa)],
    });

    expect([semConfirmar.status, erroDe(semConfirmar).codigo]).toEqual([409, 'plano_com_assinaturas']);
  });

  it('PATCH do plano do grupo → as empresas do grupo contam', async () => {
    const { c, grupoId, planoDoGrupo } = await pendenteNoGrupo();
    const corpo = { versao: 1, modulos: [OUTRO], confirmarImpacto: true };

    await recusadaPorPendentes(c, async () => editarPlano(c, planoDoGrupo, corpo), {
      ids: [grupoId, planoDoGrupo],
      empresas: [um(c.empresa)],
    });
  });

  it('incluir a empresa em grupo cujo plano não tem o módulo', async () => {
    const c = await cenaDaRetirada();
    await pendente(c);
    const { grupoId } = await criarGrupo();
    await assinar({ grupoId }, { modulos: [OUTRO] });

    await recusadaPorPendentes(c, async () => incluirNoGrupo(c, grupoId), {
      ids: [grupoId],
      empresas: [um(c.empresa)],
    });
  });

  it('retirar do grupo a empresa que só tem o módulo por ele', async () => {
    const { c, grupoId } = await pendenteNoGrupo();
    await encerrarAssinatura(c.assinaturaId);

    await recusadaPorPendentes(c, async () => retirarDoGrupo(c, grupoId), {
      ids: [grupoId],
      empresas: [um(c.empresa)],
    });
  });
});

const retirarDoPlano = async (c: CenaDaRetirada, plano: string): Promise<Response> =>
  editarPlano(c, plano, { versao: 1, modulos: [OUTRO], confirmarImpacto: true });

describe('Plano com várias empresas', () => {
  it('duas empresas, só uma com título aguardando → recusado por ela; sem pendente, as duas perdem', async () => {
    const c = await cenaDaRetirada();
    const outra = await empresaComRegra();
    const plano = await criarPlano(['aprovacoes']);
    for (const id of [c.empresa, outra.ref.empresa]) {
      await ok(assinarPelaRota(c, `/organizacoes/${id}`, { planoId: plano }));
    }
    const t = await pendente(outra);

    await recusadaPorPendentes(c, async () => retirarDoPlano(c, plano), {
      ids: [plano],
      empresas: [um(outra.ref.empresa)],
    });
    await cancelarOk({ ...outra, t });
    await ok(retirarDoPlano(c, plano));

    expect([await acessoDe(c), await acessoDe(outra)]).toEqual([SEM_ACESSO, SEM_ACESSO]);
  });

  it('duas com pendentes → as duas nos detalhes, a de mais títulos primeiro', async () => {
    const c = await cenaDaRetirada();
    const outra = await empresaComRegra();
    const plano = await criarPlano(['aprovacoes']);
    for (const id of [c.empresa, outra.ref.empresa]) {
      await ok(assinarPelaRota(c, `/organizacoes/${id}`, { planoId: plano }));
    }
    await pendente(c);
    await pendente(outra);
    await pendente(outra, '9000.01');

    await recusadaPorPendentes(c, async () => retirarDoPlano(c, plano), {
      ids: [plano],
      empresas: [{ organizacaoId: outra.ref.empresa, titulos: 2 }, um(c.empresa)],
    });
  });

  it('21 empresas com pendentes → 20 nos detalhes, haMais, e os totais contam todas', async () => {
    const c = await cenaDaRetirada();
    const { grupoId } = await criarGrupo();
    await assinar({ grupoId }, { modulos: ['aprovacoes'] });
    const criadoPor = await criarUsuario();
    for (let i = 0; i < 21; i += 1) {
      const organizacaoId = await criarEmpresa({ grupoId });
      const pessoaId = await inserirPessoa({ organizacaoId, ehFornecedor: true });
      await inserirTitulo({ organizacaoId, pessoaId, criadoPor, status: 'aguardando_aprovacao' });
    }

    const resposta = await assinarPelaRota(c, `/grupos/${grupoId}`, { planoId: c.planoSem });

    const { codigo, detalhes } = erroDe(resposta);
    expect([resposta.status, codigo]).toEqual([409, 'titulos_aguardando_aprovacao']);
    expect(detalhes).toMatchObject({ titulos: 21, quantidadeDeEmpresas: 21, haMais: true });
    expect(detalhes.empresas).toHaveLength(20);
  });
});

describe('O que não bloqueia', () => {
  it('quem já estava sem o módulo, com pendente, muda de assinatura e de grupo', async () => {
    const c = await cenaDaRetirada();
    await pendente(c);
    await encerrarAssinatura(c.assinaturaId);
    const { grupoId } = await criarGrupo();
    await assinar({ grupoId }, { modulos: [OUTRO] });

    await ok(desligar(c));
    await ok(incluirNoGrupo(c, grupoId));
    await ok(retirarDoGrupo(c, grupoId));
  });

  it('título aberto, aprovado ou rejeitado não bloqueia', async () => {
    const c = await cenaDaRetirada();
    await lancarOk(c, '10.00');
    const [aprovado, rejeitado] = [await pendente(c), await pendente(c, '9000.01')];
    await levarTituloA(aprovado.id, 'aberto', '2027-01-02T10:00:00.000Z');
    await levarTituloA(rejeitado.id, 'rejeitado');

    await ok(desligar(c));

    expect(await acessoDe(c)).toEqual(SEM_ACESSO);
  });

  it('recusado; cancelado o último pendente, a mesma ação passa', async () => {
    const c = await cenaDaRetirada();
    const t = await pendente(c);

    await recusadaPorPendentes(c, async () => desligar(c), { empresas: [um(c.empresa)] });
    await cancelarOk({ ...c, t });
    await ok(desligar(c));

    expect(await acessoDe(c)).toEqual(SEM_ACESSO);
  });

  it('mudança que mantém o módulo passa: plano com ele, extras, só o nome do plano e grupo com ele', async () => {
    const c = await cenaDaRetirada();
    await pendente(c);
    const titular = `/organizacoes/${c.empresa}` as const;
    const comModulo = await criarPlano(['aprovacoes', OUTRO]);
    const { grupoId } = await criarGrupo();
    await assinar({ grupoId }, { modulos: ['aprovacoes'] });

    await ok(assinarPelaRota(c, titular, { planoId: comModulo }));
    await ok(editarPlano(c, comModulo, { versao: 1, nome: 'Outro nome' }));
    await ok(editarPlano(c, comModulo, { versao: 2, modulos: ['aprovacoes'], confirmarImpacto: true }));
    await ok(assinarPelaRota(c, titular, { planoId: c.planoSem, modulosExtra: ['aprovacoes'] }));
    await ok(incluirNoGrupo(c, grupoId));

    expect(await acessoDe(c)).toEqual(COM_ACESSO);
  });

  it('D64 f: data futura (amanhã) e encerrar passam, da empresa e do grupo; hoje o módulo continua', async () => {
    const c = await cenaDaRetirada();
    await pendente(c);
    const { c: g, grupoId } = await pendenteNoGrupo();
    const amanha = { vigenteDe: hoje().somarDias(1).paraTexto() };

    await ok(assinarPelaRota(c, `/organizacoes/${c.empresa}`, { planoId: c.planoSem, ...amanha }));
    await ok(assinarPelaRota(g, `/grupos/${grupoId}`, { planoId: g.planoSem, ...amanha }));

    expect([await acessoDe(c), await acessoDe(g)]).toEqual([COM_ACESSO, COM_ACESSO]);
  });

  it('D64 f: encerrar a assinatura hoje passa, da empresa e do grupo', async () => {
    const c = await cenaDaRetirada();
    await pendente(c);
    const { c: g, grupoId } = await pendenteNoGrupo();

    await ok(encerrar(c, `/organizacoes/${c.empresa}`));
    await ok(encerrar(g, `/grupos/${grupoId}`));

    expect([await acessoDe(c), await acessoDe(g)]).toEqual([COM_ACESSO, COM_ACESSO]);
  });
});

const encerrar = async (c: CenaDaRetirada, titular: string): Promise<Response> =>
  postar(c.app, c.admin, { caminho: `${titular}/assinaturas/encerrar`, corpo: {} });

describe('D64 e: assinatura vencida com título aguardando', () => {
  it('RN-09: o módulo segue para decidir o pendente; título novo nasce aberto', async () => {
    const c = await empresaComRegra();
    await pendente(c);
    await encerrarAssinatura(c.assinaturaId);

    const novo = await lancarOk(c, '9000.01');

    expect([novo.status, novo.aprovacao]).toEqual(['aberto', null]);
    expect(await acessoDe(c)).toEqual(COM_ACESSO);
  });

  it.each<[string, string, string | null]>([
    ['aprovado', 'aberto', '2027-01-02T10:00:00.000Z'],
    ['rejeitado', 'rejeitado', null],
  ])('com dois pendentes, some só quando o último é %s', async (_caso, status, aprovadoEm) => {
    const c = await empresaComRegra();
    const [t1, t2] = [await pendente(c), await pendente(c, '9000.01')];
    await encerrarAssinatura(c.assinaturaId);

    await cancelarOk({ ...c, t: t1 });
    const comUm = await acessoDe(c);
    await levarTituloA(t2.id, status, aprovadoEm);

    expect([comUm, await acessoDe(c)]).toEqual([COM_ACESSO, SEM_ACESSO]);
  });

  it('multiempresa: o pendente de uma empresa não dá o módulo a outra', async () => {
    const c = await empresaComRegra();
    await pendente(c);
    const outra = await empresaComRegra();
    for (const { assinaturaId } of [c, outra]) await encerrarAssinatura(assinaturaId);

    expect([await acessoDe(c), await acessoDe(outra)]).toEqual([COM_ACESSO, SEM_ACESSO]);
  });
});
