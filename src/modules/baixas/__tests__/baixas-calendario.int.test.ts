// S6.4b · QA: "hoje" no fuso da empresa e viradas de dia, mês e ano, no Postgres real. A rota usa o relógio real;
// as viradas usam o mesmo service montado com o relógio do teste.
import { afterAll, describe, expect, it } from 'vitest';
import { montarServicoDeArquivos } from '../../../composicao/arquivos.js';
import { montarRegistroDeBaixa } from '../../../composicao/baixas.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { ArmazenamentoIndisponivel } from '../../../infra/armazenamento/armazenamento-indisponivel.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { criarLogger } from '../../../infra/logger.js';
import { AppError } from '../../../shared/errors/index.js';
import { banco, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { RegistrarBaixaValidator } from '../validators/registrar-baixa.validator.js';
import { livroGravadoNa } from './apoio-do-livro-gravado.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  movimentacoesNa,
  novoTitulo,
  pagarOk,
  recusada,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool, e o Postgres tem 100 conexões. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const mudarFuso = async (empresa: string, fuso: string): Promise<unknown> =>
  dono.query('update organizacoes set fuso = $2 where id = $1', [empresa, fuso]);

const logger = criarLogger('silent');
const arquivos = montarServicoDeArquivos({ banco, logger }, new ArmazenamentoIndisponivel());

interface NoRelogio {
  readonly agora: string;
  readonly dataEfetiva: string;
}

/** Paga R$ 1.000,00 com o relógio parado em `agora`: `'pago'` ou o código da recusa. */
async function pagarEm(cena: CenaDePagamento, titulo: TituloDaCena, quando: NoRelogio): Promise<string> {
  const { usuarioId, empresa: organizacaoId, contaId } = cena;
  const { versao, tituloId, parcelas } = titulo;
  const corpo = { versao, contaId, parcelaId: parcelas[0], valorPago: '1000.00' };
  const pedido = {
    ator: Ator.doVinculo({ usuarioId, organizacaoId, papel: 'admin_empresa' }, ModulosAtivos.semAssinatura()),
    tituloId,
    entrada: new RegistrarBaixaValidator().validar({ ...corpo, dataEfetiva: quando.dataEfetiva }),
    chave: novaChave('baixas'),
    origem: { ip: null, userAgent: null, requestId: 'qa' },
  };
  try {
    const relogio = (): Date => new Date(quando.agora);
    await montarRegistroDeBaixa({ banco, logger }, arquivos, relogio).registrar(pedido);
    return 'pago';
  } catch (erro) {
    if (erro instanceof AppError) return erro.codigo;
    throw erro;
  }
}

describe('RN-03: hoje é o da empresa', () => {
  it('pela rota: o hoje de Kiritimati (UTC+14) ainda é futuro em Pago Pago (UTC−11)', async () => {
    const [adiantada, atrasada] = [await cenaDePagamento({}, app), await cenaDePagamento({}, app)];
    await mudarFuso(adiantada.empresa, 'Pacific/Kiritimati');
    await mudarFuso(atrasada.empresa, 'Pacific/Pago_Pago');
    const dataEfetiva = new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Kiritimati' });
    const corpo = { valorPago: '1.00', dataEfetiva };
    expect(await recusada(atrasada, { titulo: await novoTitulo(atrasada), corpo })).toMatchObject({
      status: 422,
      codigo: 'data_efetiva_futura',
    });
    const { baixa } = await pagarOk(adiantada, await novoTitulo(adiantada), corpo);
    expect(baixa.dataEfetiva).toBe(dataEfetiva);
  });

  it.each<[string, { readonly vespera: string; readonly noDia: string; readonly data: string }]>([
    ['dia', { vespera: '2027-03-11T02:59:59.999Z', noDia: '2027-03-11T03:00:00Z', data: '2027-03-11' }],
    ['mês', { vespera: '2027-05-01T02:59:59.999Z', noDia: '2027-05-01T03:00:00Z', data: '2027-05-01' }],
    ['ano', { vespera: '2028-01-01T02:59:59.999Z', noDia: '2028-01-01T03:00:00Z', data: '2028-01-01' }],
    [
      '29 de fevereiro',
      { vespera: '2028-02-29T02:59:59.999Z', noDia: '2028-02-29T03:00:00Z', data: '2028-02-29' },
    ],
  ])('virada do %s em São Paulo', async (_caso, { vespera, noDia, data: dataEfetiva }) => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena, { aprovado: false });
    expect(await pagarEm(cena, titulo, { agora: vespera, dataEfetiva })).toBe('data_efetiva_futura');
    expect(await movimentacoesNa(cena.empresa)).toBe(0);
    expect(await pagarEm(cena, titulo, { agora: noDia, dataEfetiva })).toBe('pago');
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({ livro: [{ data: dataEfetiva }] });
  });
});

describe('D50 c: dias de atraso contados no calendário', () => {
  // R$ 1.000,00 a 1% ao mês: dias × 1.000 centavos ÷ 30.
  it.each<[string, { readonly vencimento: string; readonly paga: string; readonly juros: string }]>([
    ['fevereiro bissexto (29 dias)', { vencimento: '2028-02-01', paga: '2028-03-01', juros: '9.67' }],
    ['fevereiro comum (28 dias)', { vencimento: '2027-02-01', paga: '2027-03-01', juros: '9.33' }],
    ['virada do ano (31 dias)', { vencimento: '2026-12-15', paga: '2027-01-15', juros: '10.33' }],
  ])('%s', async (_caso, { vencimento, paga: dataEfetiva, juros }) => {
    const cena = await cenaDePagamento({}, app);
    const parcelas = [{ valor: '1000.00', vencimento, multaPct: '2', jurosMesPct: '1' }];
    const titulo = await novoTitulo(cena, { parcelas });
    expect(await pagarEm(cena, titulo, { agora: '2028-06-01T12:00:00Z', dataEfetiva })).toBe('pago');
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({
      encargos: [
        [
          { multa: '20.00', juros, desconto: '0.00' },
          { multa: '0.00', juros: '0.00' },
        ],
      ],
    });
  });
});
