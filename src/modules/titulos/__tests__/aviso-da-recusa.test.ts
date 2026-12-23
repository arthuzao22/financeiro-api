// S6.3 · a recusa do banco que vira 409 deixa um aviso no log, na edição e no agendamento, sem dado pessoal.
import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import { criarLogger } from '../../../infra/logger.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { ParcelaMapper } from '../mappers/parcela.mapper.js';
import { AgendaDeParcelasRepository } from '../repositories/agenda-de-parcelas.repository.js';
import { ParcelasRepository } from '../repositories/parcelas.repository.js';
import { TitulosRepository } from '../repositories/titulos.repository.js';
import { AgendamentoDeParcelaService } from '../services/agendamento-de-parcela.service.js';
import { AgendarParcelaValidator } from '../validators/agendar-parcela.validator.js';
import { EditarTituloValidator } from '../validators/editar-titulo.validator.js';
import { avisosDe } from './avisos-do-log.js';
import { montarBancada, T1, titulo } from './bancada-da-edicao.js';

const RECUSA = 'titulos: título cancelado não muda';
const recusaDoBanco = Object.assign(new Error('falha do banco'), {
  meta: { driverAdapterError: { cause: { originalCode: '42501', originalMessage: RECUSA } } },
});
const ORIGEM = { ip: '10.0.0.1', userAgent: null, requestId: 'req' };
const CONFLITO = { status: 409, codigo: 'estado_alterado' };

const UM_AVISO = [['titulo', RECUSA]];

function agendamento(logs: string[]): AgendamentoDeParcelaService {
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comTenant = async (_ator, operacao) => operacao(txInerte());
  const fuso = new FusoDaEmpresaRepository();
  fuso.ler = async () => Promise.resolve('America/Sao_Paulo');
  const titulos = new TitulosRepository();
  titulos.travarDaParcela = async () => Promise.resolve({ id: 'titulo', status: 'aberto', versao: 1 });
  const parcelas = new ParcelasRepository();
  const semAgenda = { dataProgramada: null, contaPrevistaId: null };
  parcelas.travarUma = async () =>
    Promise.resolve({ id: 'p1', tituloId: 'titulo', status: 'aberta', versao: 1, ...semAgenda });
  parcelas.agendar = async () => Promise.reject(recusaDoBanco);
  return new AgendamentoDeParcelaService({
    banco,
    titulos,
    parcelas,
    agenda: new AgendaDeParcelasRepository(),
    conta: { verificar: async () => Promise.resolve() },
    fuso,
    mapper: new ParcelaMapper(),
    auditor: new Auditor(),
    logger: criarLogger('info', { write: (linha: string) => logs.push(linha) }),
    agora: () => T1,
  });
}

describe('aviso no log quando o banco recusa a gravação', () => {
  it('edição', async () => {
    const bancada = montarBancada({
      antes: titulo(),
      alcada: { situacao: 'sem_regra', regra: null },
      recusaDoBanco,
    });
    const entrada = new EditarTituloValidator().validar({ versao: 3, descricao: 'Aluguel da Maria' });
    const pedido = { ator: bancada.ator, id: 'titulo', entrada, origem: ORIGEM };
    await expect(bancada.service.editar(pedido)).rejects.toMatchObject(CONFLITO);
    expect(avisosDe(bancada.logs)).toEqual(UM_AVISO);
  });

  it('agendamento', async () => {
    const logs: string[] = [];
    const entrada = new AgendarParcelaValidator().validar({ versao: 1, dataProgramada: '2026-12-22' });
    const vinculo = { usuarioId: 'bia', organizacaoId: 'empresa', papel: 'admin_empresa' } as const;
    const ator = Ator.doVinculo(vinculo, ModulosAtivos.semAssinatura());
    const pedido = { ator, id: 'p1', entrada, origem: ORIGEM };
    await expect(agendamento(logs).agendar(pedido)).rejects.toMatchObject(CONFLITO);
    expect(avisosDe(logs)).toEqual(UM_AVISO);
  });
});
