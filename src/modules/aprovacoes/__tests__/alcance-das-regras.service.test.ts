import { describe, expect, it } from 'vitest';
import { Arvore, type NoDeArvore } from '../../../domain/arvore/arvore.js';
import { Ator, type DadosAtor } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { EventoDeDominio } from '../../../infra/transicoes/portas.js';
import type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';
import type { TituloNoDestino } from '../repositories/titulos-no-destino.repository.js';
import { AlcanceDasRegrasService, type MudancaDoDestino } from '../services/alcance-das-regras.service.js';

/** P-49 (RN-09): marketing → anuncios → folha; vendas solta. Mover `anuncios` para vendas tira as duas. */

const EMPRESA = 'empresa';
const AUTOR = 'autor';
const PRESO = { name: 'ErroRegra', codigo: 'titulo_em_aprovacao_no_destino' };

const no = (id: string, paiId: string | null = null): NoDeArvore => ({ id, paiId, codigo: id, ativo: true });
const ANTES = Arvore.de([
  no('marketing'),
  no('vendas'),
  no('anuncios', 'marketing'),
  no('folha', 'anuncios'),
]);

const regra = (dados: Partial<RegraGravada> = {}): RegraGravada => ({
  id: 'r1',
  nome: 'Marketing',
  prioridade: 0,
  ativo: true,
  tipoTitulo: 'pagar',
  valorMinimo: null,
  valorMaximo: null,
  categoriaIds: ['marketing'],
  centroDeCustoIds: [],
  niveis: [],
  versao: 1,
  ...dados,
});
const DESATIVADA = regra({ ativo: false });
const MUDADA = regra({ categoriaIds: ['outra'] });

const COM_MODULO = ModulosAtivos.daAssinatura(['aprovacoes']);
const ator = (dados: Partial<DadosAtor> = {}, modulos = COM_MODULO): Ator =>
  Ator.doVinculo({ usuarioId: AUTOR, organizacaoId: EMPRESA, papel: 'financeiro', ...dados }, modulos);
const ADMIN = ator({ papel: 'admin_empresa' });

const mudanca = (dados: Partial<MudancaDoDestino> = {}): MudancaDoDestino => ({
  ator: ator(),
  destino: 'categoria',
  id: 'anuncios',
  versao: 4,
  antes: ANTES,
  depois: ANTES.comProposta(no('anuncios', 'vendas')),
  ...dados,
});

interface Bancada {
  readonly service: AlcanceDasRegrasService;
  readonly publicados: EventoDeDominio[];
  readonly consultas: unknown[];
}

function montar(regras: RegraGravada[], titulos: TituloNoDestino[] = []): Bancada {
  const [publicados, consultas]: [EventoDeDominio[], unknown[]] = [[], []];
  const service = new AlcanceDasRegrasService({
    regras: { listar: async () => Promise.resolve(regras) },
    titulos: {
      listar: async (_tx, destino, { organizacaoId, ids }) => {
        consultas.push({ destino, organizacaoId, ids: [...ids].sort() });
        return Promise.resolve(titulos);
      },
    },
    outbox: {
      publicar: async (_tx, evento) => {
        publicados.push(evento);
        return Promise.resolve();
      },
    },
  });
  return { service, publicados, consultas };
}

const conferir = async (b: Bancada, m: MudancaDoDestino = mudanca()): Promise<void> =>
  b.service.conferirMudanca(txInerte(), m);

/** Título em aprovação ou rejeitado, com o que a regra da última solicitação citava ao abrir. */
const preso = (destinoId: string, ...citadosPelaRegra: string[]): TituloNoDestino => ({
  destinoId,
  citadosPelaRegra,
});

describe('P-49 · AlcanceDasRegrasService', () => {
  it('regra ativa perde alcance, sem título: publica um evento só, mesmo com duas regras', async () => {
    const b = montar([regra(), regra({ id: 'r2' })]);
    await conferir(b);
    expect(b.consultas).toEqual([
      { destino: 'categoria', organizacaoId: EMPRESA, ids: ['anuncios', 'folha'] },
    ]);
    expect(b.publicados).toEqual([
      {
        organizacaoId: EMPRESA,
        tipo: 'regra_aprovacao.alcance_reduzido',
        agregadoTipo: 'categoria',
        agregadoId: 'anuncios',
        payload: { autorId: AUTOR, versao: 4 },
      },
    ]);
  });

  it('centro de custo: olha a lista de centros da regra, não a de categorias', async () => {
    const doCentro = mudanca({ destino: 'centro_custo' });
    const deCategoria = montar([regra()]);
    await conferir(deCategoria, doCentro);
    expect(deCategoria.publicados).toEqual([]);

    const b = montar([regra({ categoriaIds: [], centroDeCustoIds: ['marketing'] })]);
    await conferir(b, doCentro);
    expect(b.publicados).toMatchObject([{ agregadoTipo: 'centro_custo' }]);
    expect(b.consultas).toMatchObject([{ destino: 'centro_custo' }]);
  });

  describe.each([
    ['regra ativa, título no próprio nó', regra(), preso('anuncios', 'marketing')],
    ['regra ativa, título numa descendente', regra(), preso('folha', 'marketing')],
    ['regra ativa, título em aprovação por outra, que não limitava', regra(), preso('folha')],
    ['regra desativada depois', DESATIVADA, preso('folha', 'marketing')],
    ['regra que trocou de categoria depois', MUDADA, preso('folha', 'marketing')],
  ])('título preso: %s', (_caso, daEmpresa, titulo) => {
    it('o financeiro é barrado e nada é publicado', async () => {
      const b = montar([daEmpresa], [titulo]);
      await expect(conferir(b)).rejects.toMatchObject(PRESO);
      expect(b.publicados).toEqual([]);
    });

    it('o administrador move, e o aviso sai uma vez', async () => {
      const b = montar([daEmpresa], [titulo]);
      await conferir(b, mudanca({ ator: ADMIN }));
      expect(b.publicados).toHaveLength(1);
    });
  });

  it('quem tem aprovacoes.configurar move; com o módulo desligado, só o papel de administrador', async () => {
    const extra = { permissoesExtra: ['aprovacoes.configurar'] } as const;
    const desligado = ModulosAtivos.semAssinatura();
    const b = montar([regra()], [preso('folha', 'marketing')]);

    await conferir(b, mudanca({ ator: ator(extra) }));
    await conferir(b, mudanca({ ator: ator({ papel: 'admin_empresa' }, desligado) }));
    await expect(conferir(b, mudanca({ ator: ator(extra, desligado) }))).rejects.toMatchObject(PRESO);

    expect(b.publicados).toHaveLength(2);
  });

  describe.each([
    ['desativada', DESATIVADA],
    ['com outra categoria', MUDADA],
  ])('regra de hoje %s', (_caso, daEmpresa) => {
    it.each([
      ['nenhum título', []],
      ['título sem regra na solicitação, ou com regra sem categoria', [preso('folha')]],
      ['título cuja regra cita a própria folha', [preso('folha', 'marketing', 'folha')]],
      ['título cuja regra cita o nó movido', [preso('folha', 'marketing', 'anuncios')]],
      ['título cuja regra cobria só outro ramo', [preso('folha', 'vendas')]],
    ])('%s: o financeiro move, sem aviso', async (_titulo, titulos) => {
      const b = montar([daEmpresa], titulos);
      await conferir(b);
      expect(b.publicados).toEqual([]);
    });
  });

  it('nó que a regra ativa e a do retrato seguem cobrindo não barra; o resto que saiu avisa', async () => {
    const ainda = ['marketing', 'folha'];
    const b = montar([regra({ categoriaIds: ainda })], [preso('folha', ...ainda)]);
    await conferir(b);
    expect(b.publicados).toHaveLength(1);
  });

  it.each([
    ['sem regra', [], 'vendas'],
    ['regra sem categoria', [regra({ categoriaIds: [] })], 'vendas'],
    ['regra que cita o próprio nó', [regra({ categoriaIds: ['marketing', 'anuncios'] })], 'vendas'],
    ['regra só no pai novo (entra no alcance)', [regra({ categoriaIds: ['vendas'] })], 'vendas'],
    ['mesmo ramo', [regra()], 'marketing'],
  ])('%s: não barra e não avisa', async (_caso, regras, paiId) => {
    const b = montar(regras, [preso('folha', ...(regras[0]?.categoriaIds ?? []))]);
    await conferir(b, mudanca({ depois: ANTES.comProposta(no('anuncios', paiId)) }));
    expect(b.publicados).toEqual([]);
  });
});
