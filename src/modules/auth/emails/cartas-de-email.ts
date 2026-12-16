import type { Email } from '../../../infra/email/enviador-de-email.js';

export interface DadosConvite {
  readonly email: string;
  /** Nome fantasia da empresa que convidou (vai limpo e cortado para o assunto e o texto). */
  readonly organizacao: string;
}

/** Teto do nome da empresa no assunto e no texto do convite. */
const TAMANHO_MAXIMO_NOME_NO_EMAIL = 80;
const RETICENCIAS = '…';
const EMPRESA_SEM_NOME = 'Uma empresa';
/** Controle (Cc), formatação invisível (Cf) e separadores de linha/parágrafo: viram espaço. */
const CONTROLE_OU_INVISIVEL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;
const ESPACOS = /\s+/g;
/** Ponto (comum, largo ou ideográfico) entre letras ou dígitos: o "." de `exemplo.com`. */
const PONTO_DE_DOMINIO = /(?<=[\p{L}\p{N}])[.．。｡](?=[\p{L}\p{N}])/gu;
/** U+2024 (one dot leader): parece um ponto, mas nenhum cliente de e-mail o lê como domínio. */
const PONTO_NEUTRO = '\u2024';
/** Barras viram U+2215 (division slash): `https://x/y` deixa de ser link. */
const BARRAS = /[/\\]/g;
const BARRA_NEUTRA = '\u2215';
/** Aspas duplas viram simples: o nome vai entre aspas duplas no texto. */
const ASPAS_DUPLAS = /["“”]/g;
const ASPA_SIMPLES = "'";
/** Corta por grafema (emoji e acento combinado não se partem). */
const GRAFEMAS = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });

function cortar(texto: string): string {
  const letras = Array.from(GRAFEMAS.segment(texto), (pedaco) => pedaco.segment);
  if (letras.length <= TAMANHO_MAXIMO_NOME_NO_EMAIL) return texto;
  return `${letras
    .slice(0, TAMANHO_MAXIMO_NOME_NO_EMAIL - 1)
    .join('')
    .trimEnd()}${RETICENCIAS}`;
}

/**
 * Nome da empresa como entra no e-mail (pendência S1.4 (c), D32): sem quebra de linha nem
 * caractere invisível (o assunto é cabeçalho), espaços colapsados, trecho com cara de domínio ou
 * URL neutralizado (ponto entre letras vira U+2024, barra vira U+2215) e no máximo 80
 * grafemas, entre aspas duplas. O e-mail é texto puro: não há HTML a escapar.
 */
function nomeDaEmpresaNoEmail(nome: string): string {
  const limpo = nome
    .replace(CONTROLE_OU_INVISIVEL, ' ')
    .replace(ESPACOS, ' ')
    .replace(PONTO_DE_DOMINIO, PONTO_NEUTRO)
    .replace(BARRAS, BARRA_NEUTRA)
    .replace(ASPAS_DUPLAS, ASPA_SIMPLES)
    .trim();
  return limpo === '' ? EMPRESA_SEM_NOME : `"${cortar(limpo)}"`;
}

/** Fecho dos dois convites: quem não conhece a empresa sabe que pode ignorar. */
const SE_NAO_RECONHECE = 'Se não reconhece esta empresa, ignore este e-mail: nada muda para você.';

/** Prazos citados nos textos (vêm da `PoliticaDeTokenSenha` e da `PoliticaDeBloqueio`). */
export interface ValidadesDosLinks {
  readonly redefinicaoMinutos: number;
  readonly conviteHoras: number;
  /** Link de verificação do e-mail do autocadastro (S2.5). */
  readonly verificacaoHoras: number;
  readonly bloqueioMinutos: number;
  readonly falhasParaBloquear: number;
}

/**
 * Textos dos e-mails de autenticação (adaptados do ZGo). Os links apontam para o painel
 * (`WEB_ORIGEM`), com o token na query: `/redefinir-senha?token=` e `/aceitar-convite?token=`.
 */
export class CartasDeEmail {
  constructor(
    private readonly webOrigem: string,
    private readonly validades: ValidadesDosLinks,
  ) {}

  redefinicao(email: string, token: string): Email {
    const link = this.link('/redefinir-senha', token);
    const { redefinicaoMinutos } = this.validades;
    return {
      para: email,
      assunto: 'Redefinição de senha',
      texto:
        `Recebemos um pedido para redefinir sua senha do ZFlow.\n\n` +
        `Use o link abaixo em até ${String(redefinicaoMinutos)} minutos:\n${link}\n\n` +
        'Se não foi você, ignore este e-mail: sua senha continua a mesma.',
    };
  }

  /** S1.7: convite para quem ainda não tem conta (define a senha ao aceitar). */
  convite(dados: DadosConvite, token: string): Email {
    const link = this.link('/aceitar-convite', token);
    const organizacao = nomeDaEmpresaNoEmail(dados.organizacao);
    return {
      para: dados.email,
      assunto: `Convite de ${organizacao}`,
      texto:
        `${organizacao} convidou você para o ZFlow.\n\n` +
        `Crie sua senha e aceite em até ${String(this.validades.conviteHoras)} horas:\n${link}\n\n` +
        SE_NAO_RECONHECE,
    };
  }

  /** S1.7: convite para quem já tem conta: entra com a senha de sempre e aceita (rota logada). */
  conviteComConta(dados: DadosConvite, token: string): Email {
    const link = this.link('/aceitar-convite', token);
    const organizacao = nomeDaEmpresaNoEmail(dados.organizacao);
    return {
      para: dados.email,
      assunto: `Convite de ${organizacao}`,
      texto:
        `${organizacao} convidou você para a equipe dela no ZFlow.\n\n` +
        `Entre com a sua conta e aceite em até ${String(this.validades.conviteHoras)} horas:\n${link}\n\n` +
        SE_NAO_RECONHECE,
    };
  }

  /**
   * S2.5: autocadastro novo. O link confirma o e-mail e define a senha (`/confirmar-cadastro`).
   * O nome da empresa veio de um formulário público: entra limpo, como no convite.
   */
  verificacaoDeCadastro(dados: DadosConvite, token: string): Email {
    const link = this.link('/confirmar-cadastro', token);
    const organizacao = nomeDaEmpresaNoEmail(dados.organizacao);
    return {
      para: dados.email,
      assunto: 'Confirme seu cadastro no ZFlow',
      texto:
        `Recebemos o cadastro de ${organizacao} no ZFlow com este e-mail.\n\n` +
        `Confirme o e-mail e crie sua senha em até ${String(this.validades.verificacaoHoras)} horas:\n` +
        `${link}\n\nDepois disso, a Zanart analisa o cadastro e avisa quando a empresa for liberada.\n\n` +
        'Se não foi você, ignore este e-mail: nada será liberado sem a confirmação.',
    };
  }

  /** S2.5: alguém tentou um autocadastro com este e-mail, que já tem conta. Sem dados do pedido. */
  cadastroContaExistente(email: string): Email {
    const entrar = new URL('/login', this.webOrigem).toString();
    const esqueci = new URL('/esqueci-senha', this.webOrigem).toString();
    return {
      para: email,
      assunto: 'Você já tem uma conta no ZFlow',
      texto:
        'Recebemos um pedido de cadastro de empresa com este e-mail, mas ele já tem uma conta no ZFlow.\n\n' +
        `Entre com a sua senha:\n${entrar}\n\nSe esqueceu a senha, peça um link novo:\n${esqueci}\n\n` +
        'Se não foi você, ignore este e-mail: nada mudou na sua conta.',
    };
  }

  /**
   * S2.5: o CPF/CNPJ informado já pertence a uma empresa no ZFlow. Texto neutro: não diz que o
   * documento já é cliente nem repete dados do pedido (quem digita o documento de outro não descobre
   * nada pelo e-mail).
   */
  cadastroDocumentoExistente(email: string): Email {
    return {
      para: email,
      assunto: 'Não foi possível concluir o cadastro no ZFlow',
      texto:
        'Não foi possível concluir o cadastro com os dados informados. Se precisar de ajuda, fale com a ' +
        'Zanart.\n\nSe não foi você, ignore este e-mail.',
    };
  }

  /** D28: a 5ª falha seguida de login bloqueou a conta. */
  contaBloqueada(email: string): Email {
    const link = new URL('/esqueci-senha', this.webOrigem).toString();
    const { falhasParaBloquear, bloqueioMinutos } = this.validades;
    return {
      para: email,
      assunto: 'Sua conta foi bloqueada temporariamente',
      texto:
        `Houve ${String(falhasParaBloquear)} tentativas seguidas de entrar na sua conta do ZFlow com a senha ` +
        `errada. Por segurança, o acesso ficou bloqueado por ${String(bloqueioMinutos)} minutos.\n\n` +
        `Se não foi você, redefina sua senha agora (isso também desbloqueia a conta):\n${link}`,
    };
  }

  private link(caminho: string, token: string): string {
    const url = new URL(caminho, this.webOrigem);
    url.searchParams.set('token', token);
    return url.toString();
  }
}
