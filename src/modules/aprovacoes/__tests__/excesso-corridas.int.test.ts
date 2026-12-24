// S6.4d2 (QA) · corridas de encerrar o pedido de excesso de multa e juros, pelas rotas (RN-08, RN-10, RN-18; D64 a,
// D76 c): edição, cancelamento, decisão, lote e desligar o módulo. Nunca 500 nem impasse; pedido, título e módulo
// contam a mesma história. As pausas são por trava, sem sleep fixo.
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { porPessoas, type RegraDoCenario } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { criarPlano, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { criarAdmin, entrarComoAdmin } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import {
  type Comando,
  comPausa,
  emOrdem,
  NA_ABERTURA,
  quemEspera,
  statusDe,
} from '../../titulos/__tests__/apoio-de-corridas.js';
import { recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import {
  aprovar,
  type Decidir,
  type EmDecisao,
  type Mesa,
  mesaNa,
  mudarVencimento,
  rejeitar,
  tituloAgora,
} from './apoio-de-decisoes.js';
import {
  cancelarTitulo,
  conferirEncerrados,
  conferirMantidos,
  historiaDo,
  tetoCaiu,
} from './apoio-de-encerramento.js';
import { jaAprovado, nuncaAprovado, pedirExcesso, regraDoExcesso } from './apoio-de-excesso.js';
import { type Item, lote, recusadosDe } from './apoio-de-lote.js';
import {
  acessoDe,
  type CenaDaRetirada,
  conferirRecusa,
  desligar,
  OUTRO,
  SEM_ACESSO,
} from './apoio-de-retirada.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Um app no arquivo todo; uma empresa por grupo, pelas 30 escritas por minuto de cada pessoa. */
const app = novaApp();
let m: Mesa;
let regra: RegraDoCenario;

/** Davi pede; Ana decide; Bia edita; Caio cancela. */
async function novaSala(): Promise<void> {
  m = await mesaNa(app);
  regra = await regraDoExcesso(m, porPessoas(1, 1, [m.ana.usuarioId]));
}

async function comExcesso(de: (mesa: Mesa) => Promise<EmDecisao['t']> = nuncaAprovado): Promise<EmDecisao> {
  const t = await de(m);
  return { t, id: await pedirExcesso(m, t, { regra, por: [m.davi] }) };
}

const NO_TITULO = ({ t }: EmDecisao): Comando => ['select 1 from titulos where id = $1 for update', [t.id]];
const NO_PLANO = (c: CenaDaRetirada): Comando => [
  'select 1 from planos where id = $1 for update',
  [c.planoSem],
];

const daBia = async ({ t }: EmDecisao): Promise<Response> => mudarVencimento(m, { t, por: m.bia });
const doCaio = async ({ t }: EmDecisao): Promise<Response> => cancelarTitulo(m, t);

const ENCERRAR = [
  ['edição', daBia, { acao: 'titulo.editar', por: 'bia' }],
  ['cancelamento', doCaio, { acao: 'titulo.cancelar', por: 'caio' }],
] as const;
const DECIDIR: readonly (readonly [string, Decidir])[] = [
  ['aprovada', aprovar],
  ['rejeitada', rejeitar],
];
const RODADAS = [1, 2, 3, 4];

describe.each(ENCERRAR)('%s × decisão', (_nome, encerrar, { acao, por }) => {
  beforeAll(novaSala);

  it.each([
    ['nunca aprovado', nuncaAprovado],
    ['aprovado', jaAprovado],
  ])('título %s: encerrar vem antes → 200; a decisão espera e leva 409', async (_caso, de) => {
    const p = await comExcesso(de);

    const [encerrou, decisao] = await emOrdem(
      NO_TITULO(p),
      async () => encerrar(p),
      async () => aprovar(m, p.id, m.ana),
    );

    statusDe(encerrou, 200);
    expect(recusaDe(decisao)).toEqual({ status: 409, codigo: 'estado_alterado', detalhes: { versao: 2 } });
    await conferirEncerrados(p.t, [p.id], { por: m[por], acao });
  });

  it.each(DECIDIR)('a decisão vem antes → %s; encerrar passa depois e só derruba o teto', async (...caso) => {
    const [status, decidir] = caso;
    const p = await comExcesso();

    const [decisao, encerrou] = await emOrdem(
      NO_TITULO(p),
      async () => decidir(m, p.id, m.ana),
      async () => encerrar(p),
    );

    statusDe(decisao, 200);
    statusDe(encerrou, 200);
    const { auditorias, ...resto } = await historiaDo(p.id);
    expect(resto).toMatchObject({ status, versao: 2 });
    expect(auditorias).toHaveLength(1);
    // Nas duas: o banco derruba o teto na edição sensível e quando as parcelas são canceladas.
    expect(await tetoCaiu(p.id)).toBe(status === 'aprovada');
  });

  it('rodadas soltas: encerrar sempre passa; o pedido termina de um jeito só', async () => {
    for (const rodada of RODADAS) {
      const p = await comExcesso();
      const [encerrou, decisao] = await Promise.all([encerrar(p), aprovar(m, p.id, m.ana)]);
      statusDe(encerrou, 200);
      const { status, auditorias, eventos } = await historiaDo(p.id);
      expect([decisao.status, status], `rodada ${String(rodada)}`).toEqual(
        decisao.status === 200 ? [200, 'aprovada'] : [409, 'cancelada'],
      );
      expect([auditorias.length, eventos.length]).toEqual([1, 1]);
    }
  });
});

describe('Edição × cancelamento', () => {
  beforeAll(novaSala);

  it.each([
    ['edição', ENCERRAR[0], ENCERRAR[1], 'aberto'],
    ['cancelamento', ENCERRAR[1], ENCERRAR[0], 'cancelado'],
  ] as const)('%s antes → 200 e 409; o pedido é cancelado uma vez só', async (...caso) => {
    const [, [, primeira, { acao, por }], [, segunda], fim] = caso;
    const p = await comExcesso();

    const [venceu, perdeu] = await emOrdem(
      NO_TITULO(p),
      async () => primeira(p),
      async () => segunda(p),
    );

    statusDe(venceu, 200);
    expect(recusaDe(perdeu)).toMatchObject({ status: 409, codigo: 'estado_alterado' });
    expect((await tituloAgora(m, p.t.id)).status).toBe(fim);
    await conferirEncerrados(p.t, [p.id], { por: m[por], acao });
  });

  it('rodadas soltas: sempre um 200 e um 409, e um encerramento só', async () => {
    for (const rodada of RODADAS) {
      const p = await comExcesso();
      const [edicao, cancelamento] = await Promise.all([daBia(p), doCaio(p)]);
      const editou = edicao.status === 200;
      expect([edicao.status, cancelamento.status], `rodada ${String(rodada)}`).toEqual(
        editou ? [200, 409] : [409, 200],
      );
      const quem = editou ? ENCERRAR[0] : ENCERRAR[1];
      await conferirEncerrados(p.t, [p.id], { por: m[quem[2].por], acao: quem[2].acao });
    }
  });
});

describe('Lote × edição de um dos títulos', () => {
  beforeAll(novaSala);
  const itens = (ps: readonly EmDecisao[]): Item[] => ps.map((p): Item => [p]);

  it('a edição vem antes → o lote inteiro é recusado e o outro pedido segue pendente', async () => {
    const [a, b] = [await comExcesso(), await comExcesso()];

    const [edicao, doLote] = await emOrdem(
      NO_TITULO(a),
      async () => daBia(a),
      async () => lote(m, m.ana, [b], [a]),
    );

    statusDe(edicao, 200);
    expect(recusadosDe(doLote)).toEqual([{ id: a.id, codigo: 'estado_alterado', versao: 2 }]);
    await conferirEncerrados(a.t, [a.id], { por: m.bia, acao: 'titulo.editar' });
    await conferirMantidos([b.id]);
  });

  it('o lote vem antes → aprova os dois; a edição passa depois e derruba só o teto dela', async () => {
    const [a, b] = [await comExcesso(), await comExcesso()];

    const [doLote, edicao] = await emOrdem(
      NO_TITULO(a),
      async () => lote(m, m.ana, [b], [a]),
      async () => daBia(a),
    );

    statusDe(doLote, 200);
    statusDe(edicao, 200);
    expect([await tetoCaiu(a.id), await tetoCaiu(b.id)]).toEqual([true, false]);
  });

  it('rodadas soltas, com as duas edições ao mesmo tempo: tudo ou nada', async () => {
    for (const rodada of RODADAS) {
      const ps = [await comExcesso(), await comExcesso()];
      const [doLote, ...edicoes] = await Promise.all([lote(m, m.ana, ...itens(ps)), ...ps.map(daBia)]);
      for (const edicao of edicoes) statusDe(edicao, 200);
      const fins: string[] = [];
      for (const { id } of ps) fins.push((await historiaDo(id)).status);
      expect([doLote.status, ...fins], `rodada ${String(rodada)}`).toEqual(
        doLote.status === 200 ? [200, 'aprovada', 'aprovada'] : [422, 'cancelada', 'cancelada'],
      );
    }
  });
});

describe('Desligar o módulo', () => {
  let c: CenaDaRetirada;
  let plataforma: Pick<CenaDaRetirada, 'admin' | 'adminId' | 'planoSem'>;

  beforeAll(async () => {
    const { id: adminId, email } = await criarAdmin();
    const admin = await entrarComoAdmin(app, email);
    plataforma = { admin, adminId, planoSem: await criarPlano([OUTRO]) };
  });

  async function salaDaPlataforma(): Promise<void> {
    await novaSala();
    c = { ...m, ...plataforma, empresa: m.ref.empresa };
  }
  const recusado = (resposta: Response): void => {
    conferirRecusa(resposta, [{ organizacaoId: c.empresa, titulos: 1, excessos: 1 }]);
  };

  it('× edição: desligar antes → 409 e a edição passa; a edição antes → desligar espera e passa', async () => {
    await salaDaPlataforma();
    const [a, b] = [await comExcesso(), await nuncaAprovado(m)];

    const [desligado, edicao] = await emOrdem(
      NO_PLANO(c),
      async () => desligar(c),
      async () => daBia(a),
    );
    recusado(desligado);
    statusDe(edicao, 200);

    const outro = { t: b, id: await pedirExcesso(m, b, { regra, por: [m.davi] }) };
    const [editou, desligou] = await emOrdem(
      NA_ABERTURA,
      async () => daBia(outro),
      async () => desligar(c),
    );
    statusDe(editou, 200);
    statusDe(desligou, 200);
    await conferirEncerrados(b, [outro.id], { por: m.bia, acao: 'titulo.editar' });
    expect(await acessoDe(c)).toEqual(SEM_ACESSO);
  });

  it('× decisão em curso: desligar não espera, é recusado; gravada a decisão, passa', async () => {
    await salaDaPlataforma();
    const p = await comExcesso();

    const [decisao, desligado] = await comPausa([NO_TITULO(p)], async ({ pid, soltar }) => {
      const decidindo = aprovar(m, p.id, m.ana);
      await quemEspera(pid);
      const durante = await desligar(c);
      await soltar();
      return [await decidindo, durante] as const;
    });

    recusado(desligado);
    statusDe(decisao, 200);
    statusDe(await desligar(c), 200);
    expect(await acessoDe(c)).toEqual(SEM_ACESSO);
  });

  it('× decisão, solto: a decisão sempre passa; desligar só passa sem nada pendente', async () => {
    await salaDaPlataforma();
    for (const rodada of RODADAS) {
      const p = await comExcesso();
      const [decisao, desligado] = await Promise.all([aprovar(m, p.id, m.ana), desligar(c)]);
      statusDe(decisao, 200);
      expect((await historiaDo(p.id)).status, `rodada ${String(rodada)}`).toBe('aprovada');
      if (desligado.status !== 200) recusado(desligado);
      else break;
    }
    statusDe(await desligar(c), 200);
    expect(await acessoDe(c)).toEqual(SEM_ACESSO);
  });
});
