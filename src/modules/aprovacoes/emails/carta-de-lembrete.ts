import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import { nomeDaEmpresaNoEmail } from '../../../shared/texto/nome-da-empresa-no-email.js';

export interface DadosDoLembrete {
  readonly email: string;
  readonly empresa: string;
  /** Sempre 1 ou mais. */
  readonly quantas: number;
  readonly maisAntiga: Date;
}

const CAMINHO_DA_CENTRAL = '/aprovacoes';

/** O dia em Brasília, dd/mm/aaaa. */
function diaDe(instante: Date): string {
  return DataDeNegocio.hoje(instante).paraTexto().split('-').reverse().join('/');
}

/**
 * O resumo diário das aprovações (S5.6e, D66 b), em texto puro: a empresa, quantos títulos esperam a pessoa e
 * desde quando. Nunca valor, fornecedor, descrição nem nome de pessoa.
 */
export class CartaDeLembrete {
  constructor(private readonly webOrigem: string) {}

  escrever({ email, empresa, quantas, maisAntiga }: DadosDoLembrete): Email {
    const nome = nomeDaEmpresaNoEmail(empresa);
    const um = quantas === 1;
    const esperam = um ? '1 título aguarda' : `${String(quantas)} títulos aguardam`;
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
