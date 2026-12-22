import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ErroRegra } from '../../../shared/errors/index.js';
import { BancoSemConexao } from '../../db/__tests__/banco-sem-conexao.js';
import { criarLogger } from '../../logger.js';
import { RastreadorEmMemoria } from '../../observabilidade/__tests__/rastreador-em-memoria.js';
import { DespachanteDoOutbox } from '../despachante-do-outbox.js';
import { ErroPermanenteDoEvento } from '../erro-permanente-do-evento.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../evento-do-outbox.js';
import { MAXIMO_DE_TENTATIVAS } from '../outbox.repository.js';
import { OutboxEmMemoria } from './outbox-em-memoria.js';

/** Entrega com sucesso, exceto os tipos que o teste mandar falhar (com o erro dado). */
function destinoQueFalha(falhas: ReadonlyMap<string, unknown> = new Map()): DestinoDeEventos & {
  entregues: EventoDoOutbox[];
} {
  const entregues: EventoDoOutbox[] = [];
  return {
    entregues,
    async entregar(evento) {
      if (falhas.has(evento.tipo)) throw falhas.get(evento.tipo);
      entregues.push(evento);
      await Promise.resolve();
    },
  };
}

/** Erro com código, como o do driver `pg` (SQLSTATE) ou do Prisma. */
class ErroComCodigo extends Error {
  constructor(
    override readonly name: string,
    readonly code: string,
  ) {
    super('mensagem com dado sensível: CPF 123.456.789-09');
  }
}

function montar(destino: DestinoDeEventos): {
  despachante: DespachanteDoOutbox;
  outbox: OutboxEmMemoria;
  banco: BancoSemConexao;
  rastreador: RastreadorEmMemoria;
} {
  const banco = new BancoSemConexao();
  const outbox = new OutboxEmMemoria();
  const rastreador = new RastreadorEmMemoria();
  const logger = criarLogger('silent');
  const despachante = new DespachanteDoOutbox({ banco, outbox, destino, logger, rastreador });
  return { despachante, outbox, banco, rastreador };
}

const falhaCom = (erro: unknown): ReadonlyMap<string, unknown> => new Map([['quebra.criado', erro]]);

describe('DespachanteDoOutbox.publicarLote (unidade)', () => {
  it('outbox vazio devolve { entregues: 0, falhas: 0 }, em contexto de sistema com timeout de 15 s', async () => {
    const { despachante, banco } = montar(destinoQueFalha());

    await expect(despachante.publicarLote()).resolves.toEqual({ entregues: 0, falhas: 0 });
    expect(banco.contextos).toEqual([{ organizacaoId: null, usuarioId: null, sistema: true }]);
    expect(banco.opcoes).toEqual([{ timeoutMs: 15_000 }]);
  });

  it('entrega cada evento em ordem e marca todos como processados', async () => {
    const destino = destinoQueFalha();
    const { despachante, outbox, rastreador } = montar(destino);
    const a = outbox.adicionar('a.criado');
    const b = outbox.adicionar('b.criado');

    await expect(despachante.publicarLote()).resolves.toEqual({ entregues: 2, falhas: 0 });

    expect(destino.entregues).toEqual([a, b]);
    expect(outbox.linhas.every((linha) => linha.processado)).toBe(true);
    await expect(despachante.publicarLote()).resolves.toEqual({ entregues: 0, falhas: 0 });
    expect(rastreador.alertas).toEqual([]);
  });

  it('falha numa entrega: conta como falha, ganha tentativa e ultimo_erro = nome do erro; o resto é processado', async () => {
    const { despachante, outbox, rastreador, banco } = montar(
      destinoQueFalha(falhaCom(new Error('destino fora com dado sensível'))),
    );
    const ok = outbox.adicionar('ok.criado');
    const quebra = outbox.adicionar('quebra.criado');

    await expect(despachante.publicarLote()).resolves.toEqual({ entregues: 1, falhas: 1 });

    expect(outbox.linha(ok.id)).toMatchObject({ processado: true, tentativas: 0 });
    expect(outbox.linha(quebra.id)).toMatchObject({ processado: false, tentativas: 1, ultimoErro: 'Error' });
    expect(rastreador.alertas).toEqual([]);
    expect(banco.desfeitas).toBe(0);
  });

  it.each([
    ['Error com código (pg)', new ErroComCodigo('DatabaseError', '23505'), 'DatabaseError:23505'],
    ['AppError', new ErroRegra('saldo_insuficiente'), 'ErroRegra:saldo_insuficiente'],
    ['valor que não é Error', 'texto solto', 'ErroDesconhecido'],
    ['null lançado', null, 'Error'],
  ])('ultimo_erro só com nome e código, nunca a mensagem: %s', async (_caso, erro, esperado) => {
    const { despachante, outbox } = montar(destinoQueFalha(falhaCom(erro)));
    const quebra = outbox.adicionar('quebra.criado');

    await despachante.publicarLote();

    expect(outbox.linha(quebra.id)).toMatchObject({ tentativas: 1, ultimoErro: esperado });
  });

  it('ultimo_erro é cortado em 300 caracteres', async () => {
    const { despachante, outbox } = montar(
      destinoQueFalha(falhaCom(new ErroComCodigo('E'.repeat(400), 'X1'))),
    );
    const quebra = outbox.adicionar('quebra.criado');

    await despachante.publicarLote();

    expect(outbox.linha(quebra.id)?.ultimoErro).toBe('E'.repeat(300));
  });

  it(`na ${String(MAXIMO_DE_TENTATIVAS)}ª falha alerta uma vez só com {eventoId, tipo, codigo} e o evento não volta`, async () => {
    const { despachante, outbox, rastreador } = montar(
      destinoQueFalha(falhaCom(new ErroComCodigo('DatabaseError', '57014'))),
    );
    const quebra = outbox.adicionar('quebra.criado');

    for (let rodada = 1; rodada < MAXIMO_DE_TENTATIVAS; rodada += 1) await despachante.publicarLote();
    expect(outbox.linha(quebra.id)?.tentativas).toBe(MAXIMO_DE_TENTATIVAS - 1);
    expect(rastreador.alertas).toEqual([]);

    await expect(despachante.publicarLote()).resolves.toEqual({ entregues: 0, falhas: 1 });
    expect(rastreador.alertas).toEqual([
      {
        mensagem: 'evento do outbox desistido',
        contexto: { eventoId: quebra.id.toString(), tipo: 'quebra.criado', codigo: '57014' },
      },
    ]);

    await expect(despachante.publicarLote()).resolves.toEqual({ entregues: 0, falhas: 0 });
    expect(outbox.linha(quebra.id)).toMatchObject({ processado: false, tentativas: MAXIMO_DE_TENTATIVAS });
    expect(rastreador.alertas).toHaveLength(1);
  });

  it('erro permanente: sai na 1ª falha, com um alerta só, e o resto do lote segue', async () => {
    const erro = new ErroPermanenteDoEvento('PayloadInvalido', 'payload inválido');
    const { despachante, outbox, rastreador } = montar(destinoQueFalha(falhaCom(erro)));
    const antes = outbox.adicionar('ok.criado');
    const quebra = outbox.adicionar('quebra.criado');
    const depois = outbox.adicionar('ok.criado');

    await expect(despachante.publicarLote()).resolves.toEqual({ entregues: 2, falhas: 1 });
    await expect(despachante.publicarLote()).resolves.toEqual({ entregues: 0, falhas: 0 });

    const ultimoErro = 'permanente:PayloadInvalido';
    expect(outbox.linha(quebra.id)).toMatchObject({
      processado: false,
      tentativas: MAXIMO_DE_TENTATIVAS,
      ultimoErro,
    });
    expect([antes, depois].map(({ id }) => outbox.linha(id)?.processado)).toEqual([true, true]);
    expect(rastreador.alertas).toEqual([
      {
        mensagem: 'evento do outbox desistido',
        contexto: { eventoId: quebra.id.toString(), tipo: 'quebra.criado', codigo: ultimoErro },
      },
    ]);
  });

  it('ZodError que não veio do payload é transitório: volta no próximo lote', async () => {
    const { error } = z.string().safeParse(1);
    const { despachante, outbox, rastreador } = montar(destinoQueFalha(falhaCom(error)));
    const quebra = outbox.adicionar('quebra.criado');

    await despachante.publicarLote();

    expect(outbox.linha(quebra.id)).toMatchObject({ tentativas: 1, ultimoErro: 'ZodError' });
    expect(rastreador.alertas).toEqual([]);
  });

  it('desistência de erro sem código alerta com codigo null', async () => {
    const { despachante, outbox, rastreador } = montar(destinoQueFalha(falhaCom(new Error('x'))));
    const quebra = outbox.adicionar('quebra.criado');
    const linha = outbox.linha(quebra.id);
    if (linha !== undefined) linha.tentativas = MAXIMO_DE_TENTATIVAS - 1;

    await despachante.publicarLote();

    expect(rastreador.alertas[0]?.contexto).toEqual({
      eventoId: quebra.id.toString(),
      tipo: 'quebra.criado',
      codigo: null,
    });
  });
});
