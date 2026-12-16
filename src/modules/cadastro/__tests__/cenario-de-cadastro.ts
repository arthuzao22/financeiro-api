import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { PoliticaDeTokenSenha } from '../../../domain/autenticacao/politica-de-token-senha.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { banco } from '../../auth/__tests__/cenario-de-auth.js';
import { EmailDeContaExistente } from '../../auth/jobs/email-de-conta-existente.js';
import { EmailDeVerificacaoDeCadastro } from '../../auth/jobs/email-de-verificacao-de-cadastro.js';
import { TokensSenhaRepository } from '../../auth/repositories/tokens-senha.repository.js';
import { UsuariosRepository } from '../../auth/repositories/usuarios.repository.js';
import { VinculosRepository } from '../../auth/repositories/vinculos.repository.js';
import { EmissorDeTokenSenha } from '../../auth/services/emissor-de-token-senha.js';
import { cartas } from '../../equipe/__tests__/cenario-de-equipe.js';
import { NotificacoesRepository } from '../../notificacoes/repositories/notificacoes.repository.js';
import { NotificacoesService } from '../../notificacoes/services/notificacoes.service.js';
import { NotificarPlataformaCadastro } from '../jobs/notificar-plataforma-cadastro.tarefa.js';
import { CadastroRepository } from '../repositories/cadastro.repository.js';

/**
 * Cenários da S2.5 (autocadastro) no Postgres real: o corpo do pedido, CNPJ válido aleatório, os
 * preparadores do worker com as peças reais e a leitura do que foi gravado (em `comSistema`).
 */

export const ROTA = '/api/v1/cadastro';

const PESOS_DV1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_DV2 = [6, ...PESOS_DV1];
const DIGITOS_DA_BASE = 12;

function digito(base: string, pesos: readonly number[]): string {
  const soma = base.split('').reduce((total, caractere, i) => total + Number(caractere) * (pesos[i] ?? 0), 0);
  const resto = soma % 11;
  return String(resto < 2 ? 0 : 11 - resto);
}

/** CNPJ numérico válido e aleatório (14 dígitos, sem máscara). */
export function cnpjNovo(): string {
  const base = Array.from({ length: DIGITOS_DA_BASE }, () => String(Math.floor(Math.random() * 10))).join('');
  const comDv1 = base + digito(base, PESOS_DV1);
  return comDv1 + digito(comDv1, PESOS_DV2);
}

export function emailDoCadastro(): string {
  return `cadastro-${novoUuidV7()}@teste.local`;
}

export interface DadosDoPedido {
  readonly documento?: string;
  readonly email?: string;
  readonly extras?: Readonly<Record<string, unknown>>;
}

export function corpoDoCadastro(dados: DadosDoPedido = {}): Record<string, unknown> {
  return {
    empresa: {
      razaoSocial: 'Padaria Autocadastro Ltda',
      nomeFantasia: 'Padaria Auto',
      documento: dados.documento ?? cnpjNovo(),
    },
    admin: { nome: 'Dona da Padaria', email: dados.email ?? emailDoCadastro() },
    aceiteDosTermos: true,
    ...dados.extras,
  };
}

export async function cadastrar(app: Express, corpo: object): Promise<Response> {
  return request(app).post(ROTA).set('User-Agent', 'teste-cadastro').send(corpo);
}

export async function confirmar(app: Express, corpo: object): Promise<Response> {
  return request(app).post(`${ROTA}/confirmar`).send(corpo);
}

export interface Cadastrado {
  readonly organizacaoId: string;
  readonly status: string;
  readonly origemCadastro: string;
  readonly usuarioId: string;
  readonly senhaHash: string;
  readonly emailVerificadoEm: Date | null;
  readonly papel: string;
  readonly statusDoVinculo: string;
}

/** O que o autocadastro gravou para o e-mail (null se nada). */
export async function cadastroDoEmail(email: string): Promise<Cadastrado | null> {
  return banco.comSistema(async (tx) => {
    const usuario = await tx.usuario.findFirst({
      where: { email },
      select: { id: true, senhaHash: true, emailVerificadoEm: true },
    });
    if (usuario === null) return null;
    const vinculo = await tx.organizacaoUsuario.findFirstOrThrow({
      where: { usuarioId: usuario.id },
      select: {
        papel: true,
        status: true,
        organizacao: { select: { id: true, status: true, origemCadastro: true } },
      },
    });
    return {
      organizacaoId: vinculo.organizacao.id,
      status: vinculo.organizacao.status,
      origemCadastro: vinculo.organizacao.origemCadastro,
      usuarioId: usuario.id,
      senhaHash: usuario.senhaHash,
      emailVerificadoEm: usuario.emailVerificadoEm,
      papel: vinculo.papel,
      statusDoVinculo: vinculo.status,
    };
  });
}

export async function empresasComDocumento(documento: string): Promise<number> {
  return banco.comSistema(async (tx) => tx.organizacao.count({ where: { documento } }));
}

/** Eventos do outbox com o e-mail no payload (só o aviso de documento já cadastrado o leva). */
export async function eventosComEmail(
  email: string,
): Promise<{ tipo: string; organizacaoId: string | null }[]> {
  return banco.comSistema(async (tx) =>
    tx.eventoOutbox.findMany({
      where: { payload: { path: ['email'], equals: email } },
      select: { tipo: true, organizacaoId: true },
      orderBy: { id: 'asc' },
    }),
  );
}

export async function notificacoesDaEmpresa(
  organizacaoId: string,
): Promise<{ usuarioId: string; tipo: string }[]> {
  return banco.comSistema(async (tx) =>
    tx.notificacao.findMany({
      where: { dados: { path: ['organizacaoId'], equals: organizacaoId } },
      select: { usuarioId: true, tipo: true },
    }),
  );
}

/** Os preparadores e o job do worker com as peças reais (os mesmos de `montarEmails`). */
export function montarWorkerDoCadastro(): {
  verificacao: EmailDeVerificacaoDeCadastro;
  contaExistente: EmailDeContaExistente;
  notificar: NotificarPlataformaCadastro;
} {
  const usuarios = new UsuariosRepository();
  const tokens = new TokensSenhaRepository();
  const emissor = new EmissorDeTokenSenha(tokens, new PoliticaDeTokenSenha());
  const verificacao = new EmailDeVerificacaoDeCadastro({
    banco,
    usuarios,
    vinculos: new VinculosRepository(),
    emissor,
    cartas,
  });
  const contaExistente = new EmailDeContaExistente({ banco, usuarios, verificacao, cartas });
  const notificar = new NotificarPlataformaCadastro({
    banco,
    cadastros: new CadastroRepository(),
    notificacoes: new NotificacoesService(new NotificacoesRepository()),
    retentativa: { tentativas: 1, intervaloSegundos: 1 },
  });
  return { verificacao, contaExistente, notificar };
}
