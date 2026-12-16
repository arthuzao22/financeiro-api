import { PoliticaDeSenha } from '../domain/autenticacao/politica-de-senha.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { OutboxPublisher } from '../infra/outbox/outbox-publisher.js';
import { HasherDeSenha } from '../infra/seguranca/hasher-de-senha.js';
import { SenhaController } from '../modules/auth/controllers/senha.controller.js';
import { SessoesRepository } from '../modules/auth/repositories/sessoes.repository.js';
import { TokensSenhaRepository } from '../modules/auth/repositories/tokens-senha.repository.js';
import { UsuariosRepository } from '../modules/auth/repositories/usuarios.repository.js';
import { VinculosRepository } from '../modules/auth/repositories/vinculos.repository.js';
import { SenhaService } from '../modules/auth/services/senha.service.js';
import type { Base } from './base.js';

/**
 * O service de senha e convite (S1.4); também confirma o autocadastro (S2.5), que o módulo
 * cadastro usa pelo service.
 */
export function montarServicoDeSenha(base: Pick<Base, 'banco'>): SenhaService {
  return new SenhaService({
    banco: base.banco,
    usuarios: new UsuariosRepository(),
    tokens: new TokensSenhaRepository(),
    sessoes: new SessoesRepository(),
    vinculos: new VinculosRepository(),
    hasher: new HasherDeSenha(),
    politica: new PoliticaDeSenha(),
    outbox: new OutboxPublisher(),
    auditor: new Auditor(),
  });
}

/** Rotas de senha e convite da API (S1.4). O e-mail sai no worker (`composicao/emails.ts`). */
export function montarSenha(base: Pick<Base, 'banco'>): SenhaController {
  return new SenhaController(montarServicoDeSenha(base));
}
