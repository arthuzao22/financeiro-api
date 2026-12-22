// S2.8 · consumidor do outbox `notificacao.criar` (GravarNotificacao): grava uma linha por usuário,
// em `comSistema`, sem duplicar com a mesma chave (a entrega do outbox é pelo menos uma vez).
import { afterAll, describe, expect, it } from 'vitest';
import { montarDestinoDeNotificacoes } from '../../../composicao/notificacoes.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { criarLogger } from '../../../infra/logger.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import {
  banco,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { EVENTO_NOTIFICAR } from '../eventos/eventos-de-notificacoes.js';

const [tipoDoEvento, destino] = montarDestinoDeNotificacoes({
  banco,
  logger: criarLogger('silent'),
});

afterAll(async () => {
  await encerrarTudo();
});

let proximoId = BigInt(Date.now());

function evento(organizacaoId: string | null, payload: object, id?: bigint): EventoDoOutbox {
  proximoId += 1n;
  return {
    id: id ?? proximoId,
    organizacaoId,
    tipo: EVENTO_NOTIFICAR,
    agregadoTipo: 'teste',
    agregadoId: novoUuidV7(),
    payload,
  };
}

interface LinhaGravada {
  readonly usuarioId: string;
  readonly organizacaoId: string | null;
  readonly titulo: string;
  readonly dados: unknown;
}

async function gravadasPara(usuarioIds: readonly string[]): Promise<LinhaGravada[]> {
  return banco.comSistema(async (tx) =>
    tx.notificacao.findMany({
      where: { usuarioId: { in: [...usuarioIds] } },
      select: { usuarioId: true, organizacaoId: true, titulo: true, dados: true },
      orderBy: { usuarioId: 'asc' },
    }),
  );
}

async function membros(quantos: number): Promise<{ empresa: string; usuarioIds: string[] }> {
  const empresa = await criarEmpresa();
  const usuarioIds: string[] = [];
  for (let i = 0; i < quantos; i += 1) {
    const usuario = await criarUsuario();
    await vincular(empresa, usuario.id);
    usuarioIds.push(usuario.id);
  }
  return { empresa, usuarioIds };
}

describe('S2.8 · destino do outbox notificacao.criar', () => {
  it('é registrado para o tipo notificacao.criar', () => {
    expect(tipoDoEvento).toBe('notificacao.criar');
  });

  it('grava uma por usuário, na empresa do evento, sem repetir usuário', async () => {
    const { empresa, usuarioIds } = await membros(2);
    const payload = {
      usuarioIds: [...usuarioIds, usuarioIds[0]],
      tipo: 'aprovacao_pendente',
      titulo: 'Aprovar',
    };

    await destino.entregar(evento(empresa, { ...payload, dados: { tituloId: 'x' } }));

    const gravadas = await gravadasPara(usuarioIds);
    expect(gravadas).toHaveLength(2);
    for (const linha of gravadas) {
      expect(linha.organizacaoId).toBe(empresa);
      expect(linha.dados).toMatchObject({ tituloId: 'x' });
    }
  });

  it('a mesma chaveDeDeduplicacao não grava de novo (outro evento, mesma chave)', async () => {
    const { empresa, usuarioIds } = await membros(1);
    const payload = {
      usuarioIds,
      tipo: 'aprovacao_pendente',
      titulo: 'Aprovar',
      chaveDeDeduplicacao: 'titulo:1:nivel:1',
    };

    await destino.entregar(evento(empresa, payload));
    await destino.entregar(evento(empresa, payload));

    const gravadas = await gravadasPara(usuarioIds);
    expect(gravadas.map((linha) => linha.dados)).toEqual([{ deduplicacao: 'titulo:1:nivel:1' }]);

    await destino.entregar(evento(empresa, { ...payload, tipo: 'outro_aviso' }));
    expect(await gravadasPara(usuarioIds)).toHaveLength(2);
  });

  it('a mesma chave em outra empresa é outro aviso', async () => {
    const [a, b] = [await membros(1), await membros(1)];
    const comum = { tipo: 'aviso', titulo: 'Igual', chaveDeDeduplicacao: novoUuidV7() };
    await destino.entregar(evento(a.empresa, { ...comum, usuarioIds: a.usuarioIds }));
    await destino.entregar(evento(b.empresa, { ...comum, usuarioIds: b.usuarioIds }));
    expect(await gravadasPara([...a.usuarioIds, ...b.usuarioIds])).toHaveLength(2);
  });

  it('sem chave, o mesmo evento entregue duas vezes grava uma vez; outro evento grava', async () => {
    const { empresa, usuarioIds } = await membros(1);
    const payload = { usuarioIds, tipo: 'aviso', titulo: 'Sem chave' };
    const repetido = evento(empresa, payload);

    await destino.entregar(repetido);
    await destino.entregar(repetido);
    expect(await gravadasPara(usuarioIds)).toHaveLength(1);

    await destino.entregar(evento(empresa, payload));
    const gravadas = await gravadasPara(usuarioIds);
    expect(gravadas).toHaveLength(2);
    expect(gravadas.every((linha) => linha.organizacaoId === empresa)).toBe(true);
  });

  it('duas entregas simultâneas da mesma chave gravam uma vez (trava de transação)', async () => {
    const { empresa, usuarioIds } = await membros(1);
    const payload = { usuarioIds, tipo: 'aviso', titulo: 'Corrida', chaveDeDeduplicacao: novoUuidV7() };

    await Promise.all([
      destino.entregar(evento(empresa, payload)),
      destino.entregar(evento(empresa, payload)),
    ]);

    expect(await gravadasPara(usuarioIds)).toHaveLength(1);
  });

  it('recusa organizacaoId do payload diferente da empresa do evento, sem gravar', async () => {
    const { empresa, usuarioIds } = await membros(1);
    const outra = await criarEmpresa();
    const payload = { organizacaoId: outra, usuarioIds, tipo: 'aviso', titulo: 'Errado' };

    const entrega = destino.entregar(evento(empresa, payload));
    await expect(entrega).rejects.toThrow(ErroPermanenteDoEvento);
    await expect(entrega).rejects.toMatchObject({ name: 'EmpresaDaNotificacaoDivergente' });
    expect(await gravadasPara(usuarioIds)).toEqual([]);
  });

  it('usuário sem vínculo com a empresa: descartado sem falhar (o evento não volta ao outbox)', async () => {
    const empresa = await criarEmpresa();
    const estranho = await criarUsuario();
    const payload = { usuarioIds: [estranho.id], tipo: 'aviso', titulo: 'Sem vínculo' };

    await destino.entregar(evento(empresa, payload));
    expect(await gravadasPara([estranho.id])).toEqual([]);
  });

  it('payload inválido (campo reservado em dados) é recusado', async () => {
    const { empresa, usuarioIds } = await membros(1);
    const payload = { usuarioIds, tipo: 'aviso', titulo: 'x', dados: { deduplicacao: 'y' } };

    await expect(destino.entregar(evento(empresa, payload))).rejects.toThrow(ErroPermanenteDoEvento);
    expect(await gravadasPara(usuarioIds)).toEqual([]);
  });
});
