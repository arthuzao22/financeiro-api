// S6.4d3 · os avisos do pedido de excesso de multa e juros (D61 g, D66, D76), com o motor, o cálculo de nível
// bloqueado e as permissões reais.
import { describe, expect, it } from 'vitest';
import { montarAvisosSemAprovador } from '../../../composicao/avisos-de-aprovacao.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { ConferirNiveis } from '../jobs/conferir-niveis.js';
import {
  aberta,
  type AvisoGravado,
  type CenaDosAvisos,
  EMPRESA,
  montarBancadaDosAvisos,
  mudou,
  SOLICITACAO,
  SUSPENSO,
  TITULO,
} from './bancada-dos-avisos.js';

async function avisosDe(cena: CenaDosAvisos, evento: EventoDoOutbox): Promise<AvisoGravado[]> {
  const { destino, gravados } = montarBancadaDosAvisos(cena);
  await destino.entregar(evento);
  return gravados;
}

const abriu = aberta('excesso_na_baixa', 'bia');
const COMUM = { organizacaoId: EMPRESA, chave: SOLICITACAO };
const IDS = { tituloId: TITULO, solicitacaoId: SOLICITACAO };
/** Bia pediu, Ana pediu de novo: Ana é quem espera; o título é de Caio. */
const PEDIDO = { niveis: [[['davi']]], pediram: ['bia', 'ana'] } satisfies CenaDosAvisos;

describe('quem é avisado do pedido de excesso', () => {
  it('pendente: quem pode decidir, menos quem pediu; o texto é o do pedido', async () => {
    const cena = { ...PEDIDO, niveis: [['aprovador']] } satisfies CenaDosAvisos;
    expect(await avisosDe(cena, abriu)).toEqual([
      {
        organizacaoId: EMPRESA,
        para: ['davi'],
        tipo: 'aprovacao_pendente',
        titulo:
          'Pedido de excesso de multa e juros da parcela 2 do título "Campanha" aguarda a sua aprovação',
        corpo: 'A aprovação está no nível 1 de 1. Aprove ou rejeite na central de aprovações.',
        dados: { ...IDS, nivel: '1' },
        chave: `${SOLICITACAO}:n1`,
      },
    ]);
  });

  it('D61 g: os solicitantes esgotam o nível; não manda reaplicar a regra', async () => {
    const cena = { niveis: [[['ana', 'bia']]], pediram: ['bia', 'ana'] } satisfies CenaDosAvisos;
    expect(await avisosDe(cena, abriu)).toEqual([
      {
        organizacaoId: EMPRESA,
        para: ['eva', 'fabio'],
        tipo: 'aprovacao_sem_aprovador',
        titulo: 'Falta quem aprove o excesso de multa e juros da parcela 2 do título "Campanha"',
        corpo:
          'O pedido está parado no nível 1: não há pessoas suficientes que possam aprovar. ' +
          'Ajuste a equipe, ou corrija a regra e peça de novo; ' +
          'a parcela segue aceitando pagamento dentro do limite.',
        dados: { ...IDS, nivel: '1', nivelAtual: '1' },
        chave: `${SOLICITACAO}:n1`,
      },
    ]);
  });

  it('nível futuro sem quem aprove: "vai parar"', async () => {
    const cena = { niveis: [[['davi']], [['ana']]], pediram: ['ana'] } satisfies CenaDosAvisos;
    const [, semAprovador] = await avisosDe(cena, abriu);
    expect(semAprovador?.corpo).toContain('O pedido vai parar no nível 2:');
  });

  it('D76 a: aprovado e rejeitado vão a quem fez o último pedido, não a quem criou o título', async () => {
    const para = ['ana'];
    expect(await avisosDe({ ...PEDIDO, status: 'aprovada' }, mudou('aprovar'))).toEqual([
      {
        ...COMUM,
        para,
        dados: IDS,
        tipo: 'excesso_aprovado',
        titulo: 'Pedido de excesso de multa e juros aprovado: parcela 2 do título "Campanha"',
        corpo:
          'Todos os níveis de aprovação foram cumpridos. ' +
          'Refaça o pagamento da parcela com a multa e os juros aprovados.',
      },
    ]);
    expect(await avisosDe({ ...PEDIDO, status: 'rejeitada' }, mudou('rejeitar'))).toEqual([
      {
        ...COMUM,
        para,
        dados: IDS,
        tipo: 'excesso_rejeitado',
        titulo: 'Pedido de excesso de multa e juros rejeitado: parcela 2 do título "Campanha"',
        corpo:
          'O motivo está no histórico de aprovação do título. ' +
          'A parcela segue aceitando pagamento dentro do limite.',
      },
    ]);
  });

  it('aprovado com o teto já derrubado: não manda pagar o valor aprovado', async () => {
    const cena = { ...PEDIDO, status: 'aprovada', tetoDerrubado: true } satisfies CenaDosAvisos;
    expect(await avisosDe(cena, mudou('aprovar'))).toEqual([
      {
        ...COMUM,
        para: ['ana'],
        dados: IDS,
        tipo: 'excesso_aprovado',
        titulo: 'Pedido de excesso de multa e juros aprovado: parcela 2 do título "Campanha"',
        corpo:
          'O pedido foi aprovado, mas o título mudou depois e o valor aprovado não vale mais. ' +
          'Confira o título e, se preciso, peça de novo.',
      },
    ]);
  });

  it.each<[string, NonNullable<CenaDosAvisos['vinculos']>]>([
    ['suspenso', { ana: SUSPENSO }],
    ['fora da empresa', { ana: null }],
    ['sem titulos.ver', { ana: { permissoesNegadas: ['titulos.ver'] } }],
  ])('último solicitante %s: ninguém é avisado, nem quem pediu antes', async (_caso, vinculos) => {
    const cena: CenaDosAvisos = { ...PEDIDO, status: 'aprovada', vinculos };
    expect(await avisosDe(cena, mudou('aprovar'))).toEqual([]);
  });
});

describe('o que nenhum aviso de excesso diz', () => {
  it('"título aprovado", "título rejeitado", nem valor', async () => {
    const semNinguem = { ...PEDIDO, niveis: [['aprovador', 3]] } satisfies CenaDosAvisos;
    const todos = [
      ...(await avisosDe(semNinguem, abriu)),
      ...(await avisosDe(semNinguem, mudou('avancar_nivel'))),
      ...(await avisosDe({ ...PEDIDO, status: 'aprovada' }, mudou('aprovar'))),
      ...(await avisosDe({ ...PEDIDO, status: 'rejeitada' }, mudou('rejeitar'))),
    ];
    expect(todos).toHaveLength(6);
    for (const { titulo, corpo } of todos) {
      const texto = `${titulo} ${corpo ?? ''}`;
      expect(texto).not.toMatch(/título ("Campanha" )?(foi )?(aprovado|rejeitado)|reaplique/i);
      expect(texto).not.toMatch(/R\$|\d[.,]\d{2}/);
    }
  });
});

describe('a parcela no título do aviso', () => {
  it('o maior número e a descrição mais longa cabem em 200 caracteres', async () => {
    const cena = { ...PEDIDO, parcela: 1000, descricao: 'x'.repeat(500) } satisfies CenaDosAvisos;
    const todos = [
      ...(await avisosDe({ ...cena, niveis: [['aprovador', 3]] }, abriu)),
      ...(await avisosDe({ ...cena, status: 'aprovada' }, mudou('aprovar'))),
      ...(await avisosDe({ ...cena, status: 'rejeitada' }, mudou('rejeitar'))),
    ];
    expect(todos).toHaveLength(4);
    for (const { titulo } of todos) {
      expect(titulo).toContain(`parcela 1000 do título "${'x'.repeat(79)}…"`);
      expect(titulo.length).toBeLessThanOrEqual(200);
    }
  });
});

describe('conferência diária', () => {
  it.each<[string, CenaDosAvisos, string]>([
    ['do título', { niveis: [[['caio']]] }, 'Falta quem aprove o título "Campanha"'],
    [
      'de excesso, contando quem pediu',
      { niveis: [[['ana']]], pediram: ['ana'] },
      'Falta quem aprove o excesso de multa e juros da parcela 2 do título "Campanha"',
    ],
  ])('solicitação %s: o texto do assunto dela', async (...caso) => {
    const [, cena, titulo] = caso;
    const { gravador, gravados } = montarBancadaDosAvisos(cena);
    const banco = new Banco('postgresql://inerte:1/nenhum');
    banco.comSistema = async (operacao) => operacao(txInerte());
    const lembretes = { pendentesDa: async () => Promise.resolve([SOLICITACAO]) };
    const semAprovador = montarAvisosSemAprovador();
    const conferencia = new ConferirNiveis({ banco, lembretes, gravador, semAprovador });
    await conferencia.solicitacao({ organizacaoId: EMPRESA, id: SOLICITACAO });
    expect(gravados.map((aviso) => [aviso.titulo, aviso.para])).toEqual([[titulo, ['eva', 'fabio']]]);
  });
});
