import { describe, expect, it } from 'vitest';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import { MODELO_GENERICO } from '../../../domain/extratos/csv/modelo-generico.js';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { camposMudadosDoMapeamento } from '../services/retratos-do-mapeamento-csv.js';
import { AlterarMapeamentoCsvValidator } from '../validators/alterar-mapeamento-csv.validator.js';
import { ConfigDoMapeamentoSchema } from '../validators/config-do-mapeamento.js';
import { CriarMapeamentoCsvValidator } from '../validators/criar-mapeamento-csv.validator.js';
import { ListarMapeamentosCsvValidator } from '../validators/listar-mapeamentos-csv.validator.js';

const { config } = MODELO_GENERICO;
const ID = '019b0000-0000-7000-8000-000000000001';
const CORPO = { contaId: null, nome: 'Banco fictício', config };

const recusa = (validar: () => unknown): void => {
  expect(validar).toThrow(ErroValidacao);
};

describe('CriarMapeamentoCsvValidator', () => {
  const validador = new CriarMapeamentoCsvValidator();
  const comConfig = (troca: object): object => ({ ...CORPO, config: { ...config, ...troca } });

  it('aceita o modelo genérico e apara os nomes', () => {
    expect(validador.validar(CORPO)).toEqual(CORPO);
    expect(validador.validar(comConfig({ colunaDaData: '  Data ' })).config.colunaDaData).toBe('Data');
  });

  it.each([
    { modo: 'com_sinal', coluna: 'V' },
    { modo: 'com_dc', coluna: 'V', colunaDaLetra: 'T' },
    { modo: 'debito_credito', colunaDeDebito: 'D', colunaDeCredito: 'C' },
  ])('aceita o valor em $modo', (valor) => {
    expect(validador.validar(comConfig({ valor })).config.valor).toEqual(valor);
  });

  it.each([
    ['separador fora da lista', { separador: '#' }],
    ['decimal fora da lista', { decimal: ',' }],
    ['formato de data fora da lista', { formatoDaData: 'mm/dd/aaaa' }],
    ['cabeçalho na linha 0', { linhaDoCabecalho: 0 }],
    ['cabeçalho além da linha 100', { linhaDoCabecalho: 101 }],
    ['cabeçalho quebrado', { linhaDoCabecalho: 1.5 }],
    ['coluna vazia', { colunaDaData: ' ' }],
    ['coluna com 101 caracteres', { colunaDaData: 'x'.repeat(101) }],
    ['coluna com quebra de linha', { colunaDaData: 'a\nb' }],
    ['sem coluna de descrição', { colunasDaDescricao: [] }],
    [
      '11 colunas de descrição',
      { colunasDaDescricao: Array.from({ length: 11 }, (_, i) => `C${String(i)}`) },
    ],
    ['documento ausente', { colunaDoDocumento: undefined }],
    ['modo desconhecido', { valor: { modo: 'outro', coluna: 'V' } }],
    ['modo sem a coluna dele', { valor: { modo: 'com_dc', coluna: 'V' } }],
    ['coluna de outro modo', { valor: { modo: 'com_sinal', coluna: 'V', colunaDaLetra: 'T' } }],
    ['campo a mais', { extra: true }],
  ])('recusa %s', (_caso, troca) => {
    recusa(() => validador.validar(comConfig(troca)));
  });

  it('recusa sem contaId e com ativo no corpo', () => {
    recusa(() => validador.validar({ nome: 'A', config }));
    recusa(() => validador.validar({ ...CORPO, ativo: true }));
  });

  it('a maior config aceita cabe nos 16 KB da coluna', () => {
    // O pior caso por unidade UTF-16: 3 bytes no euro, 2 no emoji (par) e na aspa escapada.
    for (const nome of ['€'.repeat(100), '\u{1F600}'.repeat(50), '"'.repeat(100)]) {
      const maior = ConfigDoMapeamentoSchema.parse({
        ...config,
        linhaDoCabecalho: 100,
        colunaDaData: nome,
        colunasDaDescricao: Array.from({ length: 10 }, () => nome),
        colunaDoDocumento: nome,
        valor: { modo: 'debito_credito', colunaDeDebito: nome, colunaDeCredito: nome },
      });
      expect(Buffer.byteLength(JSON.stringify(maior, null, 1))).toBeLessThan(16_384);
    }
  });
});

describe('AlterarMapeamentoCsvValidator', () => {
  const validador = new AlterarMapeamentoCsvValidator();

  it('exige a versão e algum campo; não aceita a conta nem config pela metade', () => {
    expect(validador.validar({ versao: 1, ativo: false })).toEqual({ versao: 1, ativo: false });
    recusa(() => validador.validar({ versao: 1 }));
    recusa(() => validador.validar({ ativo: false }));
    recusa(() => validador.validar({ versao: 1, contaId: ID }));
    recusa(() => validador.validar({ versao: 1, config: { separador: ',' } }));
  });
});

it('ListarMapeamentosCsvValidator: contaId e ativo', () => {
  const validador = new ListarMapeamentosCsvValidator();
  expect(validador.validar({ contaId: ID, ativo: 'true' })).toEqual({ contaId: ID, ativo: true });
  recusa(() => validador.validar({ contaId: 'abc' }));
  recusa(() => validador.validar({ outro: '1' }));
});

it('a config com as chaves em outra ordem, como o jsonb devolve, não é mudança', () => {
  const { valor, ...resto } = config;
  const doBanco: MapeamentoCsv = { valor, ...resto };
  const atual = { nome: 'A', config, ativo: true };
  expect(camposMudadosDoMapeamento(atual, { ...atual, config: doBanco })).toEqual([]);
  const outra = { ...config, separador: ',' } as const;
  expect(camposMudadosDoMapeamento(atual, { ...atual, config: outra, ativo: false })).toEqual([
    'config',
    'ativo',
  ]);
});
