// Apoio de GET /conciliacao/sugestoes (S7.6): a cena das avulsas com duas contas de banco, linhas de extrato
// confirmadas e a leitura da rota. Dinheiro em centavos, com sinal; nomes e documentos fictícios.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { inserirArquivo } from '../../../infra/db/__tests__/cenario-de-anexos.js';
import { dono, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { conciliar } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { type EmpresaDeExtratos, hashDe, importar } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import type { SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { type Cena as CenaDasAvulsas, novaCena } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { novoTitulo, pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { LinhaComSugestoesSchema } from '../openapi/conciliacao.respostas.js';

export type Item = z.infer<typeof LinhaComSugestoesSchema>;
const Pagina = z
  .object({
    dados: z.array(LinhaComSugestoesSchema),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();

export interface Cena extends CenaDasAvulsas, EmpresaDeExtratos {}

export const PESSOA = 'Padaria do Bairro Azul Ltda';
export const DOCUMENTO = '11222333000181';

/** As duas contas são de banco, com R$ 100.000,00; a pessoa dos títulos é a padaria. */
export async function novaCenaDeConciliacao(app: Express): Promise<Cena> {
  const cena = await novaCena(app);
  const organizacaoId = cena.empresa;
  const banco = { organizacaoId, tipo: 'banco', bancoCodigo: '756', agencia: '1', saldoInicial: '100000.00' };
  await dono.query('update pessoas set nome = $2, documento = $3 where id = $1', [
    cena.pessoaId,
    PESSOA,
    DOCUMENTO,
  ]);
  return {
    ...cena,
    organizacaoId,
    contaId: await inserirConta({ ...banco, conta: '11' }),
    outraContaId: await inserirConta({ ...banco, conta: '22' }),
    arquivoId: await inserirArquivo(organizacaoId, 'extrato'),
  };
}

export interface NovaLinha {
  readonly centavos: bigint;
  /** Dia de dezembro de 2026; padrão 10. */
  readonly dia?: number;
  readonly descricao?: string;
}

export const emDezembro = (dia: number): string => `2026-12-${String(dia).padStart(2, '0')}`;
export const decimal = (centavos: bigint): string => Dinheiro.deCentavos(centavos).paraDecimal();

/** Numa importação confirmada só; os ids, na ordem dada. */
export async function noExtrato(
  cena: Cena,
  linhas: readonly NovaLinha[],
  contaId = cena.contaId,
): Promise<string[]> {
  const importacaoId = await importar(
    cena,
    linhas.map(({ centavos, dia = 10, descricao = 'PIX' }, i) => ({
      valor: decimal(centavos),
      data: emDezembro(dia),
      descricao,
      impressao_digital: hashDe(`${contaId} ${String(i)} ${String(Math.random())}`),
    })),
    { conta_id: contaId },
  );
  const { rows } = await dono.query<{ id: string }>(
    'select id from extrato_linhas where importacao_id = $1 order by posicao',
    [importacaoId],
  );
  return rows.map(({ id }) => id);
}

export interface NovaParcela {
  readonly tipo: 'pagar' | 'receber';
  readonly centavos: bigint;
  readonly dia: number;
  readonly extras?: object;
  readonly aprovado?: boolean;
}

export async function novaParcela(
  cena: Cena,
  { tipo, centavos, dia, extras = {}, aprovado = false }: NovaParcela,
): Promise<{ readonly tituloId: string; readonly parcelas: readonly string[]; readonly versao: number }> {
  const valor = decimal(centavos);
  const parcelas = [{ valor, vencimento: emDezembro(dia), ...extras }];
  return novoTitulo(cena, { tipo, total: valor, parcelas, aprovado });
}

/** Um título a pagar só para isto, vencendo longe da janela, e a baixa dele; devolve o id no livro. */
export async function pagamento(cena: Cena, centavos: bigint, dia = 10): Promise<string> {
  const vencimento = '2027-06-01';
  const titulo = await novaParcela(cena, { tipo: 'pagar', centavos, dia, extras: { vencimento } });
  const { baixa } = await pagarOk(cena, titulo, {
    contaId: cena.contaId,
    valorPago: decimal(centavos),
    dataEfetiva: emDezembro(dia),
  });
  return baixa.id;
}

export const conciliarPar = async (cena: Cena, linha: string, movimentacao: string): Promise<string> =>
  conciliar(cena, { linhas: [linha], movimentacoes: [movimentacao] });

export async function pedir(
  cena: Pick<Cena, 'app' | 'sessao' | 'contaId'>,
  consulta: object = {},
  sessao: SessaoWeb = cena.sessao,
): Promise<Response> {
  return request(cena.app)
    .get('/api/v1/conciliacao/sugestoes')
    .query({ contaId: cena.contaId, ...consulta })
    .set('Cookie', `sid=${sessao.sid}`);
}

export async function pagina(
  cena: Pick<Cena, 'app' | 'sessao' | 'contaId'>,
  consulta: object = {},
): Promise<z.infer<typeof Pagina>> {
  const resposta = await pedir(cena, consulta);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return Pagina.parse(resposta.body);
}

/** Todas as páginas, com este limite. */
export async function tudo(
  cena: Pick<Cena, 'app' | 'sessao' | 'contaId'>,
  limite: number,
): Promise<{ readonly itens: Item[]; readonly paginas: number }> {
  const itens: Item[] = [];
  let cursor: string | null = null;
  let paginas = 0;
  do {
    const lida = await pagina(cena, { limite, ...(cursor !== null && { cursor }) });
    itens.push(...lida.dados);
    cursor = lida.meta.proximoCursor;
    paginas += 1;
  } while (cursor !== null);
  return { itens, paginas };
}

/** As sugestões de uma linha, como `[id, pontos, confiança]`. */
export async function sugeridas(cena: Cena, linhaId: string): Promise<[string, number, string][]> {
  const { itens } = await tudo(cena, 200);
  const item = itens.find(({ linha }) => linha.id === linhaId);
  if (item === undefined) throw new Error(`linha ${linhaId} fora da lista`);
  return item.sugestoes.map(({ id, pontos, confianca }) => [id, pontos, confianca]);
}
