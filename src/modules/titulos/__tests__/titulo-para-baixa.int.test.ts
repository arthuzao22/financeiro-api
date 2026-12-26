// S6.4a · o título e as parcelas travados para a baixa: dados, isolamento e ordem das travas.
import { afterAll, describe, expect, it } from 'vitest';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
  esperarQuemEspera,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  baixarParcela,
  completoDa,
  criarEmpresaDeTitulos,
  levarTituloA,
  type EmpresaDeTitulos,
  type TituloCompleto,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  TituloParaBaixaRepository,
  type ParcelaParaBaixa,
  type TituloParaBaixa,
} from '../repositories/titulo-para-baixa.repository.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const repositorio = new TituloParaBaixaRepository();

interface Travados {
  readonly titulo: TituloParaBaixa | null;
  readonly parcelas: readonly ParcelaParaBaixa[];
}

async function travar(
  ator: EmpresaDeTitulos,
  id: string,
  organizacaoId = ator.organizacaoId,
): Promise<Travados> {
  return banco.comTenant(ator, async (tx) => {
    const chaves = { organizacaoId, ids: [id] };
    const [titulo = null] = await repositorio.travarTitulos(tx, chaves);
    return { titulo, parcelas: (await repositorio.travarParcelas(tx, chaves)).get(id) ?? [] };
  });
}

async function ler(
  ator: EmpresaDeTitulos,
  id: string,
  organizacaoId = ator.organizacaoId,
): Promise<Travados> {
  return banco.comTenant(ator, async (tx) => {
    const titulo = await repositorio.lerTitulo(tx, { organizacaoId, id });
    return { titulo, parcelas: await repositorio.lerParcelas(tx, { organizacaoId, id }) };
  });
}

const quatro = async (empresa: EmpresaDeTitulos): Promise<TituloCompleto> =>
  completoDa(empresa, { parcelas: Array.from({ length: 4 }, () => ({ valor: '25.00' })) });

describe('TituloParaBaixaRepository', () => {
  /** Os campos da parcela em texto, para comparar de uma vez. */
  function emTexto({ id, status, valorBaixado, vencimento, encargos }: ParcelaParaBaixa): object {
    return {
      id,
      status,
      baixado: valorBaixado.paraDecimal(),
      vencimento: vencimento.paraTexto(),
      multa: encargos.multa.paraDecimal(),
      juros: encargos.jurosAoMes.paraDecimal(),
      desconto: encargos.desconto.paraDecimal(),
      ate: encargos.descontoAte === null ? null : encargos.descontoAte.paraTexto(),
    };
  }

  it('traz a aprovação, os encargos e a parcela já liquidada, por id', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const encargos = { multaPct: '2', jurosMesPct: '1', descontoValor: '5.00', descontoAte: '2027-02-20' };
    const { id, parcelas } = await completoDa(empresa, {
      parcelas: [{ valor: '40.00' }, { valor: '60.00', vencimento: '2027-03-01', ...encargos }],
    });
    await levarTituloA(id, 'aberto', '2026-12-20T12:00:00Z');
    await baixarParcela(parcelas[0] ?? '', '40.00');

    const { titulo, parcelas: lidas } = await travar(empresa, id);
    const aprovadoEm = new Date('2026-12-20T12:00:00Z');
    expect(titulo).toMatchObject({ id, tipo: 'pagar', status: 'aberto', descricao: 'Aluguel', aprovadoEm });
    expect(lidas.map((parcela) => parcela.id)).toEqual([...parcelas].sort());
    const textos = lidas.map(emTexto);
    const semEncargos = { multa: '0.0000', juros: '0.0000', desconto: '0.00', ate: null };
    expect(textos).toContainEqual({
      ...semEncargos,
      id: parcelas[0],
      status: 'liquidada',
      baixado: '40.00',
      vencimento: '2026-12-10',
    });
    expect(textos).toContainEqual({
      id: parcelas[1],
      status: 'aberta',
      baixado: '0.00',
      vencimento: '2027-03-01',
      multa: '2.0000',
      juros: '1.0000',
      desconto: '5.00',
      ate: '2027-02-20',
    });
  });

  it('título de outra empresa não vem, nem pedindo o id dela', async () => {
    const [minha, outra] = [await criarEmpresaDeTitulos(), await criarEmpresaDeTitulos()];
    const { id } = await completoDa(outra);
    expect(await travar(minha, id)).toEqual({ titulo: null, parcelas: [] });
    expect(await travar(minha, id, outra.organizacaoId)).toEqual({ titulo: null, parcelas: [] });
  });

  it('sem a trava, lê o mesmo, não espera quem travou e não segura ninguém', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const { id } = await quatro(empresa);
    const travados = await travar(empresa, id);
    await comoDonoEmTransacao(async (conexao) => {
      await conexao.query('select 1 from titulos where id = $1 for update', [id]);
      await conexao.query('select 1 from parcelas where titulo_id = $1 for update', [id]);
      expect(await ler(empresa, id)).toEqual(travados);
    });
    const chave = { organizacaoId: empresa.organizacaoId, id };
    await banco.comTenant(empresa, async (tx) => {
      await repositorio.lerTitulo(tx, chave);
      await repositorio.lerParcelas(tx, chave);
      await dono.query('select 1 from titulos where id = $1 for update nowait', [id]);
      await dono.query('select 1 from parcelas where titulo_id = $1 for update nowait', [id]);
    });
    expect(await ler(await criarEmpresaDeTitulos(), id, empresa.organizacaoId)).toEqual({
      titulo: null,
      parcelas: [],
    });
  });

  it('trava o título antes das parcelas, e estas por id', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const { id, parcelas } = await quatro(empresa);
    const [menor = '', ...maiores] = [...parcelas].sort();
    const pausa = await dono.connect();
    try {
      await pausa.query('begin');
      const { rows } = await pausa.query<{ pid: number }>(
        'select pg_backend_pid() as pid from parcelas where id = $1 for update',
        [menor],
      );
      const travando = travar(empresa, id);
      await esperarQuemEspera(rows[0]?.pid ?? 0);
      const titulo = dono.query('select 1 from titulos where id = $1 for no key update nowait', [id]);
      await expect(titulo).rejects.toMatchObject({ code: '55P03' });
      const livres = await dono.query('select 1 from parcelas where id = any($1) for update nowait', [
        maiores,
      ]);
      expect(livres.rowCount).toBe(3);
      await pausa.query('commit');
      expect((await travando).parcelas).toHaveLength(4);
    } finally {
      pausa.release(true);
    }
  });
});
