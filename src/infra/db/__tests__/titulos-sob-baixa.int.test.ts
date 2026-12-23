// S6.2b · migration 08b titulos_sob_baixa (docs/04 P11 e P13; RN-05, RN-13; D57, D71): o título diante da
// baixa. Na hora: valor_baixado conforme o status do título, título com baixa fora da aprovação, pessoa e
// linha digitável protegidas. No COMMIT: parcelas e rateio somam o total, e liquidado ⇔ tudo liquidado. Cada
// recusa vale para a aplicação e para o dono do schema.
import { afterAll, describe, expect, it } from 'vitest';
import { baixarTodas, lancarAte, parcelaAcompanhaOLivro } from './cenario-de-baixas.js';
import {
  comoApp,
  comoDonoEmTransacao,
  dono,
  encerrarPools,
  type Executor,
  inserirAnalitica,
  inserirPessoa,
} from './cenario-de-cadastros.js';
import {
  abrirProximaSolicitacao,
  baixarParcela,
  completoDa,
  criarEmpresaDeTitulos,
  type EmpresaDeTitulos,
  inserirParcela,
  inserirRateio,
  levarTituloA,
  linhaDeTeste,
  type NovoTitulo,
} from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const recusado = (message: string): object => ({ code: '42501', message });
const naoFecha = (message: string): object => ({ code: '23514', message });
const RECUSA = {
  aumenta: recusado('parcelas: valor_baixado só aumenta com o título aberto'),
  aprovacao: recusado('titulos: título com baixa não vai a aguardando_aprovacao nem a rejeitado'),
  quem: recusado('titulos: pessoa_id e linha_digitavel só mudam em título que aceita edição'),
  total: recusado('titulos: valor_total só muda em título que aceita edição'),
  parcelas: naoFecha('titulos: as parcelas não canceladas não somam o valor_total'),
  rateio: naoFecha('titulos: o rateio não soma o valor_total'),
  liquidado: recusado(
    'titulos: título liquidado se, e só se, todas as parcelas não canceladas estão liquidadas',
  ),
} as const;

interface Cena extends EmpresaDeTitulos {
  readonly tituloId: string;
  /** R$ 40,00 e R$ 60,00. */
  readonly parcelas: readonly [string, string];
  readonly rateioId: string;
}

async function cena(dados: Partial<NovoTitulo> = {}): Promise<Cena> {
  const empresa = await criarEmpresaDeTitulos();
  const { id, parcelas, rateios } = await completoDa(empresa, {
    parcelas: [{ valor: '40.00' }, { valor: '60.00', vencimento: '2027-01-10' }],
    ...dados,
  });
  const [a = '', b = ''] = parcelas;
  return { ...empresa, tituloId: id, parcelas: [a, b], rateioId: rateios[0] ?? '' };
}

type Escrita = (x: Executor) => Promise<unknown>;

/** A transação como a aplicação, na sessão de quem criou o título. */
const noApp = async (c: Cena, escrever: Escrita): Promise<unknown> =>
  comoApp({ organizacaoId: c.organizacaoId, usuarioId: c.usuarioId }, escrever);

const noDono = async (escrever: Escrita): Promise<void> => {
  await comoDonoEmTransacao(async (x) => {
    await escrever(x);
  });
};

async function recusaNosDois(c: Cena, escrever: Escrita, recusa: object): Promise<void> {
  await expect(noApp(c, escrever)).rejects.toMatchObject(recusa);
  await expect(noDono(escrever)).rejects.toMatchObject(recusa);
}

const titulo =
  (c: Cena, sets: string, ...valores: unknown[]): Escrita =>
  async (x) =>
    x.query(`update titulos set ${sets} where id = $1`, [c.tituloId, ...valores]);
const parcela =
  (id: string, sets: string): Escrita =>
  async (x) =>
    x.query(`update parcelas set ${sets} where id = $1`, [id]);
const rateio =
  (c: Cena, sets: string): Escrita =>
  async (x) =>
    x.query(`update titulo_rateios set ${sets} where id = $1`, [c.rateioId]);
const emOrdem =
  (...passos: Escrita[]): Escrita =>
  async (x) => {
    for (const passo of passos) await passo(x);
  };
/** Livro e parcela, sem mexer no título. */
const baixarSo =
  (id: string, principal: string): Escrita =>
  async (x) => {
    await lancarAte(id, principal, x);
    await parcelaAcompanhaOLivro(id, x);
  };

async function situacaoDe(c: Cena): Promise<unknown> {
  const { rows } = await dono.query<{ titulo: string; parcelas: string[] }>(
    `select t.status as titulo,
            array_agg(p.status || ' ' || p.valor_baixado || '/' || p.valor order by p.numero, p.id) as parcelas
       from titulos t join parcelas p on p.titulo_id = t.id where t.id = $1 group by t.status`,
    [c.tituloId],
  );
  return rows[0];
}

describe('valor_baixado conforme o status do título', () => {
  it.each(['aguardando_aprovacao', 'rejeitado', 'cancelado'] as const)(
    'título %s não recebe baixa',
    async (status) => {
      const c = await cena();
      if (status === 'cancelado') await noDono(cancelar(c));
      else await levarTituloA(c.tituloId, status);
      const antes = await situacaoDe(c);
      await recusaNosDois(c, baixarSo(c.parcelas[0], '10.00'), RECUSA.aumenta);
      expect(await situacaoDe(c)).toEqual(antes);
    },
  );

  it('título liquidado: não aumenta; diminui ainda liquidado, e o título reabre no mesmo COMMIT', async () => {
    const c = await cena();
    await levarTituloA(c.tituloId, 'liquidado');
    await recusaNosDois(c, parcela(c.parcelas[0], 'valor_baixado = 41, valor = 41'), RECUSA.aumenta);
    await noApp(c, emOrdem(baixarSo(c.parcelas[0], '0'), titulo(c, `status = 'aberto'`)));
    expect(await situacaoDe(c)).toEqual({
      titulo: 'aberto',
      parcelas: ['aberta 0.00/40.00', 'liquidada 60.00/60.00'],
    });
  });

  it('só diminui com o título aberto ou liquidado (defesa: hoje nenhum outro estado tem baixa)', async () => {
    const c = await cena();
    await baixarParcela(c.parcelas[0], '10.00');
    const estornando = noDono(async (x) => {
      // Título rejeitado com baixa não existe: só com os gatilhos desligados, e a transação se desfaz.
      await x.query('alter table titulos disable trigger user');
      await titulo(c, `status = 'rejeitado'`)(x);
      await x.query('alter table titulos enable trigger user');
      await baixarSo(c.parcelas[0], '0')(x);
    });
    const message = 'parcelas: valor_baixado só diminui com o título aberto ou liquidado';
    await expect(estornando).rejects.toMatchObject(recusado(message));
  });

  it('a regra olha a mudança: parcela já baixada continua agendável', async () => {
    const c = await cena();
    await baixarParcela(c.parcelas[0], '40.00');
    const agendar = `data_programada = '2026-12-09', valor_baixado = valor_baixado`;
    await expect(noApp(c, parcela(c.parcelas[0], agendar))).resolves.toBeDefined();
  });
});

/** Título → parcelas, como o service de cancelamento. */
function cancelar(c: Cena, extra = ''): Escrita {
  return emOrdem(titulo(c, `status = 'cancelado', cancelado_motivo = 'Em duplicidade'${extra}`), async (x) =>
    x.query(`update parcelas set status = 'cancelada' where titulo_id = $1`, [c.tituloId]),
  );
}

describe('título com baixa fora da aprovação (D71)', () => {
  it('não volta a aguardando_aprovacao, nem com a solicitação nova; depois do estorno, volta', async () => {
    const c = await cena();
    await baixarParcela(c.parcelas[0], '0.01');
    const voltar: Escrita = async (x) => {
      await abrirProximaSolicitacao(c.tituloId, x);
      await titulo(c, `status = 'aguardando_aprovacao'`)(x);
    };
    // Só como dono: o apoio que abre a solicitação cria a regra e o aprovador.
    await expect(noDono(voltar)).rejects.toMatchObject(RECUSA.aprovacao);
    await baixarParcela(c.parcelas[0], '0');
    await expect(noDono(voltar)).resolves.toBeUndefined();
  });

  it('nem a rejeitado', async () => {
    const c = await cena();
    await baixarParcela(c.parcelas[0], '0.01');
    await recusaNosDois(c, titulo(c, `status = 'rejeitado'`), RECUSA.aprovacao);
  });
});

describe('pessoa e linha digitável seguem o valor_total', () => {
  async function mudancas(c: Cena): Promise<Escrita[]> {
    const pessoaId = await inserirPessoa({ organizacaoId: c.organizacaoId, ehFornecedor: true });
    return [
      titulo(c, 'pessoa_id = $2', pessoaId),
      titulo(c, 'linha_digitavel = $2', linhaDeTeste()),
      titulo(c, 'linha_digitavel = null'),
    ];
  }

  it.each(['parcial', 'liquidado'])('%s: recusadas; descrição e valor igual passam', async (caso) => {
    const c = await cena({ linhaDigitavel: linhaDeTeste() });
    if (caso === 'parcial') await baixarParcela(c.parcelas[0], '0.01');
    else await levarTituloA(c.tituloId, 'liquidado');
    for (const mudar of await mudancas(c)) await recusaNosDois(c, mudar, RECUSA.quem);
    const igual = `descricao = 'Aluguel', pessoa_id = pessoa_id, linha_digitavel = linha_digitavel`;
    await expect(noApp(c, titulo(c, igual))).resolves.toBeDefined();
  });

  it('no UPDATE que cancela, nem sem baixa', async () => {
    const c = await cena();
    const pessoaId = await inserirPessoa({ organizacaoId: c.organizacaoId, ehFornecedor: true });
    await recusaNosDois(c, cancelar(c, `, pessoa_id = '${pessoaId}'`), RECUSA.quem);
    await recusaNosDois(c, cancelar(c, `, linha_digitavel = '${linhaDeTeste()}'`), RECUSA.quem);
    await expect(noApp(c, cancelar(c))).resolves.toBeUndefined();
  });

  it('sem baixa, e de novo depois do estorno, passam', async () => {
    const c = await cena({ linhaDigitavel: linhaDeTeste() });
    for (const mudar of await mudancas(c)) await noApp(c, mudar);
    await baixarParcela(c.parcelas[0], '10.00');
    await baixarParcela(c.parcelas[0], '0');
    for (const mudar of await mudancas(c)) await noApp(c, mudar);
  });
});

describe('no COMMIT: parcelas e rateio somam o total', () => {
  it.each<[string, (c: Cena) => Escrita, object]>([
    ['parcela 1 centavo menor', (c) => parcela(c.parcelas[0], 'valor = 39.99'), RECUSA.parcelas],
    ['parcela cancelada sem repor', (c) => parcela(c.parcelas[0], `status = 'cancelada'`), RECUSA.parcelas],
    [
      'parcela a mais',
      ({ organizacaoId, tituloId }) =>
        async (x) =>
          inserirParcela({ organizacaoId, tituloId, numero: 3, valor: '0.01' }, x),
      RECUSA.parcelas,
    ],
    ['só o total', (c) => titulo(c, 'valor_total = 100.01'), RECUSA.parcelas],
    [
      'total e parcelas, sem o rateio',
      (c) => emOrdem(titulo(c, 'valor_total = 90'), parcela(c.parcelas[0], 'valor = 30')),
      RECUSA.rateio,
    ],
    ['rateio 1 centavo maior', (c) => rateio(c, 'valor = 100.01'), RECUSA.rateio],
    [
      'rateio apagado',
      (c) => async (x) => x.query(`delete from titulo_rateios where id = $1`, [c.rateioId]),
      RECUSA.rateio,
    ],
  ])('%s → recusado, sem efeito', async (_caso, escrever, recusa) => {
    const c = await cena();
    const antes = await situacaoDe(c);
    await recusaNosDois(c, escrever(c), recusa);
    expect(await situacaoDe(c)).toEqual(antes);
  });

  it('linha de rateio a mais → recusada', async () => {
    const c = await cena();
    const { organizacaoId, tituloId } = c;
    const categoriaId = await inserirAnalitica({ organizacaoId });
    const linha = { organizacaoId, tituloId, categoriaId, valor: '0.01' };
    await recusaNosDois(c, async (x) => inserirRateio(linha, x), RECUSA.rateio);
  });

  it('título novo sem parcelas ou sem rateio → recusado', async () => {
    const c = await cena();
    await recusaNosDois(c, async (x) => completoDa(c, { parcelas: [] }, x), RECUSA.parcelas);
    await recusaNosDois(c, async (x) => completoDa(c, { rateio: [] }, x), RECUSA.rateio);
  });

  it('tudo na mesma transação, na ordem que for → passa', async () => {
    const c = await cena();
    const passos = [
      parcela(c.parcelas[0], 'valor = 30'),
      rateio(c, 'valor = 90'),
      titulo(c, 'valor_total = 90'),
    ];
    await noApp(c, emOrdem(...passos));
    const devolta = [
      titulo(c, 'valor_total = 100'),
      rateio(c, 'valor = 100'),
      parcela(c.parcelas[0], 'valor = 40'),
    ];
    await noApp(c, emOrdem(...devolta));
    expect(await situacaoDe(c)).toMatchObject({ parcelas: ['aberta 0.00/40.00', 'aberta 0.00/60.00'] });
  });

  it('antecipar a conferência não dispensa a do que vier depois', async () => {
    const c = await cena();
    const antecipar = emOrdem(
      titulo(c, 'valor_total = valor_total'),
      async (x) => x.query('set constraints all immediate'),
      async (x) => x.query('set constraints all deferred'),
      parcela(c.parcelas[0], 'valor = 39.99'),
    );
    await recusaNosDois(c, antecipar, RECUSA.parcelas);
  });

  it('D57 e: o título cancelado não precisa somar (as parcelas saem)', async () => {
    const c = await cena();
    await noApp(c, cancelar(c));
    expect(await situacaoDe(c)).toMatchObject({ titulo: 'cancelado' });
  });
});

describe('no COMMIT: liquidado se, e só se, todas as parcelas estão liquidadas', () => {
  it('uma liquidada e outra aberta: liquidar o título → recusado', async () => {
    const c = await cena();
    await baixarParcela(c.parcelas[0], '40.00');
    await recusaNosDois(c, titulo(c, `status = 'liquidado'`), RECUSA.liquidado);
  });

  it('a última parcela liquidada com o título ainda aberto → recusado', async () => {
    const c = await cena();
    await baixarParcela(c.parcelas[0], '40.00');
    await recusaNosDois(c, baixarSo(c.parcelas[1], '60.00'), RECUSA.liquidado);
    await noApp(c, emOrdem(baixarSo(c.parcelas[1], '60.00'), titulo(c, `status = 'liquidado'`)));
    expect(await situacaoDe(c)).toMatchObject({ titulo: 'liquidado' });
  });

  it('estorno sem reabrir, ou reabrir sem estorno → recusados', async () => {
    const c = await cena();
    await levarTituloA(c.tituloId, 'liquidado');
    await recusaNosDois(c, baixarSo(c.parcelas[0], '39.99'), RECUSA.liquidado);
    await recusaNosDois(c, titulo(c, `status = 'aberto'`), RECUSA.liquidado);
  });

  it('parcela cancelada não conta: basta a que ficou', async () => {
    const c = await cena();
    const juntar = [parcela(c.parcelas[0], `status = 'cancelada'`), parcela(c.parcelas[1], 'valor = 100')];
    await noApp(c, emOrdem(...juntar));
    await baixarParcela(c.parcelas[1], '100.00');
    expect(await situacaoDe(c)).toEqual({
      titulo: 'liquidado',
      parcelas: ['cancelada 0.00/40.00', 'liquidada 100.00/100.00'],
    });
  });
});

describe('ciclo completo', () => {
  it('parcial → liquidada → estorno → aberta → editar o valor → cancelar', async () => {
    const c = await cena();
    const [a, b] = c.parcelas;
    await noApp(c, async (x) => baixarParcela(a, '15.00', x));
    expect(await situacaoDe(c)).toEqual({
      titulo: 'aberto',
      parcelas: ['parcial 15.00/40.00', 'aberta 0.00/60.00'],
    });
    await recusaNosDois(c, titulo(c, 'valor_total = 50'), RECUSA.total);

    await noApp(
      c,
      emOrdem(async (x) => baixarTodas(c.tituloId, x), titulo(c, `status = 'liquidado'`)),
    );
    expect(await situacaoDe(c)).toMatchObject({ titulo: 'liquidado' });

    // Estorno na ordem da S6.7: estorno → reabrir o título → parcela.
    await noApp(c, async (x) => {
      for (const id of c.parcelas) await lancarAte(id, '0', x);
      await titulo(c, `status = 'aberto'`)(x);
      for (const id of c.parcelas) await parcelaAcompanhaOLivro(id, x);
    });
    expect(await situacaoDe(c)).toEqual({
      titulo: 'aberto',
      parcelas: ['aberta 0.00/40.00', 'aberta 0.00/60.00'],
    });

    // Abaixo dos R$ 15,00 e dos R$ 40,00 que já estiveram baixados.
    await noApp(
      c,
      emOrdem(
        titulo(c, 'valor_total = 12'),
        parcela(a, 'valor = 10'),
        parcela(b, 'valor = 2'),
        rateio(c, 'valor = 12'),
      ),
    );
    await noApp(c, cancelar(c));
    expect(await situacaoDe(c)).toEqual({
      titulo: 'cancelado',
      parcelas: ['cancelada 0.00/10.00', 'cancelada 0.00/2.00'],
    });
  });
});
