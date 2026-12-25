import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { montarAlcada } from '../../../composicao/aprovacoes.js';
import { montarExecutorDeTransicao } from '../../../composicao/transicoes.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import {
  dono,
  inserirAnalitica,
  inserirCategoria,
  inserirCentro,
  inserirConta,
  inserirPessoa,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { inserirTituloCompleto, levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { ConjuntoDeRegras } from '../../../shared/validators/conjunto-de-regras.js';
import { SolicitacoesRepository } from '../../aprovacoes/repositories/solicitacoes.repository.js';
import { RegistroDaAbertura } from '../../aprovacoes/services/registro-da-abertura.js';
import { SolicitacoesService } from '../../aprovacoes/services/solicitacoes.service.js';
import { banco, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { TituloMapper } from '../mappers/titulo.mapper.js';
import { ParcelasRepository } from '../repositories/parcelas.repository.js';
import { RateiosRepository } from '../repositories/rateios.repository.js';
import { ReferenciasDoTituloRepository } from '../repositories/referencias-do-titulo.repository.js';
import { TitulosRepository } from '../repositories/titulos.repository.js';
import { CategoriasAnaliticasAtivasRegra } from '../regras/categorias-analiticas-ativas.regra.js';
import { CentrosDeCustoAtivosRegra } from '../regras/centros-de-custo-ativos.regra.js';
import { ContaPrevistaAtivaRegra } from '../regras/conta-prevista-ativa.regra.js';
import type { ContextoDasReferencias } from '../regras/contexto-das-referencias.js';
import { PessoaAtivaRegra } from '../regras/pessoa-ativa.regra.js';
import { DuplicidadeDeTituloService } from '../services/duplicidade-de-titulo.service.js';
import { TitulosService } from '../services/titulos.service.js';
import { CriarTituloValidator } from '../validators/criar-titulo.validator.js';
import { ROTA, type Referencias } from './cenario-de-titulos.js';

/**
 * Apoio das bordas de POST /titulos (S4.3, QA): pedido com chave escolhida, contagens por empresa
 * (título, parcela, rateio, auditoria), parcelas existentes gravadas direto (RN-07b: liquidada,
 * cancelada, rejeitado...) e o service da composição com relógio fixo ou sem a conferência prévia
 * da RN-07a (para provar o 23505 do banco).
 */

export async function criarComChave(
  app: Express,
  sessao: SessaoWeb,
  pedido: { readonly corpo: object; readonly chave: string },
): Promise<Response> {
  return request(app)
    .post(ROTA)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', pedido.chave)
    .send(pedido.corpo);
}

export const chave = (): string => novaChave('titulos');

export interface Contagens {
  readonly titulos: number;
  readonly parcelas: number;
  readonly rateios: number;
  readonly auditorias: number;
}

/** Tudo o que a criação grava, contado só na empresa (nunca linhas globais). */
export async function contagensDa(organizacaoId: string): Promise<Contagens> {
  const { rows } = await dono.query<Contagens>(
    `select (select count(*)::int from titulos where organizacao_id = $1) as titulos,
            (select count(*)::int from parcelas where organizacao_id = $1) as parcelas,
            (select count(*)::int from titulo_rateios where organizacao_id = $1) as rateios,
            (select count(*)::int from auditoria_logs where organizacao_id = $1 and entidade_tipo = 'titulo')
              as auditorias`,
    [organizacaoId],
  );
  const [linha] = rows;
  if (linha === undefined) throw new Error('contagem vazia');
  return linha;
}

export const NADA: Contagens = { titulos: 0, parcelas: 0, rateios: 0, auditorias: 0 };

export interface Existente {
  readonly tituloId: string;
  readonly parcelaId: string;
}

export interface OpcoesDoExistente {
  readonly tipo?: 'pagar' | 'receber';
  readonly pessoaId?: string;
  readonly valor?: string;
  readonly vencimento?: string;
  /** Estado final: em aprovação só depois de gravada a parcela (o banco protege o que está em aprovação). */
  readonly status?: 'aberto' | 'aguardando_aprovacao';
  readonly linhaDigitavel?: string | null;
  readonly descricao?: string;
}

const PADRAO_DO_EXISTENTE = {
  tipo: 'pagar',
  valor: '1000.00',
  vencimento: '2027-03-10',
  status: 'aberto',
  linhaDigitavel: null,
  descricao: 'Existente',
} as const;

/** Título existente com uma parcela, gravado como dono (RN-07b: padrão pagar, 1000.00 em 10/03/2027). */
export async function existente(ref: Referencias, opcoes: OpcoesDoExistente = {}): Promise<Existente> {
  const o = { ...PADRAO_DO_EXISTENTE, pessoaId: ref.pessoaId, ...opcoes };
  const { id: tituloId, parcelas } = await inserirTituloCompleto({
    organizacaoId: ref.empresa,
    pessoaId: o.pessoaId,
    criadoPor: ref.usuarioId,
    tipo: o.tipo,
    valorTotal: o.valor,
    linhaDigitavel: o.linhaDigitavel,
    descricao: o.descricao,
    categoriaId: ref.categorias[0],
    parcelas: [{ valor: o.valor, vencimento: o.vencimento }],
  });
  if (o.status !== 'aberto') await levarTituloA(tituloId, o.status);
  return { tituloId, parcelaId: parcelas[0] ?? '' };
}

/** Uma parcela de `valor` em `vencimento`, uma categoria. */
export function corpoDe(ref: Referencias, valor: string, vencimento: string): Record<string, unknown> {
  return {
    tipo: 'pagar',
    pessoaId: ref.pessoaId,
    descricao: 'Compra de insumos',
    competencia: '2027-03',
    parcelamento: { modo: 'manual', parcelas: [{ valor, vencimento }] },
    rateio: { modo: 'valor', linhas: [{ categoriaId: ref.categorias[0], valor }] },
  };
}

export const referenciasExtras = {
  pessoaInativa: async (ref: Referencias): Promise<string> =>
    inserirPessoa({ organizacaoId: ref.empresa, ehFornecedor: true, ativo: false }),
  outraPessoa: async (ref: Referencias): Promise<string> =>
    inserirPessoa({ organizacaoId: ref.empresa, ehFornecedor: true }),
  categoriaInativa: async (ref: Referencias): Promise<string> =>
    inserirAnalitica({ organizacaoId: ref.empresa, ativo: false }),
  categoriaSintetica: async (ref: Referencias): Promise<string> =>
    inserirCategoria({ organizacaoId: ref.empresa }),
  categoriaDeReceita: async (ref: Referencias): Promise<string> =>
    inserirAnalitica({ organizacaoId: ref.empresa, natureza: 'receita' }),
  centroInativo: async (ref: Referencias): Promise<string> =>
    inserirCentro({ organizacaoId: ref.empresa, ativo: false }),
  contaInativa: async (ref: Referencias): Promise<string> =>
    inserirConta({ organizacaoId: ref.empresa, ativo: false }),
};

export interface OpcoesDoService {
  /** Relógio fixo (a composição usa `new Date()`). */
  readonly agora?: () => Date;
  /** Sem a conferência prévia da RN-07a: só o índice único do banco barra a linha repetida. */
  readonly semConferirLinha?: boolean;
  /** Auditor do título e da solicitação (ex.: um que falha no meio, S5.4). */
  readonly auditor?: Auditor;
}

function regras(): ConjuntoDeRegras<ContextoDasReferencias> {
  const referencias = new ReferenciasDoTituloRepository();
  return new ConjuntoDeRegras<ContextoDasReferencias>([
    new PessoaAtivaRegra(referencias),
    new CategoriasAnaliticasAtivasRegra(referencias),
    new CentrosDeCustoAtivosRegra(referencias),
    new ContaPrevistaAtivaRegra(referencias),
  ]);
}

/** Mesma montagem de `src/composicao/titulos.ts`, com as peças trocáveis do teste. */
export function serviceDeTitulos(opcoes: OpcoesDoService = {}): TitulosService {
  const titulos = new TitulosRepository();
  if (opcoes.semConferirLinha === true) titulos.linhaEmUso = async () => Promise.resolve(false);
  const parcelas = new ParcelasRepository();
  const auditor = opcoes.auditor ?? new Auditor();
  return new TitulosService({
    banco,
    titulos,
    parcelas,
    rateios: new RateiosRepository(),
    regras: regras(),
    duplicidade: new DuplicidadeDeTituloService(titulos, parcelas),
    alcada: montarAlcada({ banco }),
    solicitacoes: new SolicitacoesService({
      solicitacoes: new SolicitacoesRepository(),
      executor: montarExecutorDeTransicao(),
      auditor,
      abertura: new RegistroDaAbertura({ auditor, outbox: new OutboxPublisher() }),
    }),
    fuso: new FusoDaEmpresaRepository(),
    mapper: new TituloMapper(),
    auditor,
    agora: opcoes.agora ?? (() => new Date()),
  });
}

export function atorDe(ref: Referencias, papel: Papel = 'admin_empresa'): Ator {
  return Ator.doVinculo(
    { usuarioId: ref.usuarioId, organizacaoId: ref.empresa, papel },
    ModulosAtivos.semAssinatura(),
  );
}

export const ORIGEM = { ip: null, userAgent: null, requestId: null } as const;

const validador = new CriarTituloValidator();

/** Cria pelo service (sem HTTP), com o corpo passando pelo validator real. */
export async function criarPeloService(
  service: TitulosService,
  ref: Referencias,
  corpo: object,
): ReturnType<TitulosService['criar']> {
  return service.criar({ ator: atorDe(ref), entrada: validador.validar(corpo), origem: ORIGEM });
}
