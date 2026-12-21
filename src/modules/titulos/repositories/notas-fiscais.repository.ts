import { z } from 'zod';
import type { NotaFiscal } from '../../../domain/titulos/nota-fiscal.js';
import type { Tx } from '../../../infra/db/banco.js';
import { COLUNAS_DA_NOTA, LinhaDaNota, notaDe, type DadosDaNotaFiscal } from './documentos-do-titulo.js';
import type { ChaveDoTitulo } from './titulos.repository.js';

/** A primeira nota do título (versão 1); `registrada_por` = usuário do contexto (RLS). */
export interface NovaNota {
  readonly id: string;
  readonly chave: ChaveDoTitulo;
  readonly nota: NotaFiscal;
  readonly registradaPor: string;
}

/** A nota corrigida: só vale se a linha ainda estiver na versão lida. */
export interface CorrecaoDaNota {
  readonly chave: ChaveDoTitulo;
  readonly nota: NotaFiscal;
  readonly registradaPor: string;
  readonly versaoLida: number;
}

/**
 * `notas_fiscais` (S4.8, D58 c): uma nota por título (`notas_fiscais_titulo_uk`), substituível,
 * com `versao` própria. O título já vem travado pelo service. Sem DELETE (P-40).
 */
export class NotasFiscaisRepository {
  /** A nota do título `FOR UPDATE`, ou `null` se ainda não há. */
  async travar(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDaNotaFiscal | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${COLUNAS_DA_NOTA}
        FROM notas_fiscais
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND titulo_id = ${chave.id}::uuid
         FOR UPDATE`;
    const [linha] = z.array(LinhaDaNota).parse(linhas);
    return linha === undefined ? null : notaDe(linha);
  }

  async inserir(tx: Tx, nova: NovaNota): Promise<void> {
    const { chave, nota: n } = nova;
    await tx.$executeRaw`
      INSERT INTO notas_fiscais (id, organizacao_id, titulo_id, numero, emitida_em, codigo_verificacao,
                                 link, pdf_arquivo_id, xml_arquivo_id, registrada_por)
      VALUES (${nova.id}::uuid, ${chave.organizacaoId}::uuid, ${chave.id}::uuid, ${n.numero},
              ${n.emitidaEm.paraTexto()}::date, ${n.codigoVerificacao}, ${n.link},
              ${n.pdfArquivoId}::uuid, ${n.xmlArquivoId}::uuid, ${nova.registradaPor}::uuid)`;
  }

  /** Substitui a nota inteira e sobe a versão; `false` se a versão mudou desde a leitura. */
  async corrigir(tx: Tx, correcao: CorrecaoDaNota): Promise<boolean> {
    const { chave, nota: n } = correcao;
    const alteradas = await tx.$executeRaw`
      UPDATE notas_fiscais
         SET numero = ${n.numero}, emitida_em = ${n.emitidaEm.paraTexto()}::date,
             codigo_verificacao = ${n.codigoVerificacao}, link = ${n.link},
             pdf_arquivo_id = ${n.pdfArquivoId}::uuid, xml_arquivo_id = ${n.xmlArquivoId}::uuid,
             registrada_por = ${correcao.registradaPor}::uuid, versao = versao + 1, updated_at = now()
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND titulo_id = ${chave.id}::uuid
         AND versao = ${correcao.versaoLida}`;
    return alteradas === 1;
  }
}
