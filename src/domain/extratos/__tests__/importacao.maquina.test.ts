import { describe, expect, it } from 'vitest';
import type { AtorDaTransicao, Origem } from '../../estados/tipos.js';
import {
  ACOES_DA_IMPORTACAO,
  maquinaDaImportacao as maquina,
  STATUS_DA_IMPORTACAO,
  type AcaoDaImportacao,
  type ContextoDaImportacao,
  type StatusDaImportacao,
} from '../importacao.maquina.js';

const ORIGENS: readonly Origem[] = ['painel', 'sistema', 'integracao'];
const IMPORTADOR: AtorDaTransicao = {
  usuarioId: 'ana',
  pode: (permissao) => permissao === 'extratos.importar',
};
const SEM_PERMISSAO: AtorDaTransicao = { usuarioId: 'bia', pode: () => false };
const LIVRE: ContextoDaImportacao = {
  prazoVencido: false,
  faltaConfirmarConta: false,
  contaInativa: false,
  contaSemExtrato: false,
  temLinhaConciliada: false,
  temLancamentoSolto: false,
  temOutraAberta: false,
};
const VENCIDA: ContextoDaImportacao = { ...LIVRE, prazoVencido: true };

interface Esperada {
  readonly de: readonly StatusDaImportacao[];
  readonly para: StatusDaImportacao;
  readonly origem: Origem;
}
const ESPERADO: Readonly<Record<AcaoDaImportacao, Esperada>> = {
  concluir_leitura: { de: ['processando'], para: 'pronta', origem: 'sistema' },
  falhar: { de: ['processando'], para: 'falhou', origem: 'sistema' },
  confirmar: { de: ['pronta'], para: 'confirmada', origem: 'painel' },
  descartar: { de: ['processando', 'pronta'], para: 'descartada', origem: 'painel' },
  expirar: { de: ['processando', 'pronta'], para: 'expirada', origem: 'sistema' },
  desfazer: { de: ['confirmada'], para: 'desfeita', origem: 'painel' },
};

type Caso = [AcaoDaImportacao, StatusDaImportacao, Origem];
const MATRIZ: readonly Caso[] = ACOES_DA_IMPORTACAO.flatMap((acao) =>
  STATUS_DA_IMPORTACAO.flatMap((estado) => ORIGENS.map((origem): Caso => [acao, estado, origem])),
);
const permitido = ([acao, estado, origem]: Caso): boolean =>
  ESPERADO[acao].de.includes(estado) && ESPERADO[acao].origem === origem;

/** O contexto em que a ação passa: só expira o que venceu. */
const livrePara = (acao: AcaoDaImportacao): ContextoDaImportacao => (acao === 'expirar' ? VENCIDA : LIVRE);
const executar = (
  [acao, estado, origem]: Caso,
  contexto = livrePara(acao),
  ator = IMPORTADOR,
): StatusDaImportacao => maquina.destino({ acao, estado, origem, ator, contexto });
const com = (dados: Partial<ContextoDaImportacao>): ContextoDaImportacao => ({ ...LIVRE, ...dados });

describe('Máquina da importação', () => {
  it.each(MATRIZ.filter(permitido))('permitida: %s a partir de %s pela origem %s', (...caso) => {
    expect(executar(caso)).toBe(ESPERADO[caso[0]].para);
  });

  it('recusa todo o resto da matriz', () => {
    const recusados = MATRIZ.filter((caso) => !permitido(caso));
    expect(recusados).toHaveLength(6 * 7 * 3 - 8);
    for (const caso of recusados) expect(() => executar(caso)).toThrow();
  });

  it.each(MATRIZ.filter((caso) => permitido(caso) && caso[2] === 'painel'))(
    '%s a partir de %s pelo %s exige extratos.importar',
    (...caso) => {
      expect(() => executar(caso, LIVRE, SEM_PERMISSAO)).toThrow(
        expect.objectContaining({ codigo: 'sem_permissao' }),
      );
    },
  );

  it.each([
    { acao: 'confirmar', estado: 'pronta', falta: { prazoVencido: true }, codigo: 'importacao_expirada' },
    {
      acao: 'confirmar',
      estado: 'pronta',
      falta: { faltaConfirmarConta: true },
      codigo: 'conta_divergente_nao_confirmada',
    },
    { acao: 'confirmar', estado: 'pronta', falta: { contaInativa: true }, codigo: 'conta_inativa' },
    {
      acao: 'confirmar',
      estado: 'pronta',
      falta: { contaSemExtrato: true },
      codigo: 'conta_nao_aceita_extrato',
    },
    {
      acao: 'desfazer',
      estado: 'confirmada',
      falta: { temLinhaConciliada: true },
      codigo: 'importacao_com_conciliacao',
    },
    {
      acao: 'desfazer',
      estado: 'confirmada',
      falta: { temLancamentoSolto: true },
      codigo: 'importacao_com_lancamento',
    },
    {
      acao: 'desfazer',
      estado: 'confirmada',
      falta: { temOutraAberta: true },
      codigo: 'importacao_em_andamento',
    },
  ] as const)('D97, D98 e prazo: $acao recusada com $codigo', ({ acao, estado, falta, codigo }) => {
    expect(() => executar([acao, estado, 'painel'], com(falta))).toThrow(expect.objectContaining({ codigo }));
  });

  it('desfazer: conciliação, depois lançamento solto, depois outra aberta; com qualquer uma, some da tela', () => {
    const tudo = { temLinhaConciliada: true, temLancamentoSolto: true, temOutraAberta: true };
    const recusa = (falta: Partial<ContextoDaImportacao>, codigo: string): void => {
      expect(() => executar(['desfazer', 'confirmada', 'painel'], com(falta))).toThrow(
        expect.objectContaining({ codigo }),
      );
    };
    recusa(tudo, 'importacao_com_conciliacao');
    recusa({ ...tudo, temLinhaConciliada: false }, 'importacao_com_lancamento');
    const consulta = { estado: 'confirmada', origem: 'painel', ator: IMPORTADOR } as const;
    expect(maquina.acoesPermitidas({ ...consulta, contexto: LIVRE })).toEqual(['desfazer']);
    expect(maquina.acoesPermitidas({ ...consulta, contexto: com({ temLancamentoSolto: true }) })).toEqual([]);
  });

  it.each(['processando', 'pronta'] as const)('expirar no prazo é recusado: %s', (estado) => {
    expect(() => executar(['expirar', estado, 'sistema'], LIVRE)).toThrow(
      expect.objectContaining({ codigo: 'importacao_no_prazo' }),
    );
  });

  it('a importação vencida ainda pode ser descartada, e a ação de confirmar some', () => {
    const consulta = { estado: 'pronta', origem: 'painel', ator: IMPORTADOR } as const;
    expect(maquina.acoesPermitidas({ ...consulta, contexto: LIVRE })).toEqual(['confirmar', 'descartar']);
    expect(maquina.acoesPermitidas({ ...consulta, contexto: VENCIDA })).toEqual(['descartar']);
  });

  it('conta inativa ou caixa: some o confirmar, fica o descartar; desfazer não olha a conta', () => {
    const contexto = com({ contaInativa: true, contaSemExtrato: true });
    const consulta = { origem: 'painel', ator: IMPORTADOR, contexto } as const;
    expect(maquina.acoesPermitidas({ ...consulta, estado: 'pronta' })).toEqual(['descartar']);
    expect(maquina.acoesPermitidas({ ...consulta, estado: 'confirmada' })).toEqual(['desfazer']);
  });

  it('D97: só desfazer exige justificativa; estados finais', () => {
    expect(ACOES_DA_IMPORTACAO.filter((acao) => maquina.exigeJustificativa(acao))).toEqual(['desfazer']);
    expect(STATUS_DA_IMPORTACAO.filter((estado) => !maquina.ehFinal(estado))).toEqual([
      'processando',
      'pronta',
      'confirmada',
    ]);
  });
});
