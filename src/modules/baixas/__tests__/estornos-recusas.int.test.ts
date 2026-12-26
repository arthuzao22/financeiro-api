// S6.7c · o que o estorno recusa, a chave repetida e a corrida (cenários 17 a 19, 22 e 24 do parecer), quem pode e
// o isolamento entre empresas. Toda recusa prova que nada mudou.
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { lancarUm } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { type Comando, comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { aReceber, tituloAReceber } from './apoio-de-recebimento.js';
import { FANTASMA, noLivro, resultado, semGravar } from './apoio-do-comprovante.js';
import {
  centavosEm,
  DIA_DO_ESTORNO,
  estornadaDe,
  estornarOk,
  estornoRecusado,
  JUSTIFICATIVA,
  noBanco,
  pedirEstorno,
} from './apoio-do-estorno.js';
import { novoMembro } from './apoio-do-pedido-de-excesso.js';
import { naVersaoAtual } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  movimentacoesNa,
  novaConta,
  novoTitulo,
  pagarOk,
  type TituloDaCena,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

interface Paga extends CenaDePagamento {
  readonly titulo: TituloDaCena;
  /** A baixa de R$ 1.000,00, em 01/12/2026. */
  readonly id: string;
}

async function cenaPaga(): Promise<Paga> {
  const cena = await cenaDePagamento({}, app);
  const titulo = await novoTitulo(cena);
  const { baixa } = await pagarOk(cena, titulo, { valorPago: '1000.00' });
  return { ...cena, titulo, id: baixa.id };
}

const hoje = (): string => DataDeNegocio.hoje(new Date(), 'America/Sao_Paulo').paraTexto();

describe('data e justificativa', () => {
  it('17: antes da original ou depois de hoje → 422; no dia dela e hoje, passa', async () => {
    const cena = await cenaPaga();
    const { id } = cena;
    const antes = await estornoRecusado(cena, { id, corpo: { dataEfetiva: '2026-11-30' } });
    const detalhes = { dataEfetiva: '2026-12-01' };
    expect(antes).toEqual({ status: 422, codigo: 'estorno_antes_da_movimentacao', detalhes });
    const futura = await estornoRecusado(cena, { id, corpo: { dataEfetiva: '2099-01-01' } });
    expect(futura).toEqual({ status: 422, codigo: 'data_efetiva_futura', detalhes: { hoje: hoje() } });

    await estornarOk(cena, id, { dataEfetiva: '2026-12-01' });
    const { baixa } = await pagarOk(cena, await naVersaoAtual(cena.titulo), { valorPago: '1000.00' });
    await estornarOk(cena, baixa.id, { dataEfetiva: hoje() });
  });

  it('24: justificativa ausente ou com 9 caracteres → 422; acima de 500 ou campo a mais → 400', async () => {
    const cena = await cenaPaga();
    const { id } = cena;
    for (const justificativa of [undefined, '123456789']) {
      const recusa = await estornoRecusado(cena, { id, corpo: { justificativa } });
      expect(recusa).toMatchObject({ status: 422, codigo: 'justificativa_obrigatoria' });
    }
    const invalidos = [{ justificativa: 'a'.repeat(501) }, { versao: 1 }, { dataEfetiva: undefined }];
    for (const corpo of invalidos) {
      const recusa = await estornoRecusado(cena, { id, corpo });
      expect(recusa).toMatchObject({ status: 400, codigo: 'validacao' });
    }
  });
});

describe('o que não se estorna', () => {
  it('24: o estorno → 422; a baixa já estornada → 409 com o id do estorno', async () => {
    const cena = await cenaPaga();
    const { estorno } = await estornarOk(cena, cena.id);
    const doEstorno = await estornoRecusado(cena, { id: estorno.id });
    expect(doEstorno).toMatchObject({ status: 422, codigo: 'estorno_nao_estornavel' });
    const deNovo = await estornoRecusado(cena, { id: cena.id, corpo: { dataEfetiva: '2026-11-30' } });
    const detalhes = { estornoId: estorno.id };
    expect(deNovo).toEqual({ status: 409, codigo: 'estorno_existente', detalhes });
  });

  it('tarifa e rendimento sem o módulo bancario → 403 modulo_inativo, antes da data', async () => {
    const cena = await cenaDePagamento({}, app);
    const livro = await noLivro(cena);
    const classificacoes = [{ componente: 'valor', valor: '10.00' }];
    for (const [tipo, sentido] of [
      ['tarifa', 'saida'],
      ['rendimento', 'entrada'],
    ] as const) {
      const id = await lancarUm(livro, { tipo, sentido, classificacoes });
      const recusa = await estornoRecusado(cena, { id, corpo: { dataEfetiva: '2099-01-01' } });
      expect(recusa).toEqual({ status: 403, codigo: 'modulo_inativo', detalhes: { modulo: 'bancario' } });
    }
  });

  it('22: conta inativa → 422; reativada, passa', async () => {
    const cena = await aReceber(app);
    await pagarOk(cena, cena.titulo, { valorPago: '1000.00', dataEfetiva: '2026-12-14' });
    const { baixa } = await pagarOk(cena, await novoTitulo(cena), { valorPago: '1000.00' });
    expect(await centavosEm(cena.contaId)).toBe(0n);
    const ativar = async (ativo: boolean): Promise<unknown> =>
      dono.query('update contas_financeiras set ativo = $2 where id = $1', [cena.contaId, ativo]);

    await ativar(false);
    const { contaId } = cena;
    const recusa = { status: 422, codigo: 'conta_inativa', detalhes: { contaId } };
    expect(await estornoRecusado(cena, { id: baixa.id })).toEqual(recusa);
    await ativar(true);
    await estornarOk(cena, baixa.id);
    expect(await centavosEm(cena.contaId)).toBe(100_000n);
  });

  it('saldo que não cabe → 422 saldo_fora_do_limite', async () => {
    const base = await cenaDePagamento({}, app);
    const cena = { ...base, contaId: await novaConta(base.empresa, '9999999999999.99') };
    const { baixa } = await pagarOk(cena, await novoTitulo(cena), { valorPago: '1000.00' });
    const recebido = { valorPago: '1000.00', dataEfetiva: '2026-12-14' };
    await pagarOk(cena, await tituloAReceber(cena), recebido);
    const recusa = { status: 422, codigo: 'saldo_fora_do_limite' };
    expect(await estornoRecusado(cena, { id: baixa.id })).toMatchObject(recusa);
  });
});

describe('a mesma chave', () => {
  it('19: depois de 48 h e de paga de novo → 201 com o mesmo estorno e o título de agora', async () => {
    const cena = await cenaPaga();
    const chave = novaChave('estorno');
    const repetir = async (corpo: object = {}): Promise<Response> =>
      pedirEstorno(cena, { id: cena.id, corpo }, { chave });
    const primeira = estornadaDe(await repetir());
    await pagarOk(cena, await naVersaoAtual(cena.titulo), { valorPago: '1000.00' });

    const guardada = await repetir();
    expect(guardada.headers['idempotent-replayed']).toBe('true');
    expect(estornadaDe(guardada)).toEqual(primeira);

    await vencerReserva(chave);
    const repetida = estornadaDe(await repetir({ justificativa: 'Outro texto qualquer' }));
    expect(repetida.estorno).toEqual(primeira.estorno);
    const { versao } = await noBanco(cena.titulo.tituloId);
    expect(repetida.titulos).toMatchObject([{ status: 'liquidado', versao }]);
    expect(await movimentacoesNa(cena.empresa)).toBe(3);
    expect(await centavosEm(cena.contaId)).toBe(900_000n);
  });

  it('com outra data ou outra movimentação → 409 idempotencia_conflito', async () => {
    const cena = await cenaPaga();
    const { baixa } = await pagarOk(cena, await novoTitulo(cena), { valorPago: '1000.00' });
    const chave = novaChave('estorno');
    estornadaDe(await pedirEstorno(cena, { id: cena.id }, { chave }));
    const outros = [{ id: cena.id, corpo: { dataEfetiva: '2026-12-02' } }, { id: baixa.id }];
    for (const alvo of outros) {
      await vencerReserva(chave);
      const recusa = await estornoRecusado(cena, alvo, { chave });
      expect(recusa).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    }
  });

  it('sem Idempotency-Key → 400', async () => {
    const cena = await cenaPaga();
    const recusa = await semGravar(cena, async () =>
      request(app)
        .post(`/api/v1/movimentacoes/${cena.id}/estornar`)
        .set('Cookie', `sid=${cena.sessao.sid}`)
        .set('X-CSRF-Token', cena.sessao.csrf)
        .send({ dataEfetiva: DIA_DO_ESTORNO, justificativa: JUSTIFICATIVA }),
    );
    expect(recusa).toMatchObject({ status: 400, codigo: 'idempotency_key_obrigatoria' });
  });
});

const naConta = ({ contaId }: CenaDePagamento): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];

describe('corridas', () => {
  it('18: dois estornos da mesma baixa → um 201, um 409, e a conta anda uma vez', async () => {
    const cena = await cenaPaga();
    const estornar = async (): Promise<Response> => pedirEstorno(cena, { id: cena.id });
    const [primeira, segunda] = await emOrdem(naConta(cena), estornar, estornar);
    const { estorno } = estornadaDe(primeira);
    expect(resultado(segunda)).toBe('409 estorno_existente');
    expect(segunda.body).toMatchObject({ erro: { detalhes: { estornoId: estorno.id } } });
    expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
    expect(await movimentacoesNa(cena.empresa)).toBe(2);
  });

  it('18: soltos, também', async () => {
    const cena = await cenaPaga();
    const estornar = async (): Promise<Response> => pedirEstorno(cena, { id: cena.id });
    const respostas = await Promise.all([estornar(), estornar(), estornar()]);
    const esperados = ['201', '409 estorno_existente', '409 estorno_existente'];
    expect(respostas.map(resultado).sort()).toEqual(esperados);
    expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
  });

  it('perde a permissão enquanto espera a conta → 403, e nada gravado', async () => {
    const cena = await cenaPaga();
    const resposta = await comPausa([naConta(cena)], async ({ pid, soltar }) => {
      const pedido = pedirEstorno(cena, { id: cena.id });
      await quemEspera(pid);
      await dono.query(
        `update organizacao_usuarios set permissoes_negadas = '{baixas.estornar}' where organizacao_id = $1`,
        [cena.empresa],
      );
      await soltar();
      return pedido;
    });
    expect(resultado(resposta)).toBe('403 sem_permissao');
    expect(await centavosEm(cena.contaId)).toBe(900_000n);
    expect((await noBanco(cena.titulo.tituloId)).status).toBe('liquidado');
  });
});

describe('quem pode', () => {
  it('sem baixas.estornar ou sem titulos.ver → 403; o financeiro estorna', async () => {
    const cena = await cenaPaga();
    const { id } = cena;
    for (const negada of ['baixas.estornar', 'titulos.ver'] as const) {
      const { sessao } = await novoMembro(cena, { negadas: [negada] });
      const recusa = await estornoRecusado(cena, { id }, { sessao });
      expect(recusa, negada).toMatchObject({ status: 403, codigo: 'sem_permissao' });
    }
    const { sessao } = await novoMembro(cena, { papel: 'financeiro' });
    estornadaDe(await pedirEstorno(cena, { id }, { sessao }));
  });

  it('movimentação de outra empresa ou inexistente → 404, e a outra não muda', async () => {
    const [cena, outra] = [await cenaPaga(), await cenaPaga()];
    const naoEncontrado = { status: 404, codigo: 'nao_encontrado' };
    expect(await estornoRecusado(cena, { id: outra.id })).toMatchObject(naoEncontrado);
    expect(await estornoRecusado(cena, { id: FANTASMA })).toMatchObject(naoEncontrado);
    expect(await centavosEm(outra.contaId)).toBe(900_000n);
    expect((await noBanco(outra.titulo.tituloId)).status).toBe('liquidado');
  });
});
