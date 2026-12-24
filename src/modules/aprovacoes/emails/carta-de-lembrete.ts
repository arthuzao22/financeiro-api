import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import { nomeDaEmpresaNoEmail } from '../../../shared/texto/nome-da-empresa-no-email.js';
import type { PendentesPorAssunto } from '../repositories/central-de-aprovacoes.repository.js';

export interface DadosDoLembrete {
  readonly email: string;
  readonly empresa: string;
  /** Somam sempre 1 ou mais. */
  readonly porAssunto: PendentesPorAssunto;
  readonly maisAntiga: Date;
}

type Contagem = (quantas: number) => string;

const TITULOS: Contagem = (n) => (n === 1 ? '1 título' : `${String(n)} títulos`);
const EXCESSOS: Contagem = (n) =>
  `${n === 1 ? '1 pedido' : `${String(n)} pedidos`} de excesso de multa e juros`;

const CAMINHO_DA_CENTRAL = '/aprovacoes';

/** O dia em Brasília, dd/mm/aaaa. */
function diaDe(instante: Date): string {
  return DataDeNegocio.hoje(instante).paraTexto().split('-').reverse().join('/');
}

/** "2 títulos e 1 pedido de excesso de multa e juros"; o que está em zero não aparece. */
function oQueEspera({ titulo, excesso }: PendentesPorAssunto): string {
  const partes = [
    { quantas: titulo, contar: TITULOS },
    { quantas: excesso, contar: EXCESSOS },
  ];
  return partes
    .filter(({ quantas }) => quantas > 0)
    .map(({ quantas, contar }) => contar(quantas))
    .join(' e ');
}

/**
 * O resumo diário das aprovações (S5.6e, D66 b), em texto puro: a empresa, quantos títulos e pedidos de
 * excesso esperam a pessoa e desde quando. Nunca valor, fornecedor, descrição nem nome de pessoa.
 */
export class CartaDeLembrete {
  constructor(private readonly webOrigem: string) {}

  escrever({ email, empresa, porAssunto, maisAntiga }: DadosDoLembrete): Email {
    const nome = nomeDaEmpresaNoEmail(empresa);
    const um = porAssunto.titulo + porAssunto.excesso === 1;
    const esperam = `${oQueEspera(porAssunto)} ${um ? 'aguarda' : 'aguardam'}`;
    const desde = `${um ? 'Ele espera' : 'O mais antigo espera'} desde ${diaDe(maisAntiga)}.`;
    return {
      para: email,
      assunto: `${nome}: ${esperam} a sua aprovação`,
      texto:
        `${nome}: ${esperam} a sua aprovação no ZFlow. ${desde}\n\n` +
        `Para aprovar ou rejeitar, abra a central de aprovações:\n${this.link()}\n\n` +
        'Se você participa de mais de uma empresa, confira se esta é a que está aberta no painel.',
    };
  }

  private link(): string {
    return new URL(CAMINHO_DA_CENTRAL, this.webOrigem).toString();
  }
}
