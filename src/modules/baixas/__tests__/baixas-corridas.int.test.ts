// S6.4b · corridas da baixa: nenhuma pode virar 500 (impasse) nem pagar duas vezes. As esperas são por trava.
import request, { type Response, type Test } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, erroDe, mudarStatusDaEmpresa } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { type Comando, comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { patchAgendamento } from '../../titulos/__tests__/apoio-de-agendamento.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  movimentacoesNa,
  novoTitulo,
  pagar,
  ROTA,
  type TituloDaCena,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Com juros, para travar também a categoria. */
const PARCIAL = { valorPago: '610.00', juros: '10.00' };

/** Para quem chega à conta, já com o título e a parcela travados. */
const naConta = ({ contaId }: CenaDePagamento): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];
const noTitulo = ({ tituloId }: TituloDaCena): Comando => [
  'select 1 from titulos where id = $1 for update',
  [tituloId],
];

const resultado = (resposta: Response): unknown =>
  resposta.status < 400 ? resposta.status : [resposta.status, erroDe(resposta).codigo];

const agendar = async (cena: CenaDePagamento, { parcelas }: TituloDaCena): Promise<Response> =>
  patchAgendamento(cena.app, cena.sessao, {
    id: parcelas[0] ?? '',
    corpo: { versao: 1, contaPrevistaId: cena.contaId },
  });

const enviar = async (cena: CenaDePagamento, pedido: Test, corpo: object): Promise<Response> =>
  pedido
    .set('Cookie', `sid=${cena.sessao.sid}`)
    .set('X-CSRF-Token', cena.sessao.csrf)
    .set('Idempotency-Key', novaChave('titulos'))
    .send(corpo);

/** Com a conta prevista: a edição trava a mesma conta da baixa. */
const editar = async (cena: CenaDePagamento, { tituloId, versao }: TituloDaCena): Promise<Response> =>
  enviar(cena, request(cena.app).patch(`${ROTA}/${tituloId}`), {
    versao,
    descricao: 'Aluguel corrigido',
    contaPrevistaId: cena.contaId,
  });

const cancelar = async (cena: CenaDePagamento, { tituloId, versao }: TituloDaCena): Promise<Response> =>
  enviar(cena, request(cena.app).post(`${ROTA}/${tituloId}/cancelar`), {
    versao,
    justificativa: 'Lançado em duplicidade',
  });

const ALTERADO = [409, 'estado_alterado'];

describe('o mesmo título', () => {
  it('R5: duas baixas de R$ 600,00 de principal com a mesma versão → 201 e 409, uma no livro', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const baixa = async (): Promise<Response> => pagar(cena, { titulo, corpo: PARCIAL });
    const respostas = await emOrdem(naConta(cena), baixa, baixa);
    expect(respostas.map(resultado)).toEqual([201, ALTERADO]);
    expect(await saldoDe(cena.contaId)).toBe('9390.00');
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
  });

  it.each([
    ['agendamento', agendar],
    ['edição', editar],
    ['cancelamento', cancelar],
  ] as const)('baixa e %s nas duas ordens → a primeira passa', async (_caso, outra) => {
    const cena = await cenaDePagamento();
    const [t1, t2] = [await novoTitulo(cena), await novoTitulo(cena)];
    const baixar = async (titulo: TituloDaCena): Promise<Response> => pagar(cena, { titulo, corpo: PARCIAL });
    const primeiro = await emOrdem(
      naConta(cena),
      async () => baixar(t1),
      async () => outra(cena, t1),
    );
    expect(primeiro.map(resultado)).toEqual([201, ALTERADO]);
    const depois = await emOrdem(
      noTitulo(t2),
      async () => outra(cena, t2),
      async () => baixar(t2),
    );
    expect(depois.map(resultado)).toEqual([200, ALTERADO]);
    expect(await saldoDe(cena.contaId)).toBe('9390.00');
  });

  it('tudo solto → nenhum 500, alguém passa em cada título e o livro tem só as baixas aceitas', async () => {
    const cena = await cenaDePagamento();
    const baixar = async (titulo: TituloDaCena): Promise<Response> => pagar(cena, { titulo, corpo: PARCIAL });
    const semRival = [await novoTitulo(cena), await novoTitulo(cena)];
    const disputados = [await novoTitulo(cena), await novoTitulo(cena), await novoTitulo(cena)];
    const [livres, ...disputas] = await Promise.all([
      Promise.all(semRival.map(baixar)),
      ...disputados.map(async (titulo) =>
        Promise.all([baixar(titulo), agendar(cena, titulo), editar(cena, titulo), cancelar(cena, titulo)]),
      ),
    ]);
    expect(livres.map(resultado)).toEqual([201, 201]);
    const respostas = [...livres, ...disputas.flat()];
    expect(respostas.filter(({ status }) => status >= 500).map(resultado)).toEqual([]);
    for (const daVez of disputas) expect(daVez.some(({ status }) => status < 400)).toBe(true);
    const pagas = respostas.filter(({ status }) => status === 201).length;
    expect(await movimentacoesNa(cena.empresa)).toBe(pagas);
  });
});

describe('quem paga perde o acesso enquanto a baixa espera', () => {
  type Perda = (empresa: string) => Promise<unknown>;
  const noVinculo =
    (mudanca: string): Perda =>
    async (empresa) =>
      dono.query(`update organizacao_usuarios set ${mudanca} where organizacao_id = $1`, [empresa]);
  const PERDAS: readonly [string, Perda][] = [
    ['vínculo suspenso', noVinculo(`status = 'suspenso'`)],
    ['baixas.registrar negada', noVinculo(`permissoes_negadas = '{baixas.registrar}'`)],
    ['titulos.ver negada', noVinculo(`permissoes_negadas = '{titulos.ver}'`)],
    ['empresa suspensa', async (empresa) => mudarStatusDaEmpresa(empresa, 'suspensa')],
  ];

  /** A ação para na trava, a perda é confirmada e só então a trava é solta. */
  const perdendo = async (
    { empresa }: CenaDePagamento,
    corrida: { readonly trava: Comando; readonly perda: Perda },
    acao: () => Promise<Response>,
  ): Promise<Response> =>
    comPausa([corrida.trava], async ({ pid, soltar }) => {
      const resposta = acao();
      await quemEspera(pid);
      await corrida.perda(empresa);
      await soltar();
      return resposta;
    });

  it.each(PERDAS)('%s → 403, pelo título e pela conta, e nada no livro', async (_caso, perda) => {
    for (const ondeEspera of [noTitulo, naConta]) {
      const cena = await cenaDePagamento({ papel: 'financeiro' });
      const titulo = await novoTitulo(cena);
      const trava = ondeEspera({ ...cena, ...titulo });
      const resposta = await perdendo(cena, { trava, perda }, async () =>
        pagar(cena, { titulo, corpo: PARCIAL }),
      );
      expect(resultado(resposta)).toEqual([403, 'sem_permissao']);
      expect(await movimentacoesNa(cena.empresa)).toBe(0);
      expect(await saldoDe(cena.contaId)).toBe('10000.00');
    }
  });

  it.each(PERDAS)('%s → a repetição pela chave do livro também dá 403', async (_caso, perda) => {
    const cena = await cenaDePagamento({ papel: 'financeiro' });
    const titulo = await novoTitulo(cena);
    const chave = novaChave('baixas');
    const baixar = async (): Promise<Response> => pagar(cena, { titulo, corpo: PARCIAL }, { chave });
    expect(resultado(await baixar())).toBe(201);
    await vencerReserva(chave);
    const resposta = await perdendo(cena, { trava: noTitulo(titulo), perda }, baixar);
    expect(resultado(resposta)).toEqual([403, 'sem_permissao']);
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
  });
});

describe('títulos diferentes', () => {
  it('na mesma conta → as duas passam e o saldo soma as duas', async () => {
    const cena = await cenaDePagamento();
    const [t1, t2] = [await novoTitulo(cena), await novoTitulo(cena)];
    const baixar = async (titulo: TituloDaCena): Promise<Response> => pagar(cena, { titulo, corpo: PARCIAL });
    const respostas = await emOrdem(
      naConta(cena),
      async () => baixar(t1),
      async () => baixar(t2),
    );
    expect(respostas.map(resultado)).toEqual([201, 201]);
    expect(await saldoDe(cena.contaId)).toBe('8780.00');
  });
});
