// Apoio das importações de extrato (S7.3b): a empresa com o módulo bancario e uma conta de banco (agência 0001,
// conta 12345-6, corte em 01/01/2026, R$ 1.000,00), o storage em memória e o job rodado à mão. Arquivos, contas
// e valores são fictícios; dinheiro em centavos.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { App } from '../../../app.js';
import { montarArquivos, montarServicoDeArquivos } from '../../../composicao/arquivos.js';
import { montarImportacoes, montarProcessamentoDeExtratos } from '../../../composicao/extratos.js';
import { Env } from '../../../config/env.js';
import { montarContainer, type Container } from '../../../container.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { ArmazenamentoEmMemoria } from '../../../infra/armazenamento/__tests__/armazenamento-em-memoria.js';
import { dono, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { type EmpresaDeExtratos, JUSTIFICATIVA } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { TarefaDaFila } from '../../../infra/jobs/tarefa-da-fila.js';
import {
  assinar,
  banco,
  criarEmpresa,
  criarUsuario,
  entrar,
  type OpcoesVinculo,
  SEGREDO_COOKIE,
  type SessaoWeb,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  ImportacaoConfirmadaSchema,
  ImportacaoDesfeitaSchema,
  ImportacaoSchema,
  PreviaSchema,
} from '../openapi/importacoes.respostas.js';

export interface Bancada {
  readonly app: Express;
  readonly armazenamento: ArmazenamentoEmMemoria;
  readonly tarefa: TarefaDaFila;
  readonly container: Container;
}

export interface Cena extends EmpresaDeExtratos, Bancada {
  readonly sessao: SessaoWeb;
}

const containers: Container[] = [];

export const novoContainer = (): Container => {
  const container = montarContainer(
    Env.carregar({
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      LOG_LEVEL: 'silent',
      COOKIE_SEGREDO: SEGREDO_COOKIE,
      LIMITE_REQUISICOES_POR_MINUTO: '10000',
    }),
  );
  containers.push(container);
  return container;
};

/** A API e o job do worker sobre o mesmo storage em memória. */
export function novaBancada(): Bancada {
  const container = novoContainer();
  const armazenamento = new ArmazenamentoEmMemoria();
  const servico = montarServicoDeArquivos(container, armazenamento);
  const importacoes = montarImportacoes(container, servico);
  const controllers = { ...container.controllers, arquivos: montarArquivos(servico), importacoes };
  return {
    app: new App({ ...container, controllers }).montar(),
    armazenamento,
    tarefa: montarProcessamentoDeExtratos(container, servico),
    container,
  };
}

export async function encerrarBancadas(): Promise<void> {
  await Promise.all(containers.splice(0).map(async (container) => container.banco.encerrar()));
}

export const novaContaDeBanco = async (organizacaoId: string, conta = '12345-6'): Promise<string> =>
  inserirConta({
    organizacaoId,
    tipo: 'banco',
    bancoCodigo: '999',
    agencia: '0001',
    conta,
    saldoInicial: '1000.00',
  });

export async function novaCena(bancada: Bancada, modulos: 'bancario'[] = ['bancario']): Promise<Cena> {
  const organizacaoId = await criarEmpresa();
  await assinar({ organizacaoId }, { modulos });
  const usuario = await criarUsuario();
  await vincular(organizacaoId, usuario.id);
  return {
    ...bancada,
    organizacaoId,
    usuarioId: usuario.id,
    contaId: await novaContaDeBanco(organizacaoId),
    outraContaId: await novaContaDeBanco(organizacaoId, '777-0'),
    arquivoId: '',
    sessao: await entrar(bancada.app, usuario.email),
  };
}

export async function sessaoCom({ app, organizacaoId }: Cena, opcoes: OpcoesVinculo): Promise<SessaoWeb> {
  const usuario = await criarUsuario();
  await vincular(organizacaoId, usuario.id, opcoes);
  return entrar(app, usuario.email);
}

export interface Transacao {
  readonly valor: bigint;
  readonly data?: string;
  readonly fitid?: string;
  readonly memo?: string;
}

export interface Extra {
  readonly conta?: string;
  /** Dentro do extrato, depois das transações (`LEDGERBAL`, `STMTTRNP`). */
  readonly resto?: string;
}

function transacaoEmOfx({ valor, data = '20261210', fitid, memo = 'PIX RECEBIDO' }: Transacao): string {
  const codigo = fitid === undefined ? '' : `<FITID>${fitid}\n`;
  const texto = Dinheiro.deCentavos(valor).paraDecimal();
  return `<STMTTRN>\n<TRNTYPE>OTHER\n<DTPOSTED>${data}\n<TRNAMT>${texto}\n${codigo}<MEMO>${memo}\n</STMTTRN>`;
}

export const ofx = (
  transacoes: readonly Transacao[],
  { conta = '12345-6', resto = '' }: Extra = {},
): string =>
  [
    'OFXHEADER:100\n\n<OFX>\n<STMTRS>\n<CURDEF>BRL',
    `<BANKACCTFROM>\n<BANKID>999\n<ACCTID>${conta}\n</BANKACCTFROM>\n<BANKTRANLIST>`,
    ...transacoes.map(transacaoEmOfx),
    `</BANKTRANLIST>\n${resto}</STMTRS>\n</OFX>\n`,
  ].join('\n');

export interface Envio {
  readonly confirmadoEm?: Date | null;
  readonly mime?: 'application/x-ofx' | 'text/csv' | 'text/plain';
}

/** O arquivo como a pessoa o envia: no storage e, por padrão, OFX confirmado. */
export async function enviar(
  cena: Cena,
  texto: string | Uint8Array,
  { confirmadoEm = new Date(), mime = 'application/x-ofx' }: Envio = {},
): Promise<string> {
  const id = novoUuidV7();
  const { organizacaoId } = cena;
  const chaveStorage = `org/${organizacaoId}/extrato/2026/12/${id}.ofx`;
  const conteudo = typeof texto === 'string' ? new TextEncoder().encode(texto) : texto;
  const tamanhoBytes = BigInt(conteudo.length);
  const dados = { id, organizacaoId, chaveStorage, mime, categoria: 'extrato', tamanhoBytes };
  await banco.comSistema(async (tx) => tx.arquivo.create({ data: { ...dados, confirmadoEm } }));
  cena.armazenamento.simularEnvio(chaveStorage, { mime, conteudo });
  return id;
}

export interface Opcoes {
  readonly sessao?: SessaoWeb;
  readonly chave?: string;
}

export async function criar(cena: Cena, corpo: object, opcoes: Opcoes = {}): Promise<Response> {
  const { sessao = cena.sessao, chave = novaChave('importacao') } = opcoes;
  return request(cena.app)
    .post('/api/v1/importacoes')
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', chave)
    .send({ contaId: cena.contaId, ...corpo });
}

export type Importacao = z.infer<typeof ImportacaoSchema>;
const Criada = z.object({ dados: ImportacaoSchema }).strict();

export async function criarOk(cena: Cena, corpo: object): Promise<Importacao> {
  const resposta = await criar(cena, corpo);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return Criada.parse(resposta.body).dados;
}

export async function ver(
  cena: Pick<Cena, 'app' | 'sessao'>,
  id: string,
  consulta: object = {},
): Promise<Response> {
  return request(cena.app)
    .get(`/api/v1/importacoes/${id}`)
    .query(consulta)
    .set('Cookie', `sid=${cena.sessao.sid}`);
}

const Vista = z
  .object({ dados: PreviaSchema, meta: z.object({ proximoCursor: z.string().nullable() }).strict() })
  .strict();

export async function previa(cena: Cena, id: string, consulta: object = {}): Promise<z.infer<typeof Vista>> {
  const resposta = await ver(cena, id, consulta);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return Vista.parse(resposta.body);
}

/** O job, como o worker o roda. */
export async function processar(cena: Cena, importacaoId: string): Promise<void> {
  const { organizacaoId, usuarioId } = cena;
  await cena.tarefa.executar({ importacaoId, organizacaoId, usuarioId });
}

/** Envia, cria e processa; devolve o id. */
export async function importar(cena: Cena, texto: string): Promise<string> {
  const { id } = await criarOk(cena, { arquivoId: await enviar(cena, texto) });
  await processar(cena, id);
  return id;
}

export type AcaoNaRota = 'confirmar' | 'descartar' | 'desfazer';
export interface NaRota {
  readonly acao: AcaoNaRota;
  readonly id: string;
  readonly corpo: object;
}

/** POST /importacoes/:id/<acao>, com o corpo como veio. */
export async function agir(
  cena: Pick<Cena, 'app' | 'sessao'>,
  { acao, id, corpo }: NaRota,
  opcoes: Opcoes = {},
): Promise<Response> {
  const { sessao = cena.sessao, chave = novaChave('importacao') } = opcoes;
  return request(cena.app)
    .post(`/api/v1/importacoes/${id}/${acao}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', chave)
    .send(corpo);
}

/** Com a versão de agora; exige 200 e devolve `dados`. */
async function agirOk(cena: Cena, { acao, id, corpo }: NaRota): Promise<unknown> {
  const { versao } = (await previa(cena, id, { limite: 1 })).dados;
  const resposta = await agir(cena, { acao, id, corpo: { versao, ...corpo } });
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return z.object({ dados: z.unknown() }).strict().parse(resposta.body).dados;
}

/** Só as novas entram, salvo `corpo` dizendo mais. */
export const confirmarOk = async (
  cena: Cena,
  id: string,
  corpo: object = {},
): Promise<z.infer<typeof ImportacaoConfirmadaSchema>> =>
  ImportacaoConfirmadaSchema.parse(
    await agirOk(cena, { acao: 'confirmar', id, corpo: { duplicadasAceitas: [], ...corpo } }),
  );

/** Entram também todas as possíveis duplicadas, com a justificativa que elas exigem. */
export async function aceitarTudo(
  cena: Cena,
  id: string,
): Promise<z.infer<typeof ImportacaoConfirmadaSchema>> {
  const { dados } = await previa(cena, id, { situacao: 'possivel_duplicada', limite: 200 });
  const duplicadasAceitas = dados.linhas.map(({ posicao }) => posicao);
  return confirmarOk(cena, id, { duplicadasAceitas, justificativa: JUSTIFICATIVA });
}

export const descartarOk = async (cena: Cena, id: string): Promise<Importacao> =>
  ImportacaoSchema.parse(await agirOk(cena, { acao: 'descartar', id, corpo: {} }));

export const desfazerOk = async (cena: Cena, id: string): Promise<z.infer<typeof ImportacaoDesfeitaSchema>> =>
  ImportacaoDesfeitaSchema.parse(
    await agirOk(cena, { acao: 'desfazer', id, corpo: { justificativa: 'Importada na conta errada' } }),
  );

export async function linhasGravadas(id: string): Promise<number> {
  const { rows } = await dono.query<{ quantas: number }>(
    'select count(*)::int as quantas from importacao_linhas where importacao_id = $1',
    [id],
  );
  return rows[0]?.quantas ?? 0;
}

export async function auditoriasDe(id: string): Promise<unknown[]> {
  const { rows } = await dono.query<object>(
    'select acao, usuario_id as usuario, antes, depois from auditoria_logs where entidade_id = $1 order by id',
    [id],
  );
  return rows;
}

export async function eventosDe(id: string): Promise<unknown[]> {
  const { rows } = await dono.query<object>(
    'select tipo, payload from eventos_outbox where agregado_id = $1 order by id',
    [id],
  );
  return rows;
}
