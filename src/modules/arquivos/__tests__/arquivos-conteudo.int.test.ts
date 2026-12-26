// S7.3a · conteúdo do arquivo lido pelo servidor (`ArquivosService.lerConteudo`), no Postgres real e com o
// armazenamento em memória. O download em si está em `armazenamento-vercel-blob.test.ts`.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { montarServicoDeArquivos } from '../../../composicao/arquivos.js';
import { ArmazenamentoEmMemoria } from '../../../infra/armazenamento/__tests__/armazenamento-em-memoria.js';
import { ArmazenamentoIndisponivel } from '../../../infra/armazenamento/armazenamento-indisponivel.js';
import { Banco } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { criarLogger } from '../../../infra/logger.js';
import { AppError } from '../../../shared/errors/index.js';
import {
  banco,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import type { PedidoDeConteudo } from '../services/arquivos.service.js';
import { arquivoGravado, linhaDo } from './cenario-de-arquivos.js';

afterAll(encerrarTudo);

const CINCO_MB = 5_242_880;
/** `arquivoGravado` registra 1 byte. */
const CONTEUDO = Uint8Array.of(65);

const linhasDoLog: string[] = [];
const logger = criarLogger('info', { write: (linha: string) => void linhasDoLog.push(linha) });

/** Sabe quantas transações estão abertas agora e quantas já abriu. */
class BancoObservado extends Banco {
  abertas = 0;
  total = 0;

  override async comContexto<T>(...pedido: Parameters<typeof Banco.prototype.comContexto<T>>): Promise<T> {
    this.abertas += 1;
    this.total += 1;
    try {
      return await super.comContexto(...pedido);
    } finally {
      this.abertas -= 1;
    }
  }
}

let armazenamento: ArmazenamentoEmMemoria;
beforeEach(() => {
  armazenamento = new ArmazenamentoEmMemoria();
  linhasDoLog.length = 0;
});

interface Gravado {
  readonly pedido: PedidoDeConteudo;
  readonly chave: string;
}

async function gravado(dados: { categoria?: string; confirmado?: boolean } = {}): Promise<Gravado> {
  const { categoria = 'extrato', confirmado = true } = dados;
  const [organizacaoId, usuario, id] = [await criarEmpresa(), await criarUsuario(), novoUuidV7()];
  await vincular(organizacaoId, usuario.id, {});
  await arquivoGravado({ id, organizacaoId, categoria, confirmado });
  const chave = (await linhaDo(id))?.chaveStorage ?? '';
  return { pedido: { noBanco: { organizacaoId, usuarioId: usuario.id }, id, categoria: 'extrato' }, chave };
}

function noStorage(chave: string, conteudo: Uint8Array): void {
  armazenamento.simularEnvio(chave, { mime: 'text/csv', conteudo });
}

const ler = async (pedido: PedidoDeConteudo): Promise<Uint8Array> =>
  montarServicoDeArquivos({ banco, logger }, armazenamento).lerConteudo(pedido);

/** Código da recusa; confere que ela não leva a chave do storage. */
async function recusaDe(leitura: Promise<unknown>, chave: string): Promise<string> {
  const erro = await leitura.catch((motivo: unknown) => motivo);
  if (!(erro instanceof AppError)) throw new Error('Esperava a recusa.');
  expect(`${erro.message} ${JSON.stringify(erro)}`).not.toContain(chave);
  return erro.codigo;
}

describe('ArquivosService.lerConteudo', () => {
  it('da empresa, confirmado e da categoria pedida: devolve os bytes', async () => {
    const { pedido, chave } = await gravado();
    noStorage(chave, CONTEUDO);
    expect(await ler(pedido)).toEqual(CONTEUDO);
  });

  it('o download fica fora da transação: nenhuma conexão presa esperando a rede', async () => {
    const { pedido, chave } = await gravado();
    noStorage(chave, CONTEUDO);
    const observado = new BancoObservado(process.env.TEST_DATABASE_URL ?? '');
    const abertasNoDownload: number[] = [];
    const lerDeVerdade = armazenamento.ler.bind(armazenamento);
    armazenamento.ler = async (...dados) => {
      abertasNoDownload.push(observado.abertas);
      return lerDeVerdade(...dados);
    };
    try {
      await montarServicoDeArquivos({ banco: observado, logger }, armazenamento).lerConteudo(pedido);
    } finally {
      await observado.encerrar();
    }
    expect(observado.total).toBe(1);
    expect(abertasNoDownload).toEqual([0]);
  });

  it('storage fora do ar: 503, e o log diz qual arquivo, sem a chave', async () => {
    const { pedido, chave } = await gravado();
    armazenamento.simularQueda();
    expect(await recusaDe(ler(pedido), chave)).toBe('armazenamento_indisponivel');
    expect(linhasDoLog).toHaveLength(1);
    expect(linhasDoLog[0]).toContain(`"arquivoId":"${pedido.id}"`);
    expect(linhasDoLog[0]).not.toContain(chave);
  });

  it('de outra empresa, ou que não existe: arquivo_inexistente', async () => {
    const [meu, alheio] = [await gravado(), await gravado()];
    noStorage(alheio.chave, CONTEUDO);
    expect(await recusaDe(ler({ ...meu.pedido, id: alheio.pedido.id }), alheio.chave)).toBe(
      'arquivo_inexistente',
    );
    expect(await recusaDe(ler({ ...meu.pedido, id: novoUuidV7() }), meu.chave)).toBe('arquivo_inexistente');
  });

  it.each([
    ['não confirmado', { confirmado: false }, 'arquivo_nao_confirmado'],
    ['de outra categoria', { categoria: 'anexo_titulo' }, 'arquivo_de_outra_categoria'],
  ])('%s: recusa, mesmo com o objeto no storage', async (_caso, dados, codigo) => {
    const { pedido, chave } = await gravado(dados);
    noStorage(chave, CONTEUDO);
    expect(await recusaDe(ler(pedido), chave)).toBe(codigo);
  });

  it.each([
    ['maior que o máximo da categoria', new Uint8Array(CINCO_MB + 1), 'arquivo_grande_demais'],
    ['de tamanho diferente do confirmado', new Uint8Array(2), 'arquivo_diferente_do_pedido'],
  ])('objeto %s: %s', async (_caso, conteudo, codigo) => {
    const { pedido, chave } = await gravado();
    noStorage(chave, conteudo);
    expect(await recusaDe(ler(pedido), chave)).toBe(codigo);
  });

  it('objeto que sumiu do storage: arquivo_nao_enviado; storage não configurado: indisponível', async () => {
    const { pedido, chave } = await gravado();
    expect(await recusaDe(ler(pedido), chave)).toBe('arquivo_nao_enviado');
    const semStorage = montarServicoDeArquivos({ banco, logger }, new ArmazenamentoIndisponivel());
    expect(await recusaDe(semStorage.lerConteudo(pedido), chave)).toBe('armazenamento_nao_configurado');
  });
});
