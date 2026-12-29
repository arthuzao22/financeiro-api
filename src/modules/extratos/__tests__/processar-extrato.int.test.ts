// S7.3b · o job extratos.processar no Postgres real: recusa, repetição, corrida, descarte no meio, storage fora do
// ar, limites do que se grava, o recorte das linhas do extrato e o volume (D100).
import { inspect } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ClassificadorDeLinhas } from '../../../domain/extratos/classificador-de-linhas.js';
import type { Lancamento } from '../../../domain/extratos/leitor-de-extrato.js';
import type { LinhaGravada } from '../../../domain/extratos/linha-gravada.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { desfazendo, naSessao, statusDe } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { ErroIndisponivel } from '../../../shared/errors/index.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { ExtratoLinhasRepository } from '../repositories/extrato-linhas.repository.js';
import {
  aceitarNoBanco,
  type Bancada,
  type Cena,
  confirmarNoBanco,
  criarOk,
  descartarNoBanco,
  encerrarBancadas,
  enviar,
  eventosDe,
  importar,
  linhasGravadas,
  novaBancada,
  novaCena,
  ofx,
  previa,
  processar,
  type Transacao,
} from './apoio-das-importacoes.js';

let bancada: Bancada;
beforeAll(() => {
  bancada = novaBancada();
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

const TARIFA = ofx([{ valor: -1_290n }]);
const nova = async (cena: Cena, texto: string): Promise<string> =>
  (await criarOk(cena, { arquivoId: await enviar(cena, texto) })).id;

describe('arquivo que não serve', () => {
  it('fica em falhou com o código e onde está o erro, sem o conteúdo', async () => {
    const cena = await novaCena(bancada);
    const ruim = ofx([{ valor: 100n }, { valor: 200n, data: 'SEGREDO', memo: 'SEGREDO' }]);
    const { dados } = await previa(cena, await importar(cena, ruim));
    expect(dados).toMatchObject({
      status: 'falhou',
      falha: {
        codigo: 'linhas_com_erro',
        erros: [{ posicao: 2, codigo: 'data_invalida', campo: 'data' }],
      },
      contaDoArquivo: null,
      contadores: { novas: 0, jaImportadas: 0, possiveisDuplicadas: 0, ignoradas: 0 },
      linhas: [],
      acoesPermitidas: [],
    });
    expect(JSON.stringify(dados)).not.toContain('SEGREDO');
    // A conta fica livre para tentar de novo.
    await nova(cena, TARIFA);
  });

  it.each([
    ['não é OFX', 'data;valor\n01/12/2026;1,00\n', 'formato_nao_reconhecido'],
    ['é binário', 'a\0b', 'codificacao_nao_suportada'],
  ])('%s → falhou', async (_nome, texto, codigo) => {
    const cena = await novaCena(bancada);
    const { dados } = await previa(cena, await importar(cena, texto));
    expect(dados.falha).toEqual({ codigo, erros: [] });
  });

  it('422 do arquivo (sumiu do storage) é definitivo: falhou, sem refazer', async () => {
    const cena = await novaCena(bancada);
    const arquivoId = await enviar(cena, TARIFA);
    const { id } = await criarOk(cena, { arquivoId });
    const { rows } = await dono.query<{ chave: string }>(
      'select chave_storage as chave from arquivos where id = $1',
      [arquivoId],
    );
    await cena.armazenamento.remover(rows[0]?.chave ?? '');
    await processar(cena, id);
    expect((await previa(cena, id)).dados.falha).toEqual({ codigo: 'arquivo_nao_enviado', erros: [] });
  });
});

describe('repetição e corridas', () => {
  it('o job repetido, em sequência ou ao mesmo tempo, grava uma vez só', async () => {
    const cena = await novaCena(bancada);
    const id = await nova(cena, TARIFA);
    await Promise.all([processar(cena, id), processar(cena, id)]);
    await processar(cena, id);
    expect(await linhasGravadas(id)).toBe(1);
    expect(await eventosDe(id)).toHaveLength(2);
    expect((await previa(cena, id)).dados).toMatchObject({ status: 'pronta', versao: 2 });
  });

  it('503 do storage sobe, para o pg-boss refazer, e a importação continua processando', async () => {
    const cena = await novaCena(novaBancada());
    const id = await nova(cena, TARIFA);
    cena.armazenamento.simularQueda();
    await expect(processar(cena, id)).rejects.toBeInstanceOf(ErroIndisponivel);
    expect(await statusDe(id)).toBe('processando');
  });

  it('descartada enquanto o arquivo baixa: não volta e não ganha linhas', async () => {
    const cena = await novaCena(novaBancada());
    const id = await nova(cena, TARIFA);
    const ler = cena.armazenamento.ler.bind(cena.armazenamento);
    vi.spyOn(cena.armazenamento, 'ler').mockImplementation(async (chave, maximo) => {
      await descartarNoBanco(id);
      return ler(chave, maximo);
    });
    await processar(cena, id);
    expect(await statusDe(id)).toBe('descartada');
    expect(await linhasGravadas(id)).toBe(0);
  });

  it('a conta mudou enquanto o arquivo baixava: vale a de agora', async () => {
    const cena = await novaCena(novaBancada());
    const id = await nova(cena, TARIFA);
    const ler = cena.armazenamento.ler.bind(cena.armazenamento);
    vi.spyOn(cena.armazenamento, 'ler').mockImplementation(async (chave, maximo) => {
      await dono.query(
        `update contas_financeiras set data_saldo_inicial = '2026-12-20', conta = '8888-1' where id = $1`,
        [cena.contaId],
      );
      return ler(chave, maximo);
    });
    await processar(cena, id);
    expect((await previa(cena, id)).dados).toMatchObject({
      contaDoArquivo: { situacao: 'diverge' },
      linhas: [{ situacao: 'ignorada', motivo: 'antes_do_corte' }],
    });
  });

  it('importação inexistente ou de outra empresa: nada acontece', async () => {
    const [cena, outra] = [await novaCena(bancada), await novaCena(bancada)];
    const id = await nova(outra, TARIFA);
    await processar(cena, id);
    expect(await statusDe(id)).toBe('processando');
  });
});

describe('limites do que se grava', () => {
  it('descrição longa é cortada só depois da impressão digital; contas demais são cortadas em 8 KB', async () => {
    const cena = await novaCena(bancada);
    const comeco = '\u{1F600}'.repeat(600);
    const linhas = [
      { valor: 100n, memo: `${comeco}A` },
      { valor: 100n, memo: `${comeco}B` },
    ];
    const outras = Array.from({ length: 300 }, (_, i) =>
      ofx([], { conta: `${'9'.repeat(55)}${String(i)}` })
        .split('<OFX>\n')[1]
        ?.replace('</OFX>\n', ''),
    ).join('');
    const texto = ofx(linhas).replace('</OFX>', `${outras}</OFX>`);
    const id = await importar(cena, texto);
    const { dados } = await previa(cena, id);
    expect(dados.falha).toBeNull();
    const [uma, igual] = dados.linhas;
    expect(uma?.descricao).toBe('\u{1F600}'.repeat(500));
    // Cortadas, as duas são iguais; a impressão digital sabe que não são.
    expect([uma?.situacao, igual?.situacao]).toEqual(['nova', 'nova']);
    const quantas = dados.contaDoArquivo?.outras.length ?? 0;
    expect(quantas).toBeGreaterThan(20);
    expect(quantas).toBeLessThan(300);
    expect(dados.avisos).toEqual(['outras_contas_cortadas']);
  });

  it('o erro do banco não leva a descrição para o log do job', async () => {
    const cena = await novaCena(novaBancada());
    const id = await nova(cena, ofx([{ valor: 100n, memo: 'SEGREDO DO EXTRATO' }]));
    await dono.query(
      `alter table importacao_linhas add constraint teste_ck check (organizacao_id <> '${cena.organizacaoId}')`,
    );
    try {
      const erro: unknown = await processar(cena, id).catch((recebido: unknown) => recebido);
      expect(erro).toBeInstanceOf(Error);
      // Com as causas aninhadas: o JSON de um `Error` não as mostra.
      const tudo = inspect(erro, { depth: null, maxStringLength: null });
      expect(tudo).toContain('teste_ck');
      expect(tudo).not.toContain('SEGREDO');
    } finally {
      await dono.query('alter table importacao_linhas drop constraint teste_ck');
    }
    expect(await statusDe(id)).toBe('processando');
  });
});

const CONTA_GRANDE = 200_000;
const VOLUME = 10_000;

/** Linhas confirmadas gravadas pelo dono, sem passar pelos gatilhos: só o volume importa aqui. */
async function encherConta(cena: Cena, quantas: number): Promise<void> {
  const semente = await importar(cena, ofx([{ valor: 1n, memo: 'SEMENTE' }]));
  await confirmarNoBanco(cena, semente);
  const x = await dono.connect();
  try {
    await x.query('begin');
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(
      `insert into extrato_linhas (id, organizacao_id, conta_id, importacao_id, posicao, data, valor, descricao,
                                   fitid, impressao_digital, ocorrencia)
       select gen_random_uuid(), $1, $2, $3::uuid, g + 1, date '2026-01-01' + g % 340, -(g % 700 + 1) / 100.0, 'PIX ' || g,
              case when g % 2 = 0 then 'G' || g end, encode(sha256(convert_to($3::uuid::text || g, 'UTF8')), 'hex'), 1
         from generate_series(1, $4::int) g`,
      [cena.organizacaoId, cena.contaId, semente, quantas],
    );
    await x.query('commit');
  } catch (erro) {
    await x.query('rollback');
    throw erro;
  } finally {
    x.release();
  }
}

const DIA_BASE = DataDeNegocio.deTexto('2026-01-01');
const noArquivo = (i: number): Transacao => ({
  valor: -BigInt((i % 900) + 1),
  data: DIA_BASE.somarDias(i % 330)
    .paraTexto()
    .replaceAll('-', ''),
  ...(i % 3 === 0 && { fitid: `G${String(i)}` }),
  memo: `COMPRA ${String(i % 4_000)}`,
});

interface TransacaoLida extends Omit<Transacao, 'fitid'> {
  readonly fitid?: string | null;
}

interface LinhaNoBanco {
  readonly data: string;
  readonly centavos: string;
  readonly fitid: string | null;
  readonly hash: string;
  readonly ocorrencia: number;
}

const IGUAIS: Transacao = { valor: -123_456n, data: '20261201', memo: 'TARIFA DUPLA' };
const SO_NA_ANULADA = 60;

/**
 * Pela importação de verdade, com as impressões digitais que o arquivo terá: 60 linhas e a 1ª de duas iguais,
 * depois anuladas; a 2ª igual, que vale com a ocorrência 2; e tudo isso valendo na outra conta.
 */
async function gravarIguaisAoArquivo(cena: Cena): Promise<void> {
  const linhas = [...Array.from({ length: SO_NA_ANULADA }, (_, i) => noArquivo(i)), IGUAIS];
  const anulada = await importar(cena, ofx(linhas));
  await aceitarNoBanco(cena, anulada);
  await aceitarNoBanco(cena, await importar(cena, ofx([IGUAIS, IGUAIS, noArquivo(SO_NA_ANULADA + 1)])));
  await naSessao(cena, desfazendo(cena, anulada));
  const outra = { ...cena, contaId: cena.outraContaId };
  await aceitarNoBanco(outra, await importar(outra, ofx([...linhas, IGUAIS], { conta: '777-0' })));
}

function lancamentoDe({ valor, data = '', fitid = null, memo = '' }: TransacaoLida, i: number): Lancamento {
  const texto = data.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  return {
    linha: i + 1,
    posicao: i + 1,
    data: DataDeNegocio.deTexto(texto),
    valor: Dinheiro.deCentavos(valor),
    descricao: memo,
    documento: null,
    fitid,
    avisos: [],
  };
}

/** Todas as que valem na conta, lidas à parte do repositório. */
async function contaInteira(contaId: string): Promise<LinhaGravada[]> {
  const { rows } = await dono.query<LinhaNoBanco>(
    `select data::text, (valor * 100)::bigint::text as centavos, fitid, impressao_digital as hash, ocorrencia
       from extrato_linhas where conta_id = $1 and anulada_em is null
      order by data, created_at, posicao, id`,
    [contaId],
  );
  return rows.map(({ data, centavos, fitid, hash, ocorrencia }) => ({
    data: DataDeNegocio.deTexto(data),
    valor: Dinheiro.deCentavos(BigInt(centavos)),
    fitid,
    impressaoDigital: hash,
    ocorrencia,
  }));
}

describe('conta e arquivo grandes', () => {
  it('RN-07c: o recorte das gravadas classifica igual à conta inteira', async () => {
    const cena = await novaCena(bancada);
    await gravarIguaisAoArquivo(cena);
    await encherConta(cena, 5_000);
    const doArquivo = [...Array.from({ length: 2_000 }, (_, i) => noArquivo(i)), IGUAIS, IGUAIS];
    const lancamentos = doArquivo.map(lancamentoDe);
    const conta = { organizacaoId: cena.organizacaoId, contaId: cena.contaId };
    const recorte = await bancada.container.banco.comTenant(cena, async (tx) =>
      new ExtratoLinhasRepository().gravadasDoArquivo(tx, conta, lancamentos),
    );
    const inteira = await contaInteira(cena.contaId);
    expect(recorte.length).toBeLessThan(inteira.length);
    const comum = { contaId: cena.contaId, lancamentos };
    const daInteira = ClassificadorDeLinhas.classificar({ ...comum, gravadas: inteira });
    expect(new Set(daInteira.map(({ situacao }) => situacao)).size).toBe(3);
    expect(daInteira.slice(-2)).toMatchObject([
      { situacao: 'ja_importada', ocorrencia: 2 },
      { situacao: 'possivel_duplicada', ocorrencia: 3 },
    ]);
    expect(ClassificadorDeLinhas.classificar({ ...comum, gravadas: recorte })).toEqual(daInteira);
  }, 60_000);

  it('D100: 10.000 linhas numa conta com 200.000 já importadas, dentro do prazo', async () => {
    const cena = await novaCena(bancada);
    await encherConta(cena, CONTA_GRANDE);
    const texto = ofx(Array.from({ length: VOLUME }, (_, i) => noArquivo(i)));
    const id = await nova(cena, texto);
    const inicio = performance.now();
    await processar(cena, id);
    const job = performance.now() - inicio;
    const { dados } = await previa(cena, id, { limite: 200 });
    const pagina = performance.now() - inicio - job;
    const { novas, jaImportadas, possiveisDuplicadas, ignoradas } = dados.contadores;
    expect(novas + jaImportadas + possiveisDuplicadas + ignoradas).toBe(VOLUME);
    expect(await linhasGravadas(id)).toBe(VOLUME);
    expect(dados.linhas).toHaveLength(200);
    // Medido: 2,2 s e 40 ms. Folgado: pega custo que explode com o volume, não máquina lenta.
    expect(job).toBeLessThan(30_000);
    expect(pagina).toBeLessThan(5_000);
  }, 120_000);
});
