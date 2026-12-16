import { describe, expect, it } from 'vitest';
import { CartasDeEmail } from '../emails/cartas-de-email.js';

const ORIGEM = 'https://painel.zflow.test';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde';
const cartas = new CartasDeEmail(ORIGEM, {
  redefinicaoMinutos: 30,
  conviteHoras: 48,
  verificacaoHoras: 48,
  bloqueioMinutos: 15,
  falhasParaBloquear: 5,
});

function links(texto: string): URL[] {
  return (texto.match(/https?:\/\/\S+/g) ?? []).map((bruto) => new URL(bruto));
}

describe('CartasDeEmail (S1.4: textos e links dos e-mails de identidade)', () => {
  it('redefinição: para o e-mail, um link em WEB_ORIGEM/redefinir-senha só com o token e o prazo de 30 min', () => {
    const email = cartas.redefinicao('pessoa@teste.local', TOKEN);
    expect(email.para).toBe('pessoa@teste.local');
    expect(email.assunto).toBe('Redefinição de senha');
    expect(email.texto).toContain('30 minutos');
    const [link, ...outros] = links(email.texto);
    expect(outros).toEqual([]);
    expect(link?.origin).toBe(ORIGEM);
    expect(link?.pathname).toBe('/redefinir-senha');
    expect([...(link?.searchParams.keys() ?? [])]).toEqual(['token']);
    expect(link?.searchParams.get('token')).toBe(TOKEN);
  });

  it('redefinição: o texto não traz o e-mail nem outro dado além do link', () => {
    const { texto } = cartas.redefinicao('pessoa@teste.local', TOKEN);
    expect(texto).not.toContain('pessoa@teste.local');
  });

  it('convite: assunto com a empresa, link em /aceitar-convite com o token e o prazo de 48 h', () => {
    const email = cartas.convite({ email: 'novo@teste.local', organizacao: 'Padaria' }, TOKEN);
    expect(email.para).toBe('novo@teste.local');
    expect(email.assunto).toBe('Convite de "Padaria"');
    expect(email.texto).toContain('48 horas');
    const [link, ...outros] = links(email.texto);
    expect(outros).toEqual([]);
    expect(link?.origin).toBe(ORIGEM);
    expect(link?.pathname).toBe('/aceitar-convite');
    expect([...(link?.searchParams.keys() ?? [])]).toEqual(['token']);
    expect(link?.searchParams.get('token')).toBe(TOKEN);
  });

  it('D28 conta bloqueada: cita 5 tentativas e 15 min e leva a /esqueci-senha, sem token', () => {
    const email = cartas.contaBloqueada('pessoa@teste.local');
    expect(email.para).toBe('pessoa@teste.local');
    expect(email.texto).toContain('5 tentativas');
    expect(email.texto).toContain('15 minutos');
    const [link, ...outros] = links(email.texto);
    expect(outros).toEqual([]);
    expect(link?.toString()).toBe(`${ORIGEM}/esqueci-senha`);
  });

  it('WEB_ORIGEM com caminho: o link usa só a origem (caminho absoluto)', () => {
    const comCaminho = new CartasDeEmail('http://localhost:5173/app/', {
      redefinicaoMinutos: 30,
      conviteHoras: 48,
      verificacaoHoras: 48,
      bloqueioMinutos: 15,
      falhasParaBloquear: 5,
    });
    const [link] = links(comCaminho.redefinicao('p@teste.local', TOKEN).texto);
    expect(link?.origin).toBe('http://localhost:5173');
    expect(link?.pathname).toBe('/redefinir-senha');
  });
});
