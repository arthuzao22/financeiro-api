// S6.5b1 · QA da prévia da baixa: o dia da empresa, a baixa ainda sem COMMIT, o limite ao pagar depois da
// prévia, as regras de cada parcela e a repetição (RN-03, RN-13, D69, D75, D80 i).
import { afterAll, describe, expect, it } from 'vitest';
import { montarLimiteDaPrevia } from '../../../composicao/baixas.js';
import { montarTituloSobBaixa } from '../../../composicao/titulos.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { AppError } from '../../../shared/errors/index.js';
import { banco, encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { comPausa, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { PreviaDaBaixaMapper, type PreviaDaBaixaDto } from '../mappers/previa-da-baixa.mapper.js';
import { PreviaDaBaixaService } from '../services/previa-da-baixa.service.js';
import { PreviaDaBaixaValidator } from '../validators/previa-da-baixa.validator.js';
import { baixarComo, prever, preverOk, type Previa } from './apoio-da-previa.js';
import { livroGravadoNa } from './apoio-do-livro-gravado.js';
import { DIA_11, EM_DIA, novaSala, recusaDe } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  novoTitulo,
  pagar,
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

async function noFuso(fuso: string): Promise<CenaDePagamento> {
  const cena = await cenaDePagamento({}, app);
  await dono.query('update organizacoes set fuso = $2 where id = $1', [cena.empresa, fuso]);
  return cena;
}

interface NoRelogio {
  readonly agora: string;
  readonly dataEfetiva?: string;
}

/** A prévia com o relógio parado em `agora`; o fuso é o gravado na empresa. */
async function preverEm(
  { usuarioId, empresa: organizacaoId }: CenaDePagamento,
  { tituloId, parcelas }: TituloDaCena,
  { agora, ...consulta }: NoRelogio,
): Promise<PreviaDaBaixaDto> {
  const service = new PreviaDaBaixaService({
    banco,
    titulos: montarTituloSobBaixa(),
    limite: montarLimiteDaPrevia({ banco }),
    fuso: new FusoDaEmpresaRepository(),
    mapper: new PreviaDaBaixaMapper(),
    agora: () => new Date(agora),
  });
  const ator = Ator.doVinculo(
    { usuarioId, organizacaoId, papel: 'admin_empresa' },
    ModulosAtivos.semAssinatura(),
  );
  const entrada = new PreviaDaBaixaValidator().validar({ parcelaId: parcelas[0], ...consulta });
  return service.calcular({ ator, tituloId, entrada });
}

describe('RN-03: hoje é o da empresa', () => {
  it('pela rota: o hoje de Kiritimati (UTC+14) é o padrão lá e ainda é futuro em Pago Pago (UTC−11)', async () => {
    const [adiantada, atrasada] = [await noFuso('Pacific/Kiritimati'), await noFuso('Pacific/Pago_Pago')];
    const dataEfetiva = new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Kiritimati' });
    expect((await preverOk(adiantada, await novoTitulo(adiantada))).dataEfetiva).toBe(dataEfetiva);
    const titulo = await novoTitulo(atrasada);
    const futura = await prever(atrasada, { titulo, consulta: { dataEfetiva } });
    expect([futura.status, erroDe(futura).codigo]).toEqual([422, 'data_efetiva_futura']);
  });

  it('na virada do dia, o atraso já conta em São Paulo e ainda não em Manaus', async () => {
    const parcelas = [{ ...PARCELA_T, vencimento: '2027-03-10' }];
    const [saoPaulo, manaus] = [await noFuso('America/Sao_Paulo'), await noFuso('America/Manaus')];
    const [emSaoPaulo, emManaus] = [
      await novoTitulo(saoPaulo, { parcelas }),
      await novoTitulo(manaus, { parcelas }),
    ];
    const vencida = { dataEfetiva: '2027-03-11', multa: '20.00', juros: '0.33', valorPago: '1020.33' };
    const emDia = { dataEfetiva: '2027-03-10', multa: '0.00', juros: '0.00', valorPago: '1000.00' };
    // 11/03: 0h30 em São Paulo (UTC−3), 23h30 do dia 10 em Manaus (UTC−4).
    const agora = '2027-03-11T03:30:00Z';
    expect(await preverEm(saoPaulo, emSaoPaulo, { agora })).toMatchObject(vencida);
    expect(await preverEm(manaus, emManaus, { agora })).toMatchObject(emDia);
    const recusa = await preverEm(manaus, emManaus, { agora, dataEfetiva: '2027-03-11' }).catch(
      (erro: unknown) => erro,
    );
    expect(recusa).toBeInstanceOf(AppError);
    expect(recusa).toMatchObject({ codigo: 'data_efetiva_futura', detalhes: { hoje: '2027-03-10' } });
    expect(await preverEm(manaus, emManaus, { agora: '2027-03-11T04:00:00Z' })).toMatchObject(vencida);
  });
});

/** A tabela que a conexão espera para escrever. */
async function tabelaEsperadaPor(pid: number): Promise<unknown> {
  const { rows } = await dono.query<{ tabela: string }>(
    'select relation::regclass::text as tabela from pg_locks where pid = $1 and not granted',
    [pid],
  );
  return rows[0]?.tabela;
}

it('durante uma baixa ainda sem COMMIT: o estado anterior, sem esperar; depois, 409 com a prévia velha', async () => {
  const cena = await cenaDePagamento({}, app);
  const titulo = await novoTitulo(cena);
  const consulta = { dataEfetiva: DIA_11 };
  const antes = await preverOk(cena, titulo, consulta);
  // A auditoria vem depois do livro, da parcela e do título: a baixa para com tudo escrito, sem confirmar.
  await comPausa([['lock table auditoria_logs in share mode']], async ({ pid, soltar }) => {
    const baixa = pagar(cena, { titulo, corpo: { valorPago: '400.00' } });
    expect(await tabelaEsperadaPor(await quemEspera(pid))).toBe('auditoria_logs');
    expect(await preverOk(cena, titulo, consulta)).toEqual(antes);
    await soltar();
    registradaDe(await baixa);
  });
  const recusa = await baixarComo(cena, titulo, antes);
  expect([recusa.status, erroDe(recusa).codigo]).toEqual([409, 'estado_alterado']);
  const nova = await preverOk(cena, titulo, consulta);
  expect(nova).toMatchObject({ versao: antes.versao + 1, saldo: '600.00', multa: '12.00', juros: '2.00' });
  registradaDe(await baixarComo(cena, titulo, nova));
});

/** O corpo da baixa com os campos da prévia. */
function corpoDa({ versao, parcelaId, dataEfetiva, valorPago, multa, juros, desconto }: Previa): object {
  return { versao, parcelaId, dataEfetiva, valorPago, multa, juros, desconto };
}

describe('ao pagar, a prévia responde 200 e o limite de multa e juros é da baixa', () => {
  it('D69: o sugerido cabe no limite do título aprovado; o editado um centavo acima, não', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const previa = await preverOk(cena, titulo, { dataEfetiva: DIA_11 });
    const corpo = { ...corpoDa(previa), juros: '23.34', valorPago: '1043.34' };
    expect(await recusada(cena, { titulo, corpo })).toEqual(recusaDe({ limite: 4333n, informado: 4334n }));
    expect(await preverOk(cena, titulo, { dataEfetiva: DIA_11 })).toEqual(previa);
    registradaDe(await baixarComo(cena, titulo, previa));
  });

  it('D75: sem aprovação, o sugerido que leva à faixa é recusado na baixa; em dia, passa', async () => {
    const sala = await novaSala(app);
    const parcelas = [{ ...PARCELA_T, valor: '4990.00' }];
    const titulo = await novoTitulo(sala, { total: '4990.00', parcelas, aprovado: false });
    const previa = await preverOk(sala, titulo, { dataEfetiva: DIA_11 });
    expect(previa).toMatchObject({ multa: '99.80', juros: '16.63', valorPago: '5106.43' });
    expect(await recusada(sala, { titulo, corpo: corpoDa(previa) })).toEqual(
      recusaDe({ limite: 999n, informado: 11_643n, total: 510_643n }),
    );
    expect(await preverOk(sala, titulo, { dataEfetiva: DIA_11 })).toEqual(previa);
    const emDia = await preverOk(sala, titulo, { dataEfetiva: EM_DIA });
    registradaDe(await baixarComo(sala, titulo, emDia));
  });
});

it('cada parcela com a própria regra de encargos, na prévia e na auditoria', async () => {
  const cena = await cenaDePagamento({}, app);
  const parcelas = [
    PARCELA_T,
    { ...PARCELA_T, multaPct: '10', jurosMesPct: '3' },
    { valor: '1000.00', vencimento: '2026-12-14', descontoValor: '50.00', descontoAte: '2026-12-10' },
  ];
  let titulo = await novoTitulo(cena, { total: '3000.00', parcelas });
  const esperados = [
    { multa: '20.00', juros: '3.00', desconto: '0.00', valorPago: '1023.00' },
    { multa: '100.00', juros: '9.00', desconto: '0.00', valorPago: '1109.00' },
    { multa: '0.00', juros: '0.00', desconto: '50.00', valorPago: '950.00' },
  ];
  for (const [i, esperado] of esperados.entries()) {
    const consulta = { parcelaId: titulo.parcelas[i], dataEfetiva: '2026-12-10' };
    const previa = await preverOk(cena, titulo, consulta);
    expect(previa).toMatchObject({ ...consulta, ...esperado });
    titulo = depoisDe(titulo, registradaDe(await baixarComo(cena, titulo, previa)));
  }
  const encargos = esperados.map(({ valorPago: _pago, ...dela }) => [dela, dela]);
  expect(await livroGravadoNa(cena.empresa)).toMatchObject({ encargos });
});

it('a mesma prévia, repetida e ao mesmo tempo, responde igual e continua valendo para baixar', async () => {
  const cena = await cenaDePagamento({}, app);
  const titulo = await novoTitulo(cena);
  const consulta = { dataEfetiva: DIA_11, principal: '333.33' };
  const primeira = await preverOk(cena, titulo, consulta);
  const juntas = await Promise.all(Array.from({ length: 5 }, async () => preverOk(cena, titulo, consulta)));
  for (const outra of [...juntas, await preverOk(cena, titulo, consulta)]) expect(outra).toEqual(primeira);
  registradaDe(await baixarComo(cena, titulo, primeira));
});
