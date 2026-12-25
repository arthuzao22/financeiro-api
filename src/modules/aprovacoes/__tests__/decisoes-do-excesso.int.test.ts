// S6.4d1 (QA) · aprovar e rejeitar, pela rota, o pedido de excesso de multa e juros (RN-08, RN-12, RN-18; D71 a
// D75): só a solicitação muda; quem criou, editou ou pediu não decide; níveis, versão, acesso, idempotência e
// os valores no centavo, iguais na central, no histórico e na decisão.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { porPessoas, type RegraDoCenario } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  banco,
  encerrarAssinatura,
  encerrarTudo,
  erroSemRequestId,
  novaApp,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { auditoriasCompletas } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import { gravadoDo, parcelaEm, recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import { CentralDeAprovacoesRepository } from '../repositories/central-de-aprovacoes.repository.js';
import { central, historicoDe, idsNaCentral } from './apoio-da-central.js';
import { eventosPara } from './apoio-de-avisos.js';
import {
  aprovar,
  aprovarNa,
  type Decidir,
  decisoesDa,
  editado,
  type EmDecisao,
  type Mesa,
  mesaNa,
  MOTIVO,
  mudarVencimento,
  nasDuas,
  nenhumaDas,
  novaPessoa,
  ok,
  pendente,
  type Pessoa,
  postarAprovar,
  postarRejeitar,
  recusada,
  rejeitar,
  retratoDo,
  tituloAgora,
} from './apoio-de-decisoes.js';
import {
  deDuasParcelas,
  type Encargos,
  jaAprovado,
  mudandoSoOExcesso,
  nuncaAprovado,
  pedirExcesso,
  regraDoExcesso,
  valorNovo,
} from './apoio-de-excesso.js';
import { FANTASMA } from './apoio-de-regras.js';
import { loteOk } from './apoio-de-lote.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Um app no arquivo todo. Caio cria os títulos; Davi os aprova; Eva é a aprovadora sem nenhum outro papel. */
const app = novaApp();
let m: Mesa;
let eva: Pessoa;
/** Um nível em que qualquer um dos cinco decide, inclusive quem criou. */
let deTodos: RegraDoCenario;

/** Empresa nova no mesmo app. */
async function novaCena(): Promise<void> {
  m = await mesaNa(app);
  eva = await novaPessoa(m);
  deTodos = await regraDoExcesso(m, porPessoas(1, 1, ids(m.caio, m.ana, m.bia, m.davi, eva)));
}

beforeAll(novaCena);

const ids = (...pessoas: readonly Pessoa[]): string[] => pessoas.map((p) => p.usuarioId);

/** Excesso da primeira parcela, pedido por estas pessoas, nesta ordem. */
async function excessoDe(t: Titulo, por: readonly Pessoa[], regra = deTodos): Promise<EmDecisao> {
  return { t, id: await pedirExcesso(m, t, { regra, por }) };
}

const SITUACOES = [
  ['nunca aprovado', nuncaAprovado],
  ['aprovado', jaAprovado],
] as const;

const DESFECHOS = [
  ['aprovar', 'aprovada', aprovar, null],
  ['rejeitar', 'rejeitada', rejeitar, MOTIVO],
] as const;

const CASOS = SITUACOES.flatMap(([situacao, criar]) =>
  DESFECHOS.map(([acao, status, decidir, justificativa]) => ({
    ...{ situacao, criar, acao, status, decidir, justificativa },
  })),
);

describe('Só a solicitação muda (D74)', () => {
  it.each(CASOS)('$acao o excesso de título $situacao: do título só muda o teto da parcela', async (caso) => {
    const p = await excessoDe(await caso.criar(m), [m.bia]);
    expect((await tituloAgora(m, p.t.id)).aprovadoEm !== null).toBe(caso.situacao === 'aprovado');
    const [gravado, auditadas] = [await gravadoDo(p.t.id), await auditoriasCompletas(p.t.id)];

    const dto = await ok(caso.decidir(m, p.id, eva));

    expect(dto).toMatchObject({ id: p.id, status: caso.status, versao: 2, motivo: 'excesso_na_baixa' });
    expect([dto.titulo.status, dto.acoesPermitidas]).toEqual(['aberto', []]);
    expect(await gravadoDo(p.t.id)).toEqual(gravado);
    const tetoAprovado = caso.acao === 'aprovar' ? '60.00' : null;
    expect(await tituloAgora(m, p.t.id)).toEqual(mudandoSoOExcesso(p.t, { tetoAprovado }));
    const { justificativa } = caso;
    const daEva = { nivel: 1, por: eva.usuarioId, decisao: caso.acao, justificativa };
    expect(await decisoesDa(p.id)).toEqual([daEva]);
    const novas = (await auditoriasCompletas(p.t.id)).slice(auditadas.length);
    expect(novas).toHaveLength(1);
    expect(novas[0]).toMatchObject({
      acao: `aprovacao.${caso.acao}`,
      usuario_id: eva.usuarioId,
      antes: { status: 'pendente', versao: 1 },
      depois: { status: caso.status, versao: 2, ...(justificativa !== null && { justificativa }) },
    });
    const eventos = await eventosPara(m.ref.empresa, ['aprovacao.status_alterado']);
    expect(eventos.filter((e) => e.agregadoId === p.id)).toHaveLength(1);
  });
});

interface Leitora {
  readonly pessoa: Pessoa;
  readonly papel: Papel;
}

/** A central, o resumo diário e o histórico contam a mesma história sobre a solicitação `p`. */
async function vePraDecidir({ t, id }: EmDecisao, { pessoa, papel }: Leitora): Promise<boolean> {
  const naCentral = await idsNaCentral(m, pessoa, '?limite=200');
  const consulta = { organizacaoId: m.ref.empresa, leitor: { usuarioId: pessoa.usuarioId, papel } };
  const resumo = await banco.comSistema(async (tx) =>
    new CentralDeAprovacoesRepository().resumir(tx, consulta),
  );
  expect(resumo.quantas).toBe(naCentral.length);
  const atual = (await historicoDe(m, pessoa, t.id)).find((s) => s.id === id);
  const decide = naCentral.includes(id);
  expect(atual?.acoesPermitidas).toEqual(decide ? ['aprovar', 'rejeitar'] : []);
  return decide;
}

const aprovadora = (pessoa: Pessoa): Leitora => ({ pessoa, papel: 'aprovador' });

/** Aberto e editado por Caio e depois por Bia, sem nunca passar por aprovação. */
async function editadoPorCaioEBia(): Promise<Titulo> {
  const t = await nuncaAprovado(m);
  for (const [por, dia] of [
    [m.caio, '2027-04-11'],
    [m.bia, '2027-04-12'],
  ] as const) {
    const atual = await tituloAgora(m, t.id);
    expect((await mudarVencimento(m, { t: atual, por }, dia)).status).toBe(200);
  }
  return tituloAgora(m, t.id);
}

describe('Quem não decide (RN-08, D73, D74 d)', () => {
  it.each([
    ['todos são aprovadores do nível', (): Pessoa[] => [m.caio, m.bia, m.ana, eva]],
    ['nenhum deles está no nível', (): Pessoa[] => [eva]],
  ])('papéis acumulados, %s: criador → editor → solicitante', async (_caso, doNivel) => {
    const regra = await regraDoExcesso(m, porPessoas(1, 1, ids(...doNivel())));
    const p = await excessoDe(await editadoPorCaioEBia(), [m.caio, m.bia, m.ana], regra);

    expect(await vePraDecidir(p, { pessoa: m.caio, papel: 'admin_empresa' })).toBe(false);
    for (const pessoa of [m.bia, m.ana]) expect(await vePraDecidir(p, aprovadora(pessoa))).toBe(false);
    expect(await nenhumaDas(m, p, m.caio)).toEqual(nasDuas('403 aprovador_e_criador'));
    expect(await nenhumaDas(m, p, m.bia)).toEqual(nasDuas('403 aprovador_e_editor'));
    expect(await nenhumaDas(m, p, m.ana)).toEqual(nasDuas('403 aprovador_e_solicitante'));
    expect(await vePraDecidir(p, aprovadora(eva))).toBe(true);
    await ok(aprovar(m, p.id, eva));
  });

  it('cada solicitante, do primeiro ao último; quem só está fora do nível recebe o código dele', async () => {
    const regra = await regraDoExcesso(m, porPessoas(1, 1, ids(m.ana, m.bia, m.davi)));
    const p = await excessoDe(await nuncaAprovado(m), [m.ana, m.bia, m.davi], regra);

    for (const pessoa of [m.ana, m.bia, m.davi]) {
      expect(await vePraDecidir(p, aprovadora(pessoa))).toBe(false);
      expect(await nenhumaDas(m, p, pessoa)).toEqual(nasDuas('403 aprovador_e_solicitante'));
    }
    expect(await vePraDecidir(p, aprovadora(eva))).toBe(false);
    expect(await nenhumaDas(m, p, eva)).toEqual(nasDuas('403 aprovador_fora_do_nivel'));
  });

  it('título aprovado: a editora de antes segue impedida; quem aprovou o título decide o excesso', async () => {
    const edicao = await editado(m, (await pendente(m, valorNovo(9000))).t, m.bia);
    await ok(aprovar(m, edicao.id, m.davi));
    const p = await excessoDe(await tituloAgora(m, edicao.t.id), [m.ana]);

    expect(await nenhumaDas(m, p, m.bia)).toEqual(nasDuas('403 aprovador_e_editor'));
    expect(await vePraDecidir(p, aprovadora(m.davi))).toBe(true);
    await ok(aprovar(m, p.id, m.davi));
  });

  it('D74 d: depois da rejeição, quem tinha pedido decide o pedido novo de outra pessoa', async () => {
    const p = await excessoDe(await nuncaAprovado(m), [m.ana]);
    await ok(rejeitar(m, p.id, eva));

    const nova = await excessoDe(p.t, [m.bia]);

    expect(await vePraDecidir(nova, aprovadora(m.ana))).toBe(true);
    await ok(aprovar(m, nova.id, m.ana));
  });
});

/** Ana ou Davi no 1º nível; Ana, Davi ou Bia no 2º. */
const emDoisNiveis = async (): Promise<RegraDoCenario> =>
  regraDoExcesso(m, porPessoas(1, 1, ids(m.ana, m.davi)), porPessoas(2, 1, ids(m.ana, m.davi, m.bia)));

describe('Dois níveis (RN-08, RN-12)', () => {
  it.each(DESFECHOS)('o 1º só avança; %s no 2º encerra; o título não muda', async (...caso) => {
    const [acao, status] = caso;
    const p = await excessoDe(await jaAprovado(m), [m.bia], await emDoisNiveis());
    const gravado = await gravadoDo(p.t.id);

    const primeiro = await ok(aprovar(m, p.id, m.ana));
    expect(primeiro).toMatchObject({ status: 'pendente', versao: 2, nivelAtual: 2, acoesPermitidas: [] });
    const deNovo = await recusada(p.t, async () => aprovarNa(m, 2, { id: p.id, por: m.ana }));
    expect(deNovo).toMatchObject({ status: 403, codigo: 'aprovador_ja_decidiu' });
    const quemPediu = await recusada(p.t, async () => aprovarNa(m, 2, { id: p.id, por: m.bia }));
    expect(quemPediu).toMatchObject({ status: 403, codigo: 'aprovador_e_solicitante' });
    expect(await vePraDecidir(p, aprovadora(m.bia))).toBe(false);

    const postar = { aprovar: postarAprovar, rejeitar: postarRejeitar }[acao];
    const corpo = { versao: 2, ...(acao === 'rejeitar' && { justificativa: MOTIVO }) };
    const segundo = await ok(postar(m, { id: p.id, por: m.davi, corpo }));

    expect(segundo).toMatchObject({ status, versao: 3, titulo: { status: 'aberto' } });
    expect(await gravadoDo(p.t.id)).toEqual(gravado);
    const acoes = (await auditoriasCompletas(p.t.id)).map((r) => r.acao);
    expect(acoes.slice(-2)).toEqual(['aprovacao.avancar_nivel', `aprovacao.${acao}`]);
  });
});

describe('Versão, estado e acesso', () => {
  it('versão errada → 409 com a atual, antes da segregação; já decidida → 409', async () => {
    const p = await excessoDe(await nuncaAprovado(m), [m.ana]);
    const naErrada = await recusada(p.t, async () => aprovarNa(m, 7, { id: p.id, por: m.ana }));
    expect(naErrada).toEqual({ status: 409, codigo: 'estado_alterado', detalhes: { versao: 1 } });
    await ok(aprovar(m, p.id, eva));

    const naVelha = await recusada(p.t, async () => rejeitar(m, p.id, m.davi));
    const naCerta = await recusada(p.t, async () => aprovarNa(m, 2, { id: p.id, por: m.davi }));

    expect(naVelha).toEqual({ status: 409, codigo: 'estado_alterado', detalhes: { versao: 2 } });
    expect(naCerta).toMatchObject({ status: 409, codigo: 'transicao_invalida' });
  });

  it('sem titulos.aprovar → 403, mesmo nomeada no nível', async () => {
    const semPermissao = await novaPessoa(m, { negadas: ['titulos.aprovar'] });
    const regra = await regraDoExcesso(m, porPessoas(1, 1, ids(semPermissao)));
    const p = await excessoDe(await nuncaAprovado(m), [m.ana], regra);
    expect(await nenhumaDas(m, p, semPermissao)).toEqual(nasDuas('403 sem_permissao'));
  });

  it('de outra empresa → 404 idêntico ao de id inexistente; sem o módulo → 403 modulo_inativo', async () => {
    const outra = await mesaNa(app);
    const p = await excessoDe(await nuncaAprovado(m), [m.ana]);
    const antes = await retratoDo(p.t.id);
    const decisoes: readonly Decidir[] = [aprovar, rejeitar];

    for (const decidir of decisoes) {
      const deOutra = await decidir(outra, p.id, outra.ana);
      const inexistente = await decidir(outra, FANTASMA, outra.ana);
      expect([deOutra.status, inexistente.status]).toEqual([404, 404]);
      expect(erroSemRequestId(deOutra)).toEqual(erroSemRequestId(inexistente));
    }
    expect(await retratoDo(p.t.id)).toEqual(antes);

    const t = await nuncaAprovado(outra);
    const regra = await regraDoExcesso(outra, porPessoas(1, 1, ids(outra.ana, outra.davi)));
    const dela = { t, id: await pedirExcesso(outra, t, { regra, por: [outra.bia] }) };
    await ok(aprovar(outra, dela.id, outra.ana));
    await encerrarAssinatura(outra.assinaturaId);
    expect(await nenhumaDas(outra, dela, outra.davi)).toEqual(nasDuas('403 modulo_inativo'));
  });

  it('RN-18: repetir a Idempotency-Key devolve o mesmo 200; com outro corpo → 409', async () => {
    const p = await excessoDe(await nuncaAprovado(m), [m.ana]);
    const pedido = { id: p.id, por: m.bia, corpo: { versao: 1 }, chave: novaChave('excesso') };

    const primeira = await postarAprovar(m, pedido);
    const gravado = await retratoDo(p.t.id);
    const repetida = await postarAprovar(m, pedido);
    const outroCorpo = await postarAprovar(m, { ...pedido, corpo: { versao: 2 } });

    expect([primeira.status, repetida.status]).toEqual([200, 200]);
    expect(repetida.body).toEqual(primeira.body);
    expect(recusaDe(outroCorpo)).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    expect(await decisoesDa(p.id)).toHaveLength(1);
    expect(await retratoDo(p.t.id)).toEqual(gravado);
  });
});

const encargos = (previsto: string, limite: string, teto: string): Encargos => ({ previsto, limite, teto });

/** Título novo com o excesso da 2ª parcela (de `valor`), pedido por Bia. */
async function naSegundaParcela(valor: string, valores: Encargos): Promise<EmDecisao> {
  const t = await deDuasParcelas(m, valorNovo(100), valor);
  return { t, id: await pedirExcesso(m, t, { regra: deTodos, por: [m.bia], parcela: 1, encargos: valores }) };
}

type NaCentral = Awaited<ReturnType<typeof central>>['dados'][number]['excesso'] | undefined;

/** O `excesso` de cada uma na central de `por`; `undefined` = não está lá. */
async function excessosNaCentral(por: Pessoa, ps: readonly EmDecisao[]): Promise<NaCentral[]> {
  const { dados } = await central(m, por, '?limite=200');
  return ps.map(({ id }) => dados.find((s) => s.id === id)?.excesso);
}

describe('Valores no centavo (D74 f)', () => {
  // Caio lança mais de 30 títulos no arquivo, o limite por minuto na mesma empresa.
  beforeAll(novaCena);

  // Em todos, previsto, limite, teto, excesso e valor da parcela são diferentes entre si.
  it.each<readonly [Encargos, string]>([
    [encargos('23.33', '43.33', '60.00'), '16.67'],
    [encargos('23.33', '43.33', '43.34'), '0.01'],
    [encargos('91.07', '50.00', '90.10'), '40.10'],
    [encargos('1.10', '0.00', '0.07'), '0.07'],
    [encargos('5.55', '2345678.90', '9007199254740.99'), '9007196909062.09'],
    [encargos('7.77', '9999999999999.98', '9999999999999.99'), '0.01'],
  ])('%j → excesso de %s, igual na central, no histórico, na decisão e no lote', async (...caso) => {
    const [valores, excesso] = caso;
    const [valor, outroValor] = [valorNovo(2000), valorNovo(3000)];
    const sozinho = await naSegundaParcela(valor, valores);
    const noLote = await naSegundaParcela(outroValor, valores);
    const esperado = ({ t }: EmDecisao, daParcela: string): object => ({
      parcela: { id: parcelaEm(t, 1).id, numero: 2, vencimento: '2027-04-10', valor: daParcela },
      ...valores,
      excesso,
      tetoDerrubadoEm: null,
    });
    const visto = [esperado(sozinho, valor), esperado(noLote, outroValor)];

    expect(await excessosNaCentral(eva, [sozinho, noLote])).toEqual(visto);
    const decidido = await ok(aprovar(m, sozinho.id, eva));
    const [aprovadoNoLote] = await loteOk(m, eva, [noLote]);
    expect([decidido.excesso, aprovadoNoLote?.excesso]).toEqual(visto);
    const historicos = [await historicoDe(m, eva, sozinho.t.id), await historicoDe(m, eva, noLote.t.id)];
    expect(historicos.map((h) => h[0]?.excesso)).toEqual(visto);
  });

  it('a aprovação do título traz excesso null nas quatro respostas', async () => {
    const [sozinho, noLote] = [await pendente(m, valorNovo(9000)), await pendente(m, valorNovo(9000))];
    const daCentral = await excessosNaCentral(m.ana, [sozinho, noLote]);
    const decidido = await ok(aprovar(m, sozinho.id, m.ana));
    const [aprovadoNoLote] = await loteOk(m, m.ana, [noLote]);
    const [historico] = await historicoDe(m, m.ana, sozinho.t.id);

    expect([...daCentral, decidido.excesso, aprovadoNoLote?.excesso, historico?.excesso]).toEqual(
      Array.from({ length: 5 }, () => null),
    );
  });

  it('o filtro de valor da central é sobre o título, não sobre o excesso', async () => {
    const p = await excessoDe(await nuncaAprovado(m), [m.bia]);
    const { valorTotal } = p.t;
    const doTitulo = await idsNaCentral(m, eva, `?valorMinimo=${valorTotal}&valorMaximo=${valorTotal}`);
    expect(doTitulo).toEqual([p.id]);
    expect(await idsNaCentral(m, eva, '?valorMaximo=60.00')).toEqual([]);
  });
});
