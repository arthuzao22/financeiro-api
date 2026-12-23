import { describe, expect, it } from 'vitest';
import { Banco } from '../../../infra/db/banco.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import type { Aviso, DestinoDoAviso } from '../../notificacoes/services/notificacoes.service.js';
import { AvisarRegraMudou } from '../eventos/avisar-regra-mudou.destino.js';
import type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';

const EMPRESA = '019b0000-0000-7000-8000-000000000001';
const REGRA = '019b0000-0000-7000-8000-000000000002';
const AUTOR = '019b0000-0000-7000-8000-000000000003';
const BIA = '019b0000-0000-7000-8000-000000000004';

const regra: RegraGravada = {
  id: REGRA,
  nome: 'Marketing',
  prioridade: 0,
  ativo: true,
  tipoTitulo: 'pagar',
  valorMinimo: null,
  valorMaximo: null,
  categoriaIds: [],
  centroDeCustoIds: [],
  niveis: [],
  versao: 9,
};

const evento = (dados: Partial<EventoDoOutbox> = {}): EventoDoOutbox => ({
  id: 7n,
  organizacaoId: EMPRESA,
  tipo: 'regra_aprovacao.mudou',
  agregadoTipo: 'regra_aprovacao',
  agregadoId: REGRA,
  payload: { acao: 'desativada', autorId: AUTOR, versao: 4 },
  ...dados,
});

interface Bancada {
  readonly destino: AvisarRegraMudou;
  readonly avisos: { destino: DestinoDoAviso; aviso: Aviso }[];
  readonly lidas: unknown[];
}

function montar(administradores: string[], lida: RegraGravada | null = regra): Bancada {
  const [avisos, lidas]: [Bancada['avisos'], unknown[]] = [[], []];
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comSistema = async (operacao) => operacao(txInerte());
  const destino = new AvisarRegraMudou({
    banco,
    regras: {
      obter: async (_tx, chave) => {
        lidas.push(chave);
        return Promise.resolve(lida);
      },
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

describe('AvisarRegraMudou', () => {
  it('avisa os outros administradores, com a empresa e a regra do evento e a versão do payload na chave', async () => {
    const { destino, avisos, lidas } = montar([AUTOR, BIA]);
    await destino.entregar(evento());
    expect(lidas).toEqual([{ organizacaoId: EMPRESA, id: REGRA }, EMPRESA]);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]?.destino).toEqual({ organizacaoId: EMPRESA, usuarioIds: [BIA] });
    expect(avisos[0]?.aviso).toMatchObject({
      tipo: 'regra_de_aprovacao_alterada',
      titulo: 'Regra de aprovação "Marketing" desativada',
      dados: { regraId: REGRA, acao: 'desativada' },
      chave: `${REGRA}:v4`,
    });
  });

  it('sem autor (sistema): todos os administradores', async () => {
    const { destino, avisos } = montar([AUTOR, BIA]);
    await destino.entregar(evento({ payload: { acao: 'criada', autorId: null, versao: 1 } }));
    expect(avisos[0]?.destino.usuarioIds).toEqual([AUTOR, BIA]);
  });

  it.each([[[AUTOR]], [[]]])('ninguém para avisar (%j): conclui sem gravar', async (administradores) => {
    const { destino, avisos } = montar(administradores);
    await destino.entregar(evento());
    expect(avisos).toEqual([]);
  });

  it('evento sem empresa: erro permanente, sem ler nada', async () => {
    const { destino, avisos, lidas } = montar([BIA]);
    const entrega = destino.entregar(evento({ organizacaoId: null }));
    await expect(entrega).rejects.toMatchObject({ name: 'EventoSemEmpresa' });
    await expect(entrega).rejects.toThrow(ErroPermanenteDoEvento);
    expect([...avisos, ...lidas]).toEqual([]);
  });

  it('regra que não é da empresa do evento: ninguém é avisado, e o erro permanente alerta', async () => {
    const { destino, avisos } = montar([BIA], null);
    const entrega = destino.entregar(evento());
    await expect(entrega).rejects.toMatchObject({ name: 'RegraForaDaEmpresa' });
    await expect(entrega).rejects.toThrow(ErroPermanenteDoEvento);
    expect(avisos).toEqual([]);
  });

  it('campo que o worker não conhece é ignorado: o aviso sai', async () => {
    const { destino, avisos } = montar([BIA]);
    await destino.entregar(evento({ payload: { acao: 'criada', autorId: AUTOR, versao: 1, novo: 'x' } }));
    expect(avisos[0]?.aviso.dados).toEqual({ regraId: REGRA, acao: 'criada' });
  });

  it.each([
    ['ação desconhecida', { acao: 'apagada', autorId: AUTOR, versao: 1 }],
    ['versão zero', { acao: 'criada', autorId: AUTOR, versao: 0 }],
  ])('payload inválido (%s): erro permanente', async (_caso, payload) => {
    const { destino, avisos } = montar([BIA]);
    await expect(destino.entregar(evento({ payload }))).rejects.toThrow(ErroPermanenteDoEvento);
    expect(avisos).toEqual([]);
  });
});
