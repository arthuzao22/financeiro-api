// S7.2a · migration 09 extratos: a importação, de aberta a desfeita. Estados, prazo, uma aberta por conta,
// resultado da leitura, falha sem conteúdo do arquivo e conta divergente (D98).
import { afterAll, describe, expect, it } from 'vitest';
import {
  STATUS_DA_IMPORTACAO,
  type StatusDaImportacao,
} from '../../../domain/extratos/importacao.maquina.js';
import { dono, encerrarPools, inserirConta } from './cenario-de-cadastros.js';
import {
  abrir,
  abrirVencida,
  type Colunas,
  confirmada,
  criarEmpresaDeExtratos,
  desfeita,
  type EmpresaDeExtratos,
  importar,
  inserirPrevia,
  mudar,
  mudarConta,
  naSessao,
  prepararImportacao,
  PRONTA,
  statusDe,
} from './cenario-de-extratos.js';
import { recusaCom } from './cenario-do-livro.js';

afterAll(async () => {
  await encerrarPools();
});

const check = (constraint: string): object => ({ code: '23514', constraint });
const FALHOU: Colunas = { status: 'falhou', falha_codigo: 'arquivo_incompleto' };

/** Abre uma importação nova e aplica as mudanças, uma por UPDATE, na mesma transação. */
async function abrirEMudar(empresa: EmpresaDeExtratos, ...mudancas: readonly Colunas[]): Promise<string> {
  return naSessao(empresa, async (x) => {
    const id = await abrir(empresa, x);
    for (const mudanca of mudancas) await mudar(id, mudanca, x);
    return id;
  });
}

describe('abrir', () => {
  it('nasce processando, em conta ativa que não é caixa', async () => {
    const e = await criarEmpresaDeExtratos();
    const caixa = await inserirConta({ organizacaoId: e.organizacaoId });
    await naSessao(e, async (x) => mudarConta(e.outraContaId, { ativo: false }, x));
    const casos: [Colunas, string][] = [
      [{ status: 'descartada' }, 'nasce processando'],
      [{ conta_id: caixa }, 'conta inativa ou caixa'],
      [{ conta_id: e.outraContaId }, 'conta inativa ou caixa'],
    ];
    for (const [extra, texto] of casos) {
      const abrindo = naSessao(e, async (x) => abrir(e, x, extra));
      await expect(abrindo).rejects.toMatchObject(recusaCom('42501', texto));
    }
  });

  it('o mapeamento existe se e só se o formato é csv', async () => {
    const e = await criarEmpresaDeExtratos();
    for (const extra of [{ formato: 'csv' }, { mapeamento: '{}' }]) {
      const abrindo = naSessao(e, async (x) => abrir(e, x, extra));
      await expect(abrindo).rejects.toMatchObject(check('importacoes_extrato_mapeamento_ck'));
    }
    const csv = { formato: 'csv', mapeamento: '{"separador":";"}' };
    await expect(naSessao(e, async (x) => abrir(e, x, csv))).resolves.not.toBe('');
  });

  it('uma aberta por conta, processando ou pronta; em outra conta, pode', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await naSessao(e, async (x) => abrir(e, x));
    const repetida = { code: '23505', constraint: 'importacoes_extrato_aberta_uk' };
    await expect(naSessao(e, async (x) => abrir(e, x))).rejects.toMatchObject(repetida);
    await naSessao(e, async (x) => mudar(id, PRONTA, x));
    await expect(naSessao(e, async (x) => abrir(e, x))).rejects.toMatchObject(repetida);
    await naSessao(e, async (x) => abrir(e, x, { conta_id: e.outraContaId }));
    await naSessao(e, async (x) => mudar(id, { status: 'descartada' }, x));
    await expect(naSessao(e, async (x) => abrir(e, x))).resolves.not.toBe('');
  });
});

/** Até chegar a cada estado, a partir de processando (expirada: só a vencida). */
const CAMINHO: Readonly<Record<StatusDaImportacao, readonly StatusDaImportacao[]>> = {
  processando: [],
  pronta: ['pronta'],
  falhou: ['falhou'],
  confirmada: ['pronta', 'confirmada'],
  descartada: ['descartada'],
  expirada: ['expirada'],
  desfeita: ['pronta', 'confirmada', 'desfeita'],
};
const VALIDAS = [
  'processando > pronta',
  'processando > falhou',
  'processando > descartada',
  'pronta > confirmada',
  'pronta > descartada',
  'confirmada > desfeita',
];
const SEM_VENCER = ['processando > expirada', 'pronta > expirada'];

function camposDe(empresa: EmpresaDeExtratos, status: StatusDaImportacao): Colunas {
  const campos: Partial<Record<StatusDaImportacao, Colunas>> = {
    pronta: PRONTA,
    falhou: FALHOU,
    confirmada: confirmada(empresa),
    desfeita: desfeita(empresa),
  };
  return campos[status] ?? { status };
}

async function chegarA(empresa: EmpresaDeExtratos, status: StatusDaImportacao): Promise<string> {
  const id = status === 'expirada' ? await abrirVencida(empresa) : await abrirEMudar(empresa);
  for (const passo of CAMINHO[status]) {
    await naSessao(empresa, async (x) => mudar(id, camposDe(empresa, passo), x));
  }
  return id;
}

describe('estados: todo UPDATE é uma transição', () => {
  it.each(STATUS_DA_IMPORTACAO)('a partir de %s, só as transições previstas passam', async (de) => {
    for (const para of STATUS_DA_IMPORTACAO) {
      const caso = `${de} > ${para}`;
      const e = await criarEmpresaDeExtratos();
      const id = await chegarA(e, de);
      const mudando = naSessao(e, async (x) => mudar(id, camposDe(e, para), x));
      if (VALIDAS.includes(caso)) {
        await expect(mudando, caso).resolves.toBe(1);
        continue;
      }
      const texto = SEM_VENCER.includes(caso) ? 'ainda não venceu' : 'transição de';
      await expect(mudando, caso).rejects.toMatchObject(recusaCom('42501', texto));
      expect(await statusDe(id), caso).toBe(de);
    }
  });

  it('vencida: expira de processando ou de pronta, e não se confirma', async () => {
    const e = await criarEmpresaDeExtratos();
    const lendo = await abrirVencida(e);
    await expect(naSessao(e, async (x) => mudar(lendo, { status: 'expirada' }, x))).resolves.toBe(1);
    const lida = await abrirVencida(e);
    await naSessao(e, async (x) => mudar(lida, PRONTA, x));
    const confirmando = naSessao(e, async (x) => mudar(lida, confirmada(e), x));
    await expect(confirmando).rejects.toMatchObject(recusaCom('42501', 'vencida não se confirma'));
    await expect(naSessao(e, async (x) => mudar(lida, { status: 'expirada' }, x))).resolves.toBe(1);
  });

  it('a origem não muda nem pelo dono, junto com uma transição válida', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await abrirEMudar(e);
    const mudando = mudar(id, { status: 'descartada', conta_id: e.outraContaId }, dono);
    await expect(mudando).rejects.toMatchObject(recusaCom('42501', 'a origem da importação não muda'));
  });

  it('quem confirma e quem desfaz é o usuário da sessão', async () => {
    const e = await criarEmpresaDeExtratos();
    const outro = await criarEmpresaDeExtratos();
    const id = await prepararImportacao(e);
    const confirmar = naSessao(e, async (x) => mudar(id, confirmada(outro), x));
    await expect(confirmar).rejects.toMatchObject(recusaCom('42501', 'quem confirma é o usuário'));
    await naSessao(e, async (x) => mudar(id, confirmada(e), x));
    const desfazer = naSessao(e, async (x) => mudar(id, desfeita(outro), x));
    await expect(desfazer).rejects.toMatchObject(recusaCom('42501', 'quem desfaz é o usuário'));
  });

  it('a conta inativada depois da prévia não recebe a confirmação', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await prepararImportacao(e);
    await naSessao(e, async (x) => mudarConta(e.contaId, { ativo: false }, x));
    const confirmar = naSessao(e, async (x) => mudar(id, confirmada(e), x));
    await expect(confirmar).rejects.toMatchObject(recusaCom('42501', 'conta inativa ou caixa'));
  });
});

describe('resultado da leitura', () => {
  it('pronta exige a situação da conta; saldo informado vem com a data', async () => {
    const e = await criarEmpresaDeExtratos();
    const semConta = abrirEMudar(e, { status: 'pronta' });
    await expect(semConta).rejects.toMatchObject(check('importacoes_extrato_leitura_ck'));
    const semData = abrirEMudar(e, { ...PRONTA, saldo_informado: '10.00' });
    await expect(semData).rejects.toMatchObject(check('importacoes_extrato_saldo_ck'));
  });

  it('depois de pronta, o resultado não muda junto com outra transição', async () => {
    const e = await criarEmpresaDeExtratos();
    for (const extra of [{ novas: 9 }, { conta_situacao: 'nao_informada' }, { avisos: ['outro'] }]) {
      const mudando = abrirEMudar(e, PRONTA, { ...confirmada(e), ...extra });
      await expect(mudando).rejects.toMatchObject(recusaCom('42501', 'o resultado da leitura não muda'));
    }
  });
});

describe('falha e avisos não guardam o conteúdo do arquivo', () => {
  const erro = { linha: 10_000, posicao: 3, codigo: 'valor_invalido', campo: 'valor' };

  it('falhou exige um código em formato de código', async () => {
    const e = await criarEmpresaDeExtratos();
    for (const falha_codigo of [null, 'PIX FULANO 12']) {
      const falhando = abrirEMudar(e, { ...FALHOU, falha_codigo });
      await expect(falhando).rejects.toMatchObject(check('importacoes_extrato_falha_ck'));
    }
  });

  it('D100: até 20 erros, com linha, posição, código e campo', async () => {
    const e = await criarEmpresaDeExtratos();
    const falha_erros = JSON.stringify(Array(20).fill(erro));
    const id = await abrirEMudar(e, { ...FALHOU, falha_erros });
    expect(await statusDe(id)).toBe('falhou');
  });

  it.each([
    ['21 erros', Array(21).fill(erro)],
    ['não é lista', erro],
    ['item de texto', ['PIX FULANO']],
    ['item lista', [[erro]]],
    ['chave a mais', [{ ...erro, conteudo: 'PIX' }]],
    ['código com conteúdo', [{ codigo: 'PIX FULANO 12' }]],
    ['código com quebra de linha', [{ codigo: 'pix\n' }]],
    ['código em lista', [{ codigo: ['pix'] }]],
    ['campo em objeto', [{ campo: { x: 'pix' } }]],
    ['linha em texto', [{ linha: '1' }]],
    ['linha com número de documento', [{ linha: 12_345_678_901 }]],
    ['linha quebrada', [{ linha: 1.5 }]],
    ['só o segundo é ruim', [erro, { codigo: 'PIX' }]],
  ])('falha_erros recusado: %s', async (_caso, erros) => {
    const e = await criarEmpresaDeExtratos();
    const falhando = abrirEMudar(e, { ...FALHOU, falha_erros: JSON.stringify(erros) });
    await expect(falhando).rejects.toMatchObject(check('importacoes_extrato_falha_erros_ck'));
  });

  it('avisos são códigos, na importação e na linha', async () => {
    const e = await criarEmpresaDeExtratos();
    for (const avisos of [['PIX FULANO'], ['pix\n'], [''], [null], ['codigo_bom', null]]) {
      const naImportacao = abrirEMudar(e, { ...PRONTA, avisos });
      await expect(naImportacao).rejects.toMatchObject(check('importacoes_extrato_avisos_ck'));
      const naLinha = naSessao(e, async (x) => {
        await inserirPrevia({ ...e, id: await abrir(e, x) }, [{ avisos }], x);
      });
      await expect(naLinha).rejects.toMatchObject(check('importacao_linhas_avisos_ck'));
    }
    await expect(abrirEMudar(e, { ...PRONTA, avisos: ['lancamentos_pendentes'] })).resolves.not.toBe('');
  });
});

describe('D98: conta divergente', () => {
  const DIVERGE = { ...PRONTA, conta_situacao: 'diverge' };
  const aceite = { conta_divergente_aceita: true };

  it('sem o aceite não se confirma; com ele, sim', async () => {
    const e = await criarEmpresaDeExtratos();
    const recusa = check('importacoes_extrato_conta_divergente_ck');
    await expect(abrirEMudar(e, DIVERGE, confirmada(e))).rejects.toMatchObject(recusa);
    const id = await abrirEMudar(e, DIVERGE, { ...confirmada(e), ...aceite });
    expect(await statusDe(id)).toBe('confirmada');
  });

  it('aceite sem divergência, ou antes de confirmar, é recusado', async () => {
    const e = await criarEmpresaDeExtratos();
    const recusa = check('importacoes_extrato_conta_divergente_ck');
    await expect(abrirEMudar(e, PRONTA, { ...confirmada(e), ...aceite })).rejects.toMatchObject(recusa);
    await expect(abrirEMudar(e, { ...DIVERGE, ...aceite })).rejects.toMatchObject(recusa);
  });
});

describe('RN-17: justificativa das possíveis duplicadas', () => {
  it('de 10 a 500 caracteres, sem contar espaço nas pontas, e só ao confirmar', async () => {
    const e = await criarEmpresaDeExtratos();
    const recusa = check('importacoes_extrato_justificativa_duplicadas_ck');
    const com = (justificativa_duplicadas: string): Colunas => ({
      ...confirmada(e),
      justificativa_duplicadas,
    });
    for (const texto of [' \n123456789  ', 'x'.repeat(501)]) {
      await expect(abrirEMudar(e, PRONTA, com(texto))).rejects.toMatchObject(recusa);
    }
    const cedo = abrirEMudar(e, { ...PRONTA, justificativa_duplicadas: '1234567890' });
    await expect(cedo).rejects.toMatchObject(recusa);
    for (const texto of ['1234567890', 'x'.repeat(500)]) {
      await expect(abrirEMudar(e, PRONTA, com(texto))).resolves.not.toBe('');
    }
  });

  it('não muda ao desfazer', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await importar(e);
    const trocando = naSessao(e, async (x) =>
      mudar(id, { ...desfeita(e), justificativa_duplicadas: '1234567890' }, x),
    );
    await expect(trocando).rejects.toMatchObject(recusaCom('42501', 'a confirmação não muda'));
  });
});
