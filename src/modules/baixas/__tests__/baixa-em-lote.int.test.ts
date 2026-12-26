// S6.6a · as peças da baixa com várias parcelas numa movimentação só, no Postgres real e sem rota.
import { afterAll, describe, expect, it } from 'vitest';
import { montarLivroDaBaixa } from '../../../composicao/movimentacoes.js';
import { montarTituloSobBaixa } from '../../../composicao/titulos.js';
import { Baixa, valorPagoDa } from '../../../domain/baixas/baixa.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { somarValores } from '../../../domain/valores/somar-valores.js';
import {
  dono,
  encerrarPools,
  inserirAnalitica,
  inserirConta,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import {
  completoDa,
  criarEmpresaDeTitulos,
  type EmpresaDeTitulos,
  type TituloCompleto,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import type { Tx } from '../../../infra/db/banco.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import type { ClassificacaoDoEncargo } from '../../movimentacoes/services/livro-da-baixa.service.js';
import { alocacoesDe } from './apoio-do-lote.js';
import type { ParcelaParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const titulos = montarTituloSobBaixa();
const livro = montarLivroDaBaixa();
const origem = { ip: null, userAgent: null, requestId: 'req' };
const DIA = DataDeNegocio.deTexto('2027-03-01');

/** Em centavos: quanto pagar e quanto disso é encargo ou foi abatido. */
interface Pagamento {
  readonly pago: bigint;
  readonly multa?: bigint;
  readonly juros?: bigint;
  readonly desconto?: bigint;
}

/** Por parcela. */
type Pagamentos = ReadonlyMap<string, Pagamento>;

interface Pedido {
  readonly empresa: EmpresaDeTitulos;
  readonly titulos: readonly TituloCompleto[];
  readonly pagamentos: Pagamentos;
  readonly classificacoes?: readonly ClassificacaoDoEncargo[];
}

interface BaixaFeita {
  readonly parcela: ParcelaParaBaixa;
  readonly baixa: Baixa;
}

const tres = async (empresa: EmpresaDeTitulos): Promise<TituloCompleto> =>
  completoDa(empresa, { parcelas: [{ valor: '33.33' }, { valor: '33.33' }, { valor: '33.34' }] });

async function empresaComConta(): Promise<EmpresaDeTitulos> {
  const empresa = await criarEmpresaDeTitulos();
  const { organizacaoId } = empresa;
  const contaId = await inserirConta({ organizacaoId, saldoInicial: '1000.00', saldoAtual: '1000.00' });
  return { ...empresa, contaId };
}

async function naTransacao(tx: Tx, { empresa, pagamentos, ...pedido }: Pedido): Promise<string> {
  const { organizacaoId, contaId, usuarioId, pessoaId } = empresa;
  const travados = await titulos.travarVarios(tx, { organizacaoId, ids: pedido.titulos.map(({ id }) => id) });
  const parcelas = await titulos.travarParcelas(tx, { organizacaoId, ids: travados.map(({ id }) => id) });
  const baixasDo = (id: string): BaixaFeita[] =>
    (parcelas.get(id) ?? []).flatMap((parcela) => {
      const pagamento = pagamentos.get(parcela.id);
      if (pagamento === undefined) return [];
      const { pago: valor, multa = 0n, juros = 0n, desconto = 0n } = pagamento;
      const encargos = {
        multa: Dinheiro.deCentavos(multa),
        juros: Dinheiro.deCentavos(juros),
        desconto: Dinheiro.deCentavos(desconto),
      };
      const pago = { valorPago: Dinheiro.deCentavos(valor), encargos, data: DIA };
      return [{ parcela, baixa: Baixa.registrar(parcela, pago, DIA) }];
    });
  const porTitulo = travados.map((titulo) => ({ titulo, baixas: baixasDo(titulo.id) }));
  const alocacoes = porTitulo.flatMap(({ baixas }) =>
    baixas.map(({ parcela, baixa }) => ({ parcelaId: parcela.id, ...baixa.alocacao })),
  );
  const id = await livro.lancar(tx, {
    organizacaoId,
    contaId,
    tipo: 'pagar',
    pessoaId,
    valor: somarValores(alocacoes.map(valorPagoDa)),
    dataEfetiva: DIA,
    alocacoes,
    classificacoes: pedido.classificacoes ?? [],
    descricao: 'Várias',
    chaveIdempotencia: `lote-${pedido.titulos[0]?.id ?? ''}`,
    criadoPor: usuarioId,
  });
  const ator = Ator.doVinculo(
    { usuarioId, organizacaoId, papel: 'financeiro' },
    ModulosAtivos.semAssinatura(),
  );
  for (const { titulo, baixas } of porTitulo) {
    const doTitulo = parcelas.get(titulo.id) ?? [];
    await titulos.aplicar(tx, { ator, origem, titulo, parcelas: doTitulo, baixas });
  }
  await livro.conferirFechamento(tx);
  return id;
}

const baixar = async (pedido: Pedido): Promise<string> =>
  banco.comTenant(pedido.empresa, async (tx) => naTransacao(tx, pedido));

/** `[status, versão, parcelas liquidadas]` do título. */
async function situacaoDe({ id }: TituloCompleto): Promise<unknown[]> {
  const { rows } = await dono.query<{ status: string; versao: number; liquidadas: number }>(
    `select t.status, t.versao, count(*) filter (where p.status = 'liquidada')::int as liquidadas
       from titulos t join parcelas p on p.titulo_id = t.id where t.id = $1 group by t.id`,
    [id],
  );
  const [linha] = rows;
  return [linha?.status, linha?.versao, linha?.liquidadas];
}

async function acoesAuditadas(ids: readonly string[]): Promise<string[]> {
  const { rows } = await dono.query<{ acao: string }>(
    'select acao from auditoria_logs where entidade_id = any($1::uuid[]) order by acao',
    [[...ids]],
  );
  return rows.map(({ acao }) => acao);
}

const QUITA_100 = [{ pago: 3_333n }, { pago: 3_333n }, { pago: 3_334n }];
const pagando = ({ parcelas }: TituloCompleto, valores: readonly Pagamento[]): Pagamentos =>
  new Map(parcelas.flatMap((id, i) => (valores[i] === undefined ? [] : [[id, valores[i]] as const])));

describe('peças da baixa com várias parcelas', () => {
  it('10000 = 3333 + 3333 + 3334: o título liquida e a versão sobe uma vez', async () => {
    const empresa = await empresaComConta();
    const titulo = await tres(empresa);
    await baixar({ empresa, titulos: [titulo], pagamentos: pagando(titulo, QUITA_100) });
    expect(await situacaoDe(titulo)).toEqual(['liquidado', 2, 3]);
    expect(await saldoDe(empresa.contaId)).toBe('900.00');
    expect(await acoesAuditadas([titulo.id])).toEqual(['titulo.liquidar']);
    expect(await acoesAuditadas(titulo.parcelas)).toEqual(
      Array.from({ length: 3 }, () => 'parcela.liquidar'),
    );
  });

  it('todas as parcelas, mas uma em parte: segue aberto, com a versão uma vez acima', async () => {
    const empresa = await empresaComConta();
    const titulo = await tres(empresa);
    const pagamentos = pagando(titulo, [...QUITA_100.slice(0, 2), { pago: 3_333n }]);
    await baixar({ empresa, titulos: [titulo], pagamentos });
    expect(await situacaoDe(titulo)).toEqual(['aberto', 2, 2]);
    const [, , ultima = ''] = titulo.parcelas;
    const resto = new Map([[ultima, { pago: 1n }]]);
    await expect(baixar({ empresa, titulos: [titulo], pagamentos: resto })).rejects.toThrow();
  });

  it('dois títulos numa movimentação: um liquida, o outro não; cada parcela com os seus encargos', async () => {
    const empresa = await empresaComConta();
    const [um, dois] = [await tres(empresa), await tres(empresa)];
    const categoriaId = await inserirAnalitica({
      organizacaoId: empresa.organizacaoId,
      natureza: 'financeira',
    });
    const [primeira = '', segunda = ''] = um.parcelas;
    const pagamentos = new Map([
      ...pagando(um, QUITA_100),
      [primeira, { pago: 3_440n, multa: 100n, juros: 7n }] as const,
      [segunda, { pago: 3_373n, multa: 50n, juros: 3n, desconto: 13n }] as const,
      ...pagando(dois, [{ pago: 1_000n }]),
    ]);
    const classificacoes = [
      { componente: 'multa', categoriaId, valor: Dinheiro.deCentavos(150n) },
      { componente: 'juros', categoriaId, valor: Dinheiro.deCentavos(10n) },
      { componente: 'desconto', categoriaId, valor: Dinheiro.deCentavos(13n) },
    ] as const;
    const id = await baixar({ empresa, titulos: [dois, um], pagamentos, classificacoes });
    expect(await situacaoDe(um)).toEqual(['liquidado', 2, 3]);
    expect(await situacaoDe(dois)).toEqual(['aberto', 2, 0]);
    expect(await saldoDe(empresa.contaId)).toBe('888.53');
    const [, , terceira = ''] = um.parcelas;
    const [doOutro = ''] = dois.parcelas;
    expect(await alocacoesDe(id)).toEqual({
      [primeira]: '33.33 1.00 0.07 0.00',
      [segunda]: '33.33 0.50 0.03 0.13',
      [terceira]: '33.34 0.00 0.00 0.00',
      [doOutro]: '10.00 0.00 0.00 0.00',
    });
  });
});
