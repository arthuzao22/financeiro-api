// S6.F6 e S6.F7 · o que torna a justificativa obrigatória na edição (RN-17; D64 b, D94, D96).
import { describe, expect, it } from 'vitest';
import { camposSensiveisAlterados } from '../../../domain/titulos/campos-sensiveis.js';
import { planejarEdicao } from '../../../domain/titulos/edicao-do-titulo.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { DadosDoTitulo } from '../repositories/titulos.repository.js';
import { justificativaDaEdicao } from '../services/justificativa-da-edicao.js';
import { EditarTituloValidator } from '../validators/editar-titulo.validator.js';
import { T1, titulo } from './bancada-da-edicao.js';

const DESCONTO = { encargos: { multa: '0', jurosAoMes: '0', desconto: '0.01', descontoAte: '2027-04-10' } };
const MULTA = { encargos: { multa: '2', jurosAoMes: '0' } };
const MOTIVO = { motivos: ['desconto_criado_ou_aumentado'] };
const total = (valor: string): object => ({
  parcelamento: {
    modo: 'partes_iguais',
    valorTotal: valor,
    quantidade: 1,
    primeiroVencimento: '2027-04-10',
    intervalo: { unidade: 'meses', quantidade: 1 },
  },
});
const REDUZIDO = { motivos: ['valor_reduzido'] };
const OS_DOIS = { motivos: ['desconto_criado_ou_aumentado', 'valor_reduzido'] };
const CAMPOS = { camposSensiveis: ['encargos'] };

/** A justificativa aceita, ou os detalhes da recusa. */
function resultado(antes: DadosDoTitulo, corpo: object, texto?: string): unknown {
  const plano = planejarEdicao(antes, new EditarTituloValidator().validar({ versao: 3, ...corpo }));
  if (plano === null) throw new Error('esperava um plano');
  const camposSensiveis = camposSensiveisAlterados(antes, plano);
  try {
    return justificativaDaEdicao({ antes, plano, camposSensiveis }, texto);
  } catch (erro) {
    if (erro instanceof ErroRegra) return [erro.codigo, erro.detalhes];
    throw erro;
  }
}

const recusa = (motivos: object): unknown => ['justificativa_obrigatoria', { minimo: 10, ...motivos }];

describe('justificativaDaEdicao', () => {
  const receber = titulo({ tipo: 'receber' });
  const receberAprovado = titulo({ tipo: 'receber', aprovadoEm: T1 });
  const pagarAprovado = titulo({ aprovadoEm: T1 });

  it.each([
    ['a receber, desconto', receber, DESCONTO, recusa(MOTIVO)],
    [
      'a receber aprovado, desconto: campos e motivo',
      receberAprovado,
      DESCONTO,
      recusa({ ...CAMPOS, ...MOTIVO }),
    ],
    ['a receber aprovado, só a multa', receberAprovado, MULTA, recusa(CAMPOS)],
    ['a receber, um centavo a menos', receber, total('8999.99'), recusa(REDUZIDO)],
    ['a receber, um centavo a mais', receber, total('9000.01'), null],
    ['a pagar, um centavo a menos', titulo(), total('8999.99'), null],
    ['a receber, desconto e valor', receber, { ...DESCONTO, ...total('8999.99') }, recusa(OS_DOIS)],
    [
      'a receber aprovado, desconto e valor: os três motivos',
      receberAprovado,
      { ...DESCONTO, ...total('8999.99') },
      recusa({ camposSensiveis: ['valor', 'rateio', 'encargos'], ...OS_DOIS }),
    ],
    ['a receber, só a multa', receber, MULTA, null],
    ['a pagar aprovado, desconto', pagarAprovado, DESCONTO, recusa(CAMPOS)],
    ['a pagar, desconto', titulo(), DESCONTO, null],
    ['a receber aprovado, só a descrição', receberAprovado, { descricao: 'Outra' }, null],
  ])('%s', (...caso) => {
    const [, antes, corpo, esperado] = caso;
    expect(resultado(antes, corpo)).toEqual(esperado);
    expect(resultado(antes, corpo, '  Combinado com o cliente ')).toBe('Combinado com o cliente');
  });
});
