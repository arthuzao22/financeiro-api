import { describe, expect, it } from 'vitest';
import { CAMPOS_SENSIVEIS, VALOR_REDIGIDO } from '../../logger.js';
import { mascararRegistro } from '../mascara-de-auditoria.js';

describe('mascararRegistro', () => {
  it('troca o valor das chaves sensíveis na raiz e preserva as demais', () => {
    expect(
      mascararRegistro({ status: 'ativo', valor: '10.00', cpf: '12345678909', senha: 'x', nulo: null }),
    ).toEqual({
      status: 'ativo',
      valor: '10.00',
      cpf: VALOR_REDIGIDO,
      senha: VALOR_REDIGIDO,
      nulo: null,
    });
  });

  it('mascara em qualquer nível de objeto e dentro de listas', () => {
    const registro = {
      favorecido: { nome: 'Fulano', dadosBancarios: { agencia: '0001' }, contato: { chavePix: 'pix' } },
      parcelas: [{ numero: 1, conta: '999-9' }, [{ cnpj: '11222333000181' }], 'texto', 3],
    };

    expect(mascararRegistro(registro)).toEqual({
      favorecido: { nome: 'Fulano', dadosBancarios: VALOR_REDIGIDO, contato: { chavePix: VALOR_REDIGIDO } },
      parcelas: [{ numero: 1, conta: VALOR_REDIGIDO }, [{ cnpj: VALOR_REDIGIDO }], 'texto', 3],
    });
  });

  it('compara a chave sem diferenciar maiúsculas', () => {
    expect(mascararRegistro({ CPF: '1', ChavePix: '2', APIKEY: '3', Nome: 'x' })).toEqual({
      CPF: VALOR_REDIGIDO,
      ChavePix: VALOR_REDIGIDO,
      APIKEY: VALOR_REDIGIDO,
      Nome: 'x',
    });
  });

  it('mascara o valor inteiro, mesmo objeto, lista ou nulo, sob chave sensível', () => {
    expect(mascararRegistro({ documento: { numero: '1' }, conta: ['a'], token: null })).toEqual({
      documento: VALOR_REDIGIDO,
      conta: VALOR_REDIGIDO,
      token: VALOR_REDIGIDO,
    });
  });

  it('toda a lista de campos sensíveis do log é mascarada', () => {
    const registro = Object.fromEntries(CAMPOS_SENSIVEIS.map((campo) => [campo, 'valor-secreto']));

    expect(JSON.stringify(mascararRegistro(registro))).not.toContain('valor-secreto');
  });

  it('não altera o registro recebido', () => {
    const registro = { cpf: '1', aninhado: { senha: '2' } };

    mascararRegistro(registro);

    expect(registro).toEqual({ cpf: '1', aninhado: { senha: '2' } });
  });
});
