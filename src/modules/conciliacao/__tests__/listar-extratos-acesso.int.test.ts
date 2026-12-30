// S7.9b (QA) · GET /extratos: o que cada permissão vê, o que a leitura oferece contra o que o POST aceita, e a
// empresa ao lado, com e sem o RLS. O 403 por papel e o 401 estão na suíte de acesso (src/__tests__/acesso).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  criarUsuario,
  encerrarTudo,
  entrar,
  novaApp,
  type OpcoesVinculo,
  type SessaoWeb,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { linhasDe, recusaDa } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import {
  avulsa,
  conciliar,
  conciliarOk,
  desfazerImportacao,
  linhas,
  pedirDesfazer,
  resumo,
} from './apoio-da-conciliacao.js';
import { criarOk, criarPelaLinha } from './apoio-da-criacao.js';
import { parConciliado } from './apoio-do-desfazer.js';
import { idsDoExtrato, linhasDoExtrato, paginaDoExtrato, pedirExtrato } from './apoio-da-listagem.js';
import { type Cena, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';
import { novaAppSemRls } from './app-sem-rls.js';

const semRls = novaAppSemRls();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(novaApp());
});
afterAll(async () => {
  await semRls.banco.encerrar();
  await encerrarTudo();
  await encerrarPools();
});

const sessaoDe = async (opcoes: OpcoesVinculo): Promise<SessaoWeb> => {
  const usuario = await criarUsuario();
  await vincular(cena.empresa, usuario.id, opcoes);
  return entrar(cena.app, usuario.email);
};

/** `[ações da linha, ações da conciliação]` da pendente e da conciliada. */
async function acoesVistas(sessao: SessaoWeb): Promise<unknown[]> {
  const lidas = await linhasDoExtrato(cena, {}, sessao);
  return ['pendente', 'conciliada'].map((qual) => {
    const linha = lidas.find(({ situacao }) => situacao === qual);
    return [linha?.acoesPermitidas, linha?.conciliacao?.acoesPermitidas];
  });
}

describe('quem pode', () => {
  it('cada permissão que falta tira só a ação dela, e o POST recusa o que não foi oferecido', async () => {
    const [pendente = ''] = await linhas(cena, -300n);
    const { id } = await parConciliado(cena, -700n);
    expect(await acoesVistas(cena.sessao)).toEqual([
      [['conciliar', 'criar_movimentacao'], undefined],
      [[], ['desfazer']],
    ]);

    const semDesfazer = await sessaoDe({ negadas: ['conciliacao.desfazer'] });
    expect(await acoesVistas(semDesfazer)).toEqual([
      [['conciliar', 'criar_movimentacao'], undefined],
      [[], []],
    ]);
    expect(resumo(await pedirDesfazer(cena, id, { sessao: semDesfazer }))).toBe('403 sem_permissao');

    const semMovimentar = await sessaoDe({ negadas: ['bancario.movimentar'] });
    expect(await acoesVistas(semMovimentar)).toEqual([
      [['conciliar'], undefined],
      [[], ['desfazer']],
    ]);
    const criada = await criarPelaLinha(cena, pendente, { sessao: semMovimentar });
    expect(resumo(criada)).toBe('403 sem_permissao');

    const soOperar = await sessaoDe({ papel: 'leitura', extras: ['conciliacao.operar'] });
    expect(await acoesVistas(soOperar)).toEqual([
      [['conciliar'], undefined],
      [[], []],
    ]);
  });

  it('403 sem conciliacao.operar no vínculo, mesmo com as outras; 403 sem o módulo', async () => {
    const semOperar = await sessaoDe({ negadas: ['conciliacao.operar'] });
    expect(recusaDa(await pedirExtrato(cena, {}, semOperar))).toBe('403 sem_permissao');
    await dono.query('delete from assinaturas_plataforma where id = $1', [cena.assinaturaId]);
    expect(recusaDa(await pedirExtrato(cena))).toBe('403 modulo_inativo');
  });
});

describe('o que a leitura oferece é o que o POST aceita', () => {
  it('conciliar e criar_movimentacao: 201; desfazer: 200; o que ela não oferece: 409', async () => {
    await linhas(cena, -300n, -400n);
    const mov = await avulsa(cena, -300n);
    const pendentes = await linhasDoExtrato(cena, { situacao: 'pendente' });
    const comValor = (valor: string): string => pendentes.find((l) => l.valor === valor)?.id ?? '';
    expect(pendentes.map((l) => l.acoesPermitidas)).toEqual([
      ['conciliar', 'criar_movimentacao'],
      ['conciliar', 'criar_movimentacao'],
    ]);
    const lados = { linhas: [comValor('-3.00')], movs: [mov] };
    expect(resumo(await conciliar(cena, lados))).toBe('201');
    expect(resumo(await criarPelaLinha(cena, comValor('-4.00')))).toBe('201');

    const conciliadas = await linhasDoExtrato(cena, { situacao: 'conciliada' });
    expect(conciliadas.map((l) => [l.acoesPermitidas, l.conciliacao?.acoesPermitidas])).toEqual([
      [[], ['desfazer']],
      [[], ['desfazer']],
    ]);
    expect(resumo(await conciliar(cena, lados))).toBe('409 linha_ja_conciliada');
    expect(resumo(await criarPelaLinha(cena, comValor('-4.00')))).toBe('409 linha_ja_conciliada');
    for (const { conciliacao } of conciliadas) {
      expect(resumo(await pedirDesfazer(cena, conciliacao?.id ?? ''))).toBe('200');
    }
    expect(await idsDoExtrato(cena, { situacao: 'conciliada' })).toEqual([]);
  });

  it('D111 g, a exceção: lançada pela linha e desfeita, criar segue na tela e o POST dá linha_ja_lancada', async () => {
    const [linha = ''] = await linhas(cena, -300n);
    const { movimentacao, conciliacao } = await criarOk(cena, linha);
    expect(resumo(await pedirDesfazer(cena, conciliacao.id))).toBe('200');
    const [pendente] = await linhasDoExtrato(cena);
    expect(pendente).toMatchObject({
      id: linha,
      situacao: 'pendente',
      acoesPermitidas: ['conciliar', 'criar_movimentacao'],
    });
    expect(resumo(await criarPelaLinha(cena, linha))).toBe('409 linha_ja_lancada');
    expect(resumo(await conciliar(cena, { linhas: [linha], movs: [movimentacao.id] }))).toBe('201');
  });

  it('anulada: nenhuma ação, e os dois POST recusam', async () => {
    const [linha = ''] = await linhas(cena, -300n);
    const mov = await avulsa(cena, -300n);
    expect(resumo(await desfazerImportacao(cena, linha))).toBe('200');
    const [anulada] = await linhasDoExtrato(cena, { situacao: 'anulada' });
    expect([anulada?.id, anulada?.acoesPermitidas]).toEqual([linha, []]);
    expect((await conciliar(cena, { linhas: [linha], movs: [mov] })).status).toBeGreaterThanOrEqual(400);
    expect((await criarPelaLinha(cena, linha)).status).toBeGreaterThanOrEqual(400);
  });
});

describe('a empresa ao lado', () => {
  it('nem a linha, nem a conciliação, nem as movimentações dela; também sem o RLS', async () => {
    const vizinha = await novaCenaDeConciliacao(cena.app);
    const dela = await parConciliado(vizinha, -700n);
    const [solta = ''] = await linhas(vizinha, -800n);
    const minha = await parConciliado(cena, -700n);
    expect(await idsDoExtrato(vizinha)).toEqual(expect.arrayContaining([dela.linhaId, solta]));
    const { meta } = await paginaDoExtrato(vizinha, { limite: 1 });

    for (const app of [cena.app, semRls.app]) {
      const eu = { ...cena, app };
      expect(await idsDoExtrato(eu)).toEqual([minha.linhaId]);
      for (const consulta of [{}, { situacao: 'conciliada' }, { cursor: meta.proximoCursor }]) {
        const daConta = await pedirExtrato(eu, { contaId: vizinha.contaId, ...consulta });
        expect(recusaDa(daConta), JSON.stringify(consulta)).toBe('404 nao_encontrado');
      }
      expect(recusaDa(await pedirExtrato(eu, { contaId: randomUUID() }))).toBe('404 nao_encontrado');
      expect(await linhasDe(eu, { conciliacaoId: dela.id })).toEqual([]);
      expect(await linhasDe(eu, { conciliacaoId: randomUUID() })).toEqual([]);
      const minhas = await linhasDe(eu, { conciliacaoId: minha.id });
      expect(minhas.map(({ id }) => id)).toEqual([minha.movimentacaoId]);
    }
  });

  it('a outra conta da mesma empresa também não se mistura', async () => {
    const outra = { ...cena, contaId: cena.outraContaId };
    const [daqui] = await linhas(cena, -100n);
    const dela = await parConciliado(outra, -200n);
    expect(await idsDoExtrato(cena)).toEqual([daqui]);
    expect(await idsDoExtrato(cena, { situacao: 'conciliada' })).toEqual([]);
    expect(await idsDoExtrato(outra)).toEqual([dela.linhaId]);
    const { id } = await conciliarOk(cena, { linhas: [daqui ?? ''], movs: [await avulsa(cena, -100n)] });
    const ligadas = (await linhasDoExtrato(cena)).map(({ conciliacao }) => conciliacao?.id);
    expect(ligadas).toEqual([id]);
  });
});
