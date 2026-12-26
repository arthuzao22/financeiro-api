// S6.8d · POST /movimentacoes pela rota: tarifa, rendimento e ajuste de saldo (cenários 5, 9, 11 a 15, 18 a 21
// do parecer; a DRE é da S10), o estorno pela rota, a repetição pela chave, quem pode e a auditoria.
import { afterAll, describe, expect, it } from 'vitest';
import {
  dono,
  encerrarPools,
  inserirAnalitica,
  inserirCategoria,
  inserirCentro,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarAssinatura, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { andouEntre, linhasNa } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { FANTASMA } from '../../baixas/__tests__/apoio-do-comprovante.js';
import { centavosEm, estornarOk, incoerenciasNa, noBanco } from '../../baixas/__tests__/apoio-do-estorno.js';
import { novoMembro } from '../../baixas/__tests__/apoio-do-pedido-de-excesso.js';
import {
  novaConta,
  novoTitulo,
  pagarOk,
  vencerReserva,
} from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import {
  ajuste,
  auditoriasNa,
  avulsaRecusada,
  comCorte,
  DIA,
  JUSTIFICATIVA,
  lancadaDe,
  lancar,
  lancarOk,
  novaCena,
  saldos,
  transferirOk,
} from './apoio-das-avulsas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('lançar e estornar pela rota', () => {
  it.each([
    ['tarifa', 'saida', 'movimentacao.lancar_tarifa'],
    ['rendimento', 'entrada', 'movimentacao.lancar_rendimento'],
    ['ajuste_saldo', 'saida', 'movimentacao.ajustar_saldo'],
    ['ajuste_saldo', 'entrada', 'movimentacao.ajustar_saldo'],
  ] as const)('%s de %s', async (tipo, sentido, acao) => {
    const cena = await novaCena(app);
    const { contaId, empresa, usuarioId } = cena;
    const doAjuste = tipo === 'ajuste_saldo';
    const centroDeCustoId = await inserirCentro({ organizacaoId: empresa });
    const corpo = doAjuste ? ajuste(cena, { sentido, centroDeCustoId }) : { tipo, centroDeCustoId };
    const { id, ...resto } = await lancarOk(cena, corpo);

    const categoriaId = doAjuste ? cena.patrimonialId : cena.categoriaId;
    const daConta = { tipo, sentido, contaId, valor: '10.90', dataEfetiva: DIA, descricao: 'Cesta' };
    const comum = { ...daConta, categoriaId, centroDeCustoId };
    expect(resto).toEqual({ ...comum, parId: null, acoesPermitidas: ['estornar'] });
    expect(await centavosEm(contaId)).toBe(sentido === 'saida' ? 998_910n : 1_001_090n);
    const { rows } = await dono.query(
      `select componente, categoria_id, centro_custo_id, (valor * 100)::int as centavos
         from movimentacao_classificacoes where movimentacao_id = $1`,
      [id],
    );
    const classificada = { categoria_id: categoriaId, centro_custo_id: centroDeCustoId, centavos: 1_090 };
    expect(rows).toEqual([{ componente: 'valor', ...classificada }]);
    const depois = { ...comum, ...(doAjuste && { justificativa: JUSTIFICATIVA }) };
    expect(await auditoriasNa(empresa)).toEqual([{ acao, entidade: id, usuario: usuarioId, depois }]);

    await estornarOk(cena, id);
    expect(await centavosEm(contaId)).toBe(1_000_000n);
    expect(await incoerenciasNa(empresa)).toEqual([]);
  });

  it('5: transferência e a tarifa dela', async () => {
    const cena = await novaCena(app);
    await transferirOk(cena);
    await lancarOk(cena);
    expect(await saldos(cena)).toEqual([848_910n, 200_000n]);
  });

  it('9 (RN-02): a tarifa de novembro debitada em 02/12 conta em dezembro', async () => {
    const cena = await novaCena(app);
    await lancarOk(cena, { valor: '10.00', dataEfetiva: '2026-12-02' });
    expect(await andouEntre(cena.contaId, '2026-11-01', '2026-11-30')).toBe(0);
    expect(await andouEntre(cena.contaId, '2026-12-01', '2026-12-31')).toBe(-1_000);
  });

  it('12 e 13: rendimento líquido, ou o bruto e o IR em duas linhas', async () => {
    const [liquida, bruta] = [await novaCena(app), await novaCena(app)];
    await lancarOk(liquida, { tipo: 'rendimento', valor: '77.50' });
    await lancarOk(bruta, { tipo: 'rendimento', valor: '100.00' });
    await lancarOk(bruta, ajuste(bruta, { valor: '22.50', descricao: 'IR do rendimento' }));
    for (const { contaId } of [liquida, bruta]) expect(await centavosEm(contaId)).toBe(1_007_750n);
  });

  it('14: o caixa contado em 487,35 com o livro em 500,00', async () => {
    const cena = await novaCena(app);
    await lancarOk(cena, ajuste(cena, { contaId: cena.outraContaId, valor: '12.65' }));
    expect(await centavosEm(cena.outraContaId)).toBe(48_735n);
  });

  it('18 e 19 (P-56): a sobra do cliente entra como ajuste e sai quando é usada', async () => {
    const cena = await novaCena(app);
    const vendido = await novoTitulo(cena, { tipo: 'receber', aprovado: false });
    await pagarOk(cena, vendido, { valorPago: '1000.00' });
    await lancarOk(cena, ajuste(cena, { sentido: 'entrada', valor: '10.00' }));
    expect(await centavosEm(cena.contaId)).toBe(1_101_000n);
    expect((await noBanco(vendido.tituloId)).status).toBe('liquidado');

    const parcelas = [{ valor: '500.00', vencimento: '2026-12-01' }];
    const outro = { tipo: 'receber', total: '500.00', parcelas, aprovado: false } as const;
    await pagarOk(cena, await novoTitulo(cena, outro), { valorPago: '500.00' });
    await lancarOk(cena, ajuste(cena, { valor: '10.00' }));
    expect(await centavosEm(cena.contaId)).toBe(1_150_000n);
  });
});

describe('recusas', () => {
  it('11: categoria de outra natureza, também a de despesa', async () => {
    const cena = await novaCena(app);
    const { categoriaId, patrimonialId, empresa: organizacaoId } = cena;
    const recusa = (id: string, naturezaExigida: string): object => ({
      status: 422,
      codigo: 'categoria_natureza_incompativel',
      detalhes: { categoriaIds: [id], naturezaExigida },
    });
    const despesa = await inserirAnalitica({ organizacaoId });
    for (const tipo of ['tarifa', 'rendimento']) {
      const daTarifa = await avulsaRecusada(cena, { tipo, categoriaId: patrimonialId });
      expect(daTarifa).toEqual(recusa(patrimonialId, 'financeira'));
    }
    expect(await avulsaRecusada(cena, { categoriaId: despesa })).toEqual(recusa(despesa, 'financeira'));
    const doAjuste = await avulsaRecusada(cena, ajuste(cena, { categoriaId }));
    expect(doAjuste).toEqual(recusa(categoriaId, 'patrimonial'));
  });

  it('a ordem: justificativa, data, categoria, centro e conta', async () => {
    const cena = await novaCena(app);
    const { empresa: organizacaoId } = cena;
    const contaInativa = await novaConta(organizacaoId, '0.00', false);
    const sintetica = await inserirCategoria({ organizacaoId, natureza: 'patrimonial' });
    const inativa = await inserirCategoria({ organizacaoId, natureza: 'patrimonial', ativo: false });
    const centro = await inserirCentro({ organizacaoId, ativo: false });
    await comCorte(cena.outraContaId, '2026-12-21');
    let corpo = ajuste(cena, {
      justificativa: ' 123456789 ',
      dataEfetiva: '2099-01-01',
      categoriaId: FANTASMA,
      centroDeCustoId: FANTASMA,
      contaId: FANTASMA,
    });
    const passos: readonly (readonly [codigo: string, conserto: object])[] = [
      ['justificativa_obrigatoria', { justificativa: JUSTIFICATIVA }],
      ['data_efetiva_futura', { dataEfetiva: DIA }],
      ['categoria_inexistente', { categoriaId: inativa }],
      ['categoria_inativa', { categoriaId: sintetica }],
      ['categoria_sintetica', { categoriaId: cena.categoriaId }],
      ['categoria_natureza_incompativel', { categoriaId: cena.patrimonialId }],
      ['centro_custo_inexistente', { centroDeCustoId: centro }],
      ['centro_custo_inativo', { centroDeCustoId: null }],
      ['conta_inexistente', { contaId: contaInativa }],
      ['conta_inativa', { contaId: cena.outraContaId }],
      ['movimentacao_antes_do_corte', { contaId: cena.contaId }],
    ];
    for (const [codigo, conserto] of passos) {
      expect(await avulsaRecusada(cena, corpo)).toMatchObject({ status: 422, codigo });
      corpo = { ...corpo, ...conserto };
    }
    await lancarOk(cena, corpo);
  });

  it('conta, categoria e centro de outra empresa não existem aqui, e lá nada muda', async () => {
    const [cena, outra] = [await novaCena(app), await novaCena(app)];
    const centroDeCustoId = await inserirCentro({ organizacaoId: outra.empresa });
    const casos: readonly (readonly [object, string, object])[] = [
      [{ contaId: outra.contaId }, 'conta_inexistente', { contaId: outra.contaId }],
      [{ categoriaId: outra.categoriaId }, 'categoria_inexistente', { categoriaIds: [outra.categoriaId] }],
      [{ centroDeCustoId }, 'centro_custo_inexistente', { centroDeCustoIds: [centroDeCustoId] }],
    ];
    for (const [corpo, codigo, detalhes] of casos) {
      expect(await avulsaRecusada(cena, corpo)).toEqual({ status: 422, codigo, detalhes });
    }
    expect(await saldos(outra)).toEqual([1_000_000n, 50_000n]);
    expect(await linhasNa(outra.empresa)).toEqual([]);
  });

  it('15 (RN-17): justificativa de 9, 10, 500 e 501 caracteres', async () => {
    const cena = await novaCena(app);
    const com = (tamanho: number): object => ajuste(cena, { justificativa: 'a'.repeat(tamanho) });
    const curta = { status: 422, codigo: 'justificativa_obrigatoria' };
    expect(await avulsaRecusada(cena, com(9))).toMatchObject(curta);
    expect(await avulsaRecusada(cena, ajuste(cena, { justificativa: undefined }))).toMatchObject(curta);
    expect(await avulsaRecusada(cena, com(501))).toMatchObject({ status: 400, codigo: 'validacao' });
    await lancarOk(cena, com(10));
    await lancarOk(cena, com(500));
  });

  it('20: corpo inválido, com campo a mais ou de outro tipo → 400', async () => {
    const cena = await novaCena(app);
    const casos: readonly object[] = [
      { valor: '0.00' },
      { tipo: 'transferencia' },
      { tipo: 'pagamento' },
      { descricao: undefined },
      { sentido: 'saida' },
      { justificativa: JUSTIFICATIVA },
      { competencia: '2026-12' },
      ajuste(cena, { sentido: undefined }),
    ];
    for (const corpo of casos) {
      expect(await avulsaRecusada(cena, corpo)).toMatchObject({ status: 400, codigo: 'validacao' });
    }
  });

  it('saldo que não cabe → 422', async () => {
    const cena = await novaCena(app);
    const contaId = await novaConta(cena.empresa, '9999999999999.99');
    const recusa = { status: 422, codigo: 'saldo_fora_do_limite' };
    const corpo = { tipo: 'rendimento', contaId, valor: '0.01' };
    expect(await avulsaRecusada(cena, corpo)).toMatchObject(recusa);
  });
});

it('quem não pode: sem a permissão e sem o módulo', async () => {
  const cena = await novaCena(app);
  const permissao = 'bancario.movimentar';
  const { sessao } = await novoMembro(cena, { negadas: [permissao] });
  const negado = { status: 403, codigo: 'sem_permissao', detalhes: { permissao } };
  expect(await avulsaRecusada(cena, {}, { sessao })).toEqual(negado);
  await encerrarAssinatura(cena.assinaturaId);
  const desligado = { status: 403, codigo: 'modulo_inativo', detalhes: { modulo: 'bancario' } };
  expect(await avulsaRecusada(cena)).toEqual(desligado);
});

describe('21: a mesma chave', () => {
  it('na hora, a resposta guardada; com outro valor → 409; duas chaves, duas tarifas', async () => {
    const cena = await novaCena(app);
    const chave = novaChave('avulsa');
    const primeira = lancadaDe(await lancar(cena, { valor: '10.00' }, { chave }));
    expect(lancadaDe(await lancar(cena, { valor: '10.00' }, { chave }))).toEqual(primeira);
    expect(await centavosEm(cena.contaId)).toBe(999_000n);
    const outroValor = await avulsaRecusada(cena, { valor: '11.00' }, { chave });
    expect(outroValor).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    await lancarOk(cena, { valor: '10.00' });
    expect(await centavosEm(cena.contaId)).toBe(998_000n);
  });

  it('depois de 48 h: igual volta, mesmo com outra justificativa; cada diferença → 409; estornada → 409', async () => {
    const cena = await novaCena(app);
    const { empresa: organizacaoId, outraContaId: contaId } = cena;
    const centroDeCustoId = await inserirCentro({ organizacaoId });
    const outraCategoria = await inserirCategoria({
      organizacaoId,
      natureza: 'patrimonial',
      analitica: true,
    });
    const chave = novaChave('avulsa');
    const primeira = lancadaDe(await lancar(cena, ajuste(cena), { chave }));
    await vencerReserva(chave);
    const outroTexto = ajuste(cena, { justificativa: 'Outro texto qualquer' });
    expect(lancadaDe(await lancar(cena, outroTexto, { chave }))).toEqual(primeira);

    const mudancas = [
      { sentido: 'entrada' },
      { contaId },
      { valor: '10.91' },
      { dataEfetiva: '2026-12-21' },
      { descricao: 'Outra' },
      { categoriaId: outraCategoria },
      { centroDeCustoId },
    ].map((mudanca) => ajuste(cena, mudanca));
    for (const corpo of [...mudancas, {}]) {
      await vencerReserva(chave);
      const recusa = { status: 409, codigo: 'idempotencia_conflito' };
      expect(await avulsaRecusada(cena, corpo, { chave })).toMatchObject(recusa);
    }
    await estornarOk(cena, primeira.id);
    await vencerReserva(chave);
    const estornada = { status: 409, codigo: 'movimentacao_estornada' };
    const detalhes = { movimentacaoId: primeira.id };
    expect(await avulsaRecusada(cena, ajuste(cena), { chave })).toEqual({ ...estornada, detalhes });
    expect(await linhasNa(organizacaoId)).toHaveLength(2);
  });
});
