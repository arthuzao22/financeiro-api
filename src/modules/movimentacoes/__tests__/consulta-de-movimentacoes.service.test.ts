// S7.9a · o livro por dentro: a conciliação da página lida numa consulta só e o que ela tira das ações.
import { expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { OpcoesDeTransacao } from '../../../infra/db/banco.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import { MovimentacaoMapper, type MovimentacaoDto } from '../mappers/movimentacao.mapper.js';
import { MovimentacaoSchema } from '../openapi/movimentacoes.respostas.js';
import type {
  ConsultaDoLivro,
  MovimentacaoNaLista,
} from '../repositories/listagem-de-movimentacoes.repository.js';
import { ConsultaDeMovimentacoesService } from '../services/consulta-de-movimentacoes.service.js';
import type { EntradaListarMovimentacoes } from '../validators/listar-movimentacoes.validator.js';

const uuid = (fim: number): string => `019b0000-0000-7000-8000-${String(fim).padStart(12, '0')}`;

const ATOR = Ator.doVinculo(
  { usuarioId: uuid(1), organizacaoId: uuid(2), papel: 'admin_empresa' },
  ModulosAtivos.daAssinatura(['bancario']),
);
const CONTA = { id: uuid(3), nome: 'Banco C' };
const OUTRA_CONTA = { id: uuid(4), nome: 'Banco D' };
const [SAIDA, ENTRADA, PAR, TARIFA, ULTIMA] = [uuid(11), uuid(12), uuid(13), uuid(14), uuid(15)];
const CONCILIACAO = uuid(21);

const BASE: MovimentacaoNaLista = {
  id: TARIFA,
  conta: CONTA,
  dataEfetiva: DataDeNegocio.deTexto('2026-12-10'),
  lancadaEm: new Date('2026-12-10T12:00:00.000Z'),
  tipo: 'tarifa',
  sentido: 'saida',
  valor: Dinheiro.deTexto('9.90'),
  descricao: 'Tarifa',
  origem: 'manual',
  estornoId: null,
  estornoDeId: null,
  parId: null,
  outraConta: null,
  outraPernaId: null,
  pessoa: null,
  titulos: [],
  categoria: null,
};
const PERNA = { ...BASE, tipo: 'transferencia', parId: PAR } as const;
const DA_SAIDA: MovimentacaoNaLista = {
  ...PERNA,
  id: SAIDA,
  outraConta: OUTRA_CONTA,
  outraPernaId: ENTRADA,
};
const DA_ENTRADA: MovimentacaoNaLista = {
  ...PERNA,
  id: ENTRADA,
  sentido: 'entrada',
  conta: OUTRA_CONTA,
  outraConta: CONTA,
  outraPernaId: SAIDA,
};

interface Lida {
  readonly pagina: Pagina<MovimentacaoDto>;
  /** Os ids de cada consulta das conciliadas. */
  readonly perguntados: readonly (readonly string[])[];
  readonly opcoes: OpcoesDeTransacao | undefined;
  readonly consultas: readonly ConsultaDoLivro[];
}

async function listar(
  linhas: readonly MovimentacaoNaLista[],
  conciliadas: readonly string[],
  { limite = 50, ...filtros }: Partial<EntradaListarMovimentacoes> = {},
): Promise<Lida> {
  const consultas: ConsultaDoLivro[] = [];
  const perguntados: (readonly string[])[] = [];
  let opcoes: OpcoesDeTransacao | undefined;
  const servico = new ConsultaDeMovimentacoesService({
    banco: {
      comTenant: async (_ator, operacao, recebidas) => {
        opcoes = recebidas;
        return operacao(txInerte());
      },
    },
    listagem: {
      listar: async (_tx, consulta) => {
        consultas.push(consulta);
        return Promise.resolve([...linhas]);
      },
    },
    conciliadas: {
      daConciliacao: async (_tx, { conciliacaoId }) =>
        Promise.resolve(conciliacaoId === CONCILIACAO ? [...conciliadas] : []),
      entre: async (_tx, { ids }) => {
        perguntados.push(ids);
        const achadas = conciliadas.filter((id) => ids.includes(id));
        return Promise.resolve(
          achadas.map((movimentacaoId) => ({
            movimentacaoId,
            contaId: CONTA.id,
            conciliacaoId: CONCILIACAO,
          })),
        );
      },
    },
    mapper: new MovimentacaoMapper(),
  });
  const pagina = await servico.listar(ATOR, { limite, ...filtros });
  return { pagina, perguntados, opcoes, consultas };
}

const resumo = ({ itens }: Pagina<MovimentacaoDto>): unknown[] =>
  itens.map(({ id, conciliacaoId, acoesPermitidas }) => [id, conciliacaoId, acoesPermitidas]);

it('sem conciliação: conciliacaoId null e estornar; a resposta bate com o contrato', async () => {
  const { pagina } = await listar([BASE, DA_SAIDA], []);
  expect(resumo(pagina)).toEqual([
    [TARIFA, null, ['estornar']],
    [SAIDA, null, ['estornar']],
  ]);
  for (const item of pagina.itens) expect(MovimentacaoSchema.parse(item)).toEqual(item);
});

it('a conciliada traz o id da conciliação e perde o estornar; as outras não mudam', async () => {
  const { pagina } = await listar([BASE, { ...BASE, id: ULTIMA }], [TARIFA]);
  expect(resumo(pagina)).toEqual([
    [TARIFA, CONCILIACAO, []],
    [ULTIMA, null, ['estornar']],
  ]);
});

it('D84 b: uma perna conciliada tira o estornar das duas; a livre fica sem conciliacaoId', async () => {
  const { pagina } = await listar([DA_SAIDA, DA_ENTRADA], [ENTRADA]);
  expect(resumo(pagina)).toEqual([
    [SAIDA, null, []],
    [ENTRADA, CONCILIACAO, []],
  ]);
});

it('a outra perna fora da página também conta', async () => {
  const { pagina } = await listar([DA_SAIDA], [ENTRADA]);
  expect(resumo(pagina)).toEqual([[SAIDA, null, []]]);
});

it('uma consulta só, sem repetir id nem perguntar a linha além da página, no mesmo retrato', async () => {
  const lida = await listar([DA_SAIDA, DA_ENTRADA, BASE, { ...BASE, id: ULTIMA }], [], { limite: 3 });
  expect(lida.perguntados).toEqual([[SAIDA, ENTRADA, TARIFA]]);
  expect(lida.opcoes).toEqual({ retratoUnico: true });
  expect(lida.pagina.itens).toHaveLength(3);
  expect(lida.pagina.proximoCursor).not.toBeNull();
});

it('D83 k: a estornada e o estorno também se conciliam: mostram o id e nenhuma ação', async () => {
  const estornada = { ...BASE, estornoId: ULTIMA };
  const estorno: MovimentacaoNaLista = { ...BASE, id: ULTIMA, tipo: 'estorno', estornoDeId: TARIFA };
  const { pagina } = await listar([estornada, estorno], [TARIFA, ULTIMA]);
  expect(resumo(pagina)).toEqual([
    [TARIFA, CONCILIACAO, []],
    [ULTIMA, CONCILIACAO, []],
  ]);
  expect(pagina.itens.map(({ estornada: desfeita }) => desfeita)).toEqual([true, false]);
});

it('o cursor aponta para a última linha da página; a página exata não tem próxima', async () => {
  const linhas = [BASE, { ...BASE, id: ULTIMA }];
  const cortada = await listar(linhas, [], { limite: 1 });
  const cursor = cortada.pagina.proximoCursor ?? '';
  expect(Buffer.from(cursor, 'base64url').toString()).toContain(TARIFA);
  expect((await listar(linhas, [], { limite: 2 })).pagina.proximoCursor).toBeNull();
});

it('S7.9b: conciliacaoId vira os ids da conciliação, junto dos outros filtros; sem nenhum, não lê o livro', async () => {
  const lida = await listar([BASE], [TARIFA], { conciliacaoId: CONCILIACAO, origem: 'manual' });
  expect(lida.consultas).toEqual([expect.objectContaining({ ids: [TARIFA], filtros: { origem: 'manual' } })]);
  const vazia = await listar([BASE], [TARIFA], { conciliacaoId: uuid(22) });
  expect([vazia.pagina, vazia.consultas]).toEqual([{ itens: [], proximoCursor: null }, []]);
});
