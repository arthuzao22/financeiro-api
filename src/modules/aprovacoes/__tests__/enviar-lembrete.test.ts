import { describe, expect, it } from 'vitest';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import {
  VinculosDaEmpresaRepository,
  type VinculoDaEmpresa,
} from '../../equipe/repositories/vinculos-da-empresa.repository.js';
import { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import { CartaDeLembrete } from '../emails/carta-de-lembrete.js';
import { EnviarLembrete } from '../jobs/enviar-lembrete.tarefa.js';
import { jobDoLembrete } from '../jobs/pedido-de-lembrete.js';
import { EMPRESA, idDe, SUSPENSO, vinculosDe } from './bancada-dos-avisos.js';

const ANA = idDe('ana');
const PEDIDO = { organizacaoId: EMPRESA, usuarioId: ANA, data: '2026-12-23' };

interface Cena {
  readonly quantas?: number;
  readonly excessos?: number;
  readonly ana?: Partial<VinculoDaEmpresa> | null;
  /** Empresa fora de `ativa` ou pessoa sem vínculo. */
  readonly semDestinatario?: boolean;
  readonly agora?: string;
  readonly falha?: Error;
}

interface Bancada {
  readonly tarefa: EnviarLembrete;
  readonly enviados: Email[];
  /** Se havia transação aberta em cada envio. */
  readonly dentro: boolean[];
}

/** As permissões e a carta reais; só os repositórios e o enviador são falsos. */
function montar(cena: Cena = {}): Bancada {
  const { quantas = 2, excessos = 0, ana = {}, agora = '2026-12-23T11:00:00Z' } = cena;
  const [enviados, dentro]: [Email[], boolean[]] = [[], []];
  let aberta = false;
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comSistema = async (operacao) => {
    aberta = true;
    const resultado = await operacao(txInerte());
    aberta = false;
    return resultado;
  };
  const vinculos = new VinculosDaEmpresaRepository();
  vinculos.listar = async () => Promise.resolve(vinculosDe({ vinculos: { ana } }));
  const destinatario = cena.semDestinatario === true ? null : { email: 'ana@teste.local', empresa: 'Sol' };
  const maisAntiga = quantas === 0 ? null : new Date('2026-12-20T15:00:00Z');
  const porAssunto = { titulo: quantas - excessos, excesso: excessos };
  const resumo = { quantas, porAssunto, maisAntiga };
  const tarefa = new EnviarLembrete({
    banco,
    central: { resumir: async () => Promise.resolve(resumo) },
    vinculos: new VinculosDaEmpresaService(vinculos),
    lembretes: { destinatario: async () => Promise.resolve(destinatario) },
    carta: new CartaDeLembrete('https://app.exemplo.test'),
    enviador: {
      enviar: async (email) => {
        dentro.push(aberta);
        if (cena.falha !== undefined) throw cena.falha;
        enviados.push(email);
        await Promise.resolve();
      },
    },
    retentativa: { tentativas: 3, intervaloSegundos: 300 },
    agora: () => new Date(agora),
  });
  return { tarefa, enviados, dentro };
}

describe('S5.6e · tarefa aprovacoes.enviar-lembrete', () => {
  it('envia fora da transação, com a contagem relida', async () => {
    const { tarefa, enviados, dentro } = montar();
    await tarefa.executar(PEDIDO);
    expect(enviados).toMatchObject([
      { para: 'ana@teste.local', assunto: '"Sol": 2 títulos aguardam a sua aprovação' },
    ]);
    expect(dentro).toEqual([false]);
  });

  it('S6.4d3: separa os títulos dos pedidos de excesso', async () => {
    const { tarefa, enviados } = montar({ quantas: 3, excessos: 1 });
    await tarefa.executar(PEDIDO);
    expect(enviados[0]?.assunto).toBe(
      '"Sol": 2 títulos e 1 pedido de excesso de multa e juros aguardam a sua aprovação',
    );
  });

  const semEnvio: readonly (readonly [string, Cena])[] = [
    ['nada a decidir', { quantas: 0 }],
    ['suspensa', { ana: SUSPENSO }],
    ['conta ou vínculo inativo', { ana: { ativo: false } }],
    ['sem titulos.aprovar', { ana: { permissoesNegadas: ['titulos.aprovar'] } }],
    ['fora da empresa', { ana: null }],
    ['empresa fora de ativa', { semDestinatario: true }],
    ['pedido de ontem, depois da meia-noite de Brasília', { agora: '2026-12-24T03:00:00Z' }],
    ['pedido de amanhã', { agora: '2026-12-23T02:59:59Z' }],
  ];
  it.each(semEnvio)('conclui sem enviar: %s', async (...caso) => {
    const { tarefa, enviados } = montar(caso[1]);
    await tarefa.executar(PEDIDO);
    expect(enviados).toEqual([]);
  });

  it('um segundo antes da meia-noite de Brasília o pedido ainda é de hoje', async () => {
    const { tarefa, enviados } = montar({ agora: '2026-12-24T02:59:59Z' });
    await tarefa.executar(PEDIDO);
    expect(enviados).toHaveLength(1);
  });

  it('a falha do envio é relançada: a fila refaz', async () => {
    const falha = new Error('o e-mail não foi aceito (EENVELOPE)');
    await expect(montar({ falha }).tarefa.executar(PEDIDO)).rejects.toBe(falha);
  });

  it.each([[{}], [{ ...PEDIDO, usuarioId: 'x' }], [{ ...PEDIDO, data: '23/12/2026' }]])(
    'dados inválidos falham: %j',
    async (dados) => {
      await expect(montar().tarefa.executar(dados)).rejects.toThrow();
    },
  );

  it('o pedido leva só ids e o dia, com a chave dia:empresa:pessoa', () => {
    expect(jobDoLembrete(PEDIDO)).toEqual({
      fila: 'aprovacoes.enviar-lembrete',
      dados: PEDIDO,
      chaveUnica: `2026-12-23:${EMPRESA}:${ANA}`,
    });
  });
});
