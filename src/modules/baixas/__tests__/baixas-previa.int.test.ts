// S6.5b1 · GET /titulos/:id/baixas/previa: os encargos sugeridos, ao pagar e ao receber (RN-13, D80 b, i).
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { montarLimiteDaPrevia } from '../../../composicao/baixas.js';
import { montarTituloSobBaixa } from '../../../composicao/titulos.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { cancelarTitulo, levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { banco, encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { PreviaDaBaixaMapper } from '../mappers/previa-da-baixa.mapper.js';
import { PreviaDaBaixaService } from '../services/previa-da-baixa.service.js';
import { baixarComo, prever, preverOk } from './apoio-da-previa.js';
import { aReceber, SEM_ENCARGOS, tituloAReceber } from './apoio-de-recebimento.js';
import { aprovado, novaMesa, trocarPix } from './apoio-do-cadastro-alterado.js';
import { FANTASMA } from './apoio-do-comprovante.js';
import { livroGravadoNa } from './apoio-do-livro-gravado.js';
import { novoMembro } from './apoio-do-pedido-de-excesso.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  comParcelaCancelada,
  depoisDe,
  gravadoNa,
  novoTitulo,
  pagarOk,
  PARCELA_T,
  registradaDe,
  ROTA,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool no Postgres. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Dez dias depois do vencimento de `PARCELA_T`. */
const DIA_11 = '2026-12-11';

/** Vê a prévia e baixa com o que ela devolveu; a auditoria fica com informados = sugeridos = prévia. */
async function verEBaixar(cena: CenaDePagamento, titulo: TituloDaCena, consulta: object): Promise<object> {
  const previa = await preverOk(cena, titulo, consulta);
  const { baixa } = registradaDe(await baixarComo(cena, titulo, previa));
  const { principal, multa, juros, desconto, valorPago } = previa;
  expect(baixa).toMatchObject({ principal, multa, juros, desconto, valorPago });
  const encargos = { multa, juros, desconto };
  expect(await sugeridosEInformados(baixa.id)).toEqual([encargos, encargos]);
  return { principal, ...encargos, valorPago };
}

async function sugeridosEInformados(baixaId: string): Promise<unknown> {
  const { rows } = await dono.query<{ par: unknown }>(
    `select jsonb_build_array(depois -> 'encargosSugeridos', depois -> 'encargosInformados') as par
       from auditoria_logs where entidade_id = $1 and acao in ('baixa.pagar', 'baixa.receber')`,
    [baixaId],
  );
  return rows[0]?.par;
}

describe('a prévia é o que a baixa grava', () => {
  it('ao pagar: atraso, parcial e o resto', async () => {
    const cena = await cenaDePagamento({}, app);
    const inteira = await verEBaixar(cena, await novoTitulo(cena), { dataEfetiva: DIA_11 });
    const encargos = { multa: '20.00', juros: '3.33', desconto: '0.00' };
    expect(inteira).toEqual({ principal: '1000.00', ...encargos, valorPago: '1023.33' });

    const titulo = await novoTitulo(cena);
    const parcial = await verEBaixar(cena, titulo, { dataEfetiva: DIA_11, principal: '400.00' });
    expect(parcial).toMatchObject({ principal: '400.00', multa: '8.00', juros: '1.33', valorPago: '409.33' });
    const resto = await verEBaixar(cena, titulo, { dataEfetiva: '2026-12-21' });
    expect(resto).toMatchObject({ principal: '600.00', multa: '12.00', juros: '4.00', valorPago: '616.00' });
  });

  it('ao receber: atraso, desconto no prazo e um dia depois, vencimento no sábado', async () => {
    const cena = await aReceber(app);
    const atraso = await verEBaixar(cena, cena.titulo, { dataEfetiva: '2026-12-24' });
    expect(atraso).toMatchObject({ multa: '20.00', juros: '3.33', valorPago: '1023.33' });

    const comDesconto = { descontoValor: '50.00', descontoAte: '2026-12-10' };
    const noPrazo = await tituloAReceber(cena, comDesconto);
    expect(await verEBaixar(cena, noPrazo, { dataEfetiva: '2026-12-10' })).toEqual({
      ...SEM_ENCARGOS,
      principal: '1000.00',
      desconto: '50.00',
      valorPago: '950.00',
    });
    const semEncargo = { ...SEM_ENCARGOS, principal: '1000.00', valorPago: '1000.00' };
    const depois = await tituloAReceber(cena, comDesconto);
    expect(await verEBaixar(cena, depois, { dataEfetiva: '2026-12-11' })).toEqual(semEncargo);

    const [segunda, terca] = [
      await tituloAReceber(cena, { vencimento: '2026-12-12' }),
      await tituloAReceber(cena, { vencimento: '2026-12-12' }),
    ];
    expect(await verEBaixar(cena, segunda, { dataEfetiva: '2026-12-14' })).toEqual(semEncargo);
    expect(await verEBaixar(cena, terca, { dataEfetiva: '2026-12-15' })).toMatchObject({
      multa: '20.00',
      juros: '1.00',
    });
  });

  it('sem data nem principal: hoje e o saldo; a versão é a do título', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const parcial = depoisDe(titulo, await pagarOk(cena, titulo, { valorPago: '400.00' }));
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    expect(await preverOk(cena, titulo)).toMatchObject({
      versao: parcial.versao,
      parcelaId: titulo.parcelas[0],
      dataEfetiva: hoje,
      saldo: '600.00',
      principal: '600.00',
      cadastroAlterado: false,
    });
  });
});

describe('só lê', () => {
  it('não grava nada', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const antes = [await gravadoNa(cena), await livroGravadoNa(cena.empresa)];
    await preverOk(cena, titulo, { dataEfetiva: DIA_11 });
    expect([await gravadoNa(cena), await livroGravadoNa(cena.empresa)]).toEqual(antes);
  });

  it('não espera quem travou o título, as parcelas e a pessoa', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    await comoDonoEmTransacao(async (conexao) => {
      await conexao.query('select 1 from titulos where id = $1 for update', [titulo.tituloId]);
      await conexao.query('select 1 from parcelas where titulo_id = $1 for update', [titulo.tituloId]);
      await conexao.query('select 1 from pessoas where id = $1 for update', [cena.pessoaId]);
      expect((await preverOk(cena, titulo)).saldo).toBe('1000.00');
    });
  });

  it('outra baixa depois da prévia → 409 estado_alterado', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const previa = await preverOk(cena, titulo, { dataEfetiva: DIA_11, principal: '400.00' });
    await pagarOk(cena, titulo, { valorPago: '100.00' });
    const recusa = await baixarComo(cena, titulo, previa);
    expect([recusa.status, erroDe(recusa).codigo]).toEqual([409, 'estado_alterado']);
  });

  it('outra baixa entre ler o título e as parcelas: o retrato é o de antes, a versão não vale', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const titulos = montarTituloSobBaixa();
    const service = new PreviaDaBaixaService({
      banco,
      titulos: {
        ler: async (tx, chave) => titulos.ler(tx, chave),
        lerParcelas: async (tx, chave) => {
          await pagarOk(cena, titulo, { valorPago: '400.00' });
          return titulos.lerParcelas(tx, chave);
        },
        cadastroAlterado: async (tx, empresa, lido) => titulos.cadastroAlterado(tx, empresa, lido),
      },
      limite: montarLimiteDaPrevia({ banco }),
      fuso: { ler: async () => Promise.resolve('America/Sao_Paulo') },
      mapper: new PreviaDaBaixaMapper(),
      agora: () => new Date(),
    });
    const ator = Ator.doVinculo(
      { usuarioId: cena.usuarioId, organizacaoId: cena.empresa, papel: 'admin_empresa' },
      ModulosAtivos.semAssinatura(),
    );
    const entrada = { parcelaId: titulo.parcelas[0] ?? '' };
    const previa = await service.calcular({ ator, tituloId: titulo.tituloId, entrada });
    expect([previa.versao, previa.saldo]).toEqual([titulo.versao, '1000.00']);
    const recusa = await baixarComo(cena, titulo, previa);
    expect([recusa.status, erroDe(recusa).codigo]).toEqual([409, 'estado_alterado']);
  });
});

it('cadastro alterado depois da aprovação avisa e não impede', async () => {
  const mesa = await novaMesa(app);
  const titulo = await aprovado(mesa);
  expect((await preverOk(mesa, titulo)).cadastroAlterado).toBe(false);
  await trocarPix(mesa);
  expect((await preverOk(mesa, titulo)).cadastroAlterado).toBe(true);
  expect((await preverOk(mesa, await tituloAReceber(mesa))).cadastroAlterado).toBe(false);
});

interface Recusa {
  readonly titulo: TituloDaCena;
  readonly consulta?: object;
  readonly esperada: readonly [status: number, codigo: string, detalhes?: object];
}

async function conferirRecusas(cena: CenaDePagamento, casos: readonly Recusa[]): Promise<void> {
  const antes = await gravadoNa(cena);
  for (const { titulo, consulta = {}, esperada } of casos) {
    const resposta = await prever(cena, { titulo, consulta });
    const [status, codigo, detalhes] = esperada;
    expect([resposta.status, erroDe(resposta).codigo]).toEqual([status, codigo]);
    if (detalhes !== undefined) expect(erroDe(resposta).detalhes).toEqual(detalhes);
  }
  expect(await gravadoNa(cena)).toEqual(antes);
}

const NAO_ENCONTRADO = [404, 'nao_encontrado'] as const;

describe('recusas', () => {
  it('400: consulta estrita', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const consultas: readonly object[] = [
      { parcelaId: 'x' },
      { principal: '0' },
      { principal: '0.00' },
      { principal: '-1.00' },
      { principal: '1,00' },
      { principal: '1.001' },
      { principal: ['1.00', '2.00'] },
      { dataEfetiva: '2026-02-30' },
      { dataEfetiva: '' },
      { contaId: cena.contaId },
    ];
    await conferirRecusas(
      cena,
      consultas.map((consulta) => ({ titulo, consulta, esperada: [400, 'validacao'] as const })),
    );
  });

  it('o estado do título, a parcela, a data e o saldo', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena, { total: '2000.00', parcelas: [PARCELA_T, PARCELA_T] });
    await pagarOk(cena, titulo, { valorPago: '1000.00' });
    const liquidado = await novoTitulo(cena);
    await pagarOk(cena, liquidado, { valorPago: '1000.00' });
    const [aguardando, cancelado] = [
      await novoTitulo(cena, { aprovado: false }),
      await novoTitulo(cena, { aprovado: false }),
    ];
    await levarTituloA(aguardando.tituloId, 'aguardando_aprovacao');
    await cancelarTitulo(cancelado.tituloId);
    const aberta = { parcelaId: titulo.parcelas[1] };
    const pendente = { status: 'aguardando_aprovacao' };
    const transicao = { maquina: 'titulo', acao: 'liquidar' };
    await conferirRecusas(cena, [
      { titulo: aguardando, esperada: [422, 'aprovacao_pendente', pendente] },
      { titulo: liquidado, esperada: [409, 'transicao_invalida', { ...transicao, de: 'liquidado' }] },
      { titulo: cancelado, esperada: [409, 'transicao_invalida', { ...transicao, de: 'cancelado' }] },
      { titulo, esperada: [422, 'parcela_liquidada'] },
      { titulo, consulta: { parcelaId: liquidado.parcelas[0] }, esperada: NAO_ENCONTRADO },
      { titulo: await comParcelaCancelada(cena), esperada: NAO_ENCONTRADO },
      { titulo, consulta: { ...aberta, dataEfetiva: '2999-01-01' }, esperada: [422, 'data_efetiva_futura'] },
      {
        titulo,
        consulta: { ...aberta, principal: '1000.01' },
        esperada: [422, 'baixa_acima_do_saldo', { saldo: '1000.00' }],
      },
      {
        titulo,
        consulta: { ...aberta, principal: '9999999999999.99' },
        esperada: [422, 'baixa_acima_do_saldo', { saldo: '1000.00' }],
      },
    ]);
  });

  it('título e parcela de outra empresa, ou que não existem → 404', async () => {
    const [cena, outra] = [await cenaDePagamento({}, app), await cenaDePagamento({}, app)];
    const [titulo, alheio] = [await novoTitulo(cena), await novoTitulo(outra)];
    await conferirRecusas(cena, [
      { titulo: alheio, esperada: NAO_ENCONTRADO },
      { titulo, consulta: { parcelaId: alheio.parcelas[0] }, esperada: NAO_ENCONTRADO },
      { titulo: { ...titulo, tituloId: FANTASMA }, esperada: NAO_ENCONTRADO },
    ]);
  });

  it('sem sessão → 401; sem baixas.registrar ou sem titulos.ver → 403; com as duas, vê', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const semSessao = await request(app).get(`${ROTA}/${titulo.tituloId}/baixas/previa`);
    expect([semSessao.status, erroDe(semSessao).codigo]).toEqual([401, 'nao_autenticado']);
    for (const falta of ['baixas.registrar', 'titulos.ver'] as const) {
      const { sessao } = await novoMembro(cena, { papel: 'financeiro', negadas: [falta] });
      const resposta = await prever(cena, { titulo }, sessao);
      expect([resposta.status, erroDe(resposta).codigo]).toEqual([403, 'sem_permissao']);
    }
    const { sessao } = await novoMembro(cena, { papel: 'financeiro' });
    expect((await prever(cena, { titulo }, sessao)).status).toBe(200);
  });
});
