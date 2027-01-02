// S8.3c · acesso, versão, idempotência, corridas e os títulos gerados.
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { cancelarTitulo } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { encerrarTudo, entrar, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro, type OpcoesDoMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { type Comando, emOrdem } from '../../titulos/__tests__/apoio-de-corridas.js';
import { type Referencias, referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  type AcaoNaRota,
  agindo,
  auditoriasDa,
  bloquear,
  criada,
  gerarEm,
  INICIO,
  ler,
  mudar,
  noBanco,
  recorrenciaDe,
  recusaDe,
  texto,
  titulosDe,
} from './apoio-das-recorrencias.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const justificativa = 'Uma justificativa';
const daData = { data: texto(INICIO), justificativa };
const EXTRAS: Readonly<Record<AcaoNaRota, object>> = {
  pausar: {},
  retomar: {},
  cancelar: {},
  pular: daData,
  'confirmar-duplicidade': daData,
  'gerar-atrasadas': {},
  'pular-atrasadas': { justificativa },
};
const ACOES: readonly AcaoNaRota[] = [
  'pausar',
  'retomar',
  'cancelar',
  'pular',
  'confirmar-duplicidade',
  'gerar-atrasadas',
  'pular-atrasadas',
];
const corpoDe = (acao: AcaoNaRota, versao: number): object => ({ versao, ...EXTRAS[acao] });

describe('acesso e versão', () => {
  let app: Express;
  let ref: Referencias;
  beforeAll(async () => {
    app = novaApp();
    ref = await referencias(app);
  });
  const sessaoDe = async (opcoes: OpcoesDoMembro): ReturnType<typeof entrar> =>
    entrar(app, (await criarMembro(ref.empresa, opcoes)).email);

  it('403 sem recorrencias.gerenciar e sem titulos.ver; 404 de outra empresa; 409 na versão velha', async () => {
    const r = await criada(app, ref);
    const semPermissao = [
      await sessaoDe({ papel: 'operador' }),
      await sessaoDe({ papel: 'financeiro', negadas: ['titulos.ver'] }),
    ];
    const outra = await referencias(app);
    for (const acao of ACOES) {
      for (const sessao of semPermissao) {
        const recusa = recusaDe(await agindo(app, { sessao })(r.id, acao, corpoDe(acao, 1)));
        expect(recusa.slice(0, 2)).toEqual([403, 'sem_permissao']);
      }
      const alheia = recusaDe(await agindo(app, outra)(r.id, acao, corpoDe(acao, 1)));
      expect(alheia.slice(0, 2)).toEqual([404, 'nao_encontrado']);
      const velha = recusaDe(await agindo(app, ref)(r.id, acao, corpoDe(acao, 7)));
      expect(velha).toEqual([409, 'estado_alterado', { versao: 1 }]);
    }
    const [operador, semVer] = semPermissao;
    if (operador === undefined || semVer === undefined) throw new Error('faltou sessão');
    expect(recorrenciaDe(await ler(app, operador, `/${r.id}`))).toEqual({ ...r, acoesPermitidas: [] });
    expect((await ler(app, semVer, `/${r.id}/titulos`)).status).toBe(403);
    expect((await ler(app, outra.sessao, `/${r.id}/titulos`)).status).toBe(404);
  });

  it('sem titulos.confirmar_duplicidade: 403 só na confirmação, e a ação não aparece', async () => {
    const r = await criada(app, ref);
    await bloquear(noBanco(ref, r.id));
    const sessao = await sessaoDe({ papel: 'financeiro', negadas: ['titulos.confirmar_duplicidade'] });
    const agir = agindo(app, { sessao });
    const confirmacao = recusaDe(
      await agir(r.id, 'confirmar-duplicidade', corpoDe('confirmar-duplicidade', 2)),
    );
    expect(confirmacao.slice(0, 2)).toEqual([403, 'sem_permissao']);
    const vista = recorrenciaDe(await ler(app, sessao, `/${r.id}`));
    expect(vista.acoesPermitidas).toEqual(r.acoesPermitidas);
    expect(recorrenciaDe(await agir(r.id, 'pular', corpoDe('pular', 2))).versao).toBe(3);
  });
});

describe('idempotência e corridas', () => {
  let app: Express;
  let ref: Referencias;
  beforeAll(async () => {
    app = novaApp();
    ref = await referencias(app);
  });

  it('a mesma chave pula uma vez só; com outro corpo, 409', async () => {
    const r = await criada(app, ref);
    const chave = novaChave('recorrencias');
    const mudanca = { metodo: 'post', url: `/${r.id}/pular`, corpo: corpoDe('pular', 1), chave } as const;
    const primeira = await mudar(app, ref.sessao, mudanca);
    const repetida = await mudar(app, ref.sessao, mudanca);
    expect([primeira.status, repetida.status, repetida.body]).toEqual([200, 200, primeira.body]);
    const outra = await mudar(app, ref.sessao, { ...mudanca, corpo: corpoDe('pular', 2) });
    expect(recusaDe(outra).slice(0, 2)).toEqual([409, 'idempotencia_conflito']);
    expect(await auditoriasDa(r.id)).toHaveLength(2);
  });

  it('pular e cancelar juntos na mesma versão: o primeiro grava, o segundo recebe 409', async () => {
    const agir = agindo(app, ref);
    for (const [antes, depois] of [
      ['pular', 'cancelar'],
      ['cancelar', 'pular'],
    ] as const) {
      const r = await criada(app, ref);
      const pausa: Comando = ['select 1 from recorrencias where id = $1 for no key update', [r.id]];
      const [primeira, segunda] = await emOrdem(
        pausa,
        async () => agir(r.id, antes, corpoDe(antes, 1)),
        async () => agir(r.id, depois, corpoDe(depois, 1)),
      );
      expect(primeira.status).toBe(200);
      expect(recusaDe(segunda)).toEqual([409, 'estado_alterado', { versao: 2 }]);
      expect(await auditoriasDa(r.id)).toHaveLength(2);
    }
  });
});

describe('títulos gerados', () => {
  it('todos, com o cancelado, do mais novo ao mais antigo, com cursor', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const r = await criada(app, ref);
    const alheia = await criada(app, ref);
    await gerarEm(noBanco(ref, alheia.id), INICIO);
    const pagina = async (consulta = ''): Promise<ReturnType<typeof titulosDe>> =>
      titulosDe(await ler(app, ref.sessao, `/${r.id}/titulos${consulta}`));
    expect(await pagina()).toEqual({ dados: [], meta: { proximoCursor: null } });

    const ids: string[] = [];
    for (const meses of [0, 1, 2]) ids.push(await gerarEm(noBanco(ref, r.id), INICIO.somarMeses(meses)));
    const [a = '', b = '', c = ''] = ids;
    await cancelarTitulo(b);
    const todos = await pagina();
    expect(todos.dados.map(({ id, vencimento, status }) => [id, vencimento, status])).toEqual([
      [c, texto(INICIO.somarMeses(2)), 'aberto'],
      [b, texto(INICIO.somarMeses(1)), 'cancelado'],
      [a, texto(INICIO), 'aberto'],
    ]);
    const primeira = await pagina('?limite=2');
    expect(primeira.dados).toEqual(todos.dados.slice(0, 2));
    const segunda = await pagina(`?limite=2&cursor=${primeira.meta.proximoCursor ?? ''}`);
    expect(segunda).toEqual({ dados: todos.dados.slice(2), meta: { proximoCursor: null } });
    for (const consulta of ['?cursor=x', '?limite=0', '?status=aberto']) {
      expect((await ler(app, ref.sessao, `/${r.id}/titulos${consulta}`)).status).toBe(400);
    }
  });
});
