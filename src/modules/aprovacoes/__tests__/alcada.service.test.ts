import { describe, expect, it } from 'vitest';
import {
  CRITERIO_DE_VALOR,
  CRITERIOS_DA_REGRA,
  CRITERIOS_SEM_VALOR,
} from '../../../domain/aprovacoes/criterios-da-regra.js';
import {
  FaixasDeAprovacao,
  SEM_FAIXAS,
  type FaixasDoTitulo,
} from '../../../domain/aprovacoes/faixas-de-aprovacao.js';
import { GUARDS_DA_DECISAO } from '../../../domain/aprovacoes/guards-da-decisao.js';
import { MotorDeAprovacao } from '../../../domain/aprovacoes/motor-de-aprovacao.js';
import { OrdemPorExigencia } from '../../../domain/aprovacoes/ordem-por-exigencia.js';
import { RegraDoExcesso } from '../../../domain/aprovacoes/regra-do-excesso.js';
import { SelecaoDeRegra } from '../../../domain/aprovacoes/selecao-de-regra.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';
import {
  AlcadaService,
  type ConsultaDaAlcada,
  type SituacaoNaAlcada,
  type TituloDaEmpresa,
  type TituloNaAlcada,
  type TitulosDaEmpresa,
} from '../services/alcada.service.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';

const regra = (dados: Partial<RegraGravada> = {}): RegraGravada => ({
  id: 'regra-1',
  nome: 'Alçada',
  prioridade: 0,
  ativo: true,
  tipoTitulo: 'pagar',
  valorMinimo: Dinheiro.deTexto('5000.00'),
  valorMaximo: null,
  categoriaIds: [],
  centroDeCustoIds: [],
  niveis: [{ ordem: 1, aprovacoesMinimas: 1, usuarioIds: ['ana'], papel: null }],
  versao: 4,
  ...dados,
});

/** Marketing → Ads; Loja → Loja Norte. */
const PAIS = new Map([
  ['aluguel', ['aluguel']],
  ['ads', ['ads', 'marketing']],
  ['loja-norte', ['loja-norte', 'loja']],
]);

interface Cenario {
  readonly regras?: readonly RegraGravada[];
  readonly modulos?: readonly string[];
}

interface Montagem {
  readonly service: AlcadaService;
  readonly chamadas: readonly string[];
  /** O id da regra para o título dado (padrão: a pagar, R$ 9.000,00, em aluguel). */
  readonly consultar: (
    titulo?: Partial<TituloNaAlcada>,
    dados?: Partial<ConsultaDaAlcada>,
  ) => Promise<string | null>;
  /** Como a última consulta foi resolvida. */
  readonly situacao: () => SituacaoNaAlcada | null;
}

/** O service com os repositórios falsos e a ordem em que foram chamados. */
function montar({ regras = [regra()], modulos = ['aprovacoes'] }: Cenario = {}): Montagem {
  const chamadas: string[] = [];
  let ultima: SituacaoNaAlcada | null = null;
  const anotar = async <T>(nome: string, valor: T): Promise<T> => {
    chamadas.push(nome);
    return Promise.resolve(valor);
  };
  const service = new AlcadaService({
    trava: { compartilhar: async () => anotar('trava', undefined) },
    modulos: { contratadosNa: async () => anotar('modulos', ModulosAtivos.daAssinatura(modulos)) },
    regras: {
      travarAtivas: async () => anotar('regras', [...regras]),
      travarCondicoesDasAtivas: async () => anotar('condições das regras', [...regras]),
      lerCondicoesDasAtivas: async (_tx, organizacaoId) => {
        expect(organizacaoId).toBe('empresa');
        return anotar('condições sem trava', [...regras]);
      },
    },
    ancestrais: {
      categorias: async () => anotar('categorias', PAIS),
      centros: async () => anotar('centros', PAIS),
    },
    motor: new MotorDeAprovacao(
      new SelecaoDeRegra(CRITERIOS_DA_REGRA, new OrdemPorExigencia()),
      GUARDS_DA_DECISAO,
    ),
    faixas: new FaixasDeAprovacao(CRITERIOS_SEM_VALOR, CRITERIO_DE_VALOR),
    doExcesso: new RegraDoExcesso(
      new SelecaoDeRegra(CRITERIOS_DA_REGRA, new OrdemPorExigencia()),
      new SelecaoDeRegra(CRITERIOS_SEM_VALOR, new OrdemPorExigencia()),
    ),
  });
  const consultar = async (
    titulo: Partial<TituloNaAlcada> = {},
    dados: Partial<ConsultaDaAlcada> = {},
  ): Promise<string | null> => {
    const completo: TituloNaAlcada = {
      tipo: 'pagar',
      valorTotal: Dinheiro.deTexto('9000.00'),
      rateio: [{ categoriaId: 'aluguel', centroDeCustoId: null }],
      ...titulo,
    };
    const consulta = { organizacaoId: 'empresa', titulo: completo, emAprovacao: false, ...dados };
    const { situacao, regra: escolhida } = await service.regraPara(txInerte(), consulta);
    ultima = situacao;
    return escolhida?.id ?? null;
  };
  return { service, chamadas, consultar, situacao: () => ultima };
}

describe('AlcadaService.regraPara (RN-09)', () => {
  it('título a receber: null, sem nenhuma consulta nem trava', async () => {
    const { chamadas, consultar, situacao } = montar();
    expect(await consultar({ tipo: 'receber' })).toBeNull();
    expect(situacao()).toBeNull();
    expect(chamadas).toEqual([]);
  });

  it('a trava vem antes dos módulos, e os módulos antes das regras', async () => {
    const { chamadas, consultar, situacao } = montar();
    expect(await consultar()).toBe('regra-1');
    expect(situacao()).toBe('com_regra');
    expect(chamadas).toEqual(['trava', 'modulos', 'regras', 'categorias', 'centros']);
  });

  it('módulo não contratado: null mesmo com regra ativa, sem ler as regras', async () => {
    const { chamadas, consultar, situacao } = montar({ modulos: [] });
    expect(await consultar()).toBeNull();
    expect(situacao()).toBe('modulo_desligado');
    expect(chamadas).toEqual(['trava', 'modulos']);
  });

  it('título já em aprovação: a regra vale mesmo com o módulo desligado', async () => {
    const { consultar } = montar({ modulos: [] });
    expect(await consultar({}, { emAprovacao: true })).toBe('regra-1');
  });

  it('sem regra ativa: null, sem ler as árvores', async () => {
    const { chamadas, consultar, situacao } = montar({ regras: [] });
    expect(await consultar()).toBeNull();
    expect(situacao()).toBe('sem_regra');
    expect(chamadas).toEqual(['trava', 'modulos', 'regras']);
  });

  it.each([
    ['4999.99', null],
    ['5000.00', 'regra-1'],
    ['5000.01', 'regra-1'],
  ])('mínimo de R$ 5.000,00: título de %s → %s', async (valor, esperada) => {
    expect(await montar().consultar({ valorTotal: Dinheiro.deTexto(valor) })).toBe(esperada);
  });

  it('a regra no pai cobre a categoria e o centro filhos, na mesma linha do rateio', async () => {
    const { consultar } = montar({
      regras: [regra({ categoriaIds: ['marketing'], centroDeCustoIds: ['loja'] })],
    });
    expect(await consultar({ rateio: [{ categoriaId: 'ads', centroDeCustoId: 'loja-norte' }] })).toBe(
      'regra-1',
    );
    const separados = [
      { categoriaId: 'ads', centroDeCustoId: null },
      { categoriaId: 'aluguel', centroDeCustoId: 'loja-norte' },
    ];
    expect(await consultar({ rateio: separados })).toBeNull();
  });

  it.each([
    ['categoria do rateio', { categoriaId: 'sumida', centroDeCustoId: null }],
    ['centro do rateio', { categoriaId: 'ads', centroDeCustoId: 'sumido' }],
  ])('falha fechada: %s ausente é erro, nunca título sem alçada', async (nome, linha) => {
    await expect(montar().consultar({ rateio: [linha] })).rejects.toThrow(nome);
  });

  it('devolve a gravada (com a versao), a mais restritiva entre as que se aplicam', async () => {
    const doisNiveis = regra({
      id: 'regra-2',
      niveis: [
        { ordem: 1, aprovacoesMinimas: 1, usuarioIds: ['ana'], papel: null },
        { ordem: 2, aprovacoesMinimas: 1, usuarioIds: [], papel: 'admin_empresa' },
      ],
    });
    const { service } = montar({ regras: [regra(), doisNiveis] });
    const titulo: TituloNaAlcada = { tipo: 'pagar', valorTotal: Dinheiro.deTexto('9000.00'), rateio: [] };
    const consulta = { organizacaoId: 'empresa', titulo, emAprovacao: false };
    expect((await service.regraPara(txInerte(), consulta)).regra).toBe(doisNiveis);
  });
});

/** As faixas de um título consultado sozinho, com e sem trava. */
const UM = 'titulo';
const sozinho = ({ organizacaoId, titulo }: TituloDaEmpresa): TitulosDaEmpresa => ({
  organizacaoId,
  titulos: new Map([[UM, titulo]]),
});
const faixasDe = async (
  service: AlcadaService,
  consulta: TituloDaEmpresa,
): Promise<FaixasDoTitulo | undefined> =>
  (await service.faixasDeVarios(txInerte(), sozinho(consulta))).get(UM);
const faixasSemTrava = async (
  service: AlcadaService,
  consulta: TituloDaEmpresa,
): Promise<FaixasDoTitulo | undefined> =>
  (await service.faixasDeVariosParaConsulta(txInerte(), sozinho(consulta))).get(UM);

describe('AlcadaService.faixasDeVarios (D75)', () => {
  const consulta = (titulo: Partial<TituloNaAlcada> = {}): TituloDaEmpresa => ({
    organizacaoId: 'empresa',
    titulo: {
      tipo: 'pagar',
      valorTotal: Dinheiro.deTexto('100.00'),
      rateio: [{ categoriaId: 'ads', centroDeCustoId: null }],
      ...titulo,
    },
  });

  it('as mesmas travas de regraPara, na mesma ordem, sem ler os níveis, e a próxima faixa', async () => {
    const { service, chamadas } = montar({ regras: [regra({ categoriaIds: ['marketing'] })] });
    const faixas = await faixasDe(service, consulta());
    expect(faixas).toEqual({ proxima: Dinheiro.deTexto('5000.00'), naFaixa: false });
    expect(chamadas).toEqual(['trava', 'modulos', 'condições das regras', 'categorias', 'centros']);
  });

  it('título já na faixa', async () => {
    const naFaixa = consulta({ valorTotal: Dinheiro.deTexto('5000.00') });
    const faixas = await faixasDe(montar().service, naFaixa);
    expect(faixas).toEqual({ proxima: null, naFaixa: true });
  });

  it.each<[string, Cenario, readonly string[]]>([
    ['módulo não contratado: não lê as regras', { modulos: [] }, ['trava', 'modulos']],
    ['sem regra ativa: não lê as árvores', { regras: [] }, ['trava', 'modulos', 'condições das regras']],
  ])('%s', async (_caso, cenario, esperadas) => {
    const { service, chamadas } = montar(cenario);
    expect(await faixasDe(service, consulta())).toBe(SEM_FAIXAS);
    expect(chamadas).toEqual(esperadas);
  });

  it('título a receber: nenhuma consulta nem trava', async () => {
    const { service, chamadas } = montar();
    expect(await faixasDe(service, consulta({ tipo: 'receber' }))).toBe(SEM_FAIXAS);
    expect(await faixasSemTrava(service, consulta({ tipo: 'receber' }))).toBe(SEM_FAIXAS);
    expect(chamadas).toEqual([]);
  });

  it('S6.6a: vários títulos, com uma trava e uma leitura só, cada um com a própria faixa', async () => {
    const { service, chamadas } = montar({
      regras: [regra({ categoriaIds: ['marketing'] }), regra({ id: 'regra-2', centroDeCustoIds: ['loja'] })],
    });
    const daLoja = [{ categoriaId: 'aluguel', centroDeCustoId: 'loja-norte' }];
    const titulos = new Map([
      ['abaixo', consulta().titulo],
      ['na faixa', consulta({ valorTotal: Dinheiro.deTexto('5000.00'), rateio: daLoja }).titulo],
      ['fora', consulta({ rateio: [{ categoriaId: 'aluguel', centroDeCustoId: null }] }).titulo],
      ['a receber', consulta({ tipo: 'receber' }).titulo],
    ]);
    const faixas = await service.faixasDeVarios(txInerte(), { organizacaoId: 'empresa', titulos });
    expect(Object.fromEntries(faixas)).toEqual({
      abaixo: { proxima: Dinheiro.deTexto('5000.00'), naFaixa: false },
      'na faixa': { proxima: null, naFaixa: true },
      fora: SEM_FAIXAS,
      'a receber': SEM_FAIXAS,
    });
    expect(chamadas).toEqual(['trava', 'modulos', 'condições das regras', 'categorias', 'centros']);
  });

  describe('faixasDeVariosParaConsulta (S6.5b2): as mesmas faixas, sem trava', () => {
    it('módulos → regras → ancestrais', async () => {
      const { service, chamadas } = montar({ regras: [regra({ categoriaIds: ['marketing'] })] });
      const faixas = await faixasSemTrava(service, consulta());
      expect(faixas).toEqual(await faixasDe(service, consulta()));
      expect(faixas).toEqual({ proxima: Dinheiro.deTexto('5000.00'), naFaixa: false });
      expect(chamadas.slice(0, 4)).toEqual(['modulos', 'condições sem trava', 'categorias', 'centros']);
    });

    it.each<[string, Cenario, readonly string[]]>([
      ['módulo não contratado', { modulos: [] }, ['modulos']],
      ['sem regra ativa', { regras: [] }, ['modulos', 'condições sem trava']],
    ])('%s', async (_caso, cenario, esperadas) => {
      const { service, chamadas } = montar(cenario);
      expect(await faixasSemTrava(service, consulta())).toBe(SEM_FAIXAS);
      expect(chamadas).toEqual(esperadas);
    });
  });
});

describe('AlcadaService.regraDoExcesso (D77 c, i)', () => {
  const [SUPERVISOR, GESTOR] = [
    regra({ id: 'supervisor', valorMinimo: null, valorMaximo: Dinheiro.deTexto('1000.00') }),
    regra({ id: 'gestor', valorMaximo: Dinheiro.deTexto('10000.00') }),
  ];
  /** L2 do parecer: título de R$ 1.000,00 aprovado, com R$ 50.000,00 de multa. */
  const L2 = {
    organizacaoId: 'empresa',
    titulo: {
      tipo: 'pagar',
      valorTotal: Dinheiro.deTexto('1000.00'),
      rateio: [{ categoriaId: 'aluguel', centroDeCustoId: null }],
    },
    total: Dinheiro.deTexto('51000.00'),
    aprovado: true,
  } as const;

  it('L2: acima do máximo de todas, decide o gestor, com as mesmas travas de regraPara', async () => {
    const { service, chamadas } = montar({ regras: [SUPERVISOR, GESTOR] });
    expect(await service.regraDoExcesso(txInerte(), L2)).toBe(GESTOR);
    expect(chamadas).toEqual(['trava', 'modulos', 'regras', 'categorias', 'centros']);
  });

  it('módulo não contratado: null, sem ler as regras', async () => {
    const { service, chamadas } = montar({ regras: [SUPERVISOR, GESTOR], modulos: [] });
    expect(await service.regraDoExcesso(txInerte(), L2)).toBeNull();
    expect(chamadas).toEqual(['trava', 'modulos']);
  });
});
