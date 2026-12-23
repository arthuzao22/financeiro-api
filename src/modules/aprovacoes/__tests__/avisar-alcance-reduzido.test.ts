import { describe, expect, it } from 'vitest';
import { Banco } from '../../../infra/db/banco.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import type { Aviso, DestinoDoAviso } from '../../notificacoes/services/notificacoes.service.js';
import { AvisarAlcanceReduzido } from '../eventos/avisar-alcance-reduzido.destino.js';
import type { NomesPorId } from '../repositories/destinos-da-regra.repository.js';

const EMPRESA = '019b0000-0000-7000-8000-000000000001';
const DESTINO = '019b0000-0000-7000-8000-000000000002';
const AUTOR = '019b0000-0000-7000-8000-000000000003';
const BIA = '019b0000-0000-7000-8000-000000000004';

const evento = (dados: Partial<EventoDoOutbox> = {}): EventoDoOutbox => ({
  id: 7n,
  organizacaoId: EMPRESA,
  tipo: 'regra_aprovacao.alcance_reduzido',
  agregadoTipo: 'categoria',
  agregadoId: DESTINO,
  payload: { autorId: AUTOR, versao: 4 },
  ...dados,
});

interface Bancada {
  readonly destino: AvisarAlcanceReduzido;
  readonly avisos: { destino: DestinoDoAviso; aviso: Aviso }[];
  readonly lidas: unknown[];
}

function montar(administradores: string[], nome: string | null = 'Anúncios'): Bancada {
  const [avisos, lidas]: [Bancada['avisos'], unknown[]] = [[], []];
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comSistema = async (operacao) => operacao(txInerte());
  const nomes = async (arvore: string, busca: unknown): Promise<NomesPorId> => {
    lidas.push([arvore, busca]);
    return Promise.resolve(new Map(nome === null ? [] : [[DESTINO, nome]]));
  };
  const destino = new AvisarAlcanceReduzido({
    banco,
    destinos: {
      categorias: async (_tx, busca) => nomes('categorias', busca),
      centros: async (_tx, busca) => nomes('centros', busca),
    },
    vinculos: {
      administradoresComSuspensos: async (_tx, organizacaoId) => {
        lidas.push(organizacaoId);
        return Promise.resolve(administradores);
      },
    },
    notificacoes: {
      notificar: async (_tx, para, aviso) => {
        avisos.push({ destino: para, aviso });
        return Promise.resolve(para.usuarioIds.length);
      },
    },
  });
  return { destino, avisos, lidas };
}

const permanente = async (entrega: Promise<void>, name: string): Promise<void> => {
  await expect(entrega).rejects.toMatchObject({ name });
  await expect(entrega).rejects.toThrow(ErroPermanenteDoEvento);
};

describe('P-49 · AvisarAlcanceReduzido', () => {
  it.each([
    ['categoria', 'categorias', 'Categoria "Anúncios" saiu do alcance de regra de aprovação'],
    ['centro_custo', 'centros', 'Centro de custo "Anúncios" saiu do alcance de regra de aprovação'],
  ])(
    '%s: avisa os outros administradores, com a empresa e o destino do evento',
    async (agregadoTipo, arvore, titulo) => {
      const { destino, avisos, lidas } = montar([AUTOR, BIA]);
      await destino.entregar(evento({ agregadoTipo }));
      expect(lidas).toEqual([[arvore, { organizacaoId: EMPRESA, ids: [DESTINO] }], EMPRESA]);
      expect(avisos).toHaveLength(1);
      expect(avisos[0]?.destino).toEqual({ organizacaoId: EMPRESA, usuarioIds: [BIA] });
      expect(avisos[0]?.aviso).toMatchObject({
        tipo: 'alcance_da_regra_reduzido',
        titulo,
        dados: { destino: agregadoTipo, destinoId: DESTINO },
        chave: `${DESTINO}:v4`,
      });
    },
  );

  it('o mesmo evento repete a chave; outra mudança (outra versão) tem outra', async () => {
    const { destino, avisos } = montar([BIA]);
    await destino.entregar(evento());
    await destino.entregar(evento());
    await destino.entregar(evento({ payload: { autorId: AUTOR, versao: 5 } }));
    const chaves = [`${DESTINO}:v4`, `${DESTINO}:v4`, `${DESTINO}:v5`];
    expect(avisos.map(({ aviso }) => aviso.chave)).toEqual(chaves);
  });

  it('sem autor (sistema): todos os administradores', async () => {
    const { destino, avisos } = montar([AUTOR, BIA]);
    await destino.entregar(evento({ payload: { autorId: null, versao: 1 } }));
    expect(avisos[0]?.destino.usuarioIds).toEqual([AUTOR, BIA]);
  });

  it.each([[[AUTOR]], [[]]])('ninguém para avisar (%j): conclui sem gravar', async (administradores) => {
    const { destino, avisos } = montar(administradores);
    await destino.entregar(evento());
    expect(avisos).toEqual([]);
  });

  it.each([
    ['sem empresa', { organizacaoId: null }],
    ['de outro agregado', { agregadoTipo: 'regra_aprovacao' }],
  ])('evento %s: erro permanente, sem ler nada', async (_caso, dados) => {
    const { destino, avisos, lidas } = montar([BIA]);
    await permanente(destino.entregar(evento(dados)), 'EventoInvalido');
    expect([...avisos, ...lidas]).toEqual([]);
  });

  it('destino que não é da empresa do evento: ninguém é avisado, e o erro permanente alerta', async () => {
    const { destino, avisos } = montar([BIA], null);
    await permanente(destino.entregar(evento()), 'DestinoForaDaEmpresa');
    expect(avisos).toEqual([]);
  });

  it('campo que o worker não conhece é ignorado: o aviso sai', async () => {
    const { destino, avisos } = montar([BIA]);
    await destino.entregar(evento({ payload: { autorId: AUTOR, versao: 1, novo: 'x' } }));
    expect(avisos[0]?.aviso.dados).toEqual({ destino: 'categoria', destinoId: DESTINO });
  });

  it.each([
    ['sem autorId', { versao: 1 }],
    ['autor que não é id', { autorId: 'caio', versao: 1 }],
    ['versão zero', { autorId: AUTOR, versao: 0 }],
    ['vazio', {}],
  ])('payload inválido (%s): erro permanente', async (_caso, payload) => {
    const { destino, avisos } = montar([BIA]);
    await expect(destino.entregar(evento({ payload }))).rejects.toThrow(ErroPermanenteDoEvento);
    expect(avisos).toEqual([]);
  });
});
