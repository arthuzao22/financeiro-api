import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { assinar, banco, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { type Cena, type CenaComTitulo, cenaT1 } from './apoio-de-edicao.js';
import { ROTA, type Titulo, tituloDe } from './cenario-de-titulos.js';

/**
 * Apoio de anexos e nota fiscal do título (S4.8, D58) no Postgres real. Os arquivos nascem
 * gravados pelo sistema (como o `/arquivos` deixaria depois da confirmação), sem storage.
 */

export const PDF = 'application/pdf';
export const XML = 'application/xml';

/** Hoje no fuso padrão da empresa (São Paulo), como a API calcula. */
export function hojeDaEmpresa(): DataDeNegocio {
  return DataDeNegocio.hoje(new Date(), 'America/Sao_Paulo');
}

/** Empresa nova com o T1; `fiscal` (padrão sim) assina o módulo `fiscal`. */
export async function cenaDeDocumentos(fiscal = true): Promise<CenaComTitulo> {
  const cena = await cenaT1();
  if (fiscal) await assinar({ organizacaoId: cena.ref.empresa }, { modulos: ['fiscal'] });
  return cena;
}

export interface OpcoesDoArquivo {
  readonly categoria?: string;
  readonly mime?: string;
  readonly confirmado?: boolean;
}

/** Arquivo da empresa (padrão: `anexo_titulo`, PDF, confirmado); devolve o id. */
export async function arquivoNa(organizacaoId: string, opcoes: OpcoesDoArquivo = {}): Promise<string> {
  const id = novoUuidV7();
  const categoria = opcoes.categoria ?? 'anexo_titulo';
  const mime = opcoes.mime ?? PDF;
  const confirmadoEm = (opcoes.confirmado ?? true) ? new Date() : null;
  const chaveStorage = `org/${organizacaoId}/${categoria}/2026/12/${id}`;
  await banco.comSistema(async (tx) =>
    tx.arquivo.create({
      data: { id, organizacaoId, chaveStorage, categoria, mime, tamanhoBytes: BigInt(1), confirmadoEm },
    }),
  );
  return id;
}

export interface PedidoDeDocumento {
  readonly id: string;
  readonly corpo?: object;
  readonly chave?: string;
  readonly sessao?: SessaoWeb;
}

function comSessao(teste: request.Test, cena: Cena, pedido: PedidoDeDocumento): request.Test {
  const sessao = pedido.sessao ?? cena.ref.sessao;
  return teste
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', pedido.chave ?? novaChave('documentos'));
}

export async function anexar(cena: Cena, pedido: PedidoDeDocumento): Promise<Response> {
  const teste = request(cena.app).post(`${ROTA}/${pedido.id}/anexos`);
  return comSessao(teste, cena, pedido).send(pedido.corpo ?? {});
}

export async function desvincular(
  cena: Cena,
  pedido: PedidoDeDocumento & { readonly anexoId: string },
): Promise<Response> {
  const teste = request(cena.app).delete(`${ROTA}/${pedido.id}/anexos/${pedido.anexoId}`);
  return comSessao(teste, cena, pedido).send();
}

export async function registrarNota(cena: Cena, pedido: PedidoDeDocumento): Promise<Response> {
  const teste = request(cena.app).put(`${ROTA}/${pedido.id}/nota-fiscal`);
  return comSessao(teste, cena, pedido).send(pedido.corpo ?? {});
}

/** Anexo aceito: 201 com o título; devolve o título. */
export async function anexarOk(cena: CenaComTitulo, corpo: object): Promise<Titulo> {
  const resposta = await anexar(cena, { id: cena.t.id, corpo });
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return tituloDe(resposta);
}

/** Nota aceita: 200 com o título; devolve o título. */
export async function registrarOk(cena: CenaComTitulo, corpo: object): Promise<Titulo> {
  const resposta = await registrarNota(cena, { id: cena.t.id, corpo });
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return tituloDe(resposta);
}

export interface AuditoriaDeDocumento {
  readonly acao: string;
  readonly antes: unknown;
  readonly depois: unknown;
  readonly usuario_id: string | null;
}

/** As auditorias de anexos e nota fiscal do título, em ordem. */
export async function auditoriasDosDocumentos(id: string): Promise<AuditoriaDeDocumento[]> {
  return banco.comSistema(
    async (tx) => tx.$queryRaw<AuditoriaDeDocumento[]>`
      SELECT acao, antes, depois, usuario_id::text AS usuario_id FROM auditoria_logs
       WHERE entidade_tipo = 'titulo' AND entidade_id = ${id}::uuid
         AND acao IN ('titulo.anexar', 'titulo.desvincular_anexo', 'titulo.registrar_nota_fiscal')
       ORDER BY created_at, id`,
  );
}

export interface LinhaDoAnexo {
  readonly id: string;
  readonly arquivo_id: string;
  readonly desvinculado_em: Date | null;
  readonly desvinculado_por: string | null;
}

/** Todas as linhas de `titulo_anexos` do título (desvinculadas inclusive), pelo vínculo. */
export async function linhasDosAnexos(tituloId: string): Promise<LinhaDoAnexo[]> {
  return banco.comSistema(
    async (tx) => tx.$queryRaw<LinhaDoAnexo[]>`
      SELECT id::text, arquivo_id::text, desvinculado_em, desvinculado_por::text FROM titulo_anexos
       WHERE titulo_id = ${tituloId}::uuid ORDER BY created_at, id`,
  );
}

/** `quantidade` anexos ativos gravados pelo sistema (teto da D58 i), cada um com o seu arquivo. */
export async function anexosPeloBanco(cena: CenaComTitulo, quantidade: number): Promise<void> {
  const { empresa, usuarioId } = cena.ref;
  const arquivos = await Promise.all(Array.from({ length: quantidade }, async () => arquivoNa(empresa)));
  await banco.comSistema(async (tx) => {
    for (const arquivoId of arquivos) {
      await tx.$executeRaw`
        INSERT INTO titulo_anexos (id, organizacao_id, titulo_id, arquivo_id, tipo, vinculado_por)
        VALUES (${novoUuidV7()}::uuid, ${empresa}::uuid, ${cena.t.id}::uuid, ${arquivoId}::uuid, 'outro',
                ${usuarioId}::uuid)`;
    }
  });
}
