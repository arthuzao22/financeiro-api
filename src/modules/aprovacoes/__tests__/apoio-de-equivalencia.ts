import type { Express } from 'express';
import { expect } from 'vitest';
import { z } from 'zod';
import { CRITERIOS_DA_REGRA } from '../../../domain/aprovacoes/criterios-da-regra.js';
import { GUARDS_DA_DECISAO } from '../../../domain/aprovacoes/guards-da-decisao.js';
import { montarNiveis } from '../../../domain/aprovacoes/montar-niveis.js';
import { MotorDeAprovacao } from '../../../domain/aprovacoes/motor-de-aprovacao.js';
import { OrdemPorExigencia } from '../../../domain/aprovacoes/ordem-por-exigencia.js';
import { SelecaoDeRegra } from '../../../domain/aprovacoes/selecao-de-regra.js';
import type { SolicitacaoEmDecisao } from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import { PAPEIS, type Papel } from '../../../domain/permissoes/catalogo.js';
import {
  porPapel,
  porPessoas,
  type RegraDoCenario,
  ultimaSolicitacao,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  cenaDaAlcada,
  type CenaDaAlcada,
  lancarOk,
  regraNa,
} from '../../titulos/__tests__/apoio-de-alcada.js';
import { comVencimento } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import { editar, recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import { type Titulo, tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import { historicoDe, paginas } from './apoio-da-central.js';
import { aprovarNa, novaPessoa, ok, type Pessoa } from './apoio-de-decisoes.js';
import { pedirExcesso } from './apoio-de-excesso.js';

/**
 * Apoio de comparar a central (SQL), o motor e a rota de aprovar para o mesmo elenco (S5.5c; na S6.4d1, com o
 * excesso de multa e juros): RN-08, D60, D64 n, D73, D74 d.
 */

const NOMES = ['caio', 'eva', 'ana', 'bia', 'fabio'] as const;
export type Nome = (typeof NOMES)[number];

/** Dois administradores, dois aprovadores e um financeiro com `titulos.aprovar`. */
const PAPEL_DE: Readonly<Record<Nome, Papel>> = {
  caio: 'admin_empresa',
  eva: 'admin_empresa',
  ana: 'aprovador',
  bia: 'aprovador',
  fabio: 'financeiro',
};

export interface Elenco extends CenaDaAlcada {
  readonly gente: Readonly<Record<Nome, Pessoa>>;
  readonly regras: Readonly<Record<Regra, RegraDoCenario>>;
}

/** Cada regra vale numa faixa de mil reais; o título escolhe a regra pelo valor. */
const FAIXA = { pessoas: 5000, misturada: 6000, papeis: 7000 } as const;
export type Regra = keyof typeof FAIXA;

export async function montarElenco(app?: Express): Promise<Elenco> {
  const cena = await cenaDaAlcada(app);
  const deEditor = { extras: ['titulos.criar' as const, 'titulos.editar' as const] };
  const gente = {
    caio: { usuarioId: cena.ref.usuarioId, sessao: cena.ref.sessao },
    eva: await novaPessoa(cena, { papel: PAPEL_DE.eva, extras: [] }),
    ana: await novaPessoa(cena, { papel: PAPEL_DE.ana, ...deEditor }),
    bia: await novaPessoa(cena, { papel: PAPEL_DE.bia, ...deEditor }),
    fabio: await novaPessoa(cena, { papel: PAPEL_DE.fabio, extras: ['titulos.aprovar'] }),
  };
  const id = (nome: Nome): string => gente[nome].usuarioId;
  const niveis = {
    pessoas: [porPessoas(1, 2, [id('caio'), id('ana'), id('bia')]), porPapel(2, 1, 'admin_empresa')],
    misturada: [porPapel(1, 1, 'aprovador'), porPessoas(2, 1, [id('ana'), id('fabio')])],
    papeis: [porPapel(1, 1, 'admin_empresa'), porPapel(2, 1, 'financeiro'), porPapel(3, 2, 'aprovador')],
  };
  const naFaixa = async (regra: Regra): Promise<RegraDoCenario> => {
    const valorMinimo = `${String(FAIXA[regra])}.00`;
    const valorMaximo = `${String(FAIXA[regra] + 999)}.99`;
    return regraNa(cena, { nome: regra, valorMinimo, valorMaximo, niveis: niveis[regra] });
  };
  const regras = {
    pessoas: await naFaixa('pessoas'),
    misturada: await naFaixa('misturada'),
    papeis: await naFaixa('papeis'),
  };
  return { ...cena, gente, regras };
}

const motor = new MotorDeAprovacao(
  new SelecaoDeRegra(CRITERIOS_DA_REGRA, new OrdemPorExigencia()),
  GUARDS_DA_DECISAO,
);

const Situacoes = z.array(
  z.object({
    id: z.uuid(),
    criadorId: z.uuid(),
    editoresSensiveisIds: z.array(z.uuid()),
    solicitantesIds: z.array(z.uuid()),
    nivelAtual: z.number(),
    niveis: z.array(
      z.object({
        ordem: z.number(),
        aprovacoesMinimas: z.number(),
        usuarioIds: z.array(z.uuid()),
        papel: z.enum(PAPEIS).nullable(),
      }),
    ),
    decisoes: z.array(
      z.object({ nivel: z.number(), usuarioId: z.uuid(), decisao: z.enum(['aprovar', 'rejeitar']) }),
    ),
  }),
);

type Situacao = SolicitacaoEmDecisao & { readonly id: string };

/** Todas as pendentes da empresa como gravadas, lidas sem passar pelo repositório da central. */
async function pendentesGravadas(empresa: string): Promise<Situacao[]> {
  const { rows } = await dono.query(
    `select s.id, t.criado_por as "criadorId", to_jsonb(t.editores_sensiveis) as "editoresSensiveisIds",
            to_jsonb(s.solicitantes) as "solicitantesIds",
            s.nivel_atual as "nivelAtual", s.regra_snapshot -> 'niveis' as niveis,
            coalesce((select jsonb_agg(jsonb_build_object('nivel', d.nivel, 'usuarioId', d.usuario_id,
                                                          'decisao', d.decisao))
                        from aprovacao_decisoes d where d.solicitacao_id = s.id), '[]') as decisoes
       from solicitacoes_aprovacao s join titulos t on t.id = s.titulo_id
      where s.organizacao_id = $1 and s.status = 'pendente' order by s.created_at, s.id`,
    [empresa],
  );
  return Situacoes.parse(rows).map((s) => ({ ...s, status: 'pendente', niveis: montarNiveis(s.niveis) }));
}

const RECUSAS = GUARDS_DA_DECISAO.map((guard) => guard.codigo);

interface Pedido {
  readonly t: Titulo;
  readonly id: string;
}

/** A central de cada pessoa é, na ordem, o que o motor deixa ela decidir. Devolve quem decide `p`. */
export async function quemDecide(c: Elenco, p: Pedido): Promise<Nome[]> {
  const gravadas = await pendentesGravadas(c.ref.empresa);
  const podem: Nome[] = [];
  for (const nome of NOMES) {
    const aprovador = { usuarioId: c.gente[nome].usuarioId, papel: PAPEL_DE[nome] };
    const peloMotor = gravadas.filter((s) => motor.podeDecidir(s, aprovador)).map((s) => s.id);
    expect((await paginas(c, c.gente[nome], { limite: 200 })).flat(), nome).toEqual(peloMotor);
    const [atual] = await historicoDe(c, c.gente[nome], p.t.id);
    const acoes = peloMotor.includes(p.id) ? ['aprovar', 'rejeitar'] : [];
    expect([atual?.id, atual?.acoesPermitidas], nome).toEqual([p.id, acoes]);
    if (peloMotor.includes(p.id)) podem.push(nome);
  }
  return podem;
}

export interface Caso {
  readonly regra: Regra;
  readonly criador: Nome;
  readonly editores: readonly Nome[];
  /** Quem pediu, na ordem, o excesso de um título fora das faixas; sem isto, é a aprovação do título. */
  readonly pediram?: readonly Nome[];
}

let centavos = 0;
/** Abaixo de todas as faixas: o título nasce aberto. */
const SEM_REGRA = 1000;

/** Um título na situação: lançado pelo criador, editado por cada editor, aprovado por `caminho`. */
export async function montar(c: Elenco, caso: Caso, caminho: readonly Nome[] = []): Promise<Pedido> {
  centavos += 1;
  const base = caso.pediram === undefined ? FAIXA[caso.regra] : SEM_REGRA;
  const valor = (base + centavos / 100).toFixed(2);
  const { sessao } = c.gente[caso.criador];
  let t = await lancarOk({ ...c, ref: { ...c.ref, sessao } }, valor);
  for (const editor of caso.editores) t = await editadoPor(c, t, editor);
  const p = { t, id: await solicitacaoDe(c, caso, t) };
  for (const [i, nome] of caminho.entries()) await ok(aprovarNa(c, i + 1, { id: p.id, por: c.gente[nome] }));
  return p;
}

/** A que a rota abriu para o título ou, com `pediram`, o excesso da parcela única. */
async function solicitacaoDe(c: Elenco, { regra, pediram }: Caso, t: Titulo): Promise<string> {
  if (pediram === undefined) return (await ultimaSolicitacao(t.id))?.id ?? '';
  return pedirExcesso(c, t, { regra: c.regras[regra], por: pediram.map((nome) => c.gente[nome]) });
}

export async function editadoPor(c: Elenco, t: Titulo, nome: Nome): Promise<Titulo> {
  const novo = comVencimento(t, `2027-04-${String(10 + t.versao)}`);
  const corpo = { versao: t.versao, justificativa: 'Fornecedor adiou a cobrança', ...novo };
  const resposta = await editar(c.app, c.gente[nome].sessao, { id: t.id, corpo });
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return tituloDe(resposta);
}

/** Quem está fora da lista recebe 403 na rota; `versao` certa, para a recusa ser a da segregação. */
async function osOutrosRecebem403(c: Elenco, p: Pedido, passo: Passo): Promise<void> {
  for (const nome of NOMES.filter((n) => !passo.podem.includes(n))) {
    const { status, codigo } = recusaDe(await aprovarNa(c, passo.versao, { id: p.id, por: c.gente[nome] }));
    expect([nome, status], codigo).toEqual([nome, 403]);
    expect(RECUSAS).toContain(codigo);
  }
}

interface Passo {
  readonly podem: readonly Nome[];
  readonly versao: number;
}

/** Aprova até o fim ou até ninguém poder, provando em cada passo todos os 200 e todos os 403. */
export async function percorrer(c: Elenco, caso: Caso): Promise<string[]> {
  const p = await montar(c, caso);
  const caminho: Nome[] = [];
  const passos: string[] = [];
  for (;;) {
    const podem = await quemDecide(c, p);
    passos.push(podem.join('+') || 'ninguém');
    const versao = caminho.length + 1;
    await osOutrosRecebem403(c, p, { podem, versao });
    const [primeiro, ...demais] = podem;
    if (primeiro === undefined) return passos;
    for (const nome of demais) await montar(c, caso, [...caminho, nome]);
    const { status } = await ok(aprovarNa(c, versao, { id: p.id, por: c.gente[primeiro] }));
    if (status === 'aprovada') return passos;
    caminho.push(primeiro);
  }
}
