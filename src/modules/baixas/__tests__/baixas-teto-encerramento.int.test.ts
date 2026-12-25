// S6.4e2 (QA) · liquidar a parcela encerra o pedido de excesso pendente dela, e só ele (RN-18; D74 e, D77 e, f):
// outra parcela, estorno, aviso pelo worker, instante do banco, repetição da chave e falha depois do encerramento.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { baixarParcela } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { avisosDo, publicar } from '../../aprovacoes/__tests__/apoio-de-avisos-do-excesso.js';
import { historiaDo } from '../../aprovacoes/__tests__/apoio-de-encerramento.js';
import { esvaziarOutbox } from '../../aprovacoes/__tests__/apoio-do-elenco.js';
import { encerrarTudo, entrar, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { comGatilho } from './apoio-do-livro-gravado.js';
import {
  depoisDe,
  gravadoNa,
  movimentacoesNa,
  novoTitulo,
  pagar,
  pagarOk,
  PARCELA_T,
  recusada,
  registradaDe,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';
import { novaSala, pedirTeto, postarEm, type Sala } from './apoio-do-teto.js';

/** Um app no arquivo todo; uma empresa por teste. */
const app = novaApp();
let sala: Sala;

beforeEach(async () => {
  sala = await novaSala(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const TETO = { teto: 6_000n };
const QUITA = { valorPago: '1000.00' };

/** Status, versão, quantas auditorias e quantos eventos de cada pedido. */
async function resumo(...ids: readonly string[]): Promise<unknown[]> {
  const linhas: unknown[] = [];
  for (const id of ids) {
    const { status, versao, auditorias, eventos } = await historiaDo(id);
    linhas.push([status, versao, auditorias.length, eventos.length]);
  }
  return linhas;
}
const PENDENTE = ['pendente', 1, 0, 0];
const CANCELADA = ['cancelada', 2, 1, 1];

describe('D74 e: só o pedido da parcela liquidada', () => {
  it.each([
    ['a primeira', 0, 1],
    ['a última', 1, 0],
  ])('pedido nas duas, paga %s: o da outra segue pendente até ela ser paga', async (...caso) => {
    const [, antes, depois] = caso;
    const titulo = await novoTitulo(sala, { total: '2000.00', parcelas: [PARCELA_T, PARCELA_T] });
    const ids = [await pedirTeto(sala, titulo, TETO), await pedirTeto(sala, titulo, { ...TETO, parcela: 1 })];
    const [daPaga = '', daOutra = ''] = [ids[antes], ids[depois]];

    const uma = await pagarOk(sala, titulo, { ...QUITA, parcelaId: titulo.parcelas[antes] });
    expect(uma.titulo.status).toBe('aberto');
    expect(await resumo(daPaga, daOutra)).toEqual([CANCELADA, PENDENTE]);

    const outra = { ...QUITA, parcelaId: titulo.parcelas[depois] };
    expect((await pagarOk(sala, depoisDe(titulo, uma), outra)).titulo.status).toBe('liquidado');
    expect(await resumo(daPaga, daOutra)).toEqual([CANCELADA, CANCELADA]);
  });

  it('estornar depois não reabre o pedido', async () => {
    const titulo = await novoTitulo(sala);
    const id = await pedirTeto(sala, titulo, TETO);
    await pagarOk(sala, titulo, QUITA);

    await baixarParcela(titulo.parcelas[0] ?? '', '0.00');

    expect(await resumo(id)).toEqual([CANCELADA]);
  });

  it('a auditoria diz quem pagou, com origem sistema, na transação da baixa', async () => {
    const titulo = await novoTitulo(sala);
    const id = await pedirTeto(sala, titulo, TETO);
    const { baixa } = await pagarOk(sala, titulo, QUITA);

    const { rows } = await dono.query(
      `select p.acao, p.usuario_id as por, p.antes, p.depois, p.xmin = b.xmin as juntas
         from auditoria_logs p, auditoria_logs b
        where p.entidade_id = $1 and b.entidade_id = $2 and b.acao = 'baixa.pagar'`,
      [id, baixa.id],
    );
    expect(rows).toEqual([
      {
        acao: 'aprovacao.cancelar',
        por: sala.usuarioId,
        antes: { status: 'pendente', versao: 1 },
        depois: { status: 'cancelada', versao: 2, origem: 'sistema' },
        juntas: true,
      },
    ]);
  });

  it('updated_at do pedido é a hora da escrita no banco, depois do início da transação da baixa', async () => {
    const titulo = await novoTitulo(sala);
    const id = await pedirTeto(sala, titulo, TETO);
    const { baixa } = await pagarOk(sala, titulo, QUITA);

    // created_at do livro é o now() da transação; o pedido leva clock_timestamp() (08d-6).
    const { rows } = await dono.query(
      `select s.updated_at > m.created_at and s.updated_at <= clock_timestamp() as "doBanco",
              s.updated_at > s.created_at as depois
         from solicitacoes_aprovacao s, movimentacoes m where s.id = $1 and m.id = $2`,
      [id, baixa.id],
    );
    expect(rows).toEqual([{ doBanco: true, depois: true }]);
  });
});

describe('D77 e: encerrar não avisa ninguém', () => {
  it('o worker entrega o evento do encerrado sem aviso; o aprovado, na mesma fila, avisa', async () => {
    const [liquidado, aprovado] = [await novoTitulo(sala), await novoTitulo(sala)];
    const encerrado = await pedirTeto(sala, liquidado, TETO);
    const decidido = await pedirTeto(sala, aprovado, TETO);
    await esvaziarOutbox();
    await pagarOk(sala, liquidado, QUITA);
    const daAprovadora = await entrar(app, sala.aprovadora.email);
    const decisao = { caminho: `/aprovacoes/${decidido}/aprovar`, corpo: { versao: 1 } };
    statusDe(await postarEm(sala, daAprovadora, decisao), 200);

    await publicar();

    expect(await resumo(encerrado)).toEqual([CANCELADA]);
    expect(await avisosDo(encerrado)).toEqual([]);
    expect((await avisosDo(decidido)).map(({ tipo }) => tipo)).toEqual(['excesso_aprovado']);
  });
});

describe('RN-18: repetição e falha', () => {
  it('a mesma chave, em cache ou só no livro, não encerra nem audita de novo', async () => {
    const titulo = await novoTitulo(sala);
    const id = await pedirTeto(sala, titulo, TETO);
    const [alvo, chave] = [{ titulo, corpo: QUITA }, novaChave('baixas')];
    const primeira = registradaDe(await pagar(sala, alvo, { chave }));
    const gravado = await gravadoNa(sala);

    const emCache = registradaDe(await pagar(sala, alvo, { chave }));
    await vencerReserva(chave);
    const peloLivro = registradaDe(await pagar(sala, alvo, { chave }));

    expect([emCache.baixa, peloLivro.baixa]).toEqual([primeira.baixa, primeira.baixa]);
    expect(await gravadoNa(sala)).toEqual(gravado);
    expect(await resumo(id)).toEqual([CANCELADA]);
  });

  it('a baixa que falha depois de encerrar deixa o pedido pendente; a mesma chave paga depois', async () => {
    const titulo = await novoTitulo(sala);
    const id = await pedirTeto(sala, titulo, TETO);
    const [alvo, chave] = [{ titulo, corpo: QUITA }, novaChave('baixas')];
    // Só falha com o pedido já cancelado na transação: prova que o encerramento veio antes.
    const gatilho = {
      evento: 'after insert on movimentacoes',
      adiado: true,
      corpo: `if exists (select 1 from solicitacoes_aprovacao where id = '${id}' and status = 'cancelada')
              then raise exception 'falha do teste'; end if`,
    };

    const recusa = await comGatilho(sala.empresa, gatilho, async () => recusada(sala, alvo, { chave }));

    expect(recusa).toMatchObject({ status: 500, codigo: 'erro_interno' });
    expect(await resumo(id)).toEqual([PENDENTE]);
    expect(await movimentacoesNa(sala.empresa)).toBe(0);
    registradaDe(await pagar(sala, alvo, { chave }));
    expect(await resumo(id)).toEqual([CANCELADA]);
  });
});
