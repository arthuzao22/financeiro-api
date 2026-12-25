import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { StatusDoTitulo, TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { Competencia } from '../../../domain/valores/competencia.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { ParcelaMapper } from '../mappers/parcela.mapper.js';
import { ResumoDoTituloMapper } from '../mappers/resumo-do-titulo.mapper.js';
import {
  ParcelaDaAgendaSchema,
  ResumoDoTituloSchema,
  TotaisDosTitulosSchema,
} from '../openapi/titulos.respostas.js';
import type { DadosDaParcelaNaAgenda } from '../repositories/agenda-de-parcelas.repository.js';
import type { DadosDoResumo } from '../repositories/listagem-de-titulos.repository.js';

const ORG = '019b0000-0000-7000-8000-0000000000aa';
const HOJE = DataDeNegocio.deTexto('2027-03-10');
/** O `strict` de fora não alcança o objeto de dentro: sem isto, um campo cru do banco passaria. */
const TituloEstrito = ParcelaDaAgendaSchema.shape.titulo.strict();
const centavos = (valor: bigint): Dinheiro => Dinheiro.deCentavos(valor);

function atorCom(papel: Papel): Ator {
  return Ator.doVinculo(
    { usuarioId: '019b0000-0000-7000-8000-00000000000a', organizacaoId: ORG, papel },
    ModulosAtivos.semAssinatura(),
  );
}

function resumo(valorBaixado: bigint): DadosDoResumo {
  return {
    id: '019b0000-0000-7000-8000-000000000001',
    tipo: 'pagar',
    status: 'aberto',
    pessoa: { id: '019b0000-0000-7000-8000-000000000002', nome: 'Fornecedor X' },
    descricao: 'Aluguel',
    documentoNumero: null,
    competencia: Competencia.deTexto('2027-03'),
    valorTotal: centavos(10000n),
    valorBaixado: centavos(valorBaixado),
    saldo: centavos(10000n - valorBaixado),
    quantidadeDeParcelas: 3,
    parcelasLiquidadas: 0,
    proximoVencimento: DataDeNegocio.deTexto('2027-03-09'),
    vencido: true,
    dadosDePagamentoMudaram: false,
    criadoEm: new Date('2027-03-01T12:00:00.000Z'),
    versao: 1,
  };
}

/** `mudaram` é o que o banco diz; os casos são os mesmos na lista e na agenda. */
interface CasoDoAviso {
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDoTitulo;
  readonly mudaram: boolean;
  readonly avisa: boolean;
}
const CASOS_DO_AVISO: CasoDoAviso[] = [
  { tipo: 'pagar', status: 'aberto', mudaram: true, avisa: true },
  { tipo: 'pagar', status: 'aberto', mudaram: false, avisa: false },
  { tipo: 'receber', status: 'aberto', mudaram: true, avisa: false },
  { tipo: 'pagar', status: 'liquidado', mudaram: true, avisa: false },
  { tipo: 'pagar', status: 'cancelado', mudaram: true, avisa: false },
  { tipo: 'pagar', status: 'rejeitado', mudaram: true, avisa: false },
  { tipo: 'pagar', status: 'aguardando_aprovacao', mudaram: true, avisa: false },
];

describe('ResumoDoTituloMapper', () => {
  const mapper = new ResumoDoTituloMapper();

  it('dinheiro em string decimal e o DTO cabe no contrato (estrito)', () => {
    const dto = mapper.paraDto(resumo(1000n), atorCom('admin_empresa'));
    expect(dto).toMatchObject({ valorTotal: '100.00', valorBaixado: '10.00', saldo: '90.00' });
    expect(dto.proximoVencimento).toBe('2027-03-09');
    expect(() => ResumoDoTituloSchema.strict().parse(dto)).not.toThrow();
  });

  it('acoesPermitidas: sem baixa o admin cancela; com baixa não (RN-05)', () => {
    expect(mapper.paraDto(resumo(0n), atorCom('admin_empresa')).acoesPermitidas).toContain('cancelar');
    expect(mapper.paraDto(resumo(1000n), atorCom('admin_empresa')).acoesPermitidas).not.toContain('cancelar');
  });

  it('o DTO é o mesmo para todo papel, só acoesPermitidas varia (D53 k)', () => {
    const doAdmin = mapper.paraDto(resumo(0n), atorCom('admin_empresa'));
    const daLeitura = mapper.paraDto(resumo(0n), atorCom('leitura'));
    expect({ ...daLeitura, acoesPermitidas: [] }).toEqual({ ...doAdmin, acoesPermitidas: [] });
    expect(daLeitura.acoesPermitidas).toEqual([]);
  });

  it.each(CASOS_DO_AVISO)('D79: $tipo $status, mudaram $mudaram → $avisa', (caso) => {
    const { tipo, status, mudaram, avisa } = caso;
    const dados = { ...resumo(0n), tipo, status, dadosDePagamentoMudaram: mudaram };
    const dto = mapper.paraDto(dados, atorCom('leitura'));
    expect(dto.cadastroAlterado).toBe(avisa);
    expect(() => ResumoDoTituloSchema.strict().parse(dto)).not.toThrow();
  });

  it('totais: tipo ausente sai zerado; somas acima de 13 dígitos sem perder centavo', () => {
    const grande = centavos(1999999999999998n);
    const dto = mapper.totaisParaDto({
      pagar: {
        quantidade: 2,
        valorTotal: grande,
        valorBaixado: centavos(1n),
        saldo: grande,
        saldoVencido: centavos(0n),
      },
    });
    expect(dto.pagar).toEqual({
      quantidade: 2,
      valorTotal: '19999999999999.98',
      valorBaixado: '0.01',
      saldo: '19999999999999.98',
      saldoVencido: '0.00',
    });
    expect(dto.receber).toEqual({
      quantidade: 0,
      valorTotal: '0.00',
      valorBaixado: '0.00',
      saldo: '0.00',
      saldoVencido: '0.00',
    });
    expect(() => TotaisDosTitulosSchema.strict().parse(dto)).not.toThrow();
  });
});

function parcela(status: DadosDaParcelaNaAgenda['status'], vencimento: string): DadosDaParcelaNaAgenda {
  return {
    id: '019b0000-0000-7000-8000-000000000101',
    numero: 1,
    valor: centavos(3334n),
    valorBaixado: centavos(status === 'parcial' ? 1000n : 0n),
    vencimento: DataDeNegocio.deTexto(vencimento),
    dataProgramada: null,
    contaPrevistaId: null,
    status,
    versao: 1,
    titulo: {
      id: '019b0000-0000-7000-8000-000000000001',
      tipo: 'receber',
      status: 'aberto',
      descricao: 'Mensalidade',
      documentoNumero: 'NF 1',
      pessoa: { id: '019b0000-0000-7000-8000-000000000002', nome: 'Cliente Y' },
      quantidadeDeParcelas: 3,
      dadosDePagamentoMudaram: false,
    },
  };
}

describe('ParcelaMapper', () => {
  const mapper = new ParcelaMapper();
  const OPERADOR = atorCom('operador');

  it('parcial de hoje: saldo 23.34, não vencida, data prevista = vencimento', () => {
    const dto = mapper.paraDto(parcela('parcial', '2027-03-10'), HOJE, OPERADOR);
    expect(dto).toMatchObject({
      saldo: '23.34',
      vencida: false,
      dataPrevista: '2027-03-10',
      dataProgramada: null,
    });
    expect(() => ParcelaDaAgendaSchema.strict().parse(dto)).not.toThrow();
  });

  it('aberta de ontem é vencida; cancelada não deve nada nem vence', () => {
    expect(mapper.paraDto(parcela('aberta', '2027-03-09'), HOJE, OPERADOR).vencida).toBe(true);
    const cancelada = mapper.paraDto(parcela('cancelada', '2027-03-09'), HOJE, OPERADOR);
    expect(cancelada).toMatchObject({ vencida: false, saldo: '0.00' });
  });

  it('data programada vira a data prevista', () => {
    const programada = {
      ...parcela('aberta', '2027-03-20'),
      dataProgramada: DataDeNegocio.deTexto('2027-03-15'),
    };
    expect(mapper.paraDto(programada, HOJE, OPERADOR)).toMatchObject({
      dataProgramada: '2027-03-15',
      dataPrevista: '2027-03-15',
    });
  });

  it('D55 (j): acoesPermitidas — operador e parcela aberta → agendar; leitura → []; liquidada → []', () => {
    expect(mapper.paraDto(parcela('aberta', '2027-03-20'), HOJE, OPERADOR).acoesPermitidas).toEqual([
      'agendar',
    ]);
    expect(mapper.paraDto(parcela('aberta', '2027-03-20'), HOJE, atorCom('leitura')).acoesPermitidas).toEqual(
      [],
    );
    expect(mapper.paraDto(parcela('liquidada', '2027-03-20'), HOJE, OPERADOR).acoesPermitidas).toEqual([]);
  });

  it.each(CASOS_DO_AVISO)('D79: $tipo $status, mudaram $mudaram → $avisa', (caso) => {
    const { tipo, status, mudaram, avisa } = caso;
    // O status da parcela não conta: a liquidada de um título aberto avisa como o detalhe dele.
    for (const daParcela of ['aberta', 'parcial', 'liquidada', 'cancelada'] as const) {
      const dados = parcela(daParcela, '2027-03-20');
      const titulo = { ...dados.titulo, tipo, status, dadosDePagamentoMudaram: mudaram };
      const dto = mapper.paraDto({ ...dados, titulo }, HOJE, OPERADOR);
      expect(dto.titulo.cadastroAlterado).toBe(avisa);
      expect(() => ParcelaDaAgendaSchema.extend({ titulo: TituloEstrito }).strict().parse(dto)).not.toThrow();
    }
  });

  it.each<[Papel, string[]]>([
    ['admin_empresa', ['agendar', 'baixar']],
    ['financeiro', ['agendar', 'baixar']],
    ['operador', ['agendar']],
    ['aprovador', []],
    ['leitura', []],
  ])('S6.4b: acoesPermitidas do %s na parcela a pagar; a receber, sem baixar', (papel, esperadas) => {
    const aReceber = parcela('parcial', '2027-03-20');
    const aPagar = { ...aReceber, titulo: { ...aReceber.titulo, tipo: 'pagar' as const } };
    expect(mapper.paraDto(aPagar, HOJE, atorCom(papel)).acoesPermitidas).toEqual(esperadas);
    expect(mapper.paraDto(aReceber, HOJE, atorCom(papel)).acoesPermitidas).toEqual(
      esperadas.filter((acao) => acao !== 'baixar'),
    );
  });
});
