// S6.4e2 (QA) · corridas da baixa com o pedido de excesso (D72 a, D74 e): aprovar, rejeitar e cancelar o título.
// Nunca 500, nunca pagamento acima do limite da hora, nunca parcela encerrada com pedido pendente. As esperas são
// por trava, sem sleep fixo.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { historiaDo } from '../../aprovacoes/__tests__/apoio-de-encerramento.js';
import {
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { type Comando, emOrdem } from '../../titulos/__tests__/apoio-de-corridas.js';
import { movimentacoesNa, novoTitulo, pagar, type TituloDaCena } from './cenario-da-rota-de-baixas.js';
import { corpoDe, DIA_11, novaSala, pedirTeto, postarEm, type Sala } from './apoio-do-teto.js';

/** Um app no arquivo todo; uma empresa por teste, pelas 30 escritas por minuto de cada pessoa. */
const app = novaApp();
let sala: Sala;
let daAprovadora: SessaoWeb;

beforeEach(async () => {
  sala = await novaSala(app);
  daAprovadora = await entrar(app, sala.aprovadora.email);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const LIMITE = 4_333n;
const TETO = 6_000n;
const RODADAS = [1, 2, 3, 4, 5, 6];

interface ComPedido {
  readonly titulo: TituloDaCena;
  readonly id: string;
}

/** T1 com o pedido pendente: sem ele, o limite em 11/12 é 4333; aprovado, 6000. */
async function comPedido(): Promise<ComPedido> {
  const titulo = await novoTitulo(sala);
  return { titulo, id: await pedirTeto(sala, titulo, { teto: TETO }) };
}

type Acao = (p: ComPedido) => Promise<Response>;

const quitarCom =
  (encargos: bigint): Acao =>
  async ({ titulo }) =>
    pagar(sala, { titulo, corpo: corpoDe(100_000n, encargos, { dataEfetiva: DIA_11 }) });
const [quitarNoLimite, quitarNoTeto] = [quitarCom(LIMITE), quitarCom(TETO)];
const parcial: Acao = async ({ titulo }) => pagar(sala, { titulo, corpo: { valorPago: '400.00' } });
const aprovar: Acao = async ({ id }) =>
  postarEm(sala, daAprovadora, { caminho: `/aprovacoes/${id}/aprovar`, corpo: { versao: 1 } });
const rejeitar: Acao = async ({ id }) =>
  postarEm(sala, daAprovadora, {
    caminho: `/aprovacoes/${id}/rejeitar`,
    corpo: { versao: 1, justificativa: 'Valor acima do contrato' },
  });
const cancelar: Acao = async ({ titulo: { tituloId, versao } }) =>
  postarEm(sala, sala.sessao, {
    caminho: `/titulos/${tituloId}/cancelar`,
    corpo: { versao, justificativa: 'Lançado em duplicidade' },
  });

type Pausa = (p: ComPedido) => Comando;
const noTitulo: Pausa = ({ titulo }) => ['select 1 from titulos where id = $1 for update', [titulo.tituloId]];
/** A baixa para aqui já com o título e a parcela travados. */
const naConta: Pausa = () => ['select 1 from contas_financeiras where id = $1 for update', [sala.contaId]];

const resultado = (resposta: Response): unknown =>
  resposta.status < 400 ? resposta.status : [resposta.status, erroDe(resposta).codigo];
const ALTERADO = [409, 'estado_alterado'];
const ACIMA = [422, 'baixa_acima_do_aprovado'];

/** Parcela liquidada ou cancelada com pedido pendente, e parcela que pagou acima do que a decisão permite. */
async function incoerentes(): Promise<unknown[]> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `select p.id, p.status, s.status as pedido, e.pago::text
       from parcelas p
       join solicitacoes_aprovacao s on s.parcela_id = p.id
       cross join lateral (select coalesce(sum(a.multa + a.juros), 0) as pago
                             from movimentacao_alocacoes a where a.parcela_id = p.id) e
      where p.organizacao_id = $1
        and ((s.status = 'pendente' and p.status in ('liquidada', 'cancelada'))
             or e.pago > case s.status when 'aprovada' then 60 else 43.33 end)`,
    [sala.empresa],
  );
  return rows;
}

/** Status do pedido, quantas auditorias e quantos eventos: uma mudança só. */
async function fimDo({ id }: ComPedido): Promise<unknown[]> {
  const { status, auditorias, eventos } = await historiaDo(id);
  return [status, auditorias.length, eventos.length];
}

interface Fila {
  readonly nome: string;
  readonly pausa: Pausa;
  readonly acoes: readonly [Acao, Acao];
  readonly respostas: readonly unknown[];
  readonly pedido: string;
}

const FILAS: readonly Fila[] = [
  {
    ...{ nome: 'aprovar → quitar no teto: a baixa espera e usa o teto', pausa: noTitulo },
    ...{ acoes: [aprovar, quitarNoTeto], respostas: [200, 201], pedido: 'aprovada' },
  },
  {
    ...{ nome: 'quitar no teto → aprovar: a baixa leva 422 pelo limite da hora', pausa: naConta },
    ...{ acoes: [quitarNoTeto, aprovar], respostas: [ACIMA, 200], pedido: 'aprovada' },
  },
  {
    ...{ nome: 'rejeitar → quitar no teto: 422 no limite antigo', pausa: noTitulo },
    ...{ acoes: [rejeitar, quitarNoTeto], respostas: [200, ACIMA], pedido: 'rejeitada' },
  },
  {
    ...{ nome: 'rejeitar → quitar no limite: os dois passam', pausa: noTitulo },
    ...{ acoes: [rejeitar, quitarNoLimite], respostas: [200, 201], pedido: 'rejeitada' },
  },
  {
    ...{ nome: 'quitar no limite → aprovar: encerra o pedido e a decisão leva 409', pausa: naConta },
    ...{ acoes: [quitarNoLimite, aprovar], respostas: [201, ALTERADO], pedido: 'cancelada' },
  },
  {
    ...{ nome: 'quitar no limite → rejeitar: encerra o pedido e a decisão leva 409', pausa: naConta },
    ...{ acoes: [quitarNoLimite, rejeitar], respostas: [201, ALTERADO], pedido: 'cancelada' },
  },
  {
    ...{ nome: 'quitar → cancelar o título: 409, e o pedido encerra uma vez', pausa: naConta },
    ...{ acoes: [quitarNoLimite, cancelar], respostas: [201, ALTERADO], pedido: 'cancelada' },
  },
  {
    ...{ nome: 'cancelar o título → quitar: 409, e o pedido encerra uma vez', pausa: noTitulo },
    ...{ acoes: [cancelar, quitarNoLimite], respostas: [200, ALTERADO], pedido: 'cancelada' },
  },
];

describe('Em fila: a segunda espera a primeira', () => {
  it.each(FILAS)('$nome', async ({ pausa, acoes: [primeira, segunda], respostas, pedido }) => {
    const p = await comPedido();

    const recebidas = await emOrdem(
      pausa(p),
      async () => primeira(p),
      async () => segunda(p),
    );

    expect(recebidas.map(resultado)).toEqual(respostas);
    expect(await fimDo(p)).toEqual([pedido, 1, 1]);
    expect(await movimentacoesNa(sala.empresa)).toBe(respostas.filter((r) => r === 201).length);
    expect(await incoerentes()).toEqual([]);
  });
});

describe('Rodadas soltas', () => {
  it('quitar no teto × aprovar: a aprovação sempre passa; a baixa só paga com o teto', async () => {
    const vistos: unknown[] = [];
    for (const rodada of RODADAS) {
      const p = await comPedido();
      const [baixa, decisao] = await Promise.all([quitarNoTeto(p), aprovar(p)]);
      expect(decisao.status, `rodada ${String(rodada)}`).toBe(200);
      vistos.push(resultado(baixa));
    }
    for (const visto of vistos) expect([201, ACIMA]).toContainEqual(visto);
    expect(await movimentacoesNa(sala.empresa)).toBe(vistos.filter((visto) => visto === 201).length);
    expect(await incoerentes()).toEqual([]);
  });

  it('quitar, pagar parcial, decidir e cancelar: nenhum 5xx, e o banco conta uma história só', async () => {
    const acoes = [quitarNoTeto, quitarNoLimite, parcial, aprovar, cancelar];
    const respostas: Response[] = [];
    for (const rodada of RODADAS) {
      const p = await comPedido();
      respostas.push(...(await Promise.all(acoes.map(async (acao) => acao(p)))));
      // Decidido ou encerrado, nunca os dois.
      const mudancas = (await fimDo(p)).slice(1);
      expect([0, 1], `rodada ${String(rodada)}`).toContain(mudancas[0]);
      expect(mudancas[1]).toBe(mudancas[0]);
    }

    expect(respostas.filter(({ status }) => status >= 500 || status === 429).map(resultado)).toEqual([]);
    expect(await movimentacoesNa(sala.empresa)).toBe(respostas.filter((r) => r.status === 201).length);
    expect(await incoerentes()).toEqual([]);
  });
});
