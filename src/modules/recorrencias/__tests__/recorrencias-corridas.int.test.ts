// S8.3b · acesso, versão, idempotência e corridas das mudanças na recorrência.
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  comoApp,
  dono,
  encerrarPools,
  esperarQuemEspera,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { gerando, SISTEMA } from '../../../infra/db/__tests__/cenario-de-recorrencias.js';
import { encerrarTudo, entrar, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro, type OpcoesDoMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { type Comando, emOrdem } from '../../titulos/__tests__/apoio-de-corridas.js';
import { type Referencias, referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import { RECUSAS_POR_CORRIDA } from '../services/conflitos-da-recorrencia.js';
import {
  auditoriasDa,
  criada,
  INICIO,
  ler,
  type Mudanca,
  mudar,
  noBanco,
  type Recorrencia,
  recorrenciaDe,
  recusaDe,
  texto,
} from './apoio-das-recorrencias.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

let app: Express;
let ref: Referencias;
beforeAll(async () => {
  app = novaApp();
  ref = await referencias(app);
});

/** As três rotas, todas válidas na versão dada. */
function mudancasDe({ id, valores }: Recorrencia, versao: number): [Mudanca, Mudanca, Mudanca] {
  const vigenteDesde = texto(INICIO.somarMeses(1));
  return [
    { metodo: 'patch', url: `/${id}`, corpo: { versao, descricao: 'Nova' } },
    { metodo: 'post', url: `/${id}/valores`, corpo: { versao, valor: '1600', vigenteDesde } },
    { metodo: 'patch', url: `/${id}/valores/${valores[0]?.id ?? ''}`, corpo: { versao, valor: '1700' } },
  ];
}

describe('acesso', () => {
  it('403 sem recorrencias.gerenciar e sem titulos.ver; 404 de outra empresa', async () => {
    const r = await criada(app, ref);
    const sessaoDe = async (opcoes: OpcoesDoMembro): ReturnType<typeof entrar> =>
      entrar(app, (await criarMembro(ref.empresa, opcoes)).email);
    const semPermissao = [
      await sessaoDe({ papel: 'operador' }),
      await sessaoDe({ papel: 'financeiro', negadas: ['titulos.ver'] }),
    ];
    const outra = await referencias(app);
    for (const mudanca of mudancasDe(r, 1)) {
      for (const sessao of semPermissao) {
        expect(recusaDe(await mudar(app, sessao, mudanca)).slice(0, 2)).toEqual([403, 'sem_permissao']);
      }
      expect(recusaDe(await mudar(app, outra.sessao, mudanca)).slice(0, 2)).toEqual([404, 'nao_encontrado']);
    }
    expect(recorrenciaDe(await ler(app, ref.sessao, `/${r.id}`))).toEqual(r);
  });
});

describe('versão e idempotência', () => {
  it('versão velha → 409 com a atual, nas três rotas', async () => {
    const r = await criada(app, ref);
    for (const mudanca of mudancasDe(r, 7)) {
      expect(recusaDe(await mudar(app, ref.sessao, mudanca))).toEqual([
        409,
        'estado_alterado',
        { versao: 1 },
      ]);
    }
  });

  it('a mesma chave devolve a mesma resposta e grava uma vez; com outro corpo, 409', async () => {
    const r = await criada(app, ref);
    const chave = novaChave('recorrencias');
    const mudanca = { ...mudancasDe(r, 1)[1], chave };
    const primeira = await mudar(app, ref.sessao, mudanca);
    const repetida = await mudar(app, ref.sessao, mudanca);
    expect([primeira.status, repetida.status, repetida.body]).toEqual([201, 201, primeira.body]);
    const corpo = { ...mudanca.corpo, valor: '1' };
    const outra = await mudar(app, ref.sessao, { ...mudanca, corpo });
    expect(recusaDe(outra).slice(0, 2)).toEqual([409, 'idempotencia_conflito']);
    expect(await auditoriasDa(r.id)).toHaveLength(2);
  });
});

describe('corridas', () => {
  it('duas mudanças simultâneas na mesma versão: a primeira grava, a segunda recebe 409', async () => {
    const r = await criada(app, ref);
    const [editar, incluir] = mudancasDe(r, 1);
    const pausa: Comando = ['select 1 from recorrencias where id = $1 for no key update', [r.id]];
    const [primeira, segunda] = await emOrdem(
      pausa,
      async () => mudar(app, ref.sessao, incluir),
      async () => mudar(app, ref.sessao, editar),
    );
    expect(primeira.status).toBe(201);
    expect(recusaDe(segunda)).toEqual([409, 'estado_alterado', { versao: 2 }]);
    const depois = recorrenciaDe(await ler(app, ref.sessao, `/${r.id}`));
    expect([depois.versao, depois.descricao, depois.valores.length]).toEqual([2, 'Aluguel', 2]);
  });

  it('o título gerado enquanto a mudança espera a trava é visto: o valor usado não se corrige', async () => {
    const r = await criada(app, ref);
    const corrigir = mudancasDe(r, 1)[2];
    const geracao = { data: texto(INICIO), proxima: texto(INICIO.somarMeses(1)) };
    const pendente = await comoApp(SISTEMA, async (x) => {
      await gerando(noBanco(ref, r.id), geracao)(x);
      const { rows } = await x.query<{ pid: number }>('select pg_backend_pid() as pid');
      const resposta = mudar(app, ref.sessao, corrigir);
      await esperarQuemEspera(rows[0]?.pid ?? 0);
      return { resposta };
    });
    expect(recusaDe(await pendente.resposta)).toEqual([422, 'recorrencia_valor_ja_usado', {}]);
  });

  it('cada texto tratado como corrida existe nas funções do banco', async () => {
    const { rows } = await dono.query<{ corpo: string }>(
      `select string_agg(prosrc, ' ') as corpo from pg_proc
        where proname in ('recorrencias_proteger', 'recorrencia_exigir_editor', 'recorrencia_valores_proteger')`,
    );
    const corpo = rows[0]?.corpo ?? '';
    expect([...RECUSAS_POR_CORRIDA].filter((recusa) => !corpo.includes(`'${recusa}'`))).toEqual([]);
  });
});
