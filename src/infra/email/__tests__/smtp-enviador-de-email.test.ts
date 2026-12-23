import { afterEach, describe, expect, it, vi } from 'vitest';
import { SmtpEnviadorDeEmail } from '../smtp-enviador-de-email.js';

/** Transporte falso do nodemailer: guarda a configuração e cada mensagem. */
const smtp = vi.hoisted(() => ({
  configuracoes: new Array<unknown>(),
  mensagens: new Array<Record<string, unknown>>(),
  falhas: new Array<Error>(),
}));

vi.mock('nodemailer', () => ({
  createTransport: (configuracao: unknown) => {
    smtp.configuracoes.push(configuracao);
    return {
      sendMail: async (mensagem: Record<string, unknown>) => {
        await Promise.resolve();
        const falha = smtp.falhas.shift();
        if (falha !== undefined) throw falha;
        smtp.mensagens.push(mensagem);
        return {};
      },
    };
  },
}));

afterEach(() => {
  smtp.configuracoes.length = 0;
  smtp.mensagens.length = 0;
  smtp.falhas.length = 0;
});

const CONFIGURACAO = {
  url: 'smtps://u:p@smtp.teste.local:465',
  remetente: 'ZFlow <nao-responda@zflow.test>',
};

describe('SmtpEnviadorDeEmail (transporte falso do nodemailer)', () => {
  it('monta o transporte com a URL e os tetos de tempo', () => {
    expect(new SmtpEnviadorDeEmail(CONFIGURACAO)).toBeInstanceOf(SmtpEnviadorDeEmail);
    expect(smtp.configuracoes).toEqual([
      { url: CONFIGURACAO.url, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 },
    ]);
  });

  it('to vai como objeto de endereço (vírgula no e-mail não vira dois destinatários)', async () => {
    const enviador = new SmtpEnviadorDeEmail(CONFIGURACAO);
    await enviador.enviar({ para: 'a@teste.local,b@outro.test', assunto: 'Assunto', texto: 'Corpo' });

    expect(smtp.mensagens).toHaveLength(1);
    expect(smtp.mensagens[0]?.to).toEqual({ name: '', address: 'a@teste.local,b@outro.test' });
  });

  it('from é o remetente; subject o assunto; text o corpo com a assinatura', async () => {
    const enviador = new SmtpEnviadorDeEmail(CONFIGURACAO);
    await enviador.enviar({ para: 'p@teste.local', assunto: 'Assunto', texto: 'Corpo' });
    expect(smtp.mensagens[0]).toEqual({
      from: CONFIGURACAO.remetente,
      to: { name: '', address: 'p@teste.local' },
      subject: 'Assunto',
      text: 'Corpo\n\n--\nZFlow · Desenvolvido por Zanart',
    });
  });

  it.each([
    [{ code: 'EENVELOPE', responseCode: 550 }, 'EENVELOPE 550'],
    [{ code: 'EAUTH' }, 'EAUTH'],
    [{ code: 'p@teste.local', responseCode: 200 }, 'sem código'],
  ])('a falha é lançada (o job refaz) só com os códigos, sem o endereço: %j', async (codigos, esperado) => {
    smtp.falhas.push(Object.assign(new Error('550 p@teste.local recusado'), codigos));
    const enviador = new SmtpEnviadorDeEmail(CONFIGURACAO);
    const erro: unknown = await enviador
      .enviar({ para: 'p@teste.local', assunto: 'a', texto: 't' })
      .catch((e: unknown) => e);
    expect(erro).toEqual(new Error(`o e-mail não foi aceito (${esperado})`));
    expect(erro).not.toHaveProperty('cause');
  });
});
