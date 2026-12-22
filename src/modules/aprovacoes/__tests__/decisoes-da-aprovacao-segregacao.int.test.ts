// S5.5b · quem não pode decidir, pela rota (RN-08; D60 c, d, D61 d, D64 n): criador, todos os editores
// sensíveis, quem está fora do nível e quem já decidiu, nesta ordem. E a decisão com a assinatura vencida
// (D64 e), com pessoa convidada na alçada e com pessoa desativada no meio do caminho.
import { afterAll, describe, expect, it } from 'vitest';
import { porPapel, porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  banco,
  criarEmpresa,
  encerrarAssinatura,
  encerrarTudo,
  entrar,
  trocar,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { reativar, suspender } from '../../equipe/__tests__/cenario-de-equipe.js';
import { regraNa } from '../../titulos/__tests__/apoio-de-alcada.js';
import { recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import {
  type Aprovadora,
  aprovar,
  aprovarNa,
  decisoesDa,
  editado,
  type Mesa,
  mesa,
  nasDuas,
  nenhumaDas,
  novaPessoa,
  ok,
  pendente,
  postarAprovar,
  postarRejeitar,
  recusada,
  rejeitar,
  tituloAgora,
} from './apoio-de-decisoes.js';
import { acessoDe, COM_ACESSO, SEM_ACESSO } from './apoio-de-retirada.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

async function suspenderOk(m: Mesa, { vinculoId }: Aprovadora): Promise<void> {
  const { status } = await suspender(m.app, vinculoId, { sessao: m.caio.sessao, corpo: { versao: 1 } });
  expect(status).toBe(200);
}

/** Troca a regra da mesa por outra, só com estes níveis. */
async function trocarRegra(m: Mesa, niveis: Parameters<typeof regraNa>[1]): Promise<void> {
  await dono.query('update regras_aprovacao set ativo = false where id = $1', [m.regra.id]);
  await regraNa(m, niveis);
}

describe('Quem não decide, na ordem das recusas (RN-08)', () => {
  it('criador que também editou e está fora do nível → aprovador_e_criador', async () => {
    const m = await mesa();
    const p = await editado(m, (await pendente(m)).t, m.caio);

    expect(await nenhumaDas(m, p, m.caio)).toEqual(nasDuas('403 aprovador_e_criador'));
  });

  it('editora também fora do nível → aprovador_e_editor; só fora do nível → aprovador_fora_do_nivel', async () => {
    const m = await mesa([[['davi']]]);
    const p = await editado(m, (await pendente(m)).t, m.bia);

    expect(await nenhumaDas(m, p, m.bia)).toEqual(nasDuas('403 aprovador_e_editor'));
    expect(await nenhumaDas(m, p, m.ana)).toEqual(nasDuas('403 aprovador_fora_do_nivel'));
    await ok(aprovar(m, p.id, m.davi));
  });

  it('quem aprovou o 1º nível: nomeada no 2º → já decidiu; não nomeada → fora do nível', async () => {
    const m = await mesa([[['ana', 'bia'], 2], [['ana', 'davi']]]);
    const { t, id } = await pendente(m);
    await ok(aprovar(m, id, m.ana));

    const noMesmoNivel = await recusada(t, async () => aprovarNa(m, 2, { id, por: m.ana }));
    await ok(aprovarNa(m, 2, { id, por: m.bia }));
    const noSegundo = await recusada(t, async () => aprovarNa(m, 3, { id, por: m.ana }));
    const deFora = await recusada(t, async () => aprovarNa(m, 3, { id, por: m.bia }));

    expect([noMesmoNivel, noSegundo, deFora].map((r) => [r.status, r.codigo])).toEqual([
      [403, 'aprovador_ja_decidiu'],
      [403, 'aprovador_ja_decidiu'],
      [403, 'aprovador_fora_do_nivel'],
    ]);
    await ok(aprovarNa(m, 3, { id, por: m.davi }));
  });

  it('aprovadora do 2º nível não decide no 1º, nem para rejeitar', async () => {
    const m = await mesa([[['ana']], [['bia']]]);

    expect(await nenhumaDas(m, await pendente(m), m.bia)).toEqual(nasDuas('403 aprovador_fora_do_nivel'));
  });

  it('a segregação vem antes da justificativa: criador sem motivo → 403, não 422', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);

    const erro = await recusada(t, async () => postarRejeitar(m, { id, por: m.caio, corpo: { versao: 1 } }));

    expect(erro).toMatchObject({ status: 403, codigo: 'aprovador_e_criador' });
  });

  it('nível por papel: decide quem tem o papel, mesmo que tenha entrado depois', async () => {
    const m = await mesa();
    await trocarRegra(m, { niveis: [porPapel(1, 1, 'financeiro')] });
    const p = await pendente(m);
    const doPapel = await novaPessoa(m, { papel: 'financeiro', extras: ['titulos.aprovar'] });

    expect(await nenhumaDas(m, p, m.ana)).toEqual(nasDuas('403 aprovador_fora_do_nivel'));
    await ok(aprovar(m, p.id, doPapel));
  });
});

describe('Editores sensíveis (D64 n)', () => {
  it('Ana edita e Bia edita depois: nenhuma das duas decide; Davi decide', async () => {
    const m = await mesa();
    const daAna = await editado(m, (await pendente(m)).t, m.ana);
    const p = await editado(m, daAna.t, m.bia);

    expect(await nenhumaDas(m, p, m.ana)).toEqual(nasDuas('403 aprovador_e_editor'));
    expect(await nenhumaDas(m, p, m.bia)).toEqual(nasDuas('403 aprovador_e_editor'));
    await ok(aprovar(m, p.id, m.davi));
  });

  it('todos os aprovadores editaram → ninguém decide e o título segue aguardando', async () => {
    const m = await mesa([[['ana', 'bia']]]);
    const daAna = await editado(m, (await pendente(m)).t, m.ana);
    const p = await editado(m, daAna.t, m.bia);

    for (const pessoa of [m.ana, m.bia]) {
      expect(await nenhumaDas(m, p, pessoa)).toEqual(nasDuas('403 aprovador_e_editor'));
    }
    expect((await tituloAgora(m, p.t.id)).status).toBe('aguardando_aprovacao');
  });

  it('a primeira edição depois da aprovação recomeça a lista: Ana, editora antiga, volta a decidir', async () => {
    const m = await mesa();
    const daAna = await editado(m, (await pendente(m)).t, m.ana);
    await ok(aprovar(m, daAna.id, m.davi));

    const p = await editado(m, await tituloAgora(m, daAna.t.id), m.bia);

    expect(await nenhumaDas(m, p, m.bia)).toEqual(nasDuas('403 aprovador_e_editor'));
    await ok(aprovar(m, p.id, m.ana));
  });

  it('editora suspensa que volta segue impedida', async () => {
    const m = await mesa();
    const p = await editado(m, (await pendente(m)).t, m.ana);
    await suspenderOk(m, m.ana);
    const volta = await reativar(m.app, m.ana.vinculoId, { sessao: m.caio.sessao, corpo: { versao: 2 } });
    expect(volta.status).toBe(200);

    const deVolta = { ...m.ana, sessao: await entrar(m.app, m.ana.email) };

    expect(await nenhumaDas(m, p, deVolta)).toEqual(nasDuas('403 aprovador_e_editor'));
  });
});

describe('Pessoa convidada (o RLS a esconde da empresa até o aceite)', () => {
  it('enquanto só convidada não decide, e não atrapalha a decisão de quem está com ela no nível', async () => {
    const m = await mesa();
    const convidada = await novaPessoa(m, { status: 'convidado' });
    const ids = [m.ana.usuarioId, convidada.usuarioId];
    await trocarRegra(m, { niveis: [porPessoas(1, 1, ids)] });
    const p = await pendente(m);

    expect(await nenhumaDas(m, p, convidada)).toEqual(nasDuas('403 sem_organizacao_ativa'));
    expect(await ok(aprovar(m, p.id, m.ana))).toMatchObject({ status: 'aprovada' });
    expect((await tituloAgora(m, p.t.id)).status).toBe('aberto');
  });

  it('convidada de outra empresa, depois do aceite: aprova → 200 com o DTO, e os outros leem o título', async () => {
    const m = await mesa();
    const convidada = await novaPessoa(m, { status: 'convidado' });
    await vincular(await criarEmpresa(), convidada.usuarioId, { papel: 'admin_empresa' });
    await trocarRegra(m, { niveis: [porPessoas(1, 1, [convidada.usuarioId])] });
    const p = await pendente(m);
    // O aceite é da própria pessoa (as rotas dele são da S1.4).
    const ator = { organizacaoId: m.ref.empresa, usuarioId: convidada.usuarioId };
    await banco.comTenant(
      ator,
      async (tx) => tx.$executeRaw`
        update organizacao_usuarios set status = 'ativo', versao = versao + 1
         where id = ${convidada.vinculoId}::uuid`,
    );
    const sessao = await entrar(m.app, convidada.email);
    expect((await trocar(m.app, sessao, m.ref.empresa)).status).toBe(200);

    const dto = await ok(aprovar(m, p.id, { ...convidada, sessao }));

    expect(dto).toMatchObject({ id: p.id, status: 'aprovada', titulo: { id: p.t.id, status: 'aberto' } });
    expect((await decisoesDa(p.id)).map((d) => d.por)).toEqual([convidada.usuarioId]);
    expect(await tituloAgora(m, p.t.id)).toMatchObject({
      status: 'aberto',
      aprovacao: { situacao: 'aprovada' },
    });
  });
});

describe('Pessoa desativada depois de aprovar', () => {
  it('a aprovação dela conta: falta só uma no nível de duas, e o 2º nível segue', async () => {
    const m = await mesa([[['ana', 'bia'], 2], [['davi']]]);
    const { t, id } = await pendente(m);
    await ok(aprovar(m, id, m.ana));
    await suspenderOk(m, m.ana);
    await banco.comSistema(
      async (tx) => tx.$executeRaw`update usuarios set ativo = false where id = ${m.ana.usuarioId}::uuid`,
    );

    expect(await ok(aprovarNa(m, 2, { id, por: m.bia }))).toMatchObject({ nivelAtual: 2 });
    await ok(aprovarNa(m, 3, { id, por: m.davi }));

    expect((await tituloAgora(m, t.id)).status).toBe('aberto');
    expect((await decisoesDa(id)).map((d) => d.por)).toEqual([m.ana, m.bia, m.davi].map((p) => p.usuarioId));
  });
});

describe('Assinatura vencida com títulos aguardando (D64 e)', () => {
  it('aprova um e rejeita o outro; no último, o módulo acaba', async () => {
    const m = await mesa();
    const [p1, p2] = [await pendente(m), await pendente(m, '9000.01')];
    await encerrarAssinatura(m.assinaturaId);

    expect(await ok(aprovar(m, p1.id, m.ana))).toMatchObject({ titulo: { status: 'aberto' } });
    expect(await acessoDe(m)).toEqual(COM_ACESSO);
    expect(await ok(rejeitar(m, p2.id, m.ana))).toMatchObject({ titulo: { status: 'rejeitado' } });

    expect(await acessoDe(m)).toEqual(SEM_ACESSO);
    expect((await tituloAgora(m, p1.t.id)).aprovadoEm).not.toBeNull();
  });

  it('dois níveis: o módulo dura até o último nível', async () => {
    const m = await mesa([[['ana']], [['bia']]]);
    const { t, id } = await pendente(m);
    await encerrarAssinatura(m.assinaturaId);

    await ok(aprovar(m, id, m.ana));
    await ok(aprovarNa(m, 2, { id, por: m.bia }));

    expect((await tituloAgora(m, t.id)).status).toBe('aberto');
  });

  it('aceito no desenho: repetir a chave da última decisão → 403 modulo_inativo, e a aprovação fica', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);
    await encerrarAssinatura(m.assinaturaId);
    const pedido = { id, por: m.ana, corpo: { versao: 1 }, chave: novaChave('aprovacoes') };

    await ok(postarAprovar(m, pedido));
    const repetida = await postarAprovar(m, pedido);

    expect(recusaDe(repetida)).toMatchObject({ status: 403, codigo: 'modulo_inativo' });
    expect((await tituloAgora(m, t.id)).status).toBe('aberto');
    expect(await decisoesDa(id)).toHaveLength(1);
  });
});
