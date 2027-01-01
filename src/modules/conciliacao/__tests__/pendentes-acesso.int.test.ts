// S7.9c (QA) · quem lê os pendentes e a situação, e a empresa ao lado (cenário 24), com e sem o RLS. O 401 e o 403 por
// papel das duas rotas estão na suíte de acesso (src/__tests__/acesso), que lê o contrato.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  assinar,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  novaApp,
  type OpcoesVinculo,
  type SessaoWeb,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { ler, linhasDe, recusaDa } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { avulsa, conciliarOk } from './apoio-da-conciliacao.js';
import { idsDoExtrato, pedirExtrato } from './apoio-da-listagem.js';
import { naConta } from './apoio-das-contas-pendentes.js';
import { type Cena, noExtrato, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';
import { lmn, novaBase, pendentesDe, pendentesNoLivroDe, umaLinha } from './apoio-dos-pendentes.js';
import { novaAppSemRls } from './app-sem-rls.js';

const ROTAS = ['/conciliacao/pendentes', '/conciliacao/pendentes/livro'];
const semRls = novaAppSemRls();
let cena: Cena;

beforeEach(async () => {
  cena = await novaBase(novaApp());
});
afterAll(async () => {
  await semRls.banco.encerrar();
  await encerrarTudo();
  await encerrarPools();
});

const sessaoNa = async (empresa: string, opcoes: OpcoesVinculo): Promise<SessaoWeb> => {
  const usuario = await criarUsuario();
  await vincular(empresa, usuario.id, opcoes);
  return entrar(cena.app, usuario.email);
};

describe('quem pode', () => {
  it('o financeiro vê os mesmos números; sem conciliacao.operar, 403 nas duas rotas', async () => {
    await umaLinha(cena, -100_000n, 11);
    await avulsa(cena, -100_000n, 10);
    const financeiro = { ...cena, sessao: await sessaoNa(cena.empresa, { papel: 'financeiro' }) };
    expect(await lmn(financeiro)).toBe('L1 M1 N0');
    expect(await pendentesDe(financeiro)).toEqual(await pendentesDe(cena));
    expect(await pendentesNoLivroDe(financeiro)).toEqual(await pendentesNoLivroDe(cena));

    const sessao = await sessaoNa(cena.empresa, { papel: 'financeiro', negadas: ['conciliacao.operar'] });
    for (const caminho of ROTAS) {
      expect(recusaDa(await ler(cena, { caminho, sessao })), caminho).toBe('403 sem_permissao');
    }
  });

  it('só conciliacao.operar basta para as duas, sem ver título nem cadastro', async () => {
    const negadas: OpcoesVinculo['negadas'] = ['titulos.ver', 'cadastros.ver'];
    const sessao = await sessaoNa(cena.empresa, {
      papel: 'leitura',
      extras: ['conciliacao.operar'],
      negadas,
    });
    for (const caminho of ROTAS) expect((await ler(cena, { caminho, sessao })).status, caminho).toBe(200);
    const livro = await ler(cena, { caminho: '/movimentacoes', sessao });
    expect(recusaDa(livro)).toBe('403 sem_permissao');
  });

  it('403 modulo_inativo nas duas, sem o módulo bancario', async () => {
    await dono.query('delete from assinaturas_plataforma where id = $1', [cena.assinaturaId]);
    for (const caminho of ROTAS) {
      expect(recusaDa(await ler(cena, { caminho })), caminho).toBe('403 modulo_inativo');
    }
  });

  it('a situação no livro só pede titulos.ver e cadastros.ver: igual para quem não concilia', async () => {
    await avulsa(cena, -100_000n, 10);
    await avulsa(cena, -100_000n, 25);
    const situacoes = async (consulta: object, sessao?: SessaoWeb): Promise<(string | null)[][]> =>
      (await linhasDe(cena, consulta, sessao)).map((l) => [l.id, l.situacaoConciliacao, l.conciliacaoId]);
    const leitura = await sessaoNa(cena.empresa, { papel: 'leitura' });
    const semOperar = await sessaoNa(cena.empresa, { negadas: ['conciliacao.operar'] });
    const todas = await situacoes({});
    expect(todas.map(([, situacao]) => situacao)).toEqual([
      'sem_extrato',
      'conciliada',
      'pendente',
      'conciliada',
    ]);
    const pendentes = await situacoes({ situacaoConciliacao: 'pendente' });
    expect(pendentes).toHaveLength(1);
    for (const sessao of [leitura, semOperar]) {
      expect(await situacoes({}, sessao)).toEqual(todas);
      expect(await situacoes({ situacaoConciliacao: 'pendente' }, sessao)).toEqual(pendentes);
    }
  });
});

describe('cenário 24: a empresa ao lado', () => {
  it('não muda contagem nem período, nem dá para ver a dela; também sem o RLS', async () => {
    await umaLinha(cena, -300n, 12);
    await avulsa(cena, -400n, 12);
    const antes = [await pendentesDe(cena), await pendentesNoLivroDe(cena)];
    expect(await lmn(cena)).toBe('L1 M1 N0');

    // Fora do período daqui, dos dois lados, para uma mistura aparecer nele.
    const vizinha = await novaCenaDeConciliacao(cena.app);
    await noExtrato(vizinha, [
      { centavos: -700n, dia: 28 },
      { centavos: -800n, dia: 27 },
    ]);
    await avulsa(vizinha, -700n, 28);
    const [linha = ''] = await noExtrato(vizinha, [{ centavos: -900n, dia: 27 }]);
    await conciliarOk(vizinha, { linhas: [linha], movs: [await avulsa(vizinha, -900n, 27)] });

    for (const app of [cena.app, semRls.app]) {
      const [eu, ela] = [
        { ...cena, app },
        { ...vizinha, app },
      ];
      expect([await pendentesDe(eu), await pendentesNoLivroDe(eu)]).toEqual(antes);
      expect(await lmn(eu)).toBe('L1 M1 N0');
      expect(await lmn(ela)).toBe('L2 M1 N0');
      expect(await naConta(ela, vizinha.contaId)).toEqual({
        ativa: true,
        periodo: '2026-12-27 a 2026-12-28',
        pendentes: 'L2 M1 N0',
      });
      expect(recusaDa(await pedirExtrato(eu, { contaId: vizinha.contaId }))).toBe('404 nao_encontrado');
      const dela = { contaId: vizinha.contaId, situacaoConciliacao: 'pendente' };
      expect(await linhasDe(eu, dela)).toEqual([]);
    }
    expect(await idsDoExtrato(vizinha, { situacao: 'pendente' })).toHaveLength(2);
  });

  it('empresa sem conta: zeros e listas vazias; com conta e sem extrato, a conta zerada', async () => {
    const empresa = await criarEmpresa({ nome: 'Sem conta' });
    await assinar({ organizacaoId: empresa }, { modulos: ['bancario'] });
    const vazia = { ...cena, sessao: await sessaoNa(empresa, { papel: 'financeiro' }) };
    expect(await pendentesDe(vazia)).toEqual({
      linhasPendentes: 0,
      emContasInativas: { linhasPendentes: 0 },
      contas: [],
    });
    expect(await pendentesNoLivroDe(vazia)).toEqual({
      movimentacoesPendentes: 0,
      nascidasDoExtrato: 0,
      emContasInativas: { movimentacoesPendentes: 0 },
      contas: [],
    });
    expect(await linhasDe(vazia, { situacaoConciliacao: 'pendente' })).toEqual([]);

    const semExtrato = await novaCenaDeConciliacao(cena.app);
    await avulsa(semExtrato, -700n);
    expect(await lmn(semExtrato)).toBe('L0 M0 N0');
    expect(await naConta(semExtrato, semExtrato.contaId)).toEqual({
      ativa: true,
      periodo: null,
      pendentes: 'L0 M0 N0',
    });
  });
});
