// S5.4b · a edição e a aprovação: ordem das escritas, efeito por status, justificativa e auditoria.
import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { ResultadoDaAlcada } from '../../aprovacoes/services/alcada.service.js';
import type { DadosDoTitulo } from '../repositories/titulos.repository.js';
import { EditarTituloValidator } from '../validators/editar-titulo.validator.js';
import { montarBancada, REGRA, T1, titulo, type Bancada, type Cenario } from './bancada-da-edicao.js';

const COM_REGRA: ResultadoDaAlcada = { situacao: 'com_regra', regra: REGRA };
const SEM_REGRA: ResultadoDaAlcada = { situacao: 'sem_regra', regra: null };
const DESLIGADO: ResultadoDaAlcada = { situacao: 'modulo_desligado', regra: null };
const JUSTIFICATIVA = 'Reajuste do contrato';

const PENDENTE = titulo({ status: 'aguardando_aprovacao' });
const APROVADO = titulo({ aprovadoEm: T1 });

/** O id da parcela no corpo é uuid; o título da bancada usa o mesmo. */
const P1 = '019b0000-0000-7000-8000-000000000001';

const comUuid = (antes: DadosDoTitulo): DadosDoTitulo => ({
  ...antes,
  parcelas: antes.parcelas.map((parcela) => ({ ...parcela, id: P1 })),
});

const total = (valor: string): object => ({
  parcelamento: { modo: 'manual', parcelas: [{ id: P1, valor, vencimento: '2027-04-10' }] },
});

interface Editada extends Bancada {
  readonly erro: unknown;
}

async function editar(cenario: Cenario, corpo: object): Promise<Editada> {
  const bancada = montarBancada({ ...cenario, antes: comUuid(cenario.antes) });
  const entrada = new EditarTituloValidator().validar({ versao: 3, ...corpo });
  const origem = { ip: null, userAgent: null, requestId: 'req' };
  const erro: unknown = await bancada.service
    .editar({ ator: bancada.ator, id: 'titulo', entrada, origem })
    .then(() => null)
    .catch((e: unknown) => e);
  return { ...bancada, erro };
}

const acoes = ({ auditorias }: Bancada): string[] => auditorias.map((registro) => registro.acao);
const daEdicao = ({ auditorias }: Bancada): unknown =>
  auditorias.find((registro) => registro.acao === 'titulo.editar')?.depois;

describe('efeito por status', () => {
  it('E01 reinicia: encerra → grava tudo → audita → abre a nova; o status do título não muda', async () => {
    const editada = await editar({ antes: PENDENTE, alcada: COM_REGRA }, total('9500.00'));
    expect(editada.erro).toBeNull();
    expect(editada.passos).toEqual([
      'status solicitacoes_aprovacao',
      'aprovacao.substituir',
      'UPDATE titulos',
      'UPDATE parcelas',
      'DELETE rateio',
      'INSERT rateio',
      'número único',
      'titulo.editar',
      'INSERT solicitação',
      'aprovacao.abrir',
      'coerência',
    ]);
    expect(editada.consultas[0]?.emAprovacao).toBe(true);
  });

  it('E03 dispensa: fora de toda regra, abre o título por último', async () => {
    const editada = await editar({ antes: PENDENTE, alcada: SEM_REGRA }, total('4000.00'));
    expect(acoes(editada)).toEqual(['aprovacao.dispensar', 'titulo.editar', 'titulo.dispensar_aprovacao']);
    expect(editada.passos.slice(-3)).toEqual(['status titulos', 'titulo.dispensar_aprovacao', 'coerência']);
  });

  it('E08 volta para aprovação: aprovado_em e editor no mesmo UPDATE, versão + 2', async () => {
    const corpo = { ...total('8500.00'), justificativa: JUSTIFICATIVA };
    const editada = await editar({ antes: APROVADO, alcada: COM_REGRA }, corpo);
    expect(acoes(editada)).toEqual(['titulo.editar', 'aprovacao.abrir', 'titulo.voltar_para_aprovacao']);
    expect(editada.alteracoes[0]?.editorSensivel).toBe('bia');
    expect(editada.auditorias.at(-1)?.depois).toMatchObject({ status: 'aguardando_aprovacao', versao: 5 });
    expect(editada.auditorias[0]).toMatchObject({
      antes: { aprovadoEm: T1.toISOString() },
      depois: {
        aprovadoEm: null,
        camposSensiveis: ['valor', 'rateio'],
        justificativa: JUSTIFICATIVA,
        alcada: 'com_regra',
        confirmouDuplicidade: false,
      },
    });
  });

  it.each([
    ['E09', SEM_REGRA, 'sem_regra'],
    ['E35', DESLIGADO, 'modulo_desligado'],
  ])('%s: aprovado sem regra segue aberto, sem aprovação', async (_nome, alcada, situacao) => {
    const corpo = { ...total('4000.00'), justificativa: JUSTIFICATIVA };
    const editada = await editar({ antes: APROVADO, alcada }, corpo);
    expect(acoes(editada)).toEqual(['titulo.editar']);
    expect(daEdicao(editada)).toMatchObject({ aprovadoEm: null, alcada: situacao });
  });

  it('E11: rejeitado não consulta regra, guarda o editor e audita sem alcada', async () => {
    const editada = await editar(
      { antes: titulo({ status: 'rejeitado' }), alcada: COM_REGRA },
      total('1.00'),
    );
    expect(acoes(editada)).toEqual(['titulo.editar']);
    expect(editada.consultas).toEqual([]);
    expect(editada.alteracoes[0]?.editorSensivel).toBe('bia');
    expect(daEdicao(editada)).not.toHaveProperty('alcada');
  });

  it.each([
    ['em aprovação', PENDENTE],
    ['aprovado', APROVADO],
  ])('E22: só a descrição, %s: não consulta regra nem toca na aprovação', async (_nome, antes) => {
    const editada = await editar({ antes, alcada: COM_REGRA }, { descricao: 'Outra' });
    expect(editada.erro).toBeNull();
    expect(acoes(editada)).toEqual(['titulo.editar']);
    expect([editada.consultas, editada.alteracoes[0]?.editorSensivel]).toEqual([[], null]);
  });

  it('E17: a regra é consultada com o rateio e o total finais (D3)', async () => {
    const ADS = '019b0000-0000-7000-8000-000000000002';
    const rateio = { modo: 'percentual', linhas: [{ categoriaId: ADS, percentual: '100' }] };
    const editada = await editar({ antes: titulo(), alcada: COM_REGRA }, { ...total('4000.00'), rateio });
    const consultado = editada.consultas[0]?.titulo;
    expect(consultado?.valorTotal.paraDecimal()).toBe('4000.00');
    expect(consultado?.rateio.map((linha) => linha.categoriaId)).toEqual([ADS]);
  });
});

describe('pedidos de excesso pendentes (S6.4d2, D76 c)', () => {
  const excessos = ['e1', 'e2'];
  const ENCERRAM = ['status solicitacoes_aprovacao', 'aprovacao.cancelar', 'aprovacao.cancelar'];
  const ABRE = ['titulo.editar', 'aprovacao.abrir', 'titulo.voltar_para_aprovacao'];

  it.each([
    ['nunca aprovado, sem regra', { antes: titulo(), alcada: SEM_REGRA }, ['titulo.editar']],
    ['nunca aprovado, módulo desligado', { antes: titulo(), alcada: DESLIGADO }, ['titulo.editar']],
    ['nunca aprovado, cai numa regra', { antes: titulo(), alcada: COM_REGRA }, ABRE],
    ['aprovado, sem regra', { antes: APROVADO, alcada: SEM_REGRA }, ['titulo.editar']],
    ['aprovado, cai numa regra', { antes: APROVADO, alcada: COM_REGRA }, ABRE],
  ])('%s: a edição sensível cancela todos antes de gravar o título', async (_nome, cenario, resto) => {
    const corpo = { ...total('8500.00'), justificativa: JUSTIFICATIVA };
    const editada = await editar({ ...cenario, excessos }, corpo);
    expect(editada.erro).toBeNull();
    expect(editada.passos.slice(0, 4)).toEqual([...ENCERRAM, 'UPDATE titulos']);
    expect(editada.auditorias.slice(0, 2).map((registro) => registro.entidadeId)).toEqual(excessos);
    expect(acoes(editada).slice(2)).toEqual(resto);
  });

  const LINHA = '34191790010104351004791020150008291070026000';
  it.each<[string, object]>([
    ['pessoa', { pessoaId: '019b0000-0000-7000-8000-000000000009' }],
    [
      'vencimento',
      {
        parcelamento: { modo: 'manual', parcelas: [{ id: P1, valor: '9000.00', vencimento: '2027-04-11' }] },
      },
    ],
    [
      'parcela trocada por outra igual',
      { parcelamento: { modo: 'manual', parcelas: [{ valor: '9000.00', vencimento: '2027-04-10' }] } },
    ],
    ['rateio', { rateio: { modo: 'percentual', linhas: [{ categoriaId: P1, percentual: '100' }] } }],
    ['multa', { encargos: { multa: '2', jurosAoMes: '0' } }],
    ['juros', { encargos: { multa: '0', jurosAoMes: '1' } }],
    ['desconto', { encargos: { multa: '0', jurosAoMes: '0', desconto: '10.00', descontoAte: '2027-04-01' } }],
    ['linha digitável', { linhaDigitavel: null }],
  ])('campo que o banco cobra: %s', async (_campo, corpo) => {
    const antes = titulo({ linhaDigitavel: 'linhaDigitavel' in corpo ? LINHA : null });
    const editada = await editar({ antes, alcada: SEM_REGRA, excessos }, corpo);
    expect(editada.erro).toBeNull();
    expect(editada.passos.slice(0, 4)).toEqual([...ENCERRAM, 'UPDATE titulos']);
  });

  it.each<[string, object]>([
    ['descrição', { descricao: 'Outra' }],
    ['documento', { documentoNumero: '77' }],
    ['competência', { competencia: '2027-02' }],
    ['conta prevista', { contaPrevistaId: P1 }],
  ])('edição não sensível mantém o pedido: %s', async (_campo, corpo) => {
    const editada = await editar({ antes: APROVADO, alcada: COM_REGRA, excessos }, corpo);
    expect(editada.erro).toBeNull();
    expect(acoes(editada)).toEqual(['titulo.editar']);
  });
});

describe('justificativa (RN-17) e duplicidade (RN-07b)', () => {
  it.each([
    ['ausente', {}],
    ['com 9 caracteres', { justificativa: 'x'.repeat(9) }],
  ])('E26: aprovado, %s → 422 com os campos, nada gravado', async (_nome, extra) => {
    const editada = await editar({ antes: APROVADO, alcada: COM_REGRA }, { ...total('8500.00'), ...extra });
    expect(editada.erro).toMatchObject({
      status: 422,
      codigo: 'justificativa_obrigatoria',
      detalhes: { minimo: 10, camposSensiveis: ['valor', 'rateio'] },
    });
    expect(editada.passos).toEqual([]);
  });

  const EXISTENTE = {
    tituloId: 'outro',
    parcelaId: 'p9',
    numero: 1,
    valor: titulo().valorTotal,
    vencimento: DataDeNegocio.deTexto('2027-04-10'),
    statusDoTitulo: 'aberto',
    descricao: 'Outro',
    documentoNumero: null,
    criadoEm: T1,
  } as const;

  it('E27: justificativa sem confirmarDuplicidade não libera a duplicidade', async () => {
    const cenario = { antes: APROVADO, alcada: COM_REGRA, existentes: [EXISTENTE] };
    const editada = await editar(cenario, { ...total('8500.00'), justificativa: JUSTIFICATIVA });
    expect(editada.erro).toMatchObject({ status: 422, codigo: 'possivel_duplicidade' });
    expect(editada.passos).toEqual([]);
  });

  it('E28: confirmando, o texto fica nos dois registros', async () => {
    const cenario = { antes: APROVADO, alcada: COM_REGRA, existentes: [EXISTENTE] };
    const corpo = { ...total('8500.00'), justificativa: JUSTIFICATIVA, confirmarDuplicidade: true };
    const editada = await editar(cenario, corpo);
    expect(acoes(editada).slice(0, 2)).toEqual(['titulo.editar', 'titulo.confirmar_duplicidade']);
    expect(editada.auditorias.slice(0, 2).map((registro) => registro.depois?.justificativa)).toEqual([
      JUSTIFICATIVA,
      JUSTIFICATIVA,
    ]);
  });

  it('E29: enviada sem ser exigida vai para a auditoria e não confirma duplicidade', async () => {
    const corpo = { descricao: 'Outra', justificativa: JUSTIFICATIVA };
    const editada = await editar({ antes: APROVADO, alcada: COM_REGRA }, corpo);
    expect(acoes(editada)).toEqual(['titulo.editar']);
    expect(daEdicao(editada)).toMatchObject({ justificativa: JUSTIFICATIVA, confirmouDuplicidade: false });
  });
});
