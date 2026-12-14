// S1.7 · EmailDeConvite (preparador do job auth.enviar-email, tipo convite): só envia para convite
// pendente em empresa ativa e conta ativa; carta conforme a conta tem senha; teto global de 10
// convites por destinatário em 24 h, somando empresas (D32 (l)).
import { afterAll, describe, expect, it } from 'vitest';
import { TokenOpaco } from '../../../infra/seguranca/token-opaco.js';
import { montarEmailDeConvite } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  mudarStatusDaEmpresa,
  vincular,
} from './cenario-de-auth.js';
import {
  criarConvidado,
  desativarUsuario,
  emitirToken,
  tokenDoTexto,
  tokenPeloClaro,
  tokensDo,
} from './cenario-de-senha.js';

afterAll(encerrarTudo);

const preparador = montarEmailDeConvite();

/** Usuário com convites recebidos de `quantos` empresas, cada um criado `criadoHa` minutos atrás. */
async function convitesRecebidos(usuarioId: string, quantos: number, criadoHa: number): Promise<void> {
  for (let i = 0; i < quantos; i += 1) {
    const empresa = await criarEmpresa();
    await vincular(empresa, usuarioId, { status: 'convidado' });
    await emitirToken(usuarioId, 'convite', { organizacaoId: empresa, criadoHa, usado: true, minutos: 2880 });
  }
}

describe('EmailDeConvite: quando não há o que enviar', () => {
  it('sem organizacaoId → null', async () => {
    const usuario = await criarConvidado();
    expect(await preparador.preparar(usuario.id)).toBeNull();
    expect(await tokensDo(usuario.id)).toEqual([]);
  });

  it('conta inativa → null, sem token', async () => {
    const usuario = await criarConvidado();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'convidado' });
    await desativarUsuario(usuario.id);
    expect(await preparador.preparar(usuario.id, empresa)).toBeNull();
    expect(await tokensDo(usuario.id)).toEqual([]);
  });

  it.each(['ativo', 'suspenso'] as const)(
    'vínculo %s (convite já aceito ou retirado) → null',
    async (status) => {
      const usuario = await criarUsuario();
      const empresa = await criarEmpresa();
      await vincular(empresa, usuario.id, { status });
      expect(await preparador.preparar(usuario.id, empresa)).toBeNull();
      expect(await tokensDo(usuario.id)).toEqual([]);
    },
  );

  it.each(['suspensa', 'pendente', 'rejeitada'] as const)('empresa %s → null', async (status) => {
    const usuario = await criarConvidado();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'convidado' });
    await mudarStatusDaEmpresa(empresa, status);
    expect(await preparador.preparar(usuario.id, empresa)).toBeNull();
    expect(await tokensDo(usuario.id)).toEqual([]);
  });

  it('empresa sem vínculo com o usuário → null', async () => {
    const usuario = await criarConvidado();
    const empresa = await criarEmpresa();
    expect(await preparador.preparar(usuario.id, empresa)).toBeNull();
  });
});

describe('EmailDeConvite: emissão', () => {
  it('convite pendente: link de 48 h da empresa, sha256 no banco, e anula o link anterior da mesma empresa', async () => {
    const usuario = await criarConvidado();
    const empresa = await criarEmpresa({ nome: 'Padaria' });
    await vincular(empresa, usuario.id, { status: 'convidado' });
    const anterior = await emitirToken(usuario.id, 'convite', { organizacaoId: empresa, criadoHa: 30 });

    const email = await preparador.preparar(usuario.id, empresa);

    if (email === null) throw new Error('sem e-mail');
    expect(email.para).toBe(usuario.email);
    expect(email.assunto).toBe('Convite de "Padaria"');
    const token = tokenDoTexto(email.texto);
    expect(await tokenPeloClaro(token)).toMatchObject({
      finalidade: 'convite',
      organizacaoId: empresa,
      usadoEm: null,
      tokenHash: TokenOpaco.hash(token),
    });
    expect((await tokenPeloClaro(anterior))?.usadoEm).not.toBeNull();
  });

  it('o 11º convite em 24 h para o mesmo destinatário, somando empresas, não sai', async () => {
    const usuario = await criarConvidado();
    await convitesRecebidos(usuario.id, 10, 60);
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'convidado' });

    expect(await preparador.preparar(usuario.id, empresa)).toBeNull();

    expect(await tokensDo(usuario.id)).toHaveLength(10);
  });

  it('com 9 convites em 24 h o 10º ainda sai', async () => {
    const usuario = await criarConvidado();
    await convitesRecebidos(usuario.id, 9, 60);
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'convidado' });

    expect(await preparador.preparar(usuario.id, empresa)).not.toBeNull();
  });

  it('convites de mais de 24 h atrás não contam no teto', async () => {
    const usuario = await criarConvidado();
    await convitesRecebidos(usuario.id, 10, 25 * 60);
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'convidado' });

    expect(await preparador.preparar(usuario.id, empresa)).not.toBeNull();
  });

  it('a redefinição de senha não conta no teto do convite', async () => {
    const usuario = await criarConvidado();
    for (let i = 0; i < 10; i += 1) {
      await emitirToken(usuario.id, 'redefinir_senha', { criadoHa: 30, usado: true });
    }
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'convidado' });

    expect(await preparador.preparar(usuario.id, empresa)).not.toBeNull();
  });
});
