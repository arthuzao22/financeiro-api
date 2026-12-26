// S6.6c · POST /baixas: quem pode, o 400 da entrada e as recusas, juntas ou diretas (D82 a a e). Toda recusa
// prova que nada mudou na empresa.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { encerrarPools, inserirPessoa } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  baixarVarias,
  corpoDaMultipla,
  loteRecusado,
  multiplaDe,
  multiplaRecusada,
} from './apoio-da-baixa-multipla.js';
import { FANTASMA, semGravar } from './apoio-do-comprovante.js';
import { pagando, parcelaDe } from './apoio-do-lote.js';
import { novoMembro } from './apoio-do-pedido-de-excesso.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  gravadoNa,
  novaConta,
  novoTitulo,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const cena = async (): Promise<CenaDePagamento> => cenaDePagamento({}, app);
const INTEGRAL = [100_000n] as const;

describe('quem baixa', () => {
  it('sem baixas.registrar ou sem titulos.ver → 403; com as duas, baixa', async () => {
    const sala = await cena();
    const corpo = corpoDaMultipla(sala, [pagando(await novoTitulo(sala), 0, INTEGRAL)]);
    for (const falta of ['baixas.registrar', 'titulos.ver'] as const) {
      const { sessao } = await novoMembro(sala, { papel: 'financeiro', negadas: [falta] });
      expect(await multiplaRecusada(sala, corpo, { sessao })).toMatchObject({
        status: 403,
        codigo: 'sem_permissao',
      });
    }
    const { sessao } = await novoMembro(sala, { papel: 'financeiro' });
    multiplaDe(await baixarVarias(sala, corpo, { sessao }));
  });

  it.each([
    ['Cookie', 401, 'nao_autenticado'],
    ['X-CSRF-Token', 403, 'csrf_invalido'],
    ['Idempotency-Key', 400, 'idempotency_key_obrigatoria'],
  ])('sem %s → %i %s', async (falta, status, codigo) => {
    const sala = await cena();
    const corpo = corpoDaMultipla(sala, [pagando(await novoTitulo(sala), 0, INTEGRAL)]);
    const cabecalhos = {
      Cookie: `sid=${sala.sessao.sid}`,
      'X-CSRF-Token': sala.sessao.csrf,
      'Idempotency-Key': novaChave('multipla'),
    };
    const enviados = Object.fromEntries(Object.entries(cabecalhos).filter(([nome]) => nome !== falta));
    const recusa = await semGravar(sala, async () =>
      request(app).post('/api/v1/baixas').set(enviados).send(corpo),
    );
    expect(recusa).toMatchObject({ status, codigo });
  });
});

describe('400 validacao, apontando o campo', () => {
  it('7, 8 e 19: total, valor zero, repetidos, 51 parcelas, título vazio e campo a mais', async () => {
    const sala = await cena();
    const [t1, t2] = [await novoTitulo(sala), await novoTitulo(sala)];
    const comum = { versao: 2, parcelas: [{ parcelaId: parcelaDe(t1, 0), valorPago: '1000.00' }] };
    const dobro = { valorTotal: '2000.00' };
    const demais = Array.from({ length: 51 }, () => pagando(t1, 0, INTEGRAL));
    const casos: readonly [string, object][] = [
      ['valorTotal', corpoDaMultipla(sala, [pagando(t1, 0, INTEGRAL)], { valorTotal: '1000.01' })],
      [
        'titulos.0.parcelas.0.valorPago',
        corpoDaMultipla(sala, [pagando(t1, 0, [5_000n, { desconto: 5_000n }])]),
      ],
      [
        'titulos.0.parcelas.1.parcelaId',
        corpoDaMultipla(sala, [pagando(t1, 0, INTEGRAL), pagando(t1, 0, INTEGRAL)]),
      ],
      [
        'titulos.1.parcelas.0.parcelaId',
        corpoDaMultipla(sala, [
          pagando(t1, 0, INTEGRAL),
          { ...pagando(t1, 0, INTEGRAL), titulo: t2.tituloId },
        ]),
      ],
      ['titulos.0.parcelas', corpoDaMultipla(sala, demais)],
      [
        'titulos.0.parcelas',
        corpoDaMultipla(sala, [], { titulos: [{ ...comum, tituloId: t1.tituloId, parcelas: [] }] }),
      ],
      [
        'titulos.1.tituloId',
        corpoDaMultipla(sala, [], {
          ...dobro,
          titulos: [
            { ...comum, tituloId: t1.tituloId },
            { ...comum, tituloId: t1.tituloId, parcelas: [{ parcelaId: FANTASMA, valorPago: '1000.00' }] },
          ],
        }),
      ],
      [
        'titulos.0.parcelas.0.valorPago',
        corpoDaMultipla(sala, [], {
          titulos: [
            { ...comum, tituloId: t1.tituloId, parcelas: [{ parcelaId: FANTASMA, valorPago: 1000 }] },
          ],
        }),
      ],
      ['', corpoDaMultipla(sala, [pagando(t1, 0, INTEGRAL)], { principal: '1000.00' })],
    ];
    for (const [caminho, corpo] of casos) {
      const recusa = await multiplaRecusada(sala, corpo);
      expect(recusa).toMatchObject({ status: 400, codigo: 'validacao' });
      const { campos } = z
        .object({ campos: z.array(z.object({ caminho: z.string() })) })
        .parse(recusa.detalhes);
      expect(campos.map((campo) => campo.caminho)).toContain(caminho);
    }
  });
});

describe('422 lote_recusado: todas as recusas da etapa, na ordem do corpo', () => {
  it('18, 23 e outra empresa: títulos e parcelas juntos, e o título bom não é pago', async () => {
    const [sala, alheia] = [await cena(), await cena()];
    const novo = async (): Promise<TituloDaCena> => novoTitulo(sala);
    const [bom, velho, acima, trocado] = [await novo(), await novo(), await novo(), await novo()];
    const aguarda = await novoTitulo(sala, { aprovado: false });
    await levarTituloA(aguarda.tituloId, 'aguardando_aprovacao');
    const deFora = await novoTitulo(alheia);
    const antes = await gravadoNa(alheia);
    const corpo = corpoDaMultipla(sala, [
      pagando(acima, 0, [100_001n]),
      pagando({ ...velho, versao: 1 }, 0, INTEGRAL),
      pagando(bom, 0, INTEGRAL),
      pagando(deFora, 0, INTEGRAL),
      { ...pagando(trocado, 0, INTEGRAL), parcela: FANTASMA },
      pagando({ ...aguarda, versao: 2 }, 0, INTEGRAL),
    ]);
    expect(await multiplaRecusada(sala, corpo)).toEqual(
      loteRecusado(
        {
          tituloId: acima.tituloId,
          parcelaId: parcelaDe(acima, 0),
          codigo: 'baixa_acima_do_saldo',
          saldo: '1000.00',
        },
        { tituloId: velho.tituloId, codigo: 'estado_alterado', versao: 2 },
        { tituloId: deFora.tituloId, codigo: 'nao_encontrado', recurso: 'Título' },
        { tituloId: trocado.tituloId, parcelaId: FANTASMA, codigo: 'nao_encontrado', recurso: 'Parcela' },
        { tituloId: aguarda.tituloId, codigo: 'aprovacao_pendente', status: 'aguardando_aprovacao' },
      ),
    );
    expect(await gravadoNa(alheia)).toEqual(antes);
  });

  it('a parcela de outra empresa num título próprio → nao_encontrado no item', async () => {
    const [sala, alheia] = [await cena(), await cena()];
    const [meu, deFora] = [await novoTitulo(sala), await novoTitulo(alheia)];
    const parcelaId = parcelaDe(deFora, 0);
    const corpo = corpoDaMultipla(sala, [{ ...pagando(meu, 0, INTEGRAL), parcela: parcelaId }]);
    expect(await multiplaRecusada(sala, corpo)).toEqual(
      loteRecusado({ tituloId: meu.tituloId, parcelaId, codigo: 'nao_encontrado', recurso: 'Parcela' }),
    );
  });

  it('duas etapas: o limite só aparece depois de corrigida a primeira', async () => {
    const sala = await cena();
    const [t1, t2] = [await novoTitulo(sala), await novoTitulo(sala)];
    const comMulta = pagando(t1, 0, [100_000n, { multa: 90_000n }]);
    const etapa1 = corpoDaMultipla(sala, [comMulta, pagando(t2, 0, [100_001n])]);
    expect((await multiplaRecusada(sala, etapa1)).detalhes).toMatchObject({
      recusados: [{ tituloId: t2.tituloId, codigo: 'baixa_acima_do_saldo' }],
    });
    const etapa2 = corpoDaMultipla(sala, [comMulta, pagando(t2, 0, INTEGRAL)]);
    expect(await multiplaRecusada(sala, etapa2)).toMatchObject({
      codigo: 'lote_recusado',
      detalhes: {
        recusados: [
          {
            tituloId: t1.tituloId,
            parcelaId: parcelaDe(t1, 0),
            codigo: 'baixa_acima_do_aprovado',
            informado: '900.00',
          },
        ],
      },
    });
  });
});

describe('recusas do pedido inteiro, diretas', () => {
  it('19: pessoas ou tipos diferentes', async () => {
    const sala = await cena();
    const pessoaId = await inserirPessoa({ organizacaoId: sala.empresa, ehFornecedor: true });
    const t1 = await novoTitulo(sala);
    const casos: readonly [TituloDaCena, string][] = [
      [await novoTitulo({ ...sala, pessoaId }), 'baixa_multipla_pessoas_diferentes'],
      [await novoTitulo(sala, { tipo: 'receber', aprovado: false }), 'baixa_multipla_tipos_diferentes'],
    ];
    for (const [outro, codigo] of casos) {
      const corpo = corpoDaMultipla(sala, [pagando(t1, 0, INTEGRAL), pagando(outro, 0, INTEGRAL)]);
      expect(await multiplaRecusada(sala, corpo)).toMatchObject({ status: 422, codigo });
    }
  });

  it('data futura antes dos itens; a conta depois deles, com o detalhe da baixa simples', async () => {
    const sala = await cena();
    const titulo = await novoTitulo(sala);
    const contaId = await novaConta(sala.empresa, '0.00', false);
    const bom = [pagando(titulo, 0, INTEGRAL)];
    const velho = [pagando({ ...titulo, versao: 1 }, 0, INTEGRAL)];
    const futura = corpoDaMultipla(sala, velho, { dataEfetiva: '2099-01-01' });
    expect(await multiplaRecusada(sala, futura)).toMatchObject({ codigo: 'data_efetiva_futura' });
    const comErro = corpoDaMultipla(sala, velho, { contaId });
    expect(await multiplaRecusada(sala, comErro)).toMatchObject({ codigo: 'lote_recusado' });
    expect(await multiplaRecusada(sala, corpoDaMultipla(sala, bom, { contaId }))).toEqual({
      status: 422,
      codigo: 'conta_inativa',
      detalhes: { contaId },
    });
  });
});
