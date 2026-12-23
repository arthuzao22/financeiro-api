import { describe, expect, it } from 'vitest';
import { montarSolicitacoes } from '../../../composicao/aprovacoes.js';
import { montarExecutorDeTransicao } from '../../../composicao/transicoes.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { EstadoRepository } from '../../../infra/transicoes/estado.repository.js';
import { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import { TABELAS_COM_ESTADO } from '../../../infra/transicoes/tabelas-com-estado.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { SolicitacoesService } from '../../aprovacoes/services/solicitacoes.service.js';
import type {
  ConsultaDaAlcada,
  RegraGravada,
  ResultadoDaAlcada,
} from '../../aprovacoes/services/alcada.service.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { TituloMapper, type TituloDto } from '../mappers/titulo.mapper.js';
import { TitulosRepository, type DadosDoTitulo } from '../repositories/titulos.repository.js';
import { ReenvioDaAprovacaoService } from '../services/reenvio-da-aprovacao.service.js';
import { REGRA, T1, titulo } from './bancada-da-edicao.js';

const TRAVAS = ['trava título', 'trava regras', 'trava vínculo'];
const ALCADA: ResultadoDaAlcada = { situacao: 'com_regra', regra: REGRA };
const REJEITADO = titulo({ status: 'rejeitado' });

interface Cena {
  readonly dados?: DadosDoTitulo | null;
  /** O que a dispensa responde: a regra a cumprir, `null` = dispensado, ou o código do 422. */
  readonly saida?: RegraGravada | string | null;
  readonly pessoa?: 'pode' | 'não pode' | 'sem vínculo';
}

interface Montada {
  readonly reenviar: (versao?: number) => Promise<TituloDto>;
  readonly passos: readonly string[];
  readonly consultas: readonly ConsultaDaAlcada[];
}

function titulosDe(dados: DadosDoTitulo | null, passos: string[]): TitulosRepository {
  const titulos = new TitulosRepository();
  titulos.travar = async () => {
    passos.push('trava título');
    return Promise.resolve(dados);
  };
  titulos.obterCompleto = async () => Promise.resolve(dados);
  return titulos;
}

/** O executor real sobre o título em memória: `passos` leva o status novo e a auditoria. */
function executorDe(
  { status, versao }: Pick<DadosDoTitulo, 'status' | 'versao'>,
  passos: string[],
): ExecutorDeTransicao {
  const anotar = async (passo: string): Promise<void> => Promise.resolve(void passos.push(passo));
  const estados = new EstadoRepository(TABELAS_COM_ESTADO);
  estados.lerStatus = async () => Promise.resolve({ status, versao, organizacaoId: 'empresa' });
  estados.mudarStatus = async (_tx, { tabela }, { para }) => anotar(`${tabela} → ${para}`);
  const auditor = new Auditor();
  auditor.registrar = async (_tx, { acao }) => anotar(acao);
  const outbox = new OutboxPublisher();
  outbox.publicar = async () => Promise.resolve();
  return new ExecutorDeTransicao(estados, auditor, outbox);
}

function solicitacoesDe(passos: string[]): SolicitacoesService {
  const solicitacoes = montarSolicitacoes(montarExecutorDeTransicao());
  const anotar = async (passo: string): Promise<void> => Promise.resolve(void passos.push(passo));
  solicitacoes.abrir = async (_tx, { regra, motivo }) => anotar(`abre ${regra.id} por ${motivo}`);
  solicitacoes.registrarDispensa = async () => anotar('registra a dispensa');
  solicitacoes.conferirCoerencia = async () => anotar('coerência');
  return solicitacoes;
}

function montar({ dados = REJEITADO, saida = REGRA, pessoa = 'pode' }: Cena = {}): Montada {
  const passos: string[] = [];
  const consultas: ConsultaDaAlcada[] = [];
  const anotar = <T>(passo: string, valor: T): Promise<T> => {
    passos.push(passo);
    return Promise.resolve(valor);
  };
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comTenant = async (_ator, operacao) => operacao(txInerte());
  const fuso = new FusoDaEmpresaRepository();
  fuso.ler = async () => Promise.resolve('America/Sao_Paulo');
  const vinculo = {
    usuarioId: 'caio',
    nome: 'Caio',
    papel: 'admin_empresa',
    pode: pessoa === 'pode',
  } as const;
  const service = new ReenvioDaAprovacaoService({
    banco,
    titulos: titulosDe(dados, passos),
    alcada: {
      regraPara: async (_tx, consulta) => {
        consultas.push(consulta);
        return anotar('trava regras', ALCADA);
      },
    },
    dispensa: {
      regraACumprir: async (_tx, reenviado, alcada) => {
        expect([reenviado.tituloId, reenviado.organizacaoId, alcada]).toEqual(['titulo', 'empresa', ALCADA]);
        if (typeof saida === 'string') throw new ErroRegra(saida);
        return anotar('decide', saida);
      },
    },
    solicitacoes: solicitacoesDe(passos),
    vinculos: {
      travarProprio: async () => anotar('trava vínculo', pessoa === 'sem vínculo' ? null : vinculo),
    },
    executor: executorDe(dados ?? REJEITADO, passos),
    fuso,
    mapper: new TituloMapper(),
    agora: () => T1,
  });
  const ator = Ator.doVinculo({ ...vinculo, organizacaoId: 'empresa' }, ModulosAtivos.semAssinatura());
  const origem = { ip: null, userAgent: null, requestId: 'req' };
  const reenviar = async (versao = 3): Promise<TituloDto> =>
    service.reenviar({ ator, id: 'titulo', entrada: { versao }, origem });
  return { reenviar, passos, consultas };
}

describe('ReenvioDaAprovacaoService', () => {
  it('com regra: trava na ordem da edição, abre a solicitação antes de o título sair de rejeitado', async () => {
    const { reenviar, passos, consultas } = montar();
    expect(await reenviar()).toMatchObject({ id: 'titulo' });
    expect(passos).toEqual([
      ...TRAVAS,
      'decide',
      'abre r1 por reenvio',
      'titulos → aguardando_aprovacao',
      'titulo.reenviar',
      'coerência',
    ]);
    // `emAprovacao`: as regras valem mesmo com o módulo desligado.
    expect(consultas).toMatchObject([{ organizacaoId: 'empresa', emAprovacao: true }]);
    expect(consultas[0]?.titulo.valorTotal.paraDecimal()).toBe('9000.00');
  });

  it('dispensado: registra a dispensa e abre o título', async () => {
    const { reenviar, passos } = montar({ saida: null });
    await reenviar();
    expect(passos).toEqual([
      ...TRAVAS,
      'decide',
      'registra a dispensa',
      'titulos → aberto',
      'titulo.dispensar_aprovacao',
      'coerência',
    ]);
  });

  it('título de outra empresa: 404, sem outra trava', async () => {
    const { reenviar, passos } = montar({ dados: null });
    await expect(reenviar()).rejects.toMatchObject({ status: 404 });
    expect(passos).toEqual(['trava título']);
  });

  it.each(['aberto', 'aguardando_aprovacao', 'liquidado', 'cancelado'] as const)(
    'título %s: 409 transicao_invalida, antes de olhar a permissão e a versão',
    async (status) => {
      const { reenviar, passos } = montar({ dados: titulo({ status }), pessoa: 'não pode' });
      await expect(reenviar(9)).rejects.toMatchObject({
        status: 409,
        codigo: 'transicao_invalida',
        detalhes: { de: status },
      });
      expect(passos).toEqual(['trava título']);
    },
  );

  it.each(['não pode', 'sem vínculo'] as const)(
    '%s: 403, antes da versão e da regra, com tudo travado',
    async (pessoa) => {
      const { reenviar, passos } = montar({ pessoa, saida: 'sem_regra_aplicavel' });
      await expect(reenviar(9)).rejects.toMatchObject({
        status: 403,
        codigo: 'sem_permissao',
        detalhes: { permissao: 'titulos.editar' },
      });
      expect(passos).toEqual(TRAVAS);
    },
  );

  it('versão velha: 409 com a atual, antes da regra', async () => {
    const { reenviar, passos } = montar({ saida: 'sem_regra_aplicavel' });
    await expect(reenviar(2)).rejects.toMatchObject({
      status: 409,
      codigo: 'estado_alterado',
      detalhes: { versao: 3 },
    });
    expect(passos).toEqual(TRAVAS);
  });

  it.each(['sem_regra_aplicavel', 'aprovacoes_desligadas'])('%s: 422, sem gravar nada', async (codigo) => {
    const { reenviar, passos } = montar({ saida: codigo });
    await expect(reenviar()).rejects.toMatchObject({ status: 422, codigo });
    expect(passos).toEqual(TRAVAS);
  });
});
