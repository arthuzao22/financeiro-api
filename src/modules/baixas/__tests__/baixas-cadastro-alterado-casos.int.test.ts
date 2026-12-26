// S6.4g2 · QA: o `cadastroAlterado` da baixa (D60 g, D74 j, D79): repetição da chave, corridas com o cadastro, o
// que o aviso não muda no pagamento e o que nunca sai do banco.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { cancelarTitulo } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { publicar } from '../../aprovacoes/__tests__/apoio-de-avisos-do-excesso.js';
import { esvaziarOutbox } from '../../aprovacoes/__tests__/apoio-do-elenco.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { type Comando, comPausa, quemEspera, statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import { falhas, noTitulo } from './apoio-de-corridas-do-excesso.js';
import {
  aprovado,
  comFornecedor,
  guardadoNa,
  type Mesa,
  mudarPessoa,
  novaMesa,
  PIX_NOVO,
  situacao,
  trocarPix,
} from './apoio-do-cadastro-alterado.js';
import { comprovanteNa, comprovar, estornar } from './apoio-do-comprovante.js';
import { corpoDe, DIA_11 } from './apoio-do-teto.js';
import {
  classificacoesDe,
  depoisDe,
  gravadoNa,
  pagar,
  pagarOk,
  recusada,
  type Registrada,
  registradaDe,
  type TituloDaCena,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

/** Um app no arquivo todo; uma empresa por teste. */
const app = novaApp();
let mesa: Mesa;

beforeEach(async () => {
  mesa = await novaMesa(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const PARCELA = { valorPago: '3000.00' };
const segundaDe = ({ parcelas }: TituloDaCena): object => ({ ...PARCELA, parcelaId: parcelas[1] });

/** [o aviso da baixa, o aviso do título]. */
const avisos = ({ cadastroAlterado, titulo }: Registrada): readonly boolean[] => [
  cadastroAlterado,
  titulo.cadastroAlterado,
];

describe('repetição da chave', () => {
  it('reserva válida: a resposta original; vencida: o cadastro de agora, aberto e liquidado, sem gravar', async () => {
    const titulo = await aprovado(mesa);
    const chave = novaChave('baixas');
    const repetir = async (): Promise<Response> => pagar(mesa, { titulo, corpo: PARCELA }, { chave });
    const primeira = registradaDe(await repetir());
    expect(avisos(primeira)).toEqual([false, false]);
    await trocarPix(mesa);

    const original = await repetir();
    expect(original.headers['idempotent-replayed']).toBe('true');
    expect(registradaDe(original)).toEqual(primeira);

    const semReserva = async (): Promise<Registrada> => {
      await vencerReserva(chave);
      const antes = await gravadoNa(mesa);
      const resposta = await repetir();
      expect(resposta.headers['idempotent-replayed']).toBeUndefined();
      expect(await gravadoNa(mesa)).toEqual(antes);
      return registradaDe(resposta);
    };
    const comAberto = await semReserva();
    expect([comAberto.titulo.status, ...avisos(comAberto)]).toEqual(['aberto', true, true]);
    expect(comAberto.baixa).toEqual(primeira.baixa);

    await pagarOk(mesa, depoisDe(titulo, primeira), segundaDe(titulo));
    const comLiquidado = await semReserva();
    expect([comLiquidado.titulo.status, ...avisos(comLiquidado)]).toEqual(['liquidado', true, false]);
    expect(comLiquidado.baixa).toEqual(primeira.baixa);
  });

  it('baixa estornada: 409 (D83 j), e quem avisa é o título: aberto, sim; cancelado, não', async () => {
    const titulo = await aprovado(mesa);
    const chave = novaChave('baixas');
    const primeira = registradaDe(await pagar(mesa, { titulo, corpo: PARCELA }, { chave }));
    const repetir = async (): Promise<unknown> => {
      await vencerReserva(chave);
      return recusada(mesa, { titulo, corpo: PARCELA }, { chave });
    };
    const detalhes = { movimentacaoId: primeira.baixa.id };
    const jaEstornada = { status: 409, codigo: 'baixa_estornada', detalhes };
    await trocarPix(mesa);
    await estornar(mesa, primeira);
    expect(await repetir()).toEqual(jaEstornada);
    expect(await situacao(mesa, titulo.tituloId)).toEqual(['aberto', true]);

    await cancelarTitulo(titulo.tituloId);
    expect(await repetir()).toEqual(jaEstornada);
    expect(await situacao(mesa, titulo.tituloId)).toEqual(['cancelado', false]);
  });
});

describe('corridas com o cadastro', () => {
  it('Pix trocado e confirmado enquanto a baixa espera a trava do título → avisa', async () => {
    const titulo = await aprovado(mesa);
    const resposta = await comPausa([noTitulo(titulo)], async ({ pid, soltar }) => {
      const paga = pagar(mesa, { titulo, corpo: PARCELA });
      await quemEspera(pid);
      await trocarPix(mesa);
      await soltar();
      return paga;
    });
    expect(avisos(registradaDe(resposta))).toEqual([true, true]);
  });

  it('cadastro em edição, ainda sem COMMIT: a baixa não espera; o título avisa depois do COMMIT', async () => {
    const titulo = await aprovado(mesa);
    const mudando: Comando = [
      `update pessoas set nome = 'Outro nome', versao = versao + 1 where id = $1`,
      [mesa.pessoaId],
    ];
    await comPausa([mudando], async ({ soltar }) => {
      // A pessoa só é solta depois da resposta: se a baixa esperasse, isto não terminaria.
      expect(avisos(await pagarOk(mesa, titulo, PARCELA))).toEqual([false, false]);
      await soltar();
    });
    expect(await situacao(mesa, titulo.tituloId)).toEqual(['aberto', true]);
  });

  it('baixas e trocas de cadastro soltas → toda baixa passa, sem impasse', async () => {
    const titulos = [await aprovado(mesa), await aprovado(await comFornecedor(mesa))];
    titulos.push(await aprovado(await comFornecedor(mesa)));
    const trocas = async (): Promise<void> => {
      for (const nome of ['Nome 1', 'Nome 2', 'Nome 3']) await mudarPessoa(mesa, { nome });
    };
    const [respostas] = await Promise.all([
      Promise.all(titulos.map(async (titulo) => pagar(mesa, { titulo, corpo: PARCELA }))),
      trocas(),
    ]);
    expect(falhas(respostas)).toEqual([]);
    expect(respostas.map(({ status }) => status)).toEqual([201, 201, 201]);
  });
});

describe('o aviso não muda o pagamento', () => {
  it('RN-13, D74 e: o excesso é recusado igual, com e sem aviso, e nada é gravado', async () => {
    const titulo = await aprovado(mesa);
    const alvo = { titulo, corpo: corpoDe(300_000n, 90_000n) };
    const semAviso = await recusada(mesa, alvo);
    expect(semAviso).toMatchObject({ status: 422, codigo: 'baixa_acima_do_aprovado' });
    await trocarPix(mesa);
    expect(await situacao(mesa, titulo.tituloId)).toEqual(['aberto', true]);
    expect(await recusada(mesa, alvo)).toEqual(semAviso);
  });

  it('D78: com aviso, o comprovante anexa ao pagar e depois', async () => {
    const titulo = await aprovado(mesa);
    await trocarPix(mesa);
    const [aoPagar, depois] = [await comprovanteNa(mesa), await comprovanteNa(mesa)];
    const paga = await pagarOk(mesa, titulo, { ...PARCELA, comprovanteArquivoId: aoPagar });
    expect(avisos(paga)).toEqual([true, true]);
    const { id: movimentacaoId } = paga.baixa;
    expect(paga.titulo.anexos).toMatchObject([{ movimentacaoId, arquivo: { id: aoPagar } }]);
    const resposta = await comprovar(mesa, titulo.tituloId, { arquivoId: depois, movimentacaoId });
    const anexado = tituloDe(statusDe(resposta, 201));
    expect(anexado.cadastroAlterado).toBe(true);
    expect(anexado.anexos).toHaveLength(2);
  });

  it('RN-04: valores, saldo, classificação e auditoria iguais aos da baixa sem aviso', async () => {
    const outra = await comFornecedor(mesa);
    const [mudado, igual] = [await aprovado(mesa), await aprovado(outra)];
    await trocarPix(mesa);
    // R$ 3.000,00 com 2% de multa (60,00) e 10 dias de juros a 1% ao mês (10,00).
    const corpo = { valorPago: '3070.00', multa: '60.00', juros: '10.00', dataEfetiva: DIA_11 };
    const gravadoPor = async (titulo: TituloDaCena): Promise<Registrada & { readonly gravado: unknown }> => {
      const paga = await pagarOk(mesa, titulo, corpo);
      const { rows } = await dono.query<{ depois: unknown }>(
        `select depois - '{tituloId,parcelaId,aprovadoEm,cadastroAlterado}'::text[] as depois
           from auditoria_logs where entidade_id = $1 and acao = 'baixa.pagar'`,
        [paga.baixa.id],
      );
      const valores = { ...paga.baixa, id: null, parcelaId: null };
      const { valorBaixado, saldo, status } = paga.titulo;
      const gravado = [valores, valorBaixado, saldo, status, await classificacoesDe(paga.baixa.id), rows];
      return { ...paga, gravado };
    };
    const sem = await gravadoPor(igual);
    expect(await saldoDe(mesa.contaId)).toBe('6930.00');
    const com = await gravadoPor(mudado);
    expect(await saldoDe(mesa.contaId)).toBe('3860.00');
    expect([avisos(sem), avisos(com)]).toEqual([
      [false, false],
      [true, true],
    ]);
    expect(com.gravado).toEqual(sem.gravado);
    expect(com.baixa).toMatchObject({
      valorPago: '3070.00',
      principal: '3000.00',
      multa: '60.00',
      juros: '10.00',
    });
  });
});

it('D79: nenhuma versão nem dado bancário em resposta, auditoria, idempotência, evento ou aviso', async () => {
  await esvaziarOutbox();
  const CONTA = { banco: '341', agencia: '4321', conta: '98765432', tipoConta: 'corrente' };
  await mudarPessoa(mesa, { dadosBancarios: CONTA });
  const titulo = await aprovado(mesa);
  await trocarPix(mesa);
  const chave = novaChave('baixas');
  const baixar = async (): Promise<Response> => pagar(mesa, { titulo, corpo: PARCELA }, { chave });
  const respostas = [await baixar(), await baixar()];
  await vencerReserva(chave);
  respostas.push(await baixar());
  const alterado = { titulo: { ...titulo, versao: 999 }, corpo: PARCELA };
  respostas.push(await pagar(mesa, alterado));
  expect(respostas.map(({ status }) => status)).toEqual([201, 201, 201, 409]);
  await publicar();

  const textos = {
    ...(await guardadoNa(mesa)),
    respostas: respostas.map(({ text }) => text).join(),
  };
  expect(textos.respostas).toContain('"cadastroAlterado":true');
  for (const [onde, texto] of Object.entries(textos)) {
    for (const segredo of [PIX_NOVO, CONTA.conta, 'v1:']) expect(texto, onde).not.toContain(segredo);
    expect(texto, onde).not.toMatch(
      /versao_?(da_?)?pagamento|versao_?aprovada|dados_?(de_?pagamento_?)?mudaram/i,
    );
  }
});
