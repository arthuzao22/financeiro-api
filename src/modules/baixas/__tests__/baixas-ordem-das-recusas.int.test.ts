// S6.6b (QA) · POST /titulos/:id/baixas com dois erros ao mesmo tempo: qual deles sai. A ordem é a de antes do
// núcleo único: este arquivo passa igual no código do commit bbd22f8, e só usa o que já existia nele.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { comPausa, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { FANTASMA } from './apoio-do-comprovante.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  gravadoNa,
  novaConta,
  novoTitulo,
  pagar,
  PARCELA_T,
  recusada,
  registradaDe,
  type TituloDaCena,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();
let cena: CenaDePagamento;
let contaInativa: string;

beforeAll(async () => {
  cena = await cenaDePagamento({}, app);
  contaInativa = await inserirConta({ organizacaoId: cena.empresa, ativo: false });
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const amanha = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA', {
  timeZone: 'America/Sao_Paulo',
});

/** Cada erro como o pedaço do corpo que o provoca. */
const erros = {
  acimaDoSaldo: { valorPago: '1000.01' },
  semPrincipal: { valorPago: '23.33', multa: '23.33' },
  descontoAlto: { valorPago: '1.00', desconto: '1500.00', juros: '1.00' },
  acimaDoLimite: { valorPago: '1100.00', multa: '100.00' },
  futura: { dataEfetiva: amanha },
  antesDoCorte: { dataEfetiva: '2025-12-31' },
  arquivoRuim: { comprovanteArquivoId: FANTASMA },
  parcelaAlheia: { parcelaId: novoUuidV7() },
  versaoVelha: { versao: 9 },
} as const;

type Preparo = 'aberto' | 'aguardando' | 'primeira_paga';

/** Título aprovado de R$ 1.000,00, aguardando aprovação, ou de duas parcelas com a primeira liquidada. */
async function preparar(preparo: Preparo): Promise<TituloDaCena> {
  if (preparo === 'aberto') return novoTitulo(cena);
  if (preparo === 'aguardando') {
    const titulo = await novoTitulo(cena, { aprovado: false });
    await levarTituloA(titulo.tituloId, 'aguardando_aprovacao');
    return { ...titulo, versao: 2 };
  }
  const titulo = await novoTitulo(cena, { total: '2000.00', parcelas: [PARCELA_T, PARCELA_T] });
  registradaDe(await pagar(cena, { titulo, corpo: { valorPago: '1000.00' } }));
  return { ...titulo, versao: titulo.versao + 1 };
}

type Caso = readonly [nome: string, preparo: Preparo, corpo: () => object, codigo: string];
const inativa = (): object => ({ contaId: contaInativa });

const CASOS: readonly Caso[] = [
  ['versão × saldo', 'aberto', () => ({ ...erros.versaoVelha, ...erros.acimaDoSaldo }), 'estado_alterado'],
  ['versão × conta', 'aberto', () => ({ ...erros.versaoVelha, ...inativa() }), 'estado_alterado'],
  ['versão × data', 'aberto', () => ({ ...erros.versaoVelha, ...erros.futura }), 'estado_alterado'],
  ['versão × limite', 'aberto', () => ({ ...erros.acimaDoLimite, ...erros.versaoVelha }), 'estado_alterado'],
  ['versão × aprovação', 'aguardando', () => erros.versaoVelha, 'estado_alterado'],
  ['aprovação × parcela', 'aguardando', () => erros.parcelaAlheia, 'aprovacao_pendente'],
  ['aprovação × data', 'aguardando', () => erros.futura, 'aprovacao_pendente'],
  ['aprovação × conta', 'aguardando', inativa, 'aprovacao_pendente'],
  ['liquidada × data', 'primeira_paga', () => erros.futura, 'parcela_liquidada'],
  ['liquidada × conta', 'primeira_paga', inativa, 'parcela_liquidada'],
  ['parcela × data', 'aberto', () => ({ ...erros.parcelaAlheia, ...erros.futura }), 'nao_encontrado'],
  ['parcela × saldo', 'aberto', () => ({ ...erros.parcelaAlheia, ...erros.acimaDoSaldo }), 'nao_encontrado'],
  ['data × saldo', 'aberto', () => ({ ...erros.futura, ...erros.acimaDoSaldo }), 'data_efetiva_futura'],
  ['data × principal', 'aberto', () => ({ ...erros.futura, ...erros.semPrincipal }), 'data_efetiva_futura'],
  ['data × conta', 'aberto', () => ({ ...erros.futura, ...inativa() }), 'data_efetiva_futura'],
  ['saldo × conta', 'aberto', () => ({ ...erros.acimaDoSaldo, ...inativa() }), 'baixa_acima_do_saldo'],
  [
    'saldo × corte',
    'aberto',
    () => ({ ...erros.acimaDoSaldo, ...erros.antesDoCorte }),
    'baixa_acima_do_saldo',
  ],
  ['principal × conta', 'aberto', () => ({ ...erros.semPrincipal, ...inativa() }), 'baixa_sem_principal'],
  ['desconto × saldo', 'aberto', () => erros.descontoAlto, 'desconto_acima_do_principal'],
  ['conta × corte', 'aberto', () => ({ ...inativa(), ...erros.antesDoCorte }), 'conta_inativa'],
  ['conta × arquivo', 'aberto', () => ({ ...inativa(), ...erros.arquivoRuim }), 'conta_inativa'],
  ['conta × limite', 'aberto', () => ({ ...inativa(), ...erros.acimaDoLimite }), 'conta_inativa'],
  [
    'corte × arquivo',
    'aberto',
    () => ({ ...erros.antesDoCorte, ...erros.arquivoRuim }),
    'movimentacao_antes_do_corte',
  ],
  [
    'corte × limite',
    'aberto',
    () => ({ ...erros.acimaDoLimite, ...erros.antesDoCorte }),
    'movimentacao_antes_do_corte',
  ],
  [
    'arquivo × limite',
    'aberto',
    () => ({ ...erros.arquivoRuim, ...erros.acimaDoLimite }),
    'arquivo_inexistente',
  ],
];

describe('dois erros no mesmo pedido: sai o primeiro, sozinho e sem gravar', () => {
  it.each(CASOS)('%s (título %s)', async (...[, preparo, corpo, codigo]) => {
    const titulo = await preparar(preparo);
    const recusa = await recusada(cena, { titulo, corpo: { valorPago: '1000.00', ...corpo() } });
    expect(recusa.codigo).toBe(codigo);
    expect(recusa.detalhes).not.toHaveProperty('recusados');
  });
});

describe('o que só aparece com o banco no meio', () => {
  it('título de outra empresa vence tudo; limite × saldo da conta: o limite', async () => {
    const [aqui, outra] = [await cenaDePagamento({}, app), await cenaDePagamento({}, app)];
    const deFora = {
      titulo: await novoTitulo(outra),
      corpo: { ...erros.versaoVelha, ...erros.acimaDoSaldo },
    };
    expect(await recusada(aqui, deFora)).toMatchObject({ status: 404, detalhes: { recurso: 'Título' } });
    const contaId = await novaConta(aqui.empresa, '-9999999999999.99');
    const semCaber = { titulo: await novoTitulo(aqui), corpo: { ...erros.acimaDoLimite, contaId } };
    expect(await recusada(aqui, semCaber)).toMatchObject({ codigo: 'baixa_acima_do_aprovado' });
  });

  it.each<[string, object, string]>([
    ['× limite: 403', erros.acimaDoLimite, 'sem_permissao'],
    ['× arquivo: o arquivo', { valorPago: '1000.00', ...erros.arquivoRuim }, 'arquivo_inexistente'],
    ['× saldo: o saldo', erros.acimaDoSaldo, 'baixa_acima_do_saldo'],
  ])('permissão perdida enquanto espera %s', async (_nome, corpo, codigo) => {
    const daVez = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(daVez);
    const antes = await gravadoNa(daVez);
    const naFila: [string, unknown[]] = ['select 1 from titulos where id = $1 for update', [titulo.tituloId]];
    const resposta = await comPausa([naFila], async ({ pid, soltar }) => {
      const pedido = pagar(daVez, { titulo, corpo });
      await quemEspera(pid);
      await dono.query(
        `update organizacao_usuarios set permissoes_negadas = '{baixas.registrar}' where usuario_id = $1`,
        [daVez.usuarioId],
      );
      await soltar();
      return pedido;
    });
    expect(erroDe(resposta).codigo).toBe(codigo);
    expect(await gravadoNa(daVez)).toEqual(antes);
  });

  it('a chave já usada vence a versão velha; com outro conteúdo, o conflito vence as recusas', async () => {
    const daVez = await cenaDePagamento({}, app);
    const [titulo, chave] = [await novoTitulo(daVez), novaChave('baixas')];
    const integral = { valorPago: '1000.00' };
    const { baixa } = registradaDe(await pagar(daVez, { titulo, corpo: integral }, { chave }));
    await vencerReserva(chave);
    const velha = { titulo, corpo: { ...integral, ...erros.versaoVelha } };
    expect(registradaDe(await pagar(daVez, velha, { chave })).baixa.id).toBe(baixa.id);
    await vencerReserva(chave);
    const outro = { titulo, corpo: { ...erros.acimaDoSaldo, ...erros.versaoVelha } };
    expect(await recusada(daVez, outro, { chave })).toMatchObject({ codigo: 'idempotencia_conflito' });
  });
});
