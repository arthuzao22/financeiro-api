import type { Permissao } from '../permissoes/catalogo.js';

/** Categorias do CHECK `arquivos_categoria_ck` (migration `20261215002124_plataforma_planos`). */
export const CATEGORIAS_ARQUIVO = [
  'anexo_titulo',
  'anexo_baixa',
  'extrato',
  'exportacao',
  'nota_fiscal',
  'outro',
] as const;
export type CategoriaArquivo = (typeof CATEGORIAS_ARQUIVO)[number];

const MB = 1_048_576;
const DIGITOS_DO_MES = 2;
const CINCO_MB = 5;
const DEZ_MB = 10;

const PDF = 'application/pdf';
const IMAGENS = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Só `application/xml`: `text/xml` pode ser exibido inline pelo navegador (XSS). */
const XML = ['application/xml'] as const;
const DE_EXTRATO = ['application/x-ofx', 'text/csv', 'text/plain'] as const;
const PDF_E_IMAGENS = [PDF, ...IMAGENS] as const;
const DE_DOCUMENTO_FISCAL = [...PDF_E_IMAGENS, ...XML] as const;

/** Todos os tipos que alguma categoria aceita (o validador recusa os demais com 400). */
export const MIMES_ACEITOS = [...DE_DOCUMENTO_FISCAL, ...DE_EXTRATO] as const;
export type MimeAceito = (typeof MIMES_ACEITOS)[number];

/** Maior tamanho de qualquer categoria: o teto absoluto do pedido de envio. */
export const TAMANHO_MAXIMO_BYTES = DEZ_MB * MB;

const EXTENSAO: Readonly<Record<MimeAceito, string>> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/xml': 'xml',
  'application/x-ofx': 'ofx',
  'text/csv': 'csv',
  'text/plain': 'txt',
};

/**
 * O que vale para uma categoria. `envio` e `leitura`: basta uma das permissões da lista. `envio`
 * nulo: a categoria não se envia por `/arquivos` (só a API gera). `leitura` vazia: ninguém lê
 * por `/arquivos`.
 */
export interface RegraDaCategoria {
  readonly mimes: readonly MimeAceito[];
  readonly tamanhoMaximoBytes: number;
  readonly envio: readonly Permissao[] | null;
  readonly leitura: readonly Permissao[];
}

const DOCUMENTO_DE_TITULO = {
  mimes: DE_DOCUMENTO_FISCAL,
  tamanhoMaximoBytes: DEZ_MB * MB,
  leitura: ['titulos.ver'],
} as const;

/** D40 (S2.7). `exportacao` é gerada pela API (S10): nem envio nem leitura por esta rota. */
const REGRAS: Readonly<Record<CategoriaArquivo, RegraDaCategoria>> = {
  anexo_titulo: { ...DOCUMENTO_DE_TITULO, envio: ['titulos.criar', 'titulos.editar'] },
  nota_fiscal: { ...DOCUMENTO_DE_TITULO, envio: ['titulos.criar', 'titulos.editar', 'fiscal.registrar'] },
  anexo_baixa: {
    mimes: PDF_E_IMAGENS,
    tamanhoMaximoBytes: DEZ_MB * MB,
    envio: ['baixas.registrar'],
    leitura: ['titulos.ver'],
  },
  extrato: {
    mimes: DE_EXTRATO,
    tamanhoMaximoBytes: CINCO_MB * MB,
    envio: ['extratos.importar'],
    leitura: ['extratos.importar', 'conciliacao.operar'],
  },
  outro: {
    mimes: PDF_E_IMAGENS,
    tamanhoMaximoBytes: DEZ_MB * MB,
    envio: ['organizacao.gerenciar'],
    leitura: ['cadastros.ver'],
  },
  exportacao: { mimes: [], tamanhoMaximoBytes: 0, envio: null, leitura: [] },
};

export type MotivoRecusa = 'origem_nao_permitida' | 'sem_permissao' | 'tipo_nao_aceito' | 'grande_demais';

/** Quem pergunta: o `Ator.pode` da sessão. */
export type Pode = (permissao: Permissao) => boolean;

export interface PedidoDeEnvioDeArquivo {
  readonly categoria: CategoriaArquivo;
  readonly mime: MimeAceito;
  readonly tamanhoBytes: number;
  readonly pode: Pode;
}

export interface DadosDaChave {
  readonly organizacaoId: string;
  readonly categoria: CategoriaArquivo;
  readonly mime: MimeAceito;
  readonly id: string;
  readonly agora: Date;
}

function algumaDelas(permissoes: readonly Permissao[], pode: Pode): boolean {
  return permissoes.some((permissao) => pode(permissao));
}

/**
 * Política de arquivos (D40): tipo, tamanho e quem envia e lê cada categoria. A chave segue
 * `org/<org_id>/<categoria>/<aaaa>/<mm>/<id>.<ext>`: o prefixo é o tenant e o nome que o usuário
 * mandou nunca entra.
 */
export class PoliticaDeArquivos {
  regra(categoria: CategoriaArquivo): RegraDaCategoria {
    return REGRAS[categoria];
  }

  recusaDoEnvio(pedido: PedidoDeEnvioDeArquivo): MotivoRecusa | null {
    const regra = REGRAS[pedido.categoria];
    if (regra.envio === null) return 'origem_nao_permitida';
    if (!algumaDelas(regra.envio, pedido.pode)) return 'sem_permissao';
    if (!regra.mimes.includes(pedido.mime)) return 'tipo_nao_aceito';
    return pedido.tamanhoBytes > regra.tamanhoMaximoBytes ? 'grande_demais' : null;
  }

  podeEnviar(categoria: CategoriaArquivo, pode: Pode): boolean {
    const { envio } = REGRAS[categoria];
    return envio !== null && algumaDelas(envio, pode);
  }

  podeLer(categoria: CategoriaArquivo, pode: Pode): boolean {
    return algumaDelas(REGRAS[categoria].leitura, pode);
  }

  chave(dados: DadosDaChave): string {
    const { organizacaoId, categoria, mime, id, agora } = dados;
    const ano = String(agora.getUTCFullYear());
    const mes = String(agora.getUTCMonth() + 1).padStart(DIGITOS_DO_MES, '0');
    return `org/${organizacaoId}/${categoria}/${ano}/${mes}/${id}.${EXTENSAO[mime]}`;
  }
}

const CONJUNTO_CATEGORIAS: ReadonlySet<string> = new Set(CATEGORIAS_ARQUIVO);
const CONJUNTO_MIMES: ReadonlySet<string> = new Set(MIMES_ACEITOS);

/** O texto do banco é uma categoria conhecida (o CHECK garante; aqui, para o tipo). */
export function ehCategoriaArquivo(valor: string): valor is CategoriaArquivo {
  return CONJUNTO_CATEGORIAS.has(valor);
}

export function ehMimeAceito(valor: string): valor is MimeAceito {
  return CONJUNTO_MIMES.has(valor);
}
