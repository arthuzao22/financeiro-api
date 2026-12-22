// S5.5c (QA) · Quem pode decidir está escrito duas vezes: nos guards do motor e no SQL da central. Aqui
// as duas são comparadas entre si e com o que a rota de aprovar responde de verdade (200 ou 403), em toda
// combinação de criador, editores, nível por papel ou por pessoa, e quem já decidiu (RN-08, D60, D64 n).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  ultimaSolicitacao,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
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

const NOMES = ['caio', 'eva', 'ana', 'bia', 'fabio'] as const;
type Nome = (typeof NOMES)[number];

/** Dois administradores, dois aprovadores e um financeiro com `titulos.aprovar`. */
const PAPEL_DE: Readonly<Record<Nome, Papel>> = {
  caio: 'admin_empresa',
  eva: 'admin_empresa',
  ana: 'aprovador',
  bia: 'aprovador',
  fabio: 'financeiro',
};

interface Elenco extends CenaDaAlcada {
  readonly gente: Readonly<Record<Nome, Pessoa>>;
}

/** Cada regra vale numa faixa de mil reais; o título escolhe a regra pelo valor. */
const FAIXA = { pessoas: 5000, misturada: 6000, papeis: 7000 } as const;
type Regra = keyof typeof FAIXA;

async function montarElenco(): Promise<Elenco> {
  const cena = await cenaDaAlcada();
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
  for (const regra of ['pessoas', 'misturada', 'papeis'] as const) {
    const valorMinimo = `${String(FAIXA[regra])}.00`;
    const valorMaximo = `${String(FAIXA[regra] + 999)}.99`;
    await regraNa(cena, { nome: regra, valorMinimo, valorMaximo, niveis: niveis[regra] });
  }
  return { ...cena, gente };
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
async function quemDecide(c: Elenco, p: Pedido): Promise<Nome[]> {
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

interface Caso {
  readonly regra: Regra;
  readonly criador: Nome;
  readonly editores: readonly Nome[];
}

let centavos = 0;

/** Um título na situação: lançado pelo criador, editado por cada editor, aprovado por `caminho`. */
async function montar(c: Elenco, caso: Caso, caminho: readonly Nome[] = []): Promise<Pedido> {
  centavos += 1;
  const valor = (FAIXA[caso.regra] + centavos / 100).toFixed(2);
  const { sessao } = c.gente[caso.criador];
  let t = await lancarOk({ ...c, ref: { ...c.ref, sessao } }, valor);
  for (const editor of caso.editores) t = await editadoPor(c, t, editor);
  const p = { t, id: (await ultimaSolicitacao(t.id))?.id ?? '' };
  for (const [i, nome] of caminho.entries()) await ok(aprovarNa(c, i + 1, { id: p.id, por: c.gente[nome] }));
  return p;
}

async function editadoPor(c: Elenco, t: Titulo, nome: Nome): Promise<Titulo> {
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
async function percorrer(c: Elenco, caso: Caso): Promise<string[]> {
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

let elenco: Elenco;

beforeAll(async () => {
  elenco = await montarElenco();
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** App nova, com os limites de escrita zerados, e as mesmas sessões. */
const comLimiteZerado = (): Elenco => ({ ...elenco, app: novaApp() });

describe('Central = motor = rota de aprovar (RN-08)', () => {
  // Quem pode decidir em cada passo; quem aprova é sempre o primeiro da lista.
  it.each<readonly [Regra, Nome, readonly Nome[], readonly string[]]>([
    ['pessoas', 'caio', [], ['ana+bia', 'bia', 'eva']],
    ['pessoas', 'caio', ['bia'], ['ana', 'ninguém']],
    ['pessoas', 'caio', ['bia', 'eva'], ['ana', 'ninguém']],
    ['pessoas', 'ana', [], ['caio+bia', 'bia', 'eva']],
    ['pessoas', 'ana', ['bia'], ['caio', 'ninguém']],
    ['pessoas', 'ana', ['eva'], ['caio+bia', 'bia', 'ninguém']],
    ['misturada', 'caio', [], ['ana+bia', 'fabio']],
    ['misturada', 'caio', ['bia'], ['ana', 'fabio']],
    ['misturada', 'caio', ['fabio'], ['ana+bia', 'ninguém']],
    ['misturada', 'ana', [], ['bia', 'fabio']],
    ['misturada', 'ana', ['bia'], ['ninguém']],
    ['misturada', 'bia', [], ['ana', 'fabio']],
    ['papeis', 'caio', [], ['eva', 'fabio', 'ana+bia', 'bia']],
    ['papeis', 'caio', ['bia'], ['eva', 'fabio', 'ana', 'ninguém']],
    ['papeis', 'caio', ['bia', 'eva'], ['ninguém']],
    ['papeis', 'ana', [], ['caio+eva', 'fabio', 'bia', 'ninguém']],
    ['papeis', 'ana', ['bia'], ['caio+eva', 'fabio', 'ninguém']],
    ['papeis', 'ana', ['bia', 'eva'], ['caio', 'fabio', 'ninguém']],
  ])('regra por %s, criador %s, editores %j → %j', async (...caso) => {
    const [regra, criador, editores, passos] = caso;
    expect(await percorrer(comLimiteZerado(), { regra, criador, editores })).toEqual(passos);
  });

  it('quem aprovou decide de novo na solicitação que a edição de outro abriu (D60 c)', async () => {
    const c = comLimiteZerado();
    const antes = await montar(c, { regra: 'pessoas', criador: 'caio', editores: [] }, ['ana']);
    expect(await quemDecide(c, antes)).toEqual(['bia']);

    const t = await editadoPor(c, antes.t, 'eva');
    const depois = { t, id: (await ultimaSolicitacao(t.id))?.id ?? '' };

    expect(depois.id).not.toBe(antes.id);
    expect(await quemDecide(c, depois)).toEqual(['ana', 'bia']);
    await ok(aprovarNa(c, 1, { id: depois.id, por: c.gente.ana }));
  });
});
