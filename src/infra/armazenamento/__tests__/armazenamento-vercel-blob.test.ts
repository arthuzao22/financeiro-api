// Leitura pelo servidor (S7.3a) contra um servidor HTTP local: só o endereço do `get` do SDK é trocado, então
// o limite, a demora e o fim da conexão são os de um download de verdade.
import { once } from 'node:events';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { criarLogger } from '../../logger.js';
import { ErroIndisponivel } from '../../../shared/errors/index.js';
import { ArmazenamentoIndisponivel } from '../armazenamento-indisponivel.js';
import { ArmazenamentoVercelBlob } from '../armazenamento-vercel-blob.js';

const CHAVE = 'org/empresa/extrato/2026/12/segredo.ofx';
const TOKEN = 'token-de-teste';
const MAXIMO = 100_000;
const FLUXO_LONGO = 50_000_000;
const PEDACO = Buffer.alloc(10_000, 'x');
const Registro = z.object({
  msg: z.string(),
  operacao: z.literal('ler'),
  provedor: z.literal('vercel_blob'),
  duracaoMs: z.number().int().nonnegative(),
  codigo: z.string(),
  fase: z.string(),
  bytesRecebidos: z.number(),
  classe: z.string(),
  statusHttp: z.string().nullable(),
  causa: z.string().nullable(),
});
const Endereco = z.object({ port: z.number() });

interface OpcoesDoGet {
  readonly token: string;
  readonly access: string;
  readonly abortSignal: AbortSignal;
}

interface SdkFalso {
  origem: string;
  readonly opcoes: unknown[];
}

const TAMANHO_DECLARADO = 'x-tamanho-declarado';
const sdk = vi.hoisted((): SdkFalso => ({ origem: '', opcoes: [] }));
vi.mock('@vercel/blob', async (importarOriginal) => ({
  ...(await importarOriginal<object>()),
  get: async (chave: string, opcoes: OpcoesDoGet) => {
    sdk.opcoes.push(opcoes);
    const resposta = await fetch(`${sdk.origem}/${chave}`, { signal: opcoes.abortSignal });
    if (resposta.status === 404) return null;
    if (!resposta.ok) {
      const { BlobError } = await importarOriginal<typeof import('@vercel/blob')>();
      throw new BlobError(`Failed to fetch blob: ${String(resposta.status)} ${sdk.origem}/${chave}`);
    }
    const size = Number(resposta.headers.get('x-tamanho-declarado'));
    return { statusCode: 200, stream: resposta.body, blob: { size } };
  },
}));

let servidor: Server;
let responder: (resposta: ServerResponse) => void;
let conexaoEncerrada: Promise<unknown>;

beforeEach(async () => {
  sdk.opcoes.length = 0;
  linhasDoLog.length = 0;
  servidor = createServer((_pedido, resposta) => {
    conexaoEncerrada = once(resposta, 'close');
    responder(resposta);
  });
  await new Promise<void>((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  sdk.origem = `http://127.0.0.1:${String(Endereco.parse(servidor.address()).port)}`;
});

afterEach(() => {
  servidor.closeAllConnections();
  servidor.close();
});

const linhasDoLog: string[] = [];
const logger = criarLogger('info', { write: (linha: string) => void linhasDoLog.push(linha) });

const ler = async (tempoMs?: number): ReturnType<ArmazenamentoVercelBlob['ler']> =>
  new ArmazenamentoVercelBlob(TOKEN, logger, tempoMs).ler(CHAVE, MAXIMO);

/** O único registro no log, depois de conferir que não leva nada do arquivo nem do storage. */
function registro(): z.infer<typeof Registro> {
  expect(linhasDoLog).toHaveLength(1);
  const [linha = ''] = linhasDoLog;
  expect(linha).not.toMatch(new RegExp(`segredo|127\\.0\\.0\\.1|${TOKEN}|conteudo|Failed|stack|http:`));
  return Registro.parse(JSON.parse(linha));
}

/** Manda até a conexão cair ou `FLUXO_LONGO`; devolve quantos bytes saíram. */
function mandarFluxoLongo(resposta: ServerResponse): () => number {
  let enviados = 0;
  const mandar = (): void => {
    if (resposta.destroyed) return;
    if (enviados >= FLUXO_LONGO) return void resposta.end();
    enviados += PEDACO.length;
    resposta.write(PEDACO, () => setImmediate(mandar));
  };
  mandar();
  return () => enviados;
}

/** Dá tempo de o cliente ler o pedaço antes de a conexão cair. */
async function cairDepoisDeLido(resposta: ServerResponse): Promise<void> {
  await setTimeout(50);
  resposta.destroy();
}

async function erroDe(leitura: Promise<unknown>): Promise<ErroIndisponivel> {
  const erro = await leitura.catch((motivo: unknown) => motivo);
  if (!(erro instanceof ErroIndisponivel)) throw new Error('Esperava ErroIndisponivel.');
  return erro;
}

describe('ler do Vercel Blob', () => {
  it('devolve os bytes, com o store privado e sem o cache', async () => {
    responder = (resposta) => {
      resposta.write(PEDACO);
      resposta.end(Buffer.from([0, 255]));
    };
    expect(await ler()).toEqual({ tipo: 'lido', bytes: Buffer.concat([PEDACO, Buffer.from([0, 255])]) });
    expect(sdk.opcoes).toMatchObject([{ token: TOKEN, access: 'private', useCache: false }]);
  });

  it('o tamanho exato do limite passa; um byte a mais, não', async () => {
    responder = (resposta) => resposta.end(Buffer.alloc(MAXIMO));
    expect(await ler()).toMatchObject({ tipo: 'lido' });
    responder = (resposta) => resposta.end(Buffer.alloc(MAXIMO + 1));
    expect(await ler()).toEqual({ tipo: 'grande_demais' });
  });

  it('para no meio de um fluxo longo e encerra a conexão', async () => {
    let enviados = (): number => 0;
    responder = (resposta) => {
      enviados = mandarFluxoLongo(resposta);
    };
    expect(await ler()).toEqual({ tipo: 'grande_demais' });
    await conexaoEncerrada;
    expect(enviados()).toBeLessThan(FLUXO_LONGO / 2);
    expect(linhasDoLog).toEqual([]);
  });

  it('não acredita no tamanho que o SDK tira do cabeçalho: conta os bytes que chegam', async () => {
    responder = (resposta) => {
      resposta.setHeader(TAMANHO_DECLARADO, '5');
      resposta.end(Buffer.alloc(MAXIMO + 1));
    };
    expect(await ler()).toEqual({ tipo: 'grande_demais' });
  });

  it('chegou menos do que o cabeçalho prometeu: indisponível, nunca um arquivo pela metade', async () => {
    responder = (resposta) => {
      resposta.setHeader('content-length', '50000');
      resposta.write(PEDACO, () => resposta.destroy());
    };
    expect((await erroDe(ler())).codigo).toBe('armazenamento_indisponivel');
  });

  it('sem o arquivo: ausente', async () => {
    responder = (resposta) => resposta.writeHead(404).end();
    expect(await ler()).toEqual({ tipo: 'ausente' });
  });

  it('erro do storage: indisponível, sem a chave, o endereço, o token nem a causa', async () => {
    responder = (resposta) => resposta.writeHead(500).end('conteudo');
    const erro = await erroDe(ler());
    expect(erro.codigo).toBe('armazenamento_indisponivel');
    expect(erro.cause).toBeUndefined();
    const visivel = `${String(erro.stack)} ${JSON.stringify(erro)}`;
    expect(visivel).not.toMatch(new RegExp(`segredo|127\\.0\\.0\\.1|${TOKEN}|conteudo`));
  });

  it.each([403, 500])('%s do storage: o log diz o status, na fase da conexão', async (status) => {
    responder = (resposta) => resposta.writeHead(status).end('conteudo');
    await erroDe(ler());
    expect(registro()).toMatchObject({
      codigo: 'armazenamento_indisponivel',
      fase: 'conexao',
      bytesRecebidos: 0,
      classe: 'BlobError',
      statusHttp: String(status),
      causa: null,
    });
  });

  it('conexão que cai no corpo: o log diz a fase, os bytes e o código da rede, sem status', async () => {
    responder = (resposta) => {
      resposta.setHeader('content-length', '50000');
      resposta.write(PEDACO, () => void cairDepoisDeLido(resposta));
    };
    await erroDe(ler());
    expect(registro()).toMatchObject({
      fase: 'corpo',
      bytesRecebidos: PEDACO.length,
      classe: 'TypeError',
      statusHttp: null,
      causa: 'UND_ERR_SOCKET',
    });
  });

  it('storage que não aceita a conexão: o log diz ECONNREFUSED', async () => {
    servidor.close();
    await erroDe(ler());
    expect(registro()).toMatchObject({ fase: 'conexao', classe: 'TypeError', causa: 'ECONNREFUSED' });
  });

  it.each([
    ['nem o cabeçalho chega', (): void => undefined],
    ['o corpo para no meio', (resposta: ServerResponse): void => void resposta.write(PEDACO)],
  ])('tempo esgotado quando %s: sem resposta, com a conexão encerrada', async (_nome, parar) => {
    responder = parar;
    expect((await erroDe(ler(200))).codigo).toBe('armazenamento_sem_resposta');
    expect(registro()).toMatchObject({ codigo: 'armazenamento_sem_resposta', classe: 'TimeoutError' });
    await conexaoEncerrada;
  });
});

it('sem o armazenamento configurado, ler responde como as outras operações', async () => {
  expect((await erroDe(new ArmazenamentoIndisponivel().ler())).codigo).toBe('armazenamento_nao_configurado');
});
