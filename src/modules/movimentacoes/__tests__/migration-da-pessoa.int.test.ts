// S6.F3 · cenário 6: o preenchimento da 08h (movimentacoes_pessoa), com o SQL da própria migration, sobre
// baixas como eram antes dela. Nas baixas, só esta empresa entra; nos estornos entram todas, com o mesmo
// valor que já têm. Tudo é desfeito.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, type Executor } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Cena, lancarOk, novaCena, transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { baixarOk } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { estornarOk, noBanco } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagando } from '../../baixas/__tests__/apoio-do-lote.js';
import { novoTitulo, pagarOk, type TituloDaCena } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { DAS_BAIXAS, PREENCHIMENTO, pessoasNo, preencher } from './apoio-da-migration-da-pessoa.js';
import { trocarPessoa } from './apoio-da-pessoa.js';

const app = novaApp();
let cena: Cena;

beforeAll(async () => {
  cena = await novaCena(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const pagarDeNovo = async (titulo: TituloDaCena): Promise<string> => {
  const { versao } = await noBanco(titulo.tituloId);
  const corpo = { valorPago: '1000.00', dataEfetiva: '2026-12-21' };
  return (await pagarOk(cena, { ...titulo, versao }, corpo)).baixa.id;
};

describe('a migration 08h sobre o que já existe', () => {
  it('o trecho testado é o da migration: duas atualizações de baixas e a dos estornos', () => {
    expect(PREENCHIMENTO.split(DAS_BAIXAS)).toHaveLength(3);
    expect(PREENCHIMENTO.match(/^UPDATE movimentacoes/gm)).toHaveLength(3);
  });

  it('recupera a pessoa que a aplicação gravou: viva, estornada com título trocado e estorno', async () => {
    const [a, titulo] = [cena.pessoaId, await novoTitulo(cena)];
    const primeira = await pagarDeNovo(titulo);
    const doPrimeiro = (await estornarOk(cena, primeira)).estorno.id;
    const b = await trocarPessoa(cena, titulo.tituloId);
    const segunda = await pagarDeNovo(titulo);
    const doSegundo = (await estornarOk(cena, segunda)).estorno.id;
    await trocarPessoa(cena, titulo.tituloId);
    const d = await trocarPessoa(cena, titulo.tituloId);
    const viva = await pagarDeNovo(titulo);
    const tarifa = await lancarOk(cena);
    const { saida } = await transferirOk(cena);

    const gravadas = await pessoasNo(dono, cena.empresa);
    const esperadas = [...[a, a, b, b], ...[d, null, null]];
    const ids = [primeira, doPrimeiro, segunda, doSegundo, viva, tarifa.id, saida.id];
    expect(ids.map((id) => gravadas.get(id))).toEqual(esperadas);
    expect(await preencher(cena.empresa)).toEqual(gravadas);

    // A baixa que esperou a trava do título: começou antes da troca de A para B e se auditou depois dela.
    const comecouAntes = async (x: Executor): Promise<unknown> =>
      x.query(`update movimentacoes set created_at = created_at - interval '1 day' where id = $1`, [segunda]);
    expect((await preencher(cena.empresa, comecouAntes)).get(segunda)).toBe(b);
  });

  it('múltipla estornada: recupera pela auditoria; sem ela, com pessoas diferentes, para', async () => {
    const [um, outro] = [await novoTitulo(cena, { aprovado: false }), await novoTitulo(cena)];
    const { baixa } = await baixarOk(cena, [pagando(um, 0, [30_000n]), pagando(outro, 0, [20_000n])]);
    const { estorno } = await estornarOk(cena, baixa.id);
    const nova = await trocarPessoa(cena, outro.tituloId);

    const lidas = await preencher(cena.empresa);
    expect([lidas.get(baixa.id), lidas.get(estorno.id)]).toEqual([cena.pessoaId, cena.pessoaId]);
    const semAuditoria = async (x: Executor): Promise<unknown> =>
      x.query('update titulos set pessoa_id = $2 where id = $1', [um.tituloId, nova]);
    await expect(preencher(cena.empresa, semAuditoria)).rejects.toMatchObject({ code: '21000' });
  });
});
