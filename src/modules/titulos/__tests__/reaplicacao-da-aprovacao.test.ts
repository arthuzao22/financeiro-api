import { describe, expect, it } from 'vitest';
import type { SolicitacaoTravada } from '../../aprovacoes/repositories/solicitacoes.repository.js';
import type { SolicitacoesService } from '../../aprovacoes/services/solicitacoes.service.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { montarSolicitacoes } from '../../../composicao/aprovacoes.js';
import { montarExecutorDeTransicao } from '../../../composicao/transicoes.js';
import { Auditor, type RegistroDeAuditoria } from '../../../infra/auditoria/auditor.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import type { ConsultaDaAlcada, RegraGravada } from '../../aprovacoes/services/alcada.service.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { TituloMapper, type TituloDto } from '../mappers/titulo.mapper.js';
import { TitulosRepository, type DadosDoTitulo } from '../repositories/titulos.repository.js';
import { ReaplicacaoDaAprovacaoService } from '../services/reaplicacao-da-aprovacao.service.js';
import { REGRA, T1, titulo } from './bancada-da-edicao.js';

const TRAVAS = ['trava título', 'trava regras', 'trava solicitação', 'trava vínculo'];
const AGUARDANDO = titulo({
  status: 'aguardando_aprovacao',
  aprovacao: {
    status: 'pendente',
    regra: { id: 'r0', nome: 'Antiga' },
    nivelAtual: 2,
    quantidadeDeNiveis: 2,
    abertaEm: T1,
  },
});

interface Cena {
  readonly dados?: DadosDoTitulo | null;
  readonly regra?: RegraGravada | null;
  readonly pode?: boolean;
}

interface Montada {
  readonly reaplicar: (solicitacaoId?: string, versao?: number) => Promise<TituloDto>;
  readonly passos: readonly string[];
  readonly auditorias: readonly RegistroDeAuditoria[];
  readonly consultas: readonly ConsultaDaAlcada[];
}

function solicitacoesDe(passos: string[]): SolicitacoesService {
  const solicitacoes = montarSolicitacoes(montarExecutorDeTransicao());
  const anotar = async (passo: string): Promise<void> => Promise.resolve(void passos.push(passo));
  solicitacoes.exigirPendente = async (): Promise<SolicitacaoTravada> => {
    await anotar('trava solicitação');
    return { id: 's1', versao: 2 };
  };
  solicitacoes.substituir = async () => anotar('substitui');
  solicitacoes.abrir = async (_tx, { regra, motivo }) => anotar(`abre ${regra.id} por ${motivo}`);
  solicitacoes.conferirCoerencia = async () => anotar('coerência');
  return solicitacoes;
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

function montar({ dados = AGUARDANDO, regra = REGRA, pode = true }: Cena = {}): Montada {
  const passos: string[] = [];
  const auditorias: RegistroDeAuditoria[] = [];
  const consultas: ConsultaDaAlcada[] = [];
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comTenant = async (_ator, operacao) => operacao(txInerte());
  const fuso = new FusoDaEmpresaRepository();
  fuso.ler = async () => Promise.resolve('America/Sao_Paulo');
  const auditor = new Auditor();
  auditor.registrar = async (_tx, registro) => Promise.resolve(void auditorias.push(registro));
  const service = new ReaplicacaoDaAprovacaoService({
    banco,
    titulos: titulosDe(dados, passos),
    alcada: {
      regraPara: async (_tx, consulta) => {
        passos.push('trava regras');
        consultas.push(consulta);
        return Promise.resolve(
          regra === null ? { situacao: 'sem_regra', regra } : { situacao: 'com_regra', regra },
        );
      },
    },
    solicitacoes: solicitacoesDe(passos),
    vinculos: {
      travarProprio: async () => {
        passos.push('trava vínculo');
        return Promise.resolve({ usuarioId: 'eva', nome: 'Eva', papel: 'admin_empresa', pode });
      },
    },
    fuso,
    mapper: new TituloMapper(),
    auditor,
    agora: () => T1,
  });
  const ator = Ator.doVinculo(
    { usuarioId: 'eva', organizacaoId: 'empresa', papel: 'admin_empresa' },
    ModulosAtivos.daAssinatura(['aprovacoes']),
  );
  const origem = { ip: null, userAgent: null, requestId: 'req' };
  const reaplicar = async (solicitacaoId = 's1', versao = 2): Promise<TituloDto> =>
    service.reaplicar({ ator, id: 'titulo', entrada: { solicitacaoId, versao }, origem });
  return { reaplicar, passos, auditorias, consultas };
}

describe('ReaplicacaoDaAprovacaoService', () => {
  it('trava na ordem da edição, substitui, abre pela regra de hoje e não mexe no título', async () => {
    const { reaplicar, passos, consultas } = montar();
    expect(await reaplicar()).toMatchObject({ id: 'titulo', status: 'aguardando_aprovacao', versao: 3 });
    expect(passos).toEqual([...TRAVAS, 'substitui', 'abre r1 por reaplicacao', 'coerência']);
    expect(consultas).toMatchObject([{ organizacaoId: 'empresa', emAprovacao: true }]);
    expect(consultas[0]?.titulo.valorTotal.paraDecimal()).toBe('9000.00');
  });

  it('audita com a regra anterior e a nova', async () => {
    const { reaplicar, auditorias } = montar();
    await reaplicar();
    expect(auditorias).toMatchObject([
      {
        acao: 'titulo.reaplicar_aprovacao',
        entidadeTipo: 'titulo',
        entidadeId: 'titulo',
        usuarioId: 'eva',
        antes: { solicitacaoId: 's1', regraId: 'r0', regraNome: 'Antiga' },
        depois: { regraId: 'r1', regraNome: 'R1', regraVersao: 1 },
      },
    ]);
  });

  it('título de outra empresa: 404, sem outra trava', async () => {
    const { reaplicar, passos } = montar({ dados: null });
    await expect(reaplicar()).rejects.toMatchObject({ status: 404 });
    expect(passos).toEqual(['trava título']);
  });

  it.each(['aberto', 'rejeitado', 'liquidado', 'cancelado'] as const)(
    'título %s: 409 transicao_invalida, antes de olhar a permissão',
    async (status) => {
      const { reaplicar, passos } = montar({ dados: titulo({ status }), pode: false });
      await expect(reaplicar()).rejects.toMatchObject({
        status: 409,
        codigo: 'transicao_invalida',
        detalhes: { de: status },
      });
      expect(passos).toEqual(['trava título']);
    },
  );

  it('sem a permissão agora: 403, antes da versão e da regra', async () => {
    const { reaplicar, passos } = montar({ pode: false, regra: null });
    await expect(reaplicar('outra', 9)).rejects.toMatchObject({
      status: 403,
      codigo: 'sem_permissao',
      detalhes: { permissao: 'aprovacoes.configurar' },
    });
    expect(passos).toEqual(TRAVAS);
  });

  it.each([
    ['s1', 1],
    ['outra', 2],
  ])('solicitação %s na versão %i: o mesmo 409, sem detalhes, também sem regra', async (id, versao) => {
    const { reaplicar, passos } = montar({ regra: null });
    await expect(reaplicar(id, versao)).rejects.toMatchObject({
      status: 409,
      codigo: 'estado_alterado',
      detalhes: {},
    });
    expect(passos).toEqual(TRAVAS);
  });

  it('nenhuma regra: 422, sem gravar nem auditar', async () => {
    const { reaplicar, passos, auditorias } = montar({ regra: null });
    await expect(reaplicar()).rejects.toMatchObject({ status: 422, codigo: 'sem_regra_aplicavel' });
    expect(passos).toEqual(TRAVAS);
    expect(auditorias).toEqual([]);
  });
});
