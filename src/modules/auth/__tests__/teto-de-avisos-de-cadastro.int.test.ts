// S2.5 · revisão de segurança: teto diário por destinatário dos avisos do autocadastro (5 pedidos
// em 24 h, contando o atual) e o descarte sem erro, com o log sem o e-mail.
import { afterAll, describe, expect, it } from 'vitest';
import { PoliticaDeAvisoDeCadastro } from '../../../domain/autenticacao/politica-de-aviso-de-cadastro.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { criarLogger } from '../../../infra/logger.js';
import { EVENTO_DOCUMENTO_EXISTENTE, EVENTOS_DE_AUTH } from '../eventos/eventos-de-auth.js';
import { ContaExistenteComTeto } from '../jobs/conta-existente-com-teto.js';
import { DocumentoExistenteComTeto } from '../jobs/documento-existente-com-teto.js';
import { TetoDeAvisosDeCadastro } from '../jobs/teto-de-avisos-de-cadastro.js';
import { AvisosDeCadastroRepository } from '../repositories/avisos-de-cadastro.repository.js';
import { banco, encerrarTudo } from './cenario-de-auth.js';

const HORA = 3_600_000;
const linhasDoLog: string[] = [];
const logger = criarLogger('warn', { write: (linha: string) => linhasDoLog.push(linha) });
const teto = new TetoDeAvisosDeCadastro({
  banco,
  avisos: new AvisosDeCadastroRepository(),
  politica: new PoliticaDeAvisoDeCadastro(),
  logger,
});

function carta(para: string): Email {
  return { para, assunto: 'aviso', texto: 'texto' };
}

interface Pedidos {
  readonly tipo: string;
  readonly agregadoId: string;
  readonly payload: Readonly<Record<string, string>>;
  readonly quantos: number;
  readonly criadoEm?: Date;
}

async function gravarPedidos(pedidos: Pedidos): Promise<void> {
  const { tipo, agregadoId, payload, quantos, criadoEm = new Date() } = pedidos;
  const linha = { tipo, agregadoTipo: 'usuario', agregadoId, payload: { ...payload }, criadoEm };
  await banco.comSistema(async (tx) =>
    tx.eventoOutbox.createMany({ data: Array.from({ length: quantos }, () => linha) }),
  );
}

afterAll(encerrarTudo);

describe('Teto diário dos avisos do autocadastro (S2.5)', () => {
  it('conta existente: até 5 pedidos do usuário em 24 h o aviso sai; no 6º, null', async () => {
    const usuarioId = novoUuidV7();
    const preparador = new ContaExistenteComTeto({ preparar: () => Promise.resolve(carta('a@b.com')) }, teto);
    const pedido = {
      tipo: EVENTOS_DE_AUTH.cadastroContaExistente,
      agregadoId: usuarioId,
      payload: { usuarioId },
    };
    await gravarPedidos({ ...pedido, quantos: 3, criadoEm: new Date(Date.now() - 25 * HORA) });
    await gravarPedidos({ ...pedido, quantos: 5 });
    expect(await preparador.preparar(usuarioId)).not.toBeNull();
    await gravarPedidos({ ...pedido, quantos: 1 });
    expect(await preparador.preparar(usuarioId)).toBeNull();
  });

  it('documento existente: conta o e-mail do payload sem diferenciar maiúsculas; o log não leva o e-mail', async () => {
    const email = `teto-${novoUuidV7()}@exemplo.com`;
    const documento = new DocumentoExistenteComTeto(carta, teto);
    const pedido = { tipo: EVENTO_DOCUMENTO_EXISTENTE, agregadoId: novoUuidV7(), payload: { email } };
    await gravarPedidos({ ...pedido, quantos: 5 });
    expect((await documento.montar(email))?.para).toBe(email);
    await gravarPedidos({ ...pedido, payload: { email: email.toUpperCase() }, quantos: 1 });
    linhasDoLog.length = 0;
    expect(await documento.montar(email)).toBeNull();
    expect(linhasDoLog.join('')).toContain('teto diário');
    expect(linhasDoLog.join('').toLowerCase()).not.toContain(email);
  });
});
