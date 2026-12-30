import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Competencia } from '../../../domain/valores/competencia.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import { TituloMapper } from '../mappers/titulo.mapper.js';
import { DetalhesDaDuplicidadeSchema, TituloSchema } from '../openapi/titulos.respostas.js';
import type { DadosDaAprovacao } from '../repositories/aprovacao-do-titulo.js';
import type { DadosDaBaixaDoTitulo } from '../repositories/baixas-do-titulo.js';
import type { ParcelaExistente } from '../repositories/parcelas.repository.js';
import type { DadosDaParcela, DadosDoTitulo } from '../repositories/titulos.repository.js';

const mapper = new TituloMapper();
const ORG = '019b0000-0000-7000-8000-0000000000aa';
const HOJE = DataDeNegocio.deTexto('2027-02-01');

function atorCom(papel: Papel): Ator {
  return Ator.doVinculo(
    { usuarioId: '019b0000-0000-7000-8000-00000000000a', organizacaoId: ORG, papel },
    ModulosAtivos.semAssinatura(),
  );
}

function parcela(numero: number, vencimento: string, baixado = 0n): DadosDaParcela {
  return {
    id: `019b0000-0000-7000-8000-00000000010${String(numero)}`,
    numero,
    valor: Dinheiro.deCentavos(5000n),
    valorBaixado: Dinheiro.deCentavos(baixado),
    vencimento: DataDeNegocio.deTexto(vencimento),
    dataProgramada: null,
    contaPrevistaId: null,
    status: baixado === 0n ? 'aberta' : 'parcial',
    multa: Percentual.deTexto('2'),
    jurosAoMes: Percentual.deTexto('1'),
    desconto: Dinheiro.zero(),
    descontoAte: null,
    excesso: { tetoAprovado: null, pendente: null },
    versao: 1,
  };
}

function dados(parcelas: readonly DadosDaParcela[]): DadosDoTitulo {
  return {
    id: '019b0000-0000-7000-8000-000000000001',
    tipo: 'pagar',
    status: 'aberto',
    pessoa: { id: '019b0000-0000-7000-8000-000000000002', nome: 'Fornecedor X' },
    descricao: 'Aluguel',
    documentoNumero: null,
    linhaDigitavel: null,
    competencia: Competencia.deTexto('2027-01'),
    valorTotal: Dinheiro.deCentavos(10000n),
    criadoPor: '019b0000-0000-7000-8000-00000000000a',
    aprovadoEm: null,
    dadosDePagamentoMudaram: false,
    canceladoMotivo: null,
    criadoEm: new Date('2026-12-17T12:00:00.000Z'),
    versao: 1,
    parcelas,
    baixas: [],
    rateio: [
      {
        categoriaId: '019b0000-0000-7000-8000-000000000003',
        centroDeCustoId: null,
        valor: Dinheiro.deCentavos(6667n),
        percentual: Percentual.deTexto('66.6667'),
        natureza: 'despesa',
      },
      {
        categoriaId: '019b0000-0000-7000-8000-000000000004',
        centroDeCustoId: null,
        valor: Dinheiro.deCentavos(3333n),
        percentual: Percentual.deTexto('33.3333'),
        natureza: 'despesa',
      },
    ],
    anexos: [],
    notaFiscal: null,
    aprovacao: null,
  };
}

const APROVACAO: DadosDaAprovacao = {
  status: 'pendente',
  regra: { id: '019b0000-0000-7000-8000-000000000601', nome: 'Marketing' },
  nivelAtual: 1,
  quantidadeDeNiveis: 2,
  abertaEm: new Date('2027-01-10T10:00:00.000Z'),
};

const BAIXA: DadosDaBaixaDoTitulo = {
  id: '019b0000-0000-7000-8000-000000000801',
  parcelaId: '019b0000-0000-7000-8000-000000000101',
  contaId: '019b0000-0000-7000-8000-000000000901',
  dataEfetiva: DataDeNegocio.deTexto('2027-01-20'),
  alocacao: {
    principal: Dinheiro.deCentavos(1000n),
    multa: Dinheiro.deCentavos(20n),
    juros: Dinheiro.deCentavos(3n),
    desconto: Dinheiro.deCentavos(101n),
  },
  valorDaMovimentacao: Dinheiro.deCentavos(5922n),
  pagouOutrosTitulos: true,
  estornada: false,
  conciliada: false,
};

describe('TituloMapper', () => {
  it('S7.9a: a baixa conciliada aparece assim, sem estornar e ainda com o comprovante', () => {
    const conciliada = { ...BAIXA, conciliada: true };
    const baixas = [conciliada, { ...conciliada, estornada: true }];
    const lidos = { ...dados([parcela(1, '2027-02-01', 1000n)]), baixas };
    const dto = mapper.paraDto(lidos, atorCom('financeiro'), HOJE);
    expect(TituloSchema.parse(dto)).toEqual(dto);
    const semEstornar = { conciliada: true, acoesPermitidas: ['anexar_comprovante'] };
    expect(dto.baixas).toMatchObject([semEstornar, { ...semEstornar, estornada: true }]);
  });

  it('S6.4f3: as baixas na ordem lida, com o pago da alocação; bate com o contrato', () => {
    const outra = { ...BAIXA, id: '019b0000-0000-7000-8000-000000000800', estornada: true };
    const comBaixas = { ...dados([parcela(1, '2027-02-01', 1000n)]), baixas: [BAIXA, outra] };
    const dto = mapper.paraDto(comBaixas, atorCom('financeiro'), HOJE);
    expect(TituloSchema.parse(dto)).toEqual(dto);
    const esperada = {
      id: BAIXA.id,
      parcelaId: BAIXA.parcelaId,
      contaId: BAIXA.contaId,
      dataEfetiva: '2027-01-20',
      valorPago: '9.22',
      principal: '10.00',
      multa: '0.20',
      juros: '0.03',
      desconto: '1.01',
      valorDaMovimentacao: '59.22',
      pagouOutrosTitulos: true,
      estornada: false,
      conciliada: false,
      acoesPermitidas: ['anexar_comprovante', 'estornar'],
    };
    const estornada = { id: outra.id, estornada: true, acoesPermitidas: ['anexar_comprovante'] };
    expect(dto.baixas).toEqual([esperada, { ...esperada, ...estornada }]);
    const doOperador = mapper.paraDto(comBaixas, atorCom('operador'), HOJE);
    expect(doOperador.acoesPermitidas).toContain('anexar');
    expect(doOperador.baixas.map(({ acoesPermitidas }) => acoesPermitidas)).toEqual([[], []]);
    const cancelado = mapper.paraDto({ ...comBaixas, status: 'cancelado' }, atorCom('financeiro'), HOJE);
    expect(cancelado.baixas.map(({ acoesPermitidas }) => acoesPermitidas)).toEqual([['estornar'], []]);
  });

  it('o teto aprovado e o pedido pendente de cada parcela saem em decimal, como no contrato', () => {
    const solicitacaoId = '019b0000-0000-7000-8000-000000000701';
    const teto = Dinheiro.deCentavos(6000n);
    const pendente = { solicitacaoId, teto: Dinheiro.deCentavos(7000n) };
    const parcelas = [
      { ...parcela(1, '2027-02-01'), excesso: { tetoAprovado: teto, pendente } },
      parcela(2, '2027-02-01'),
    ];
    const dto = mapper.paraDto(dados(parcelas), atorCom('admin_empresa'), HOJE);
    expect(TituloSchema.parse(dto)).toEqual(dto);
    expect(dto.parcelas.map(({ excesso }) => excesso)).toEqual([
      { tetoAprovado: '60.00', pendente: { solicitacaoId, teto: '70.00' } },
      { tetoAprovado: null, pendente: null },
    ]);
  });

  it('dinheiro em string, competência AAAA-MM, vencida pelo hoje da empresa; bate com o contrato', () => {
    const dto = mapper.paraDto(
      dados([parcela(1, '2027-01-31'), parcela(2, '2027-02-01')]),
      atorCom('admin_empresa'),
      HOJE,
    );
    expect(TituloSchema.parse(dto)).toEqual(dto);
    expect(dto).toMatchObject({
      competencia: '2027-01',
      valorTotal: '100.00',
      valorBaixado: '0.00',
      saldo: '100.00',
      // Sem assinatura: o módulo fiscal está fora, então sem registrar_nota_fiscal (S4.8).
      acoesPermitidas: ['editar', 'cancelar', 'anexar'],
      anexos: [],
      notaFiscal: null,
      rateio: { modo: 'percentual' },
    });
    expect(dto.parcelas.map((p) => [p.numero, p.vencida, p.encargos.multa])).toEqual([
      [1, true, '2.0000'],
      [2, false, '2.0000'],
    ]);
    expect(dto.rateio.linhas.map((l) => l.percentual)).toEqual(['66.6667', '33.3333']);
    expect(Object.keys(dto.rateio.linhas[0] ?? {})).not.toContain('natureza');
  });

  it('com baixa: saldo desconta o baixado e não há editar nem cancelar (anexar segue)', () => {
    const dto = mapper.paraDto(
      dados([parcela(1, '2027-03-01', 1000n), parcela(2, '2027-04-01')]),
      atorCom('admin_empresa'),
      HOJE,
    );
    expect([dto.valorBaixado, dto.saldo, dto.parcelas[0]?.saldo]).toEqual(['10.00', '90.00', '40.00']);
    expect(dto.acoesPermitidas).toEqual(['anexar']);
  });

  it('S4.8: anexos com o arquivo (sem chave do storage) e a nota fiscal; bate com o contrato', () => {
    const arquivo = {
      id: '019b0000-0000-7000-8000-000000000301',
      organizacaoId: ORG,
      chaveStorage: 'org/x/anexo_titulo/2027/01/a.pdf',
      mime: 'application/pdf',
      tamanhoBytes: 2048n,
      categoria: 'anexo_titulo',
      enviadoPor: null,
      confirmadoEm: new Date('2027-01-10T10:00:00.000Z'),
      createdAt: new Date('2027-01-10T09:59:00.000Z'),
    };
    const comDocumentos = {
      ...dados([parcela(1, '2027-03-01')]),
      anexos: [
        {
          id: '019b0000-0000-7000-8000-000000000401',
          tipo: 'boleto' as const,
          arquivo,
          movimentacaoId: null,
          vinculadoEm: new Date('2027-01-11T12:00:00.000Z'),
          vinculadoPor: '019b0000-0000-7000-8000-00000000000a',
        },
      ],
      notaFiscal: {
        id: '019b0000-0000-7000-8000-000000000501',
        numero: '123',
        emitidaEm: DataDeNegocio.deTexto('2027-01-05'),
        codigoVerificacao: null,
        link: 'https://nfse.exemplo.gov.br/123',
        pdfArquivoId: null,
        xmlArquivoId: null,
        registradaPor: '019b0000-0000-7000-8000-00000000000a',
        registradaEm: new Date('2027-01-12T12:00:00.000Z'),
        atualizadaEm: new Date('2027-01-13T08:00:00.000Z'),
        versao: 2,
      },
    };
    const dto = mapper.paraDto(comDocumentos, atorCom('admin_empresa'), HOJE);
    expect(TituloSchema.parse(dto)).toEqual(dto);
    expect(dto.anexos).toEqual([
      {
        id: '019b0000-0000-7000-8000-000000000401',
        tipo: 'boleto',
        arquivo: {
          id: arquivo.id,
          categoria: 'anexo_titulo',
          mime: 'application/pdf',
          tamanhoBytes: 2048,
          confirmado: true,
          confirmadoEm: '2027-01-10T10:00:00.000Z',
          criadoEm: '2027-01-10T09:59:00.000Z',
        },
        movimentacaoId: null,
        vinculadoEm: '2027-01-11T12:00:00.000Z',
        vinculadoPor: '019b0000-0000-7000-8000-00000000000a',
      },
    ]);
    expect(dto.notaFiscal).toEqual({
      numero: '123',
      emitidaEm: '2027-01-05',
      codigoVerificacao: null,
      link: 'https://nfse.exemplo.gov.br/123',
      pdfArquivoId: null,
      xmlArquivoId: null,
      registradaEm: '2027-01-12T12:00:00.000Z',
      atualizadaEm: '2027-01-13T08:00:00.000Z',
      registradaPor: '019b0000-0000-7000-8000-00000000000a',
      versao: 2,
    });
  });

  it('S5.4: a aprovação pendente, com a regra e os níveis do retrato; bate com o contrato', () => {
    const emAprovacao = {
      ...dados([parcela(1, '2027-03-01')]),
      status: 'aguardando_aprovacao' as const,
      aprovacao: APROVACAO,
    };
    const dto = mapper.paraDto(emAprovacao, atorCom('admin_empresa'), HOJE);
    expect(TituloSchema.parse(dto)).toEqual(dto);
    expect(dto.aprovacao).toEqual({
      situacao: 'pendente',
      regra: { id: '019b0000-0000-7000-8000-000000000601', nome: 'Marketing' },
      nivelAtual: 1,
      quantidadeDeNiveis: 2,
      abertaEm: '2027-01-10T10:00:00.000Z',
    });
  });

  it('S5.4: aprovada, mas o título perdeu o aprovadoEm → aprovacao null', () => {
    const base = {
      ...dados([parcela(1, '2027-03-01')]),
      aprovacao: { ...APROVACAO, status: 'aprovada' as const },
    };
    expect(mapper.paraDto(base, atorCom('admin_empresa'), HOJE).aprovacao).toBeNull();
    const valendo = { ...base, aprovadoEm: new Date('2027-01-11T10:00:00.000Z') };
    expect(mapper.paraDto(valendo, atorCom('admin_empresa'), HOJE).aprovacao?.situacao).toBe('aprovada');
  });

  it('D79: cadastroAlterado sai só no título aberto, e o campo do banco não sai', () => {
    const mudou = { ...dados([parcela(1, '2027-03-01')]), dadosDePagamentoMudaram: true };
    const dto = mapper.paraDto(mudou, atorCom('leitura'), HOJE);
    expect(TituloSchema.strict().parse(dto)).toEqual(dto);
    expect(dto.cadastroAlterado).toBe(true);
    const liquidado = mapper.paraDto({ ...mudou, status: 'liquidado' }, atorCom('leitura'), HOJE);
    expect(liquidado.cadastroAlterado).toBe(false);
  });

  it('leitura: sem ações', () => {
    expect(
      mapper.paraDto(dados([parcela(1, '2027-03-01')]), atorCom('leitura'), HOJE).acoesPermitidas,
    ).toEqual([]);
  });

  it('rateio sem percentual → modo valor', () => {
    const base = dados([parcela(1, '2027-03-01')]);
    const porValor = { ...base, rateio: base.rateio.map((linha) => ({ ...linha, percentual: null })) };
    expect(mapper.paraDto(porValor, atorCom('admin_empresa'), HOJE).rateio.modo).toBe('valor');
  });

  it('RN-07b: existentes com descrição só para quem tem titulos.ver', () => {
    const existente: ParcelaExistente = {
      tituloId: '019b0000-0000-7000-8000-000000000001',
      parcelaId: '019b0000-0000-7000-8000-000000000101',
      numero: 1,
      valor: Dinheiro.deCentavos(5000n),
      vencimento: DataDeNegocio.deTexto('2027-03-01'),
      statusDoTitulo: 'aberto',
      criadoEm: new Date('2026-12-17T12:00:00.000Z'),
      descricao: 'Aluguel',
      documentoNumero: 'NF 1',
    };
    const comVer = mapper.existentesParaDetalhes(
      { existentes: [existente], haMais: true },
      atorCom('operador'),
    );
    expect(DetalhesDaDuplicidadeSchema.parse(comVer)).toEqual(comVer);
    expect(comVer.existentes[0]).toMatchObject({
      valor: '50.00',
      descricao: 'Aluguel',
      documentoNumero: 'NF 1',
    });
    const semVer = Ator.doVinculo(
      {
        usuarioId: '019b0000-0000-7000-8000-00000000000a',
        organizacaoId: ORG,
        papel: 'operador',
        permissoesNegadas: ['titulos.ver'],
      },
      ModulosAtivos.semAssinatura(),
    );
    const detalhes = mapper.existentesParaDetalhes({ existentes: [existente], haMais: false }, semVer);
    expect(Object.keys(detalhes.existentes[0] ?? {})).not.toContain('descricao');
    expect(Object.keys(detalhes.existentes[0] ?? {})).not.toContain('documentoNumero');
  });
});
