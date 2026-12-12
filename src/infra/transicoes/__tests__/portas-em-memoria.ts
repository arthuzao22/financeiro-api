import { ErroConflito } from '../../../shared/errors/index.js';
import type {
  EventoDeDominio,
  MudancaDeStatus,
  PublicadorDeEventos,
  RegistradorDeAuditoria,
  RegistroDeAuditoria,
  RepositorioDeEstado,
  StatusAtual,
} from '../portas.js';
import type { AlvoTransicao } from '../tabelas-com-estado.js';

/** Transação de mentira: os fakes só conferem que receberam a mesma. */
export const tx = { transacao: 'tx-de-teste' } as const;
export type TxFake = typeof tx;

export const ORGANIZACAO_ID = '0193a1b2-0000-7000-8000-000000000001';
export const EXEMPLO_ID = '0193a1b2-0000-7000-8000-0000000000e1';
export const ALVO: AlvoTransicao<'exemplos'> = { tabela: 'exemplos', id: EXEMPLO_ID };

interface Opcoes {
  readonly status: string;
  readonly versao: number;
  /** Simula outra requisição que mudou a linha entre a leitura e o UPDATE. */
  readonly corridaNoUpdate?: boolean;
}

/** Portas do ExecutorDeTransicao em memória, registrando a ordem das chamadas. */
export function portasEmMemoria(opcoes: Opcoes): {
  readonly repositorio: RepositorioDeEstado<TxFake, 'exemplos'>;
  readonly auditor: RegistradorDeAuditoria<TxFake>;
  readonly outbox: PublicadorDeEventos<TxFake>;
  readonly chamadas: string[];
  readonly mudancas: MudancaDeStatus[];
  readonly auditorias: RegistroDeAuditoria[];
  readonly eventos: EventoDeDominio[];
  readonly transacoes: unknown[];
} {
  const chamadas: string[] = [];
  const mudancas: MudancaDeStatus[] = [];
  const auditorias: RegistroDeAuditoria[] = [];
  const eventos: EventoDeDominio[] = [];
  const transacoes: unknown[] = [];
  const linha: StatusAtual = { status: opcoes.status, organizacaoId: ORGANIZACAO_ID, versao: opcoes.versao };
  const repositorio: RepositorioDeEstado<TxFake, 'exemplos'> = {
    lerStatus: (transacao) => {
      chamadas.push('lerStatus');
      transacoes.push(transacao);
      return Promise.resolve(linha);
    },
    mudarStatus: (transacao, _alvo, mudanca) => {
      chamadas.push('mudarStatus');
      transacoes.push(transacao);
      if (opcoes.corridaNoUpdate === true) {
        return Promise.reject(
          new ErroConflito('estado_alterado', { de: mudanca.de, versao: mudanca.versao }),
        );
      }
      mudancas.push(mudanca);
      return Promise.resolve();
    },
  };
  const auditor: RegistradorDeAuditoria<TxFake> = {
    registrar: (transacao, registro) => {
      chamadas.push('auditar');
      transacoes.push(transacao);
      auditorias.push(registro);
      return Promise.resolve();
    },
  };
  const outbox: PublicadorDeEventos<TxFake> = {
    publicar: (transacao, evento) => {
      chamadas.push('publicar');
      transacoes.push(transacao);
      eventos.push(evento);
      return Promise.resolve();
    },
  };
  return { repositorio, auditor, outbox, chamadas, mudancas, auditorias, eventos, transacoes };
}
