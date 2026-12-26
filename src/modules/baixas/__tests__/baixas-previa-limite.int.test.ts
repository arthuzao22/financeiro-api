// S6.5b2 · o limite de multa e juros na prévia, ao pagar, conferido contra a baixa pela rota: com `maximo`
// paga, com um centavo a mais é recusada (RN-09, D69, D72 a, D75, D77 h).
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { alterar } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { comPausa, EXCLUSIVA, statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { baixarComo, preverOk, type Previa } from './apoio-da-previa.js';
import { comEncargos, noMaximo } from './apoio-do-maximo.js';
import { tituloAReceber } from './apoio-de-recebimento.js';
import {
  comTeto,
  corpoDe,
  DIA_11,
  DIA_21,
  EM_DIA,
  novaSala,
  pagarNa,
  pedirTeto,
  recusaDe,
  type Sala,
  semAprovacao,
  t2,
} from './apoio-do-teto.js';
import {
  novoTitulo,
  pagarOk,
  PARCELA_T,
  recusada,
  registradaDe,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool no Postgres. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const NO_DIA_11 = { dataEfetiva: DIA_11 };
const NO_DIA_21 = { dataEfetiva: DIA_21 };

/** A baixa com os valores da prévia é recusada com o que ela mostrou em `acima`. */
async function recusadaComoAcima(sala: Sala, titulo: TituloDaCena, previa: Previa): Promise<void> {
  const { versao, parcelaId, dataEfetiva, valorPago, multa, juros, desconto } = previa;
  const corpo = { versao, parcelaId, dataEfetiva, valorPago, multa, juros, desconto };
  const { codigo, detalhes } = await recusada(sala, { titulo, corpo });
  expect({ codigo, detalhes }).toEqual(separar(previa));
}

function separar({ limite }: Previa): object {
  const { codigo, ...detalhes } = limite?.acima ?? {};
  return { codigo, detalhes };
}

const desligarModulo = async ({ empresa }: Sala): Promise<unknown> =>
  dono.query('update assinaturas_plataforma set vigente_ate = current_date - 2 where organizacao_id = $1', [
    empresa,
  ]);

describe('título aprovado (D69): com maximo paga, um centavo acima não', () => {
  it('sozinha; e depois de outra baixa da parcela', async () => {
    const sala = await novaSala(app);
    const { limite } = await noMaximo(sala, await novoTitulo(sala), { maximo: 4_333n, limite: 4_333n });
    expect(limite?.acima).toBeNull();

    const parcial = await pagarNa(sala, await novoTitulo(sala), corpoDe(40_000n, 1_733n, NO_DIA_11));
    const resto = { consulta: NO_DIA_21, maximo: 2_800n, limite: 4_533n, jaPago: 1_733n };
    await noMaximo(sala, parcial, resto);
  });

  it('muda com o principal e com a data', async () => {
    const sala = await novaSala(app);
    const titulo = await novoTitulo(sala);
    const maximoCom = async (consulta: object): Promise<string | undefined> =>
      (await preverOk(sala, titulo, consulta)).limite?.maximo;
    expect(await maximoCom({ ...NO_DIA_11, principal: '400.00' })).toBe('17.33');
    expect(await maximoCom({ dataEfetiva: EM_DIA })).toBe('20.00');
    expect(await maximoCom(NO_DIA_21)).toBe('46.67');
  });

  it('pedido de excesso pendente não aumenta; aprovado, vale o teto, sem o que já foi pago', async () => {
    const sala = await novaSala(app);
    const titulo = await pagarNa(sala, await novoTitulo(sala), corpoDe(40_000n, 1_700n, NO_DIA_11));
    const antes = await preverOk(sala, titulo, NO_DIA_11);
    expect(antes.limite).toEqual({ maximo: '26.33', acima: null });
    await pedirTeto(sala, titulo, { teto: 5_000n });
    expect(await preverOk(sala, titulo, NO_DIA_11)).toEqual(antes);
    const outro = await pagarNa(sala, await novoTitulo(sala), corpoDe(40_000n, 1_700n, NO_DIA_11));
    await comTeto(sala, outro, { teto: 6_000n });
    await noMaximo(sala, outro, { maximo: 4_300n, limite: 6_000n, jaPago: 1_700n });
  });

  it('com o módulo desligado, a tolerância e o teto continuam', async () => {
    const sala = await novaSala(app);
    const [semTeto, comTetoAprovado] = [await novoTitulo(sala), await novoTitulo(sala)];
    await comTeto(sala, comTetoAprovado, { teto: 6_000n });
    await desligarModulo(sala);
    await noMaximo(sala, semTeto, { maximo: 4_333n, limite: 4_333n });
    await noMaximo(sala, comTetoAprovado, { maximo: 6_000n, limite: 6_000n });
  });
});

describe('título que não passou por aprovação (D75)', () => {
  it('o sugerido alcança a faixa: 200 com acima, igual à recusa da baixa; com maximo, paga', async () => {
    const sala = await novaSala(app);
    const parcelas = [{ ...PARCELA_T, valor: '4990.00' }];
    const titulo = await novoTitulo(sala, { total: '4990.00', parcelas, aprovado: false });
    const previa = await preverOk(sala, titulo, NO_DIA_11);
    expect(previa).toMatchObject({ multa: '99.80', juros: '16.63' });
    expect(previa.limite).toEqual({
      maximo: '9.99',
      acima: {
        codigo: 'encargos_exigem_aprovacao',
        limite: '9.99',
        informado: '116.43',
        excesso: '106.44',
        totalComEncargos: '5106.43',
      },
    });
    await recusadaComoAcima(sala, titulo, previa);
    await noMaximo(sala, titulo, { maximo: 999n, limite: 999n, total: 500_000n });
  });

  it('acima, com baixa anterior, é o acumulado da parcela, e a recusa é a mesma', async () => {
    const sala = await novaSala(app);
    const inteiro = await semAprovacao(sala, [499_000n], { multaPct: '2' });
    const titulo = await pagarNa(sala, inteiro, corpoDe(199_000n, 500n));
    const previa = await preverOk(sala, titulo, NO_DIA_11);
    const acima = { limite: '9.99', informado: '65.00', excesso: '55.01', totalComEncargos: '5055.00' };
    expect(previa.limite).toEqual({
      maximo: '4.99',
      acima: { codigo: 'encargos_exigem_aprovacao', ...acima },
    });
    await recusadaComoAcima(sala, titulo, previa);
    await noMaximo(sala, titulo, { maximo: 499n, limite: 999n, jaPago: 500n, total: 500_000n });
  });

  it('as outras parcelas ocupam a faixa; já alcançada, maximo zero, e sem encargo passa', async () => {
    const sala = await novaSala(app);
    const primeira = await pagarNa(sala, await t2(sala), corpoDe(10_000n, 200_000n));
    const [, segunda, terceira] = primeira.parcelas;
    const daSegunda = { consulta: { parcelaId: segunda, dataEfetiva: EM_DIA }, maximo: 179_999n };
    await noMaximo(sala, primeira, { ...daSegunda, limite: 179_999n, total: 500_000n });

    const titulo = { ...primeira, versao: primeira.versao + 1 };
    const previa = await preverOk(sala, titulo, { parcelaId: terceira, dataEfetiva: EM_DIA });
    expect(previa.limite).toEqual({ maximo: '0.00', acima: null });
    expect(await recusada(sala, { titulo, corpo: comEncargos(previa, 1n) })).toEqual(
      recusaDe({ limite: 0n, informado: 1n, total: 500_000n }),
    );
    registradaDe(await baixarComo(sala, titulo, previa));
  });

  it('já na faixa: a tolerância, que muda com o principal', async () => {
    const sala = await novaSala(app);
    const titulo = await semAprovacao(sala, [600_000n]);
    const parcial = await preverOk(sala, titulo, { dataEfetiva: EM_DIA, principal: '1000.00' });
    expect(parcial.limite).toEqual({ maximo: '20.00', acima: null });
    await noMaximo(sala, titulo, { maximo: 5_000n, limite: 5_000n, total: 605_001n });
  });

  it('teto: pendente não conta; aprovado, vale', async () => {
    const sala = await novaSala(app);
    const [pendente, aprovado] = [await semAprovacao(sala, [499_000n]), await semAprovacao(sala, [499_000n])];
    await pedirTeto(sala, pendente, { teto: 5_000n });
    expect((await preverOk(sala, pendente, NO_DIA_11)).limite).toEqual({ maximo: '9.99', acima: null });
    await comTeto(sala, aprovado, { teto: 5_000n });
    await noMaximo(sala, aprovado, { maximo: 5_000n, limite: 5_000n, total: 504_001n });
  });

  it('a regra muda depois da prévia: a versão não, e quem decide é a baixa', async () => {
    const sala = await novaSala(app);
    const titulo = await semAprovacao(sala, [499_000n]);
    const previa = await preverOk(sala, titulo, NO_DIA_11);
    const corpo = { versao: 1, valorMinimo: '4995.00' };
    statusDe(await alterar(sala, { id: sala.regra.id, corpo }), 200);
    expect(await recusada(sala, { titulo, corpo: comEncargos(previa, 999n) })).toEqual(
      recusaDe({ limite: 499n, informado: 999n, total: 499_999n }),
    );
    expect(await preverOk(sala, titulo, NO_DIA_11)).toEqual({
      ...previa,
      limite: { maximo: '4.99', acima: null },
    });
  });
});

describe('limite null: a baixa aceita qualquer multa', () => {
  const ENORME = 5_000_000n;

  it('módulo desligado, com a regra ainda ativa', async () => {
    const sala = await novaSala(app);
    const titulo = await semAprovacao(sala, [499_000n]);
    await desligarModulo(sala);
    const previa = await preverOk(sala, titulo, NO_DIA_11);
    expect(previa.limite).toBeNull();
    await pagarOk(sala, titulo, comEncargos(previa, ENORME));
  });

  it('nenhuma regra ativa', async () => {
    const sala = await novaSala(app);
    const titulo = await semAprovacao(sala, [499_000n]);
    statusDe(await alterar(sala, { id: sala.regra.id, corpo: { versao: 1, ativo: false } }), 200);
    const previa = await preverOk(sala, titulo, NO_DIA_11);
    expect(previa.limite).toBeNull();
    await pagarOk(sala, titulo, comEncargos(previa, ENORME));
  });

  it('a receber, mesmo com o total no valor mínimo da regra', async () => {
    const sala = await novaSala(app);
    const titulo = await tituloAReceber(sala, {}, {}, {}, {}, {});
    const previa = await preverOk(sala, titulo, NO_DIA_11);
    expect(previa.limite).toBeNull();
    await pagarOk(sala, titulo, comEncargos(previa, ENORME));
  });
});

it('não espera quem travou o módulo, as regras, o pedido de excesso, o título e as parcelas', async () => {
  const sala = await novaSala(app);
  const titulo = await semAprovacao(sala, [499_000n]);
  const pedido = await pedirTeto(sala, titulo, { teto: 5_000n });
  const antes = await preverOk(sala, titulo, NO_DIA_11);
  const travas = [
    ['select 1 from titulos where id = $1 for update', [titulo.tituloId]],
    ['select 1 from parcelas where titulo_id = $1 for update', [titulo.tituloId]],
    EXCLUSIVA,
    ['select 1 from regras_aprovacao where organizacao_id = $1 for update', [sala.empresa]],
    ['select 1 from solicitacoes_aprovacao where id = $1 for update', [pedido]],
  ] as const;
  await comPausa(
    travas.map(([sql, valores]) => [sql, [...(valores ?? [])]] as const),
    async () => {
      expect(await preverOk(sala, titulo, NO_DIA_11)).toEqual(antes);
    },
  );
  expect(antes.limite?.maximo).toBe('9.99');
});
