import { describe, expect, it } from 'vitest';
import { SEM_FAIXAS, type FaixasDoTitulo } from '../../../domain/aprovacoes/faixas-de-aprovacao.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { parcelaAceitaBaixa } from '../../../domain/titulos/acoes-da-parcela.js';
import { STATUS_DA_PARCELA } from '../../../domain/titulos/parcela.maquina.js';
import { STATUS_DO_TITULO, TIPOS_DO_TITULO } from '../../../domain/titulos/titulo.maquina.js';
import { RegraDeEncargos } from '../../../domain/titulos/regra-de-encargos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import type { RegistroDeAuditoria } from '../../../infra/auditoria/auditor.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import { AppError, ErroPermissao, ErroRegra } from '../../../shared/errors/index.js';
import type { PedidosDeExcessoService } from '../../aprovacoes/services/pedidos-de-excesso.service.js';
import type {
  LancamentoDaBaixa,
  LivroDaBaixaService,
  MovimentacaoGravada,
} from '../../movimentacoes/services/livro-da-baixa.service.js';
import { titulo as dadosDoTitulo } from '../../titulos/__tests__/bancada-da-edicao.js';
import { TituloMapper, type TituloDto } from '../../titulos/mappers/titulo.mapper.js';
import type { ParcelaParaBaixa, TituloParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';
import { BaixaMapper, type BaixaRegistradaDto } from '../mappers/baixa.mapper.js';
import { ROTAS_BAIXAS } from '../openapi/baixas.openapi.js';
import { ComprovanteDoPedido } from '../services/comprovante-do-pedido.js';
import { ConferenciaDaBaixa } from '../services/conferencia-da-baixa.js';
import { FachadaDeUmaParcela, OPERACAO_DE_UMA_PARCELA } from '../services/fachada-de-uma-parcela.js';
import { GravacaoDaBaixa } from '../services/gravacao-da-baixa.js';
import { LimiteDaBaixaService } from '../services/limite-da-baixa.service.js';
import { chaveDoLivro, NucleoDaBaixa } from '../services/nucleo-da-baixa.js';
import { RecusaUnica } from '../services/recusa-unica.js';
import { RegistroDeBaixaService } from '../services/registro-de-baixa.service.js';
import type { EntradaRegistrarBaixa } from '../validators/registrar-baixa.validator.js';

/** O service e a conferência reais; título, livro, contas e categorias falsos, anotando a ordem em `passos`. */

const reais = (texto: string): Dinheiro => Dinheiro.deTexto(texto);
const dia = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);

const ATOR = Ator.doVinculo(
  { usuarioId: 'caio', organizacaoId: 'empresa', papel: 'financeiro' },
  ModulosAtivos.semAssinatura(),
);
const TITULO: TituloParaBaixa = {
  id: 'titulo',
  tipo: 'pagar',
  status: 'aberto',
  descricao: 'Aluguel',
  pessoaId: 'fornecedor',
  aprovadoEm: new Date('2027-02-20T12:00:00Z'),
  versao: 3,
};
const PARCELA: ParcelaParaBaixa = {
  id: 'p1',
  status: 'aberta',
  valor: reais('1000.00'),
  valorBaixado: Dinheiro.zero(),
  vencimento: dia('2027-03-01'),
  encargos: RegraDeEncargos.de({
    multa: Percentual.deTexto('2'),
    jurosAoMes: Percentual.deTexto('1'),
    desconto: Dinheiro.zero(),
    descontoAte: null,
  }),
  versao: 1,
};
const ORIGEM = { ip: null, userAgent: null, requestId: 'req' };
/** B4 do parecer. */
const ENTRADA: EntradaRegistrarBaixa = {
  versao: 3,
  parcelaId: 'p1',
  contaId: 'conta',
  dataEfetiva: dia('2027-03-11'),
  valorPago: reais('1023.33'),
  multa: reais('20.00'),
  juros: reais('3.33'),
  desconto: Dinheiro.zero(),
};
const GRAVADA: MovimentacaoGravada = {
  id: 'mov',
  tipo: 'pagamento',
  sentido: 'saida',
  contaId: 'conta',
  dataEfetiva: ENTRADA.dataEfetiva,
  valor: ENTRADA.valorPago,
  descricao: 'Aluguel',
  pessoaId: 'fornecedor',
  estornoDeId: null,
  estornoId: null,
  parId: null,
  alocacoes: [
    {
      parcelaId: 'p1',
      principal: reais('1000.00'),
      multa: ENTRADA.multa,
      juros: ENTRADA.juros,
      desconto: ENTRADA.desconto,
    },
  ],
};
const ATE_A_CONTA = ['trava título', 'busca chave', 'trava parcelas', 'trava categorias', 'trava conta'];
/** Título aprovado: as baixas da parcela e os tetos. Sem aprovação e com encargo: antes, o módulo e as regras. */
const LE_BAIXAS = 'lê baixas';
const LE_TETOS = 'lê tetos';
const TRAVA_REGRAS = ['lê rateio', 'trava módulo e regras', LE_BAIXAS, LE_TETOS];
/** Só a baixa que liquida a parcela. */
const TRAVA_PEDIDO = 'trava pedido de excesso';
const ENCERRA_PEDIDO = 'encerra pedido de excesso';
const VINCULO = 'trava vínculo';
const LE_CADASTRO = 'lê cadastro';
const CONFERE_ARQUIVO = 'confere arquivo';
const ANEXA = 'anexa';
const GRAVACAO = ['lança', 'aplica', 'audita', 'relê', 'confere fechamento'];

interface Cena {
  readonly titulo?: Partial<TituloParaBaixa>;
  /** O título não existe na empresa: a trava não o devolve. */
  readonly semTitulo?: boolean;
  readonly parcela?: Partial<ParcelaParaBaixa>;
  readonly gravada?: MovimentacaoGravada;
  readonly recusaDaConta?: string;
  /** Padrão: empresa sem regra de aprovação. */
  readonly faixas?: FaixasDoTitulo;
  /** O teto de multa e juros que vale na parcela. */
  readonly teto?: string;
  /** Há um pedido de excesso pendente na parcela. */
  readonly comPedido?: boolean;
  readonly perdeuPermissao?: boolean;
  readonly cadastroAlterado?: boolean;
  readonly recusaDoArquivo?: string;
  /** Os arquivos que a baixa gravada já teve como comprovante. */
  readonly jaLigados?: readonly string[];
  readonly agora?: string;
}

interface Montada {
  readonly pagar: (mudancas?: Partial<EntradaRegistrarBaixa>) => Promise<BaixaRegistradaDto>;
  readonly passos: readonly string[];
  readonly lancamentos: readonly LancamentoDaBaixa[];
  readonly auditorias: readonly RegistroDeAuditoria[];
}

/** O título relido, com a parcela `p1`. */
function relido(): TituloDto {
  return new TituloMapper().paraDto(dadosDoTitulo(), ATOR, dia('2027-03-11'));
}

function bancoInerte(): Banco {
  const tx = txInerte();
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comTenant = async (_ator, trabalho) => trabalho(tx);
  return banco;
}

type Titulos = ConstructorParameters<typeof NucleoDaBaixa>[0]['titulos'] &
  ConstructorParameters<typeof GravacaoDaBaixa>[0]['titulos'] &
  ConstructorParameters<typeof FachadaDeUmaParcela>[0]['titulos'];
type Excessos = Pick<PedidosDeExcessoService, 'travarPendentes' | 'encerrar'>;
type Comprovantes = ConstructorParameters<typeof ComprovanteDoPedido>[0];
type Anotar = (passo: string) => Promise<void>;

function conferenciaDe(cena: Cena, anotar: Anotar): ConferenciaDaBaixa {
  return new ConferenciaDaBaixa({
    titulos: {
      travarParcelas: async () => {
        await anotar('trava parcelas');
        // O repositório não traz as canceladas.
        const parcelas = [{ ...PARCELA, ...cena.parcela }].filter(({ status }) => status !== 'cancelada');
        return new Map([['titulo', parcelas]]);
      },
    },
    categorias: {
      travar: async (_tx, { funcoes }) => {
        await anotar('trava categorias');
        return new Map(funcoes.map((funcao) => [funcao, `categoria ${funcao}`]));
      },
    },
    contas: {
      travar: async () => {
        await anotar('trava conta');
        if (cena.recusaDaConta !== undefined) throw new ErroRegra(cena.recusaDaConta);
      },
    },
    recusas: new RecusaUnica(),
  });
}

function titulosDe(cena: Cena, anotar: Anotar): Titulos {
  return {
    travarVarios: async (_tx, chaves) => {
      expect(chaves).toEqual({ organizacaoId: 'empresa', ids: ['titulo'] });
      await anotar('trava título');
      return cena.semTitulo === true ? [] : [{ ...TITULO, ...cena.titulo }];
    },
    cadastrosAlterados: async (_tx, organizacaoId, titulos) => {
      expect([organizacaoId, ...titulos.map(({ id }) => id)]).toEqual(['empresa', 'titulo']);
      await anotar(LE_CADASTRO);
      return new Set(cena.cadastroAlterado === true ? ['titulo'] : []);
    },
    titulosDasParcelas: async () => Promise.resolve(new Map([['p1', 'titulo']])),
    aplicar: async () => anotar('aplica'),
    reler: async () => {
      await anotar('relê');
      return relido();
    },
  };
}

function limiteDe(cena: Cena, anotar: Anotar): LimiteDaBaixaService {
  return new LimiteDaBaixaService({
    titulos: {
      rateiosDe: async () => {
        await anotar('lê rateio');
        return new Map([['titulo', [{ categoriaId: 'aluguel', centroDeCustoId: null }]]]);
      },
    },
    alcada: {
      faixasDeVarios: async (_tx, { titulos }) => {
        await anotar('trava módulo e regras');
        expect(titulos.get('titulo')?.valorTotal).toEqual(PARCELA.valor);
        return new Map([['titulo', cena.faixas ?? SEM_FAIXAS]]);
      },
    },
    livro: {
      baixasPorParcela: async () => {
        await anotar(LE_BAIXAS);
        return new Map();
      },
    },
    excessos: {
      tetosVigentes: async () => {
        await anotar(LE_TETOS);
        return new Map(cena.teto === undefined ? [] : [['p1', reais(cena.teto)]]);
      },
    },
  });
}

function excessosDe(cena: Cena, anotar: Anotar): Excessos {
  return {
    travarPendentes: async (_tx, parcelas) => {
      expect(parcelas).toEqual({ organizacaoId: 'empresa', parcelaIds: ['p1'] });
      await anotar(TRAVA_PEDIDO);
      return cena.comPedido === true ? [{ id: 'pedido', versao: 1 }] : [];
    },
    encerrar: async (_tx, encerramento) => {
      expect(encerramento).toEqual({
        pendentes: [{ id: 'pedido', versao: 1 }],
        ator: ATOR,
        requisicao: ORIGEM,
      });
      await anotar(ENCERRA_PEDIDO);
    },
  };
}

function comprovantesDe(cena: Cena, anotar: Anotar): Comprovantes {
  const chave = { organizacaoId: 'empresa', id: 'titulo' };
  return {
    conferir: async (_tx, arquivo) => {
      expect(arquivo).toEqual({ chave, arquivoId: 'pdf' });
      await anotar(CONFERE_ARQUIVO);
      if (cena.recusaDoArquivo !== undefined) throw new ErroRegra(cena.recusaDoArquivo);
    },
    gravar: async (_tx, novo) => {
      expect(novo).toMatchObject({ ator: ATOR, chave, arquivoId: 'pdf', movimentacaoId: 'mov' });
      await anotar(ANEXA);
    },
    jaLigado: async (_tx, { chave: doTitulo, movimentacaoId, arquivoId }) => {
      expect([doTitulo, movimentacaoId]).toEqual([chave, 'mov']);
      return Promise.resolve((cena.jaLigados ?? []).includes(arquivoId));
    },
  };
}

type Livro = Pick<LivroDaBaixaService, 'buscarPorChave' | 'lancar' | 'conferirFechamento'>;

function livroDe(cena: Cena, anotar: Anotar, lancamentos: LancamentoDaBaixa[]): Livro {
  return {
    buscarPorChave: async () => {
      await anotar('busca chave');
      return cena.gravada ?? null;
    },
    lancar: async (_tx, lancamento) => {
      lancamentos.push(lancamento);
      await anotar('lança');
      return 'mov';
    },
    conferirFechamento: async () => anotar('confere fechamento'),
  };
}

function montar(cena: Cena = {}): Montada {
  const passos: string[] = [];
  const lancamentos: LancamentoDaBaixa[] = [];
  const auditorias: RegistroDeAuditoria[] = [];
  const anotar = async (passo: string): Promise<void> => Promise.resolve(void passos.push(passo));
  const titulos = titulosDe(cena, anotar);
  const excessos = excessosDe(cena, anotar);
  const comprovantes = new ComprovanteDoPedido(comprovantesDe(cena, anotar));
  const livro = livroDe(cena, anotar, lancamentos);
  const nucleo = new NucleoDaBaixa({
    banco: bancoInerte(),
    titulos,
    livro,
    conferencia: conferenciaDe(cena, anotar),
    comprovantes,
    limite: limiteDe(cena, anotar),
    excessos,
    vinculos: {
      exigirDoProprio: async () => {
        await anotar(VINCULO);
        if (cena.perdeuPermissao === true) throw new ErroPermissao();
      },
    },
    gravacao: new GravacaoDaBaixa({
      titulos,
      livro,
      comprovantes,
      excessos,
      auditor: {
        registrarLote: async (_tx, registros) => {
          auditorias.push(...registros);
          await anotar('audita');
        },
      },
    }),
    fuso: { ler: async () => Promise.resolve('America/Sao_Paulo') },
    agora: () => new Date(cena.agora ?? '2027-03-20T12:00:00Z'),
    fachada: new FachadaDeUmaParcela({ titulos, recusas: new RecusaUnica(), mapper: new BaixaMapper() }),
  });
  const service = new RegistroDeBaixaService({ nucleo, logger: { warn: () => undefined } });
  const base = { ator: ATOR, tituloId: 'titulo', chave: 'chave-do-cliente' };
  return {
    pagar: async (mudancas = {}) =>
      service.registrar({ ...base, origem: ORIGEM, entrada: { ...ENTRADA, ...mudancas } }),
    passos,
    lancamentos,
    auditorias,
  };
}

async function codigoDe(acao: Promise<unknown>): Promise<string> {
  const erro: unknown = await acao.then(
    () => null,
    (motivo: unknown) => motivo,
  );
  return erro instanceof AppError ? erro.codigo : String(erro);
}

describe('RegistroDeBaixaService (S6.4b)', () => {
  it('paga: a ordem das travas e das gravações, com a conferência por último', async () => {
    const { pagar, passos, lancamentos } = montar();
    const { baixa } = await pagar();
    expect(passos).toEqual([
      ...ATE_A_CONTA,
      LE_BAIXAS,
      LE_TETOS,
      TRAVA_PEDIDO,
      VINCULO,
      LE_CADASTRO,
      ...GRAVACAO,
    ]);
    expect(baixa).toEqual({
      id: 'mov',
      parcelaId: 'p1',
      contaId: 'conta',
      dataEfetiva: '2027-03-11',
      valorPago: '1023.33',
      principal: '1000.00',
      multa: '20.00',
      juros: '3.33',
      desconto: '0.00',
    });
    const { multa, juros, desconto } = ENTRADA;
    expect(lancamentos).toEqual([
      {
        organizacaoId: 'empresa',
        pessoaId: 'fornecedor',
        tipo: 'pagar',
        contaId: 'conta',
        valor: ENTRADA.valorPago,
        dataEfetiva: ENTRADA.dataEfetiva,
        alocacoes: [{ parcelaId: 'p1', principal: reais('1000.00'), multa, juros, desconto }],
        descricao: 'Aluguel',
        criadoPor: 'caio',
        chaveIdempotencia: chaveDoLivro(OPERACAO_DE_UMA_PARCELA, { ator: ATOR, chave: 'chave-do-cliente' }),
        classificacoes: [
          { componente: 'juros', categoriaId: 'categoria juros_pagos', valor: ENTRADA.juros },
          { componente: 'multa', categoriaId: 'categoria multa_paga', valor: ENTRADA.multa },
        ],
      },
    ]);
  });

  it('D70 c: a auditoria leva o sugerido e o informado', async () => {
    const { pagar, auditorias } = montar();
    const ajuste = { valorPago: reais('1005.00'), multa: reais('5.00'), juros: Dinheiro.zero() };
    await pagar({ ...ajuste, descricao: 'Março' });
    expect(auditorias).toMatchObject([
      {
        acao: 'baixa.pagar',
        entidadeId: 'mov',
        depois: {
          valorDaMovimentacao: '1005.00',
          quantidadeDeParcelas: 1,
          encargosSugeridos: { multa: '20.00', juros: '3.33', desconto: '0.00' },
          encargosInformados: { multa: '5.00', juros: '0.00', desconto: '0.00' },
          descricao: 'Março',
        },
      },
    ]);
  });

  it.each([true, false])('D79: cadastro alterado %s vai na resposta e na auditoria', async (sim) => {
    const { pagar, passos, auditorias } = montar({ cadastroAlterado: sim });
    const { baixa, cadastroAlterado } = await pagar();
    expect([baixa.id, cadastroAlterado]).toEqual(['mov', sim]);
    expect(auditorias).toMatchObject([{ acao: 'baixa.pagar', depois: { cadastroAlterado: sim } }]);
    expect(passos.slice(-GRAVACAO.length)).toEqual(GRAVACAO);
    const repetida = montar({ cadastroAlterado: sim, gravada: GRAVADA });
    expect([(await repetida.pagar()).cadastroAlterado, repetida.auditorias]).toEqual([sim, []]);
  });

  it('D1: hoje é o do fuso da empresa (02:59 UTC ainda é a véspera em São Paulo)', async () => {
    const vespera = montar({ agora: '2027-03-11T02:59:00Z' });
    expect(await codigoDe(vespera.pagar())).toBe('data_efetiva_futura');
    const noDia = montar({ agora: '2027-03-11T03:00:00Z' });
    expect((await noDia.pagar()).baixa.dataEfetiva).toBe('2027-03-11');
  });

  it('conta → permissão perdida → limite, nesta ordem, e nada é gravado', async () => {
    const comExcesso = { valorPago: reais('1060.00'), multa: reais('60.00'), juros: Dinheiro.zero() };
    const inativa = montar({ recusaDaConta: 'conta_inativa' });
    expect(await codigoDe(inativa.pagar(comExcesso))).toBe('conta_inativa');
    const ativa = montar();
    expect(await codigoDe(ativa.pagar(comExcesso))).toBe('baixa_acima_do_aprovado');
    const semPermissao = montar({ perdeuPermissao: true });
    expect(await codigoDe(semPermissao.pagar(comExcesso))).toBe('sem_permissao');
    const ateOVinculo = [...ATE_A_CONTA, LE_BAIXAS, LE_TETOS, TRAVA_PEDIDO, VINCULO];
    expect([inativa.passos, semPermissao.passos, ativa.passos]).toEqual([
      ATE_A_CONTA,
      ateOVinculo,
      ateOVinculo,
    ]);
  });

  it('D75: conta → permissão perdida → limite, com as regras travadas antes do vínculo e nada gravado', async () => {
    const daCena: Cena = {
      titulo: { aprovadoEm: null },
      faixas: { proxima: reais('1023.33'), naFaixa: false },
    };
    const inativa = montar({ ...daCena, recusaDaConta: 'conta_inativa' });
    expect(await codigoDe(inativa.pagar())).toBe('conta_inativa');
    const semPermissao = montar({ ...daCena, perdeuPermissao: true });
    expect(await codigoDe(semPermissao.pagar())).toBe('sem_permissao');
    const ativa = montar(daCena);
    expect(await codigoDe(ativa.pagar())).toBe('encargos_exigem_aprovacao');
    const ateOVinculo = [...ATE_A_CONTA, ...TRAVA_REGRAS, TRAVA_PEDIDO, VINCULO];
    expect([inativa.passos, semPermissao.passos, ativa.passos]).toEqual([
      ATE_A_CONTA,
      ateOVinculo,
      ateOVinculo,
    ]);
  });

  it('D75 c: sem aprovação e sem multa nem juros, não consulta as regras', async () => {
    const { pagar, passos } = montar({
      titulo: { aprovadoEm: null },
      faixas: { proxima: null, naFaixa: true },
    });
    await pagar({ valorPago: reais('1000.00'), multa: Dinheiro.zero(), juros: Dinheiro.zero() });
    expect(passos).toEqual([...ATE_A_CONTA, TRAVA_PEDIDO, VINCULO, LE_CADASTRO, ...GRAVACAO]);
  });

  it('D75: sem aprovação e sem regra na empresa, não há limite', async () => {
    const { pagar } = montar({ titulo: { aprovadoEm: null } });
    const { baixa } = await pagar({ valorPago: reais('1503.33'), multa: reais('500.00') });
    expect(baixa.multa).toBe('500.00');
  });

  it.each<[string, Partial<TituloParaBaixa>, string]>([
    ['aprovado', {}, 'baixa_acima_do_aprovado'],
    ['não aprovado', { aprovadoEm: null }, 'encargos_exigem_aprovacao'],
  ])('D72 a: título %s, o teto aprovado da parcela libera até ele', async (...caso) => {
    const [, titulo, codigo] = caso;
    const cena: Cena = { titulo, teto: '60.00', faixas: { proxima: reais('1010.00'), naFaixa: false } };
    const comMulta = (multa: string, valorPago: string): Partial<EntradaRegistrarBaixa> => ({
      multa: reais(multa),
      valorPago: reais(valorPago),
      juros: Dinheiro.zero(),
    });
    expect((await montar(cena).pagar(comMulta('60.00', '1060.00'))).baixa.multa).toBe('60.00');
    expect(await codigoDe(montar(cena).pagar(comMulta('60.01', '1060.01')))).toBe(codigo);
  });

  it('S6.5: a receber, sem ler regra, baixa ou teto, mesmo com encargo alto; audita baixa.receber', async () => {
    const { pagar, passos, lancamentos, auditorias } = montar({
      titulo: { tipo: 'receber', aprovadoEm: null },
      faixas: { proxima: reais('1000.01'), naFaixa: true },
    });
    const { baixa } = await pagar({ valorPago: reais('6003.33'), multa: reais('5000.00') });
    expect(baixa).toMatchObject({ principal: '1000.00', multa: '5000.00', juros: '3.33' });
    expect(passos).toEqual([...ATE_A_CONTA, TRAVA_PEDIDO, VINCULO, LE_CADASTRO, ...GRAVACAO]);
    expect(lancamentos).toMatchObject([
      {
        tipo: 'receber',
        classificacoes: [
          { componente: 'juros', categoriaId: 'categoria juros_recebidos' },
          { componente: 'multa', categoriaId: 'categoria multa_recebida' },
        ],
      },
    ]);
    expect(auditorias).toMatchObject([{ acao: 'baixa.receber', entidadeId: 'mov' }]);
  });

  it('D78 a: o comprovante é conferido entre a conta e o limite e gravado logo depois do livro', async () => {
    const { pagar, passos } = montar();
    await pagar({ comprovanteArquivoId: 'pdf' });
    const [lanca, ...resto] = GRAVACAO;
    const antes = [...ATE_A_CONTA, CONFERE_ARQUIVO, LE_BAIXAS, LE_TETOS, TRAVA_PEDIDO, VINCULO];
    expect(passos).toEqual([...antes, LE_CADASTRO, lanca, ANEXA, ...resto]);
  });

  it('D78 a: arquivo inválido recusa a baixa inteira, antes do limite', async () => {
    const { pagar, passos } = montar({ recusaDoArquivo: 'arquivo_inexistente' });
    const acima = { valorPago: reais('1060.00'), multa: reais('60.00'), juros: Dinheiro.zero() };
    expect(await codigoDe(pagar({ ...acima, comprovanteArquivoId: 'pdf' }))).toBe('arquivo_inexistente');
    expect(passos).toEqual([...ATE_A_CONTA, CONFERE_ARQUIVO]);
  });

  it('D74 e: liquidar encerra o pedido depois de gravar e antes da conferência do banco', async () => {
    const { pagar, passos } = montar({ comPedido: true });
    await pagar();
    expect(passos.slice(passos.indexOf('lança'))).toEqual([
      'lança',
      'aplica',
      'audita',
      ENCERRA_PEDIDO,
      'relê',
      'confere fechamento',
    ]);
  });

  it('D77 f: a baixa parcial nem trava o pedido', async () => {
    const { pagar, passos } = montar({ comPedido: true });
    await pagar({ valorPago: reais('500.00'), multa: Dinheiro.zero(), juros: Dinheiro.zero() });
    expect(passos).toEqual([...ATE_A_CONTA, LE_BAIXAS, LE_TETOS, VINCULO, LE_CADASTRO, ...GRAVACAO]);
  });

  it.each<[string, Cena, Partial<EntradaRegistrarBaixa>]>([
    ['estado_alterado', { titulo: { tipo: 'receber' } }, { versao: 2 }],
    ['transicao_invalida', { titulo: { tipo: 'receber', status: 'cancelado' } }, {}],
    ['aprovacao_pendente', { titulo: { status: 'rejeitado' } }, {}],
    ['transicao_invalida', { titulo: { status: 'liquidado' } }, {}],
    ['nao_encontrado', {}, { parcelaId: 'outra' }],
    ['parcela_liquidada', { parcela: { status: 'liquidada' } }, {}],
  ])('%s antes de travar categoria e conta', async (codigo, cena, mudancas) => {
    const { pagar, passos } = montar(cena);
    expect(await codigoDe(pagar(mudancas))).toBe(codigo);
    expect(passos).not.toContain('trava categorias');
  });
});

const SITUACOES = TIPOS_DO_TITULO.flatMap((tipoDoTitulo) =>
  STATUS_DO_TITULO.flatMap((statusDoTitulo) =>
    STATUS_DA_PARCELA.map((statusDaParcela) => ({ tipoDoTitulo, statusDoTitulo, statusDaParcela })),
  ),
);

describe('a ação baixar da parcela bate com o que a rota aceita', () => {
  it.each(SITUACOES)('$tipoDoTitulo $statusDoTitulo, parcela $statusDaParcela', async (situacao) => {
    const { tipoDoTitulo: tipo, statusDoTitulo, statusDaParcela } = situacao;
    const { pagar, passos } = montar({
      titulo: { tipo, status: statusDoTitulo },
      parcela: { status: statusDaParcela },
    });
    await codigoDe(pagar());
    expect(passos.includes('lança')).toBe(parcelaAceitaBaixa(situacao));
  });
});

describe('a chave do livro que já pagou', () => {
  it('o mesmo pedido, com o título já em outra versão: devolve a gravada e não grava nada', async () => {
    const { pagar, passos } = montar({ gravada: GRAVADA, titulo: { status: 'liquidado', versao: 9 } });
    expect((await pagar()).baixa).toMatchObject({ id: 'mov', principal: '1000.00' });
    expect(passos).toEqual(['trava título', 'busca chave', VINCULO, 'relê', LE_CADASTRO]);
  });

  it.each<[string, Partial<EntradaRegistrarBaixa>]>([
    ['parcela', { parcelaId: 'p2' }],
    ['conta', { contaId: 'outra' }],
    ['data', { dataEfetiva: dia('2027-03-10') }],
    ['valor pago', { valorPago: reais('1023.32') }],
    ['multa', { multa: reais('19.99') }],
    ['juros', { juros: reais('3.34') }],
    ['desconto', { desconto: reais('0.01') }],
    ['descrição', { descricao: 'Outra' }],
  ])('%s diferente → 409 idempotencia_conflito', async (_campo, mudancas) => {
    expect(await codigoDe(montar({ gravada: GRAVADA }).pagar(mudancas))).toBe('idempotencia_conflito');
  });

  it('já estornada → 409 baixa_estornada; outro conteúdo ou sem permissão, a recusa de antes', async () => {
    const gravada = { ...GRAVADA, estornoId: 'estorno-1' };
    const { pagar, passos } = montar({ gravada });
    await expect(pagar()).rejects.toMatchObject({
      status: 409,
      codigo: 'baixa_estornada',
      detalhes: { movimentacaoId: 'mov' },
    });
    expect(passos).toEqual(['trava título', 'busca chave', VINCULO]);
    expect(await codigoDe(pagar({ juros: reais('3.34') }))).toBe('idempotencia_conflito');
    expect(await codigoDe(montar({ gravada, perdeuPermissao: true }).pagar())).toBe('sem_permissao');
  });

  it('a descrição igual à do título e a versão nova são o mesmo pedido', async () => {
    const { pagar } = montar({ gravada: GRAVADA });
    expect((await pagar({ descricao: 'Aluguel', versao: 9 })).baixa.id).toBe('mov');
  });

  it('o comprovante só é o mesmo se já foi ligado à baixa; a repetição nunca anexa', async () => {
    const comArquivo = { comprovanteArquivoId: 'pdf' };
    const ligado = montar({ gravada: GRAVADA, jaLigados: ['pdf'] });
    expect((await ligado.pagar(comArquivo)).baixa.id).toBe('mov');
    const outro = montar({ gravada: GRAVADA, jaLigados: ['outro'] });
    expect(await codigoDe(outro.pagar(comArquivo))).toBe('idempotencia_conflito');
    expect((await outro.pagar()).baixa.id).toBe('mov');
    expect([...ligado.passos, ...outro.passos]).not.toContain(ANEXA);
  });

  it('quem perdeu a permissão não recebe a baixa gravada', async () => {
    const { pagar } = montar({ gravada: GRAVADA, perdeuPermissao: true });
    expect(await codigoDe(pagar())).toBe('sem_permissao');
  });

  it.each([null, GRAVADA])('título inexistente → 404, antes do vínculo', async (gravada) => {
    const { pagar, passos } = montar({ semTitulo: true, ...(gravada === null ? {} : { gravada }) });
    await expect(pagar()).rejects.toMatchObject({
      status: 404,
      codigo: 'nao_encontrado',
      detalhes: { recurso: 'Título' },
    });
    expect(passos).toEqual(['trava título', 'busca chave']);
  });

  it('a chave é estável: mudar o valor faria uma repetição pagar de novo', () => {
    const ator = Ator.doVinculo(
      { usuarioId: 'u1', organizacaoId: 'empresa', papel: 'financeiro' },
      ModulosAtivos.semAssinatura(),
    );
    expect(chaveDoLivro(OPERACAO_DE_UMA_PARCELA, { ator, chave: 'chave-0001' })).toBe(
      '60822ce471a8b62f2dbccf5798addbcf2240c6b17f11328667327f539bcfc488',
    );
    expect(ROTAS_BAIXAS[0]?.operacao).toBe('baixas.registrar');
  });

  it('a parcela gravada não é do título da URL → 409', async () => {
    const alocacoes = GRAVADA.alocacoes.map((alocacao) => ({ ...alocacao, parcelaId: 'alheia' }));
    const { pagar } = montar({ gravada: { ...GRAVADA, alocacoes } });
    expect(await codigoDe(pagar({ parcelaId: 'alheia' }))).toBe('idempotencia_conflito');
  });
});
