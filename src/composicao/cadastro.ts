import { Auditor } from '../infra/auditoria/auditor.js';
import type { PoliticaDeRetentativa } from '../infra/jobs/tarefa-da-fila.js';
import { OutboxPublisher } from '../infra/outbox/outbox-publisher.js';
import { CadastroController } from '../modules/cadastro/controllers/cadastro.controller.js';
import { NotificarPlataformaCadastro } from '../modules/cadastro/jobs/notificar-plataforma-cadastro.tarefa.js';
import { CadastroRepository } from '../modules/cadastro/repositories/cadastro.repository.js';
import { CadastroService } from '../modules/cadastro/services/cadastro.service.js';
import { NotificacoesRepository } from '../modules/notificacoes/repositories/notificacoes.repository.js';
import { NotificacoesService } from '../modules/notificacoes/services/notificacoes.service.js';
import type { Base } from './base.js';
import { montarServicoDeSenha } from './senha.js';

/** 3 novas tentativas a partir de 30 s (backoff dobrando). */
const RETENTATIVA_DA_NOTIFICACAO: PoliticaDeRetentativa = { tentativas: 3, intervaloSegundos: 30 };

/** Autocadastro público (S2.5). A confirmação passa pelo service de senha (módulo auth). */
export function montarCadastro(base: Pick<Base, 'banco'>): CadastroController {
  const service = new CadastroService({
    banco: base.banco,
    cadastros: new CadastroRepository(),
    confirmador: montarServicoDeSenha(base),
    outbox: new OutboxPublisher(),
    auditor: new Auditor(),
  });
  return new CadastroController(service);
}

/** Worker: o job que avisa os admins da plataforma de um cadastro confirmado. */
export function montarNotificacaoDeCadastro(base: Pick<Base, 'banco'>): NotificarPlataformaCadastro {
  return new NotificarPlataformaCadastro({
    banco: base.banco,
    cadastros: new CadastroRepository(),
    notificacoes: new NotificacoesService(new NotificacoesRepository()),
    retentativa: RETENTATIVA_DA_NOTIFICACAO,
  });
}
