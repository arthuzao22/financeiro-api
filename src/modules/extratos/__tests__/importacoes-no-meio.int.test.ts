// S7.3b (QA) · o que muda enquanto o arquivo baixa (outro job, conta, prazo), a importação vencida e as páginas da
// prévia, sem repetir nem perder linha.
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { abrirVencida, mudarConta, statusDe } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { SITUACOES_NA_PREVIA } from '../repositories/linha-da-previa.js';
import {
  type Cena,
  confirmarNoBanco,
  criarOk,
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

afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

const TARIFA = ofx([{ valor: -1_290n }]);

/** Roda `antes` na primeira leitura do storage, com o job já fora da primeira transação. */
function durante(cena: Cena, antes: () => Promise<unknown>): void {
  const ler = cena.armazenamento.ler.bind(cena.armazenamento);
  vi.spyOn(cena.armazenamento, 'ler').mockImplementationOnce(async (chave, maximo) => {
    await antes();
    return ler(chave, maximo);
  });
}

/** Nenhum dos dois jobs recebe o arquivo antes de o outro também pedir; devolve quantos pediram. */
function esperarDois(cena: Cena): () => number {
  let lidos = 0;
  const ler = cena.armazenamento.ler.bind(cena.armazenamento);
  const chegaramOsDois = (): void => {
    expect(lidos).toBe(2);
  };
  vi.spyOn(cena.armazenamento, 'ler').mockImplementation(async (chave, maximo) => {
    lidos += 1;
    await vi.waitFor(chegaramOsDois, 10_000);
    return ler(chave, maximo);
  });
  return () => lidos;
}

/** Só o dono, sem gatilhos, muda o prazo. */
async function vencer(id: string): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(
      `update importacoes_extrato set created_at = now() - interval '8 days',
              expira_em = now() - interval '1 day' where id = $1`,
      [id],
    );
  });
}

describe('no meio do job', () => {
  it('dois jobs que leram o arquivo antes de qualquer um gravar: um grava, o outro sai sem erro', async () => {
    const cena = await novaCena(novaBancada());
    const { id } = await criarOk(cena, { arquivoId: await enviar(cena, TARIFA) });
    const lidos = esperarDois(cena);
    await Promise.all([processar(cena, id), processar(cena, id)]);
    expect(lidos()).toBe(2);
    expect(await linhasGravadas(id)).toBe(1);
    expect(await eventosDe(id)).toHaveLength(2);
    expect((await previa(cena, id)).dados).toMatchObject({ status: 'pronta', versao: 2 });
  });

  it('conta inativada: a leitura termina e a prévia aparece', async () => {
    const cena = await novaCena(novaBancada());
    durante(cena, async () => mudarConta(cena.contaId, { ativo: false }, dono));
    const { dados } = await previa(cena, await importar(cena, TARIFA));
    expect(dados).toMatchObject({ status: 'pronta', contadores: { novas: 1 } });
  });

  it('corte adiado e saldo inicial trocado: a prévia e a conferência usam os de agora', async () => {
    const cena = await novaCena(novaBancada());
    const linhas = [
      { valor: 1_000n, data: '20261209' },
      { valor: 2_000n, data: '20261210' },
    ];
    const resto = '<LEDGERBAL>\n<BALAMT>220.00\n<DTASOF>20261210\n</LEDGERBAL>\n';
    const mudanca = { data_saldo_inicial: '2026-12-10', saldo_inicial: '200.00' };
    durante(cena, async () => mudarConta(cena.contaId, mudanca, dono));
    const { dados } = await previa(cena, await importar(cena, ofx(linhas, { resto })));
    expect(dados.linhas.map(({ situacao, motivo }) => [situacao, motivo])).toEqual([
      ['ignorada', 'antes_do_corte'],
      ['nova', null],
    ]);
    expect(dados.saldoInformado).toMatchObject({ calculado: '220.00', diferenca: '0.00' });
  });

  it('venceu e outra foi pedida enquanto baixava: a velha fica expirada e vazia; a nova segue', async () => {
    const cena = await novaCena(novaBancada());
    const arquivoId = await enviar(cena, TARIFA);
    const { id: velha } = await criarOk(cena, { arquivoId });
    let nova = '';
    durante(cena, async () => {
      await vencer(velha);
      nova = (await criarOk(cena, { arquivoId })).id;
    });
    await processar(cena, velha);
    expect([await statusDe(velha), await linhasGravadas(velha)]).toEqual(['expirada', 0]);
    await processar(cena, nova);
    expect([await statusDe(nova), await linhasGravadas(nova)]).toEqual(['pronta', 1]);
  });
});

describe('importação vencida', () => {
  it('ainda processando: o job atrasado termina, mas ela não se confirma', async () => {
    const cena = await novaCena(novaBancada());
    const velha = await abrirVencida({ ...cena, arquivoId: await enviar(cena, TARIFA) });
    await processar(cena, velha);
    expect((await previa(cena, velha)).dados).toMatchObject({
      status: 'pronta',
      vencida: true,
      acoesPermitidas: ['descartar'],
    });
  });

  it('pronta e vencida cede o lugar; as linhas ficam no histórico', async () => {
    const cena = await novaCena(novaBancada());
    const velha = await importar(cena, TARIFA);
    await vencer(velha);
    const nova = await importar(cena, TARIFA);
    expect([await statusDe(velha), await statusDe(nova)]).toEqual(['expirada', 'pronta']);
    const { dados } = await previa(cena, velha);
    expect(dados).toMatchObject({ status: 'expirada', acoesPermitidas: [], linhas: [{ posicao: 1 }] });
  });
});

const QUANTAS = 23;

/** A cada 4 linhas: uma que estará no extrato, uma nova, a repetição da nova e uma de antes do corte. */
const misturada = (i: number): Transacao => {
  const memo = `LINHA ${String(i - (i % 4 === 2 ? 1 : 0))}`;
  return { valor: BigInt(i - (i % 4 === 2 ? 1 : 0) + 1), memo, data: i % 4 === 3 ? '20251201' : '20261210' };
};

async function todasAsPaginas(cena: Cena, id: string, consulta: object): Promise<number[]> {
  const posicoes: number[] = [];
  let pagina = await previa(cena, id, consulta);
  posicoes.push(...pagina.dados.linhas.map(({ posicao }) => posicao));
  while (pagina.meta.proximoCursor !== null && posicoes.length <= QUANTAS) {
    pagina = await previa(cena, id, { ...consulta, cursor: pagina.meta.proximoCursor });
    posicoes.push(...pagina.dados.linhas.map(({ posicao }) => posicao));
  }
  return posicoes;
}

describe('páginas da prévia', () => {
  it('com qualquer filtro e tamanho, cada linha aparece uma vez, na ordem do arquivo', async () => {
    const cena = await novaCena(novaBancada());
    const linhas = Array.from({ length: QUANTAS }, (_, i) => misturada(i));
    await confirmarNoBanco(cena, await importar(cena, ofx(linhas.filter((_, i) => i % 4 === 0))));
    const id = await importar(cena, ofx(linhas));
    const { dados } = await previa(cena, id, { limite: 100 });
    expect(dados.contadores).toEqual({ novas: 6, jaImportadas: 6, possiveisDuplicadas: 6, ignoradas: 5 });
    const inteira = dados.linhas.map(({ posicao }) => posicao);
    expect(inteira).toEqual(linhas.map((_, i) => i + 1));
    for (const limite of [1, 6, QUANTAS]) {
      expect(await todasAsPaginas(cena, id, { limite })).toEqual(inteira);
    }
    for (const situacao of SITUACOES_NA_PREVIA) {
      const esperadas = dados.linhas.filter((linha) => linha.situacao === situacao);
      for (const limite of [2, 5, 6]) {
        const lidas = await todasAsPaginas(cena, id, { situacao, limite });
        expect(lidas).toEqual(esperadas.map(({ posicao }) => posicao));
      }
    }
  });
});
