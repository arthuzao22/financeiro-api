import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { AprovarSolicitacaoValidator } from '../validators/aprovar-solicitacao.validator.js';
import { IdDaSolicitacaoValidator } from '../validators/id-da-solicitacao.validator.js';
import { RejeitarSolicitacaoValidator } from '../validators/rejeitar-solicitacao.validator.js';

const ID = '019b0000-0000-7000-8000-00000000000a';

describe('validadores de aprovar e rejeitar', () => {
  const aprovar = new AprovarSolicitacaoValidator();
  const rejeitar = new RejeitarSolicitacaoValidator();

  it('aprovar aceita só a versao', () => {
    expect(aprovar.validar({ versao: 2 })).toEqual({ versao: 2 });
  });

  it.each([
    {},
    { versao: 0 },
    { versao: '1' },
    { versao: 1, justificativa: 'Uma justificativa' },
    { versao: 1, aprovadoEm: '2020-01-01' },
    { versao: 1, organizacaoId: ID },
  ])('aprovar recusa %j', (corpo) => {
    expect(() => aprovar.validar(corpo)).toThrow(ErroValidacao);
  });

  it('rejeitar apara; ausente ou curta passa (o mínimo é regra, 422)', () => {
    const texto = 'x'.repeat(500);
    expect(rejeitar.validar({ versao: 1, justificativa: ` ${texto} ` })).toEqual({
      versao: 1,
      justificativa: texto,
    });
    expect(rejeitar.validar({ versao: 1 })).toEqual({ versao: 1 });
    expect(rejeitar.validar({ versao: 1, justificativa: 'oi' }).justificativa).toBe('oi');
  });

  it.each([
    ['sem versao', { justificativa: 'Uma justificativa' }],
    ['501 caracteres', { versao: 1, justificativa: 'x'.repeat(501) }],
    ['caractere de controle', { versao: 1, justificativa: 'Uma justif\u0000icativa' }],
    ['campo a mais', { versao: 1, justificativa: 'Uma justificativa', nivel: 2 }],
  ])('rejeitar recusa %s', (_caso, corpo) => {
    expect(() => rejeitar.validar(corpo)).toThrow(ErroValidacao);
  });

  it(':id é uuid, em minúsculas', () => {
    const id = new IdDaSolicitacaoValidator();
    expect(id.validar({ id: ID.toUpperCase() })).toEqual({ id: ID });
    expect(() => id.validar({ id: 'x' })).toThrow(ErroValidacao);
  });
});
