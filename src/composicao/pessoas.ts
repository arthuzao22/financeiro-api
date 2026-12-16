import { Auditor } from '../infra/auditoria/auditor.js';
import { PessoasController } from '../modules/pessoas/controllers/pessoas.controller.js';
import { PessoaMapper } from '../modules/pessoas/mappers/pessoa.mapper.js';
import { PessoasRepository } from '../modules/pessoas/repositories/pessoas.repository.js';
import { CofreDeDadosBancarios } from '../modules/pessoas/services/cofre-de-dados-bancarios.js';
import { PessoasService } from '../modules/pessoas/services/pessoas.service.js';
import { IdDaPessoaValidator } from '../modules/pessoas/validators/id-da-pessoa.validator.js';
import { ListarPessoasValidator } from '../modules/pessoas/validators/listar-pessoas.validator.js';
import type { Base } from './base.js';
import { montarCifradorAesGcm } from './cifradores.js';

const PAR_DOS_CADASTROS = ['CADASTROS_CHAVE_CIFRA', 'CADASTROS_CHAVE_CIFRA_ANTERIOR'] as const;

/** Cofre dos dados bancários e Pix: AES-256-GCM com `CADASTROS_CHAVE_CIFRA` (e a anterior). */
export function montarCofreDeDadosBancarios(base: Pick<Base, 'env' | 'logger'>): CofreDeDadosBancarios {
  return new CofreDeDadosBancarios(montarCifradorAesGcm(base.env, base.logger, PAR_DOS_CADASTROS));
}

/** /pessoas (S3.4). */
export function montarPessoas(base: Pick<Base, 'banco' | 'env' | 'logger'>): PessoasController {
  const service = new PessoasService({
    banco: base.banco,
    pessoas: new PessoasRepository(),
    cofre: montarCofreDeDadosBancarios(base),
    mapper: new PessoaMapper(),
    auditor: new Auditor(),
  });
  const validadores = { id: new IdDaPessoaValidator(), listar: new ListarPessoasValidator() };
  return new PessoasController(service, validadores);
}
