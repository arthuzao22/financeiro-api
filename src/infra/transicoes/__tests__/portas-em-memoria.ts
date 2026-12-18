import { ErroConflito } from '../../../shared/errors/index.js';
import type {
  EventoDeDominio,
  MudancaDeStatus,
  MudancaEmLote,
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
  /** Linhas do lote que não estão em `status`/`versao` (`null` = não existe). */
  readonly linhas?: Readonly<Record<string, Pick<StatusAtual, 'status' | 'versao'> | null>>;
}

/** Portas do ExecutorDeTransicao em memória, registrando a ordem das chamadas. */
export function portasEmMemoria(opcoes: Opcoes): {
  readonly repositorio: RepositorioDeEstado<TxFake, 'exemplos'>;
  readonly auditor: RegistradorDeAuditoria<TxFake>;
  readonly outbox: PublicadorDeEventos<TxFake>;
  readonly chamadas: string[];
  readonly mudancas: MudancaDeStatus[];
  readonly lotes: MudancaEmLote[];
  readonly auditorias: RegistroDeAuditoria[];
  readonly eventos: EventoDeDominio[];
  readonly transacoes: unknown[];
} {
  const chamadas: string[] = [];
  const mudancas: MudancaDeStatus[] = [];
  const lotes: MudancaEmLote[] = [];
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
    lerStatusEmLote: (transacao, _tabela, ids) => {
      chamadas.push('lerStatusEmLote');
      transacoes.push(transacao);
      const lidas = ids.flatMap((id): [string, StatusAtual][] => {
        const propria = opcoes.linhas?.[id];
        return propria === null ? [] : [[id, { ...linha, ...propria }]];
      });
      return Promise.resolve(new Map(lidas));
    },
    mudarStatusEmLote: (transacao, _tabela, lote) => {
      chamadas.push('mudarStatusEmLote');
      transacoes.push(transacao);
      if (opcoes.corridaNoUpdate === true) return Promise.reject(new ErroConflito('estado_alterado'));
      lotes.push(lote);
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
    registrarLote: (transacao, registros) => {
      chamadas.push('auditarLote');
      transacoes.push(transacao);
      auditorias.push(...registros);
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
    publicarLote: (transacao, publicados) => {
      chamadas.push('publicarLote');
      transacoes.push(transacao);
      eventos.push(...publicados);
      return Promise.resolve();
    },
  };
  return { repositorio, auditor, outbox, chamadas, mudancas, lotes, auditorias, eventos, transacoes };
}
