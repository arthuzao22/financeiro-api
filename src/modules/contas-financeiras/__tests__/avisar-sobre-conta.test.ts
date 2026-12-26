import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import type { Aviso, DestinoDoAviso } from '../../notificacoes/services/notificacoes.service.js';
import { AvisarSobreConta } from '../eventos/avisar-sobre-conta.destino.js';
import type { DadosDaConta } from '../repositories/contas.repository.js';

const EMPRESA = '019b0000-0000-7000-8000-000000000001';
const CONTA = '019b0000-0000-7000-8000-000000000002';
const AUTOR = '019b0000-0000-7000-8000-000000000003';
const BIA = '019b0000-0000-7000-8000-000000000004';

const evento = (dados: Partial<EventoDoOutbox> = {}): EventoDoOutbox => ({
  id: 7n,
  organizacaoId: EMPRESA,
  tipo: 'conta.criada',
  agregadoTipo: 'conta',
  agregadoId: CONTA,
  payload: { autorId: AUTOR },
  ...dados,
});

const conta = (nome: string): DadosDaConta => ({
  id: CONTA,
  campos: {
    tipo: 'banco',
    nome,
    bancoCodigo: '341',
    agencia: '1234',
    conta: '98765-4',
    saldoInicial: Dinheiro.deCentavos(5_000_000n),
    dataSaldoInicial: DataDeNegocio.deTexto('2026-12-01'),
  },
  saldoAtual: Dinheiro.deCentavos(5_000_000n),
  ativo: true,
  versao: 1,
  criadoEm: new Date('2026-12-01T12:00:00Z'),
});

interface Bancada {
  readonly destino: AvisarSobreConta;
  readonly avisos: { destino: DestinoDoAviso; aviso: Aviso }[];
  readonly lidas: unknown[];
}

function montar(administradores: string[], nome: string | null = 'Caixa obra'): Bancada {
  const [avisos, lidas]: [Bancada['avisos'], unknown[]] = [[], []];
  const destino = new AvisarSobreConta({
    banco: { comSistema: async (operacao) => operacao(txInerte()) },
    contas: {
      obter: async (_tx, chave) => {
        lidas.push(chave);
        return Promise.resolve(nome === null ? null : conta(nome));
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

const permanente = async (entrega: Promise<void>, name: string): Promise<void> => {
  await expect(entrega).rejects.toMatchObject({ name });
  await expect(entrega).rejects.toThrow(ErroPermanenteDoEvento);
};

describe('D88 · AvisarSobreConta', () => {
  it.each([
    ['conta.criada', 'conta_criada', 'Conta nova: "Caixa obra"'],
    [
      'conta.primeira_transferencia',
      'conta_primeira_transferencia',
      'Conta "Caixa obra" recebeu a primeira transferência',
    ],
  ])('%s: avisa os outros administradores, só com o nome da conta', async (tipo, notificacao, titulo) => {
    const { destino, avisos, lidas } = montar([AUTOR, BIA]);
    await destino.entregar(evento({ tipo }));
    expect(lidas).toEqual([{ organizacaoId: EMPRESA, id: CONTA }, EMPRESA]);
    const corpo = 'Se você não esperava, confira a conta e o extrato dela.';
    const aviso = { tipo: notificacao, titulo, corpo, dados: { contaId: CONTA }, chave: CONTA };
    expect(avisos).toEqual([{ destino: { organizacaoId: EMPRESA, usuarioIds: [BIA] }, aviso }]);
  });

  it('nome comprido é cortado em 80', async () => {
    const { destino, avisos } = montar([BIA], 'x'.repeat(100));
    await destino.entregar(evento());
    expect(avisos[0]?.aviso.titulo).toBe(`Conta nova: "${'x'.repeat(79)}…"`);
  });

  it('sem autor (sistema): todos os administradores', async () => {
    const { destino, avisos } = montar([AUTOR, BIA]);
    await destino.entregar(evento({ payload: { autorId: null, novo: 'ignorado' } }));
    expect(avisos[0]?.destino.usuarioIds).toEqual([AUTOR, BIA]);
  });

  it.each([[[AUTOR]], [[]]])('ninguém para avisar (%j): conclui sem gravar', async (administradores) => {
    const { destino, avisos } = montar(administradores);
    await destino.entregar(evento());
    expect(avisos).toEqual([]);
  });

  it.each([
    ['sem empresa', { organizacaoId: null }],
    ['de outro agregado', { agregadoTipo: 'titulo' }],
    ['de outro tipo', { tipo: 'conta.alterada' }],
  ])('evento %s: erro permanente, sem ler nada', async (_caso, dados) => {
    const { destino, avisos, lidas } = montar([BIA]);
    await permanente(destino.entregar(evento(dados)), 'EventoInvalido');
    expect([...avisos, ...lidas]).toEqual([]);
  });

  it('conta que não é da empresa do evento: ninguém é avisado', async () => {
    const { destino, avisos } = montar([BIA], null);
    await permanente(destino.entregar(evento()), 'ContaForaDaEmpresa');
    expect(avisos).toEqual([]);
  });

  it.each([[{}], [{ autorId: 'caio' }]])('payload inválido (%j): erro permanente', async (payload) => {
    const { destino, avisos } = montar([BIA]);
    await permanente(destino.entregar(evento({ payload })), 'PayloadInvalido');
    expect(avisos).toEqual([]);
  });
});
