import { describe, expect, it } from 'vitest';
import { EnviadorDeEmailEmMemoria } from '../../../infra/email/__tests__/enviador-de-email-em-memoria.js';
import { EnfileiradorEmMemoria } from '../../../infra/jobs/__tests__/enfileirador-em-memoria.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { cartas } from '../../equipe/__tests__/cenario-de-equipe.js';
import { EnfileirarEmailPorEndereco } from '../../auth/eventos/enfileirar-email-por-endereco.destino.js';
import type { TipoDeEmailPorEndereco } from '../../auth/eventos/eventos-de-auth.js';
import {
  type CartaPorEndereco,
  EnviarEmailPorEndereco,
} from '../../auth/jobs/enviar-email-por-endereco.tarefa.js';
import { EnfileirarNotificacaoDeCadastro } from '../eventos/enfileirar-notificacao-de-cadastro.destino.js';
import { CriarCadastroValidator } from '../validators/criar-cadastro.validator.js';

const CNPJ = '11222333000181';
const USUARIO = '019b0000-0000-7000-8000-000000000001';
const EMPRESA = '019b0000-0000-7000-8000-0000000000a1';
const RETENTATIVA = { tentativas: 3, intervaloSegundos: 30 };
const validador = new CriarCadastroValidator();

function corpo(extras: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    empresa: { razaoSocial: 'Padaria Ltda', documento: '11.222.333/0001-81' },
    admin: { nome: 'Ana', email: ' Ana@Exemplo.COM ' },
    aceiteDosTermos: true,
    ...extras,
  };
}

function evento(payload: unknown): EventoDoOutbox {
  return { id: 7n, organizacaoId: null, tipo: 'x', agregadoTipo: 'usuario', agregadoId: USUARIO, payload };
}

describe('CriarCadastroValidator (S2.5)', () => {
  it('normaliza documento e e-mail; nome fantasia, telefone, UF e honeypot são opcionais', () => {
    const entrada = validador.validar(corpo());
    expect(entrada.empresa.documento.valor).toBe(CNPJ);
    expect(entrada.admin.email).toBe('ana@exemplo.com');
    expect(entrada.empresa.nomeFantasia).toBeUndefined();
    expect(entrada.site).toBeUndefined();
  });

  it.each([
    ['sem aceite dos termos', { aceiteDosTermos: false }],
    ['campo desconhecido na raiz', { senha: 'x' }],
    ['campo desconhecido na empresa', { empresa: { razaoSocial: 'A', documento: CNPJ, grupoId: 'x' } }],
    ['documento inválido', { empresa: { razaoSocial: 'A', documento: '11222333000100' } }],
    ['honeypot gigante', { site: 'x'.repeat(201) }],
  ])('%s → recusado', (_caso, extras) => {
    expect(() => validador.validar(corpo(extras))).toThrow();
  });
});

describe('E-mails do autocadastro (S2.5)', () => {
  it('a verificação leva o link /confirmar-cadastro e o prazo de 48 h; o nome entra limpo', () => {
    const email = cartas.verificacaoDeCadastro({ email: 'a@b.com', organizacao: 'Loja\nexemplo.com' }, 'tok');
    expect(email.assunto).toBe('Confirme seu cadastro no ZFlow');
    expect(email.texto).toContain('/confirmar-cadastro?token=tok');
    expect(email.texto).toContain('48 horas');
    expect(email.texto).not.toContain('exemplo.com');
  });

  it('conta existente e documento existente não repetem dados do pedido', () => {
    expect(cartas.cadastroContaExistente('a@b.com').texto).toContain('/esqueci-senha');
    const documento = cartas.cadastroDocumentoExistente('a@b.com');
    expect(documento.para).toBe('a@b.com');
    expect(documento.texto).not.toMatch(/\d{11}/);
    expect(documento.texto).not.toMatch(/CPF|CNPJ|já está cadastrado|já é cliente/i);
    expect(documento.texto).toContain('Não foi possível concluir o cadastro com os dados informados');
  });
});

describe('Filas do autocadastro (S2.5)', () => {
  it('documento existente: o destino enfileira o e-mail por endereço com a chave do evento', async () => {
    const fila = new EnfileiradorEmMemoria();
    await new EnfileirarEmailPorEndereco('cadastro_documento_existente', fila).entregar(
      evento({ email: 'a@b.com' }),
    );
    expect(fila.pedidos).toEqual([
      {
        fila: 'auth.enviar-email-por-endereco',
        dados: { tipo: 'cadastro_documento_existente', email: 'a@b.com' },
        chaveUnica: 'outbox:7',
      },
    ]);
  });

  it('payload inválido: erro permanente nos dois destinos, sem enfileirar', async () => {
    const fila = new EnfileiradorEmMemoria();
    const porEndereco = new EnfileirarEmailPorEndereco('cadastro_documento_existente', fila);
    const deCadastro = new EnfileirarNotificacaoDeCadastro(fila);
    await expect(porEndereco.entregar(evento({ email: 'x' }))).rejects.toThrow(ErroPermanenteDoEvento);
    await expect(deCadastro.entregar(evento({}))).rejects.toThrow(ErroPermanenteDoEvento);
    expect(fila.pedidos).toEqual([]);
  });

  it('o job por endereço envia a carta do tipo e recusa dados fora do formato', async () => {
    const enviador = new EnviadorDeEmailEmMemoria();
    const porTipo = new Map<TipoDeEmailPorEndereco, CartaPorEndereco>([
      ['cadastro_documento_existente', (email) => cartas.cadastroDocumentoExistente(email)],
    ]);
    const tarefa = new EnviarEmailPorEndereco(porTipo, enviador, RETENTATIVA);
    await tarefa.executar({ tipo: 'cadastro_documento_existente', email: 'a@b.com' });
    expect(enviador.enviados.map((e) => e.para)).toEqual(['a@b.com']);
    await expect(tarefa.executar({ tipo: 'outro', email: 'a@b.com' })).rejects.toThrow();
  });

  it('cadastro confirmado: enfileira a notificação; sem empresa pendente, nada', async () => {
    const fila = new EnfileiradorEmMemoria();
    const destino = new EnfileirarNotificacaoDeCadastro(fila);
    await destino.entregar(evento({ usuarioId: USUARIO, organizacaoId: null }));
    await destino.entregar(evento({ usuarioId: USUARIO, organizacaoId: EMPRESA }));
    expect(fila.pedidos).toEqual([
      {
        fila: 'notificar-plataforma-cadastro',
        dados: { organizacaoId: EMPRESA, usuarioId: USUARIO },
        chaveUnica: 'outbox:7',
      },
    ]);
  });
});
