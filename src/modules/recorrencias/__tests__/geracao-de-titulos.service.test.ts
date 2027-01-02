// S8.F1 · a fronteira dos 30 dias conta do hoje da empresa, e não do UTC nem do servidor (D121 a).
import { expect, it, vi } from 'vitest';
import { encargosAGravar } from '../../../domain/recorrencias/encargos-da-recorrencia.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Banco } from '../../../infra/db/banco.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { GeracaoDeTitulosService } from '../services/geracao-de-titulos.service.js';
import type { RecorrenciaCompleta } from '../services/leitura-de-recorrencias.js';
import { VisaoDeRecorrencias } from '../services/visao-de-recorrencias.js';

const uuid = (fim: number): string => `019b0000-0000-7000-8000-${String(fim).padStart(12, '0')}`;
const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const CHAVE = { organizacaoId: uuid(1), id: uuid(3) };

/** Vence em 31/01/2027: 02/03 são 30 dias, e 03/03, 31. */
const ATIVA: RecorrenciaCompleta = {
  id: CHAVE.id,
  tipo: 'pagar',
  status: 'ativa',
  pessoa: { id: uuid(6), nome: 'Imobiliária' },
  descricao: 'Aluguel',
  contaPrevistaId: null,
  competencia: 'mes_do_vencimento',
  encargos: encargosAGravar(null),
  frequencia: 'mensal',
  intervalo: null,
  diaDeReferencia: null,
  inicio: data('2027-01-31'),
  fim: null,
  ocorrenciasMax: null,
  ocorrenciasGeradas: 0,
  antecedenciaDias: 0,
  proximaData: data('2027-01-31'),
  bloqueio: null,
  duplicidadeConfirmadaPor: null,
  atrasoLiberadoAte: null,
  criadaEm: new Date('2027-01-01T12:00:00Z'),
  versao: 1,
  rateio: [],
  valores: [
    {
      id: uuid(4),
      recorrenciaId: CHAVE.id,
      valor: Dinheiro.deTexto('100.00'),
      vigenteDesde: data('2027-01-31'),
    },
  ],
};

/** O que a geração faz com a data, sobre portas falsas: gera e avança, ou bloqueia com um código. */
async function passosEm(fusoDaEmpresa: string, agora: string): Promise<string[]> {
  const passos: string[] = [];
  const anotar =
    <T>(passo: string, resultado: T) =>
    async (): Promise<T> => {
      passos.push(passo);
      return Promise.resolve(resultado);
    };
  const banco = new Banco('postgresql://inerte:1/nenhum');
  vi.spyOn(banco, 'comSistema').mockImplementation(async (operacao) => operacao(txInerte()));
  const fuso = new FusoDaEmpresaRepository();
  vi.spyOn(fuso, 'ler').mockResolvedValue(fusoDaEmpresa);
  const autoria = { criadoPor: uuid(2), editoresSensiveis: [], confirmacao: null };
  const service = new GeracaoDeTitulosService({
    banco,
    recorrencias: {
      travar: vi.fn().mockResolvedValueOnce({ versao: 1, status: 'ativa' }).mockResolvedValue(null),
      autoria: async () => Promise.resolve(autoria),
      avancarAposGerar: anotar('avanca', true),
      bloquear: async (_tx, { codigo }) => anotar(codigo, true)(),
    },
    geracoes: { inserir: anotar('geracao', undefined) },
    escrita: {
      reler: async () => Promise.resolve(ATIVA),
      auditar: async () => Promise.resolve(),
    },
    visao: new VisaoDeRecorrencias({ fuso, agora: () => new Date(agora) }),
    vinculos: {
      empresaAtiva: async () => Promise.resolve(true),
      empresaAtivaSemTrava: async () => Promise.resolve(true),
    },
    titulos: { criarDaRecorrencia: anotar('titulo', uuid(9)) },
    executor: { executar: async () => Promise.reject(new Error('não encerra')) },
    aviso: { avisar: anotar('aviso', undefined) },
    novoId: () => uuid(50),
  });
  await service.gerar(CHAVE);
  return passos;
}

const GEROU = ['titulo', 'geracao', 'avanca'];
const BLOQUEOU = ['atraso_a_conferir', 'aviso'];

it.each([
  { caso: 'à frente, no 30º dia', fuso: 'Pacific/Kiritimati', agora: '2027-03-02T09:59:00Z', passos: GEROU },
  { caso: 'à frente, no 31º', fuso: 'Pacific/Kiritimati', agora: '2027-03-02T10:00:00Z', passos: BLOQUEOU },
  { caso: 'atrás, no 30º', fuso: 'Pacific/Pago_Pago', agora: '2027-03-03T10:59:00Z', passos: GEROU },
  { caso: 'atrás, no 31º', fuso: 'Pacific/Pago_Pago', agora: '2027-03-03T11:00:00Z', passos: BLOQUEOU },
])('fuso $caso', async ({ fuso, agora, passos }) => {
  expect(await passosEm(fuso, agora)).toEqual(passos);
});
