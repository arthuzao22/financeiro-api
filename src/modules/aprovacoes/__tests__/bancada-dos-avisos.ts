import { montarAvisosPorAssunto } from '../../../composicao/avisos-de-aprovacao.js';
import type { DecisaoRegistrada } from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import type { DadosDoNivel } from '../../../domain/aprovacoes/nivel.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import {
  VinculosDaEmpresaRepository,
  type VinculoDaEmpresa,
} from '../../equipe/repositories/vinculos-da-empresa.repository.js';
import { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { Aviso } from '../../notificacoes/services/notificacoes.service.js';
import { AvisarAprovacoes } from '../eventos/avisar-aprovacoes.destino.js';
import { GravadorDeAvisos } from '../eventos/gravador-de-avisos.js';
import type { SolicitacaoParaAvisos } from '../repositories/central-de-aprovacoes.repository.js';
import type { SolicitacaoLida } from '../repositories/solicitacoes.repository.js';

/**
 * O destino dos avisos com os avisos, o motor e as permissões reais e só os repositórios falsos. As pessoas
 * são as dos cenários da S5.6c: Caio (operador) cria; Ana, Bia e Davi aprovam; Eva e Fábio administram.
 */

export const EMPRESA = '019b0000-0000-7000-8000-000000000001';
export const SOLICITACAO = '019b0000-0000-7000-8000-000000000002';
export const TITULO = '019b0000-0000-7000-8000-000000000003';
const PARCELA = '019b0000-0000-7000-8000-000000000004';

const PESSOAS = {
  caio: '019b0000-0000-7000-8000-0000000000c0',
  ana: '019b0000-0000-7000-8000-0000000000a0',
  bia: '019b0000-0000-7000-8000-0000000000b0',
  davi: '019b0000-0000-7000-8000-0000000000d0',
  eva: '019b0000-0000-7000-8000-0000000000e0',
  fabio: '019b0000-0000-7000-8000-0000000000f0',
} as const;
export type Nome = keyof typeof PESSOAS;
export const idDe = (nome: Nome): string => PESSOAS[nome];
const TODOS = ['caio', 'ana', 'bia', 'davi', 'eva', 'fabio'] as const;
const nomeDe = (id: string): string => TODOS.find((nome) => PESSOAS[nome] === id) ?? id;

const PAPEL = {
  caio: 'operador',
  ana: 'aprovador',
  bia: 'aprovador',
  davi: 'aprovador',
  eva: 'admin_empresa',
  fabio: 'admin_empresa',
} as const;

/** Pessoas nomeadas, ou o papel do nível, e o mínimo (padrão 1). */
export type NivelDaCena = readonly [quem: readonly Nome[] | 'aprovador', minimo?: number];

export interface CenaDosAvisos {
  readonly niveis: readonly NivelDaCena[];
  readonly nivelAtual?: number;
  readonly criador?: Nome;
  readonly editores?: readonly Nome[];
  /** Quem aprovou cada nível. */
  readonly aprovaram?: readonly (readonly [nivel: number, quem: Nome])[];
  readonly status?: SolicitacaoLida['status'];
  readonly descricao?: string;
  /** Quem pediu o excesso, na ordem; sem isto, a solicitação é do título. */
  readonly pediram?: readonly Nome[];
  /** Uma mudança do título derrubou o teto depois da aprovação. */
  readonly tetoDerrubado?: boolean;
  /** O número da parcela do excesso (padrão 2). */
  readonly parcela?: number;
  /** Mudanças no vínculo de cada um; `null` tira a pessoa da empresa. */
  readonly vinculos?: Partial<Record<Nome, Partial<VinculoDaEmpresa> | null>>;
}

const nivelDoRetrato = ([quem, aprovacoesMinimas = 1]: NivelDaCena, i: number): DadosDoNivel => ({
  ordem: i + 1,
  aprovacoesMinimas,
  usuarioIds: quem === 'aprovador' ? [] : quem.map(idDe),
  papel: quem === 'aprovador' ? quem : null,
});

/** O motivo e o pedido de excesso, ou a solicitação do título. */
function assuntoDa(cena: CenaDosAvisos): Pick<SolicitacaoLida, 'motivo' | 'excesso'> {
  const { pediram, parcela = 2, tetoDerrubado = false } = cena;
  if (pediram === undefined) return { motivo: 'criacao', excesso: null };
  const tetoDerrubadoEm = tetoDerrubado ? '2026-12-23T12:00:00.000Z' : null;
  return { motivo: 'excesso_na_baixa', excesso: { ...excessoDe(pediram, parcela), tetoDerrubadoEm } };
}

const excessoDe = (
  pediram: readonly Nome[],
  numero: number,
): Omit<NonNullable<SolicitacaoLida['excesso']>, 'tetoDerrubadoEm'> => ({
  parcela: { id: PARCELA, numero, vencimento: '2027-03-10', valor: Dinheiro.deTexto('9000.00') },
  previsto: Dinheiro.deTexto('90.00'),
  limite: Dinheiro.deTexto('120.00'),
  teto: Dinheiro.deTexto('345.67'),
  solicitantesIds: pediram.map(idDe),
});

export function lidaDe(cena: CenaDosAvisos): SolicitacaoParaAvisos {
  const { niveis, nivelAtual = 1, criador = 'caio', editores = [], aprovaram = [] } = cena;
  return {
    solicitacao: {
      id: SOLICITACAO,
      versao: 1,
      tituloId: TITULO,
      status: cena.status ?? 'pendente',
      abertaEm: new Date('2026-12-22T12:00:00Z'),
      alcada: { regra: { id: 'regra', nome: 'Alçada' }, niveis: niveis.map(nivelDoRetrato), nivelAtual },
      ...assuntoDa(cena),
    },
    decisoes: aprovaram.map(([nivel, quem]): DecisaoRegistrada => ({
      nivel,
      usuarioId: idDe(quem),
      decisao: 'aprovar',
    })),
    titulo: {
      descricao: cena.descricao ?? 'Campanha',
      criadorId: idDe(criador),
      editoresSensiveisIds: editores.map(idDe),
    },
  };
}

export function vinculosDe({ vinculos = {} }: Pick<CenaDosAvisos, 'vinculos'>): VinculoDaEmpresa[] {
  return TODOS.filter((nome) => vinculos[nome] !== null).map((nome) => ({
    usuarioId: idDe(nome),
    nome,
    papel: PAPEL[nome],
    ativo: true,
    suspenso: false,
    permissoesExtra: [],
    permissoesNegadas: [],
    ...vinculos[nome],
  }));
}

export const SUSPENSO = { ativo: false, suspenso: true } as const;

export interface AvisoGravado extends Aviso {
  readonly para: readonly string[];
  readonly organizacaoId: string | null;
}

export interface BancadaDosAvisos {
  readonly destino: AvisarAprovacoes;
  readonly gravador: GravadorDeAvisos;
  readonly gravados: AvisoGravado[];
  /** Empresa e solicitação de cada leitura, e quantas transações abriu. */
  readonly leituras: unknown[];
  readonly transacoes: unknown[];
}

/** `null`: a solicitação não é da empresa do evento. */
export function montarBancadaDosAvisos(cena: CenaDosAvisos | null): BancadaDosAvisos {
  const [gravados, leituras, transacoes]: [AvisoGravado[], unknown[], unknown[]] = [[], [], []];
  const banco = new Banco('postgresql://inerte:1/nenhum');
  const tx = txInerte();
  banco.comSistema = async (operacao) => {
    transacoes.push('comSistema');
    return operacao(tx);
  };
  const repositorio = new VinculosDaEmpresaRepository();
  repositorio.listar = async (_tx, organizacaoId) => {
    leituras.push(organizacaoId);
    return Promise.resolve(vinculosDe(cena ?? {}));
  };
  const gravador = new GravadorDeAvisos({
    central: {
      paraAvisos: async (_tx, chave) => {
        leituras.push(chave);
        return Promise.resolve(cena === null ? null : lidaDe(cena));
      },
    },
    vinculos: new VinculosDaEmpresaService(repositorio),
    notificacoes: {
      notificar: async (_tx, { organizacaoId, usuarioIds }, aviso) =>
        Promise.resolve(gravados.push({ ...aviso, organizacaoId, para: usuarioIds.map(nomeDe) })),
    },
  });
  const destino = new AvisarAprovacoes({ banco, avisos: montarAvisosPorAssunto(), gravador });
  return { destino, gravador, gravados, leituras, transacoes };
}

const evento = (tipo: string, payload: object): EventoDoOutbox => ({
  id: 7n,
  organizacaoId: EMPRESA,
  tipo,
  agregadoTipo: 'aprovacao',
  agregadoId: SOLICITACAO,
  payload,
});

export const aberta = (motivo = 'criacao', autor: Nome = 'caio'): EventoDoOutbox =>
  evento('aprovacao.aberta', { motivo, autorId: idDe(autor) });
export const mudou = (acao: string): EventoDoOutbox =>
  evento('aprovacao.status_alterado', { acao, de: 'pendente', para: 'pendente' });
