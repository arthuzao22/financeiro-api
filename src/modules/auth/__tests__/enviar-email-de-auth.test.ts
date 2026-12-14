import { describe, expect, it } from 'vitest';
import { EnviadorDeEmailEmMemoria } from '../../../infra/email/__tests__/enviador-de-email-em-memoria.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import type { TipoDeEmailDeAuth } from '../eventos/eventos-de-auth.js';
import { EnviarEmailDeAuth } from '../jobs/enviar-email-de-auth.tarefa.js';
import type { PreparadorDeEmail } from '../jobs/preparador-de-email.js';

const USUARIO = '019b0000-0000-7000-8000-000000000001';
const RETENTATIVA = { tentativas: 3, intervaloSegundos: 150 };
const EMAIL: Email = { para: 'p@teste.local', assunto: 'Redefinição de senha', texto: 'link' };

/** Devolve o e-mail fixo (ou null) e guarda para quem preparou. */
class PreparadorFixo implements PreparadorDeEmail {
  readonly chamadas: string[] = [];

  constructor(private readonly email: Email | null) {}

  async preparar(usuarioId: string): Promise<Email | null> {
    await Promise.resolve();
    this.chamadas.push(usuarioId);
    return this.email;
  }
}

interface Montagem {
  readonly tarefa: EnviarEmailDeAuth;
  readonly redefinicao: PreparadorFixo;
  readonly aviso: PreparadorFixo;
  readonly enviador: EnviadorDeEmailEmMemoria;
}

function montar(email: Email | null = EMAIL): Montagem {
  const redefinicao = new PreparadorFixo(email);
  const aviso = new PreparadorFixo({ ...EMAIL, assunto: 'Bloqueio' });
  const enviador = new EnviadorDeEmailEmMemoria();
  const preparadores = new Map<TipoDeEmailDeAuth, PreparadorDeEmail>([
    ['redefinicao', redefinicao],
    ['aviso_bloqueio', aviso],
  ]);
  const tarefa = new EnviarEmailDeAuth(preparadores, enviador, RETENTATIVA);
  return { tarefa, redefinicao, aviso, enviador };
}

describe('EnviarEmailDeAuth (job auth.enviar-email)', () => {
  it('fila auth.enviar-email com a retentativa recebida', () => {
    const { tarefa } = montar();
    expect(tarefa.fila).toBe('auth.enviar-email');
    expect(tarefa.retentativa).toEqual(RETENTATIVA);
  });

  it('usa só o preparador do tipo e envia o e-mail dele', async () => {
    const { tarefa, redefinicao, aviso, enviador } = montar();
    await tarefa.executar({ tipo: 'aviso_bloqueio', usuarioId: USUARIO });
    expect(aviso.chamadas).toEqual([USUARIO]);
    expect(redefinicao.chamadas).toEqual([]);
    expect(enviador.enviados.map((e) => e.assunto)).toEqual(['Bloqueio']);
  });

  it('preparador devolve null (inativo, ritmo) → não envia e conclui sem erro', async () => {
    const { tarefa, enviador } = montar(null);
    await expect(tarefa.executar({ tipo: 'redefinicao', usuarioId: USUARIO })).resolves.toBeUndefined();
    expect(enviador.enviados).toEqual([]);
  });

  it.each([
    ['nulo', null],
    ['sem tipo', { usuarioId: USUARIO }],
    ['usuarioId inválido', { tipo: 'redefinicao', usuarioId: 'x' }],
    ['tipo desconhecido', { tipo: 'boas_vindas', usuarioId: USUARIO }],
    ['convite sem organizacaoId', { tipo: 'convite', usuarioId: USUARIO }],
    ['redefinicao com organizacaoId', { tipo: 'redefinicao', usuarioId: USUARIO, organizacaoId: USUARIO }],
    ['campo extra', { tipo: 'redefinicao', usuarioId: USUARIO, email: 'p@teste.local' }],
  ])('dados inválidos (%s) → erro, sem preparar nem enviar', async (_caso, dados) => {
    const { tarefa, redefinicao, enviador } = montar();
    await expect(tarefa.executar(dados)).rejects.toThrow();
    expect(redefinicao.chamadas).toEqual([]);
    expect(enviador.enviados).toEqual([]);
  });

  it('erro do enviador é propagado (o pg-boss refaz)', async () => {
    const { tarefa, enviador } = montar();
    const erro = new Error('smtp fora');
    enviador.falharCom = erro;
    await expect(tarefa.executar({ tipo: 'redefinicao', usuarioId: USUARIO })).rejects.toBe(erro);
  });
});
