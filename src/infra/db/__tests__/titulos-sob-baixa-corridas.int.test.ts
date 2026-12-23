// S6.2b · migration 08b titulos_sob_baixa: corridas entre baixas, edição e cancelamento do mesmo título. Um
// lado espera o outro (sem impasse), e quem chega depois vê o que ficou gravado.
import { afterAll, describe, expect, it } from 'vitest';
import { lancarAte, parcelaAcompanhaOLivro, tituloDaParcelaAcompanha } from './cenario-de-baixas.js';
import {
  comoApp,
  type ContextoApp,
  dono,
  emCorridaComoApp,
  encerrarPools,
  type Executor,
} from './cenario-de-cadastros.js';
import { completoDa, criarEmpresaDeTitulos, type EmpresaDeTitulos } from './cenario-de-titulos.js';
import { gravarSoOLivro } from './cenario-do-livro.js';

afterAll(async () => {
  await encerrarPools();
});

interface Cena extends EmpresaDeTitulos {
  readonly tituloId: string;
  /** R$ 40,00 e R$ 60,00. */
  readonly parcelas: readonly [string, string];
}

async function cena(): Promise<Cena> {
  const empresa = await criarEmpresaDeTitulos();
  const gravado = await completoDa(empresa, { parcelas: [{ valor: '40.00' }, { valor: '60.00' }] });
  const [a = '', b = ''] = gravado.parcelas;
  return { ...empresa, tituloId: gravado.id, parcelas: [a, b] };
}

type Escrita = (x: Executor) => Promise<unknown>;
const lado = (c: Cena, executar: Escrita): { contexto: ContextoApp; executar: Escrita } => ({
  contexto: { organizacaoId: c.organizacaoId, usuarioId: c.usuarioId },
  executar,
});

const travar = async (c: Cena, x: Executor): Promise<void> => {
  await x.query(`select id from titulos where id = $1 for no key update`, [c.tituloId]);
};

/** Mais `principal` na 1ª parcela, somado ao que ela tiver: livro → parcela → título. */
const baixarMais =
  (c: Cena, principal: string, parcelaId = c.parcelas[0]): Escrita =>
  async (x) => {
    const pagamento = { tipo: 'pagamento', valor: principal, alocacoes: [{ parcelaId, principal }] };
    await gravarSoOLivro(c, [pagamento], x);
    await parcelaAcompanhaOLivro(parcelaId, x);
    await tituloDaParcelaAcompanha(parcelaId, x);
  };

const travando =
  (c: Cena, escrever: Escrita): Escrita =>
  async (x) => {
    await travar(c, x);
    await escrever(x);
  };

const editar =
  (c: Cena): Escrita =>
  async (x) => {
    await x.query(`update titulos set valor_total = 90 where id = $1`, [c.tituloId]);
    await x.query(`update parcelas set valor = 50 where id = $1`, [c.parcelas[1]]);
    await x.query(`update titulo_rateios set valor = 90 where titulo_id = $1`, [c.tituloId]);
  };
const cancelar =
  (c: Cena): Escrita =>
  async (x) => {
    await x.query(`update titulos set status = 'cancelado', cancelado_motivo = 'Erro' where id = $1`, [
      c.tituloId,
    ]);
    await x.query(`update parcelas set status = 'cancelada' where titulo_id = $1`, [c.tituloId]);
  };

async function situacaoDe(c: Cena): Promise<unknown> {
  const { rows } = await dono.query(
    `select t.status as titulo, t.valor_total::text as total,
            array_agg(p.valor_baixado || '/' || p.valor order by p.numero) as parcelas,
            (select count(*)::int from movimentacoes m where m.organizacao_id = t.organizacao_id) as livro
       from titulos t join parcelas p on p.titulo_id = t.id where t.id = $1 group by t.id`,
    [c.tituloId],
  );
  return rows[0];
}
const INTACTO = { titulo: 'aberto', total: '100.00' };
const COM_BAIXA = { ...INTACTO, parcelas: ['30.00/40.00', '0.00/60.00'], livro: 1 };

describe('duas baixas ao mesmo tempo na mesma parcela', () => {
  it.each([
    ['travando o título', travando],
    ['sem travar o título', (_c: Cena, escrever: Escrita): Escrita => escrever],
  ])('%s: a segunda passaria do valor e é recusada', async (_caso, como) => {
    const c = await cena();
    const baixa = lado(c, como(c, baixarMais(c, '30.00')));
    expect(await emCorridaComoApp(baixa, baixa)).toMatchObject({ code: '23514' });
    expect(await situacaoDe(c)).toEqual(COM_BAIXA);
  });

  it('a segunda grava o total que leu antes de esperar → não bate com o livro, recusada', async () => {
    const c = await cena();
    const comLeituraVelha = lado(c, async (x) => {
      await x.query(`update parcelas set valor_baixado = 10, status = 'parcial' where id = $1`, [
        c.parcelas[0],
      ]);
      const alocacoes = [{ parcelaId: c.parcelas[0], principal: '10.00' }];
      await gravarSoOLivro(c, [{ tipo: 'pagamento', alocacoes }], x);
    });
    expect(await emCorridaComoApp(comLeituraVelha, comLeituraVelha)).toMatchObject({
      code: '23514',
      message: 'parcelas: valor_baixado diferente do principal das baixas não estornadas',
    });
  });

  it('dez de R$ 10,00 numa parcela de R$ 40,00: quatro passam, e nem um centavo a mais', async () => {
    const c = await cena();
    const contexto = { organizacaoId: c.organizacaoId, usuarioId: c.usuarioId };
    const baixas = await Promise.allSettled(
      Array.from({ length: 10 }, async () => comoApp(contexto, travando(c, baixarMais(c, '10.00')))),
    );
    expect(baixas.filter((b) => b.status === 'fulfilled')).toHaveLength(4);
    expect(await situacaoDe(c)).toEqual({ ...COM_BAIXA, parcelas: ['40.00/40.00', '0.00/60.00'], livro: 4 });
  });

  it('as duas últimas parcelas pagas ao mesmo tempo: o título termina liquidado', async () => {
    const c = await cena();
    const [a, b] = c.parcelas;
    const primeira = lado(c, travando(c, baixarMais(c, '40.00', a)));
    const segunda = lado(c, travando(c, baixarMais(c, '60.00', b)));
    expect(await emCorridaComoApp(primeira, segunda)).toBeNull();
    expect(await situacaoDe(c)).toMatchObject({ titulo: 'liquidado', livro: 2 });
  });
});

describe('baixa × edição e baixa × cancelamento', () => {
  it.each([
    ['edição', editar, 'titulos: valor_total só muda em título que aceita edição'],
    ['cancelamento', cancelar, 'titulos: título com baixa não pode ser cancelado'],
  ])('baixa antes: a %s espera e é recusada', async (_caso, escrever, message) => {
    for (const comTrava of [true, false]) {
      const c = await cena();
      const baixa = baixarMais(c, '30.00');
      const erro = await emCorridaComoApp(
        lado(c, comTrava ? travando(c, baixa) : baixa),
        lado(c, escrever(c)),
      );
      expect(erro).toMatchObject({ code: '42501', message });
      expect(await situacaoDe(c)).toEqual(COM_BAIXA);
    }
  });

  it('cancelamento antes: a baixa espera e é recusada; nada fica no livro', async () => {
    const message = 'parcelas: valor_baixado só aumenta com o título aberto';
    for (const comTrava of [true, false]) {
      const c = await cena();
      const baixa = baixarMais(c, '30.00');
      const erro = await emCorridaComoApp(
        lado(c, cancelar(c)),
        lado(c, comTrava ? travando(c, baixa) : baixa),
      );
      expect(erro).toMatchObject({ code: '42501', message });
      expect(await situacaoDe(c)).toMatchObject({ titulo: 'cancelado', livro: 0 });
    }
  });

  it('edição antes: a baixa espera e entra sobre o que ficou', async () => {
    const c = await cena();
    const baixa = travando(c, async (x) => {
      await lancarAte(c.parcelas[1], '50.00', x);
      await parcelaAcompanhaOLivro(c.parcelas[1], x);
    });
    expect(await emCorridaComoApp(lado(c, editar(c)), lado(c, baixa))).toBeNull();
    expect(await situacaoDe(c)).toMatchObject({ total: '90.00', parcelas: ['0.00/40.00', '50.00/50.00'] });
  });
});
