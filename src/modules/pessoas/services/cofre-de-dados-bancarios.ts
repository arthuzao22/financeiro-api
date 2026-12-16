import { z } from 'zod';
import type { Cifrador } from '../../../domain/autenticacao/cifrador.js';
import { ErroDeDecifragem } from '../../../domain/autenticacao/erro-de-decifragem.js';
import { TIPOS_DE_CHAVE_PIX } from '../../../domain/pessoas/chave-pix.js';
import {
  paraJsonCanonico,
  TIPOS_DE_CONTA,
  type DadosBancarios,
} from '../../../domain/pessoas/dados-bancarios.js';

/** A forma decifrada: o JSON canônico que o cofre gravou. */
const DadosBancariosGravados = z
  .object({
    banco: z.string().nullable(),
    agencia: z.string().nullable(),
    conta: z.string().nullable(),
    tipoConta: z.enum(TIPOS_DE_CONTA).nullable(),
    tipoChavePix: z.enum(TIPOS_DE_CHAVE_PIX).nullable(),
    chavePix: z.string().nullable(),
  })
  .strict();

/** Amarra o texto cifrado à linha: copiado para outra pessoa ou empresa, não decifra. */
function aadDe(organizacaoId: string, pessoaId: string): string {
  return `pessoas.dados_bancarios:${organizacaoId}:${pessoaId}`;
}

function lerJson(texto: string): unknown {
  try {
    return JSON.parse(texto);
  } catch {
    throw new ErroDeDecifragem();
  }
}

/**
 * Cifra e abre os dados bancários e Pix de uma pessoa (AES-256-GCM, `CADASTROS_CHAVE_CIFRA`), com
 * AAD `pessoas.dados_bancarios:<organizacao_id>:<pessoa_id>` (o mesmo da migration). Falha ao
 * abrir é erro interno (500), nunca culpa do cliente.
 */
export class CofreDeDadosBancarios {
  constructor(private readonly cifrador: Cifrador) {}

  cifrar(organizacaoId: string, pessoaId: string, dados: DadosBancarios): string {
    return this.cifrador.cifrar(paraJsonCanonico(dados), aadDe(organizacaoId, pessoaId));
  }

  abrir(organizacaoId: string, pessoaId: string, cifrado: string): DadosBancarios {
    const texto = this.cifrador.decifrar(cifrado, aadDe(organizacaoId, pessoaId));
    const lido = DadosBancariosGravados.safeParse(lerJson(texto));
    if (!lido.success) throw new ErroDeDecifragem();
    return lido.data;
  }
}
