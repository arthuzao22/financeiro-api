// S7.9b · GET /extratos e os filtros conciliacaoId e origem do livro: o caminho feliz, pela rota.
import { afterAll, beforeEach, expect, it } from 'vitest';
import { z } from 'zod';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { ler, linhasDe, recusaDa } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { LinhaDoExtratoSchema } from '../openapi/extratos.respostas.js';
import { avulsas, conciliarOk, desfazerImportacao, desfazerOk } from './apoio-da-conciliacao.js';
import { criarOk } from './apoio-da-criacao.js';
import { type Cena, noExtrato, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';

const app = novaApp();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const Pagina = z
  .object({
    dados: z.array(LinhaDoExtratoSchema),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();

async function pagina(consulta: object = {}): Promise<z.infer<typeof Pagina>> {
  const resposta = await ler(cena, {
    caminho: '/extratos',
    consulta: { contaId: cena.contaId, ...consulta },
  });
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return Pagina.parse(resposta.body);
}

const ids = async (consulta: object = {}): Promise<string[]> =>
  (await pagina(consulta)).dados.map(({ id }) => id);

const umaLinha = async (dia: number, centavos: bigint): Promise<string> => {
  const [id = ''] = await noExtrato(cena, [{ centavos, dia }]);
  return id;
};

it('por situação, período e página, com o que a conciliação liga', async () => {
  const pendente = await umaLinha(12, -700n);
  const conciliada = await umaLinha(11, -1_500n);
  const anulada = await umaLinha(10, -300n);
  expect((await desfazerImportacao(cena, anulada)).status).toBe(200);
  const movs = await avulsas(cena, -1_000n, -500n);
  const { id: conciliacaoId } = await conciliarOk(cena, { linhas: [conciliada], movs });

  const { dados, meta } = await pagina();
  expect(meta.proximoCursor).toBeNull();
  expect(dados.map(({ id, situacao, acoesPermitidas }) => [id, situacao, acoesPermitidas])).toEqual([
    [pendente, 'pendente', ['conciliar', 'criar_movimentacao']],
    [conciliada, 'conciliada', []],
  ]);
  expect(dados[1]).toMatchObject({
    contaId: cena.contaId,
    data: '2026-12-11',
    valor: '-15.00',
    conciliacao: {
      id: conciliacaoId,
      quantidadeDeLinhas: 1,
      quantidadeDeMovimentacoes: 2,
      acoesPermitidas: ['desfazer'],
    },
  });
  expect(await ids({ situacao: 'pendente' })).toEqual([pendente]);
  expect(await ids({ situacao: 'conciliada' })).toEqual([conciliada]);
  expect(await ids({ situacao: 'anulada' })).toEqual([anulada]);
  expect(await ids({ inicio: '2026-12-12' })).toEqual([pendente]);
  expect(await ids({ fim: '2026-12-11' })).toEqual([conciliada]);
  const primeira = await pagina({ limite: 1 });
  expect(await ids({ limite: 1, cursor: primeira.meta.proximoCursor })).toEqual([conciliada]);

  const doLivro = async (): Promise<string[]> =>
    (await linhasDe(cena, { conciliacaoId })).map(({ id }) => id).sort();
  expect(await doLivro()).toEqual([...movs].sort());
  await desfazerOk(cena, conciliacaoId);
  expect(await doLivro()).toEqual([]);
  expect(await ids({ situacao: 'pendente' })).toEqual([pendente, conciliada]);
});

it('origem separa a movimentação criada pela linha', async () => {
  const [manual] = await avulsas(cena, -900n);
  const { movimentacao } = await criarOk(cena, await umaLinha(12, -700n));
  const por = async (origem: string): Promise<string[]> =>
    (await linhasDe(cena, { origem })).map(({ id }) => id);
  expect(await por('conciliacao')).toEqual([movimentacao.id]);
  expect(await por('manual')).toEqual([manual]);
});

it('404 na conta de outra empresa', async () => {
  const { contaId } = await novaCenaDeConciliacao(app);
  const resposta = await ler(cena, { caminho: '/extratos', consulta: { contaId } });
  expect(recusaDa(resposta)).toBe('404 nao_encontrado');
});
