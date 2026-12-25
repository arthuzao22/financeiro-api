// S6.4f2 · QA: o comprovante enviado com o pagamento (D78 a, f): tudo ou nada, ordem das recusas, o mesmo arquivo
// em duas baixas, repetição da chave e falha depois do anexo.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { arquivoNa, auditoriasDosDocumentos } from '../../titulos/__tests__/apoio-de-documentos.js';
import { comGatilho, perderReserva, reservasDa } from './apoio-do-livro-gravado.js';
import {
  anexoDo,
  comprovanteNa,
  comprovar,
  FANTASMA,
  resultado,
  semGravar,
  tirar,
  vinculosDe,
} from './apoio-do-comprovante.js';
import { postarEm } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  gravadoNa,
  movimentacoesNa,
  novoTitulo,
  pagar,
  pagarOk,
  recusada,
  registradaDe,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool, e o Postgres tem 100 conexões. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const INTEGRAL = { valorPago: '1000.00' };
/** Título aprovado: R$ 100,00 de multa em dia passa do limite da D69. */
const ACIMA_DO_LIMITE = { valorPago: '1100.00', multa: '100.00' };
const CONFLITO = { status: 409, codigo: 'idempotencia_conflito', detalhes: {} };

describe('D78 a: arquivo inválido recusa a baixa inteira', () => {
  it('não confirmado, de outra empresa e de outra categoria → 422 e nada gravado', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const { empresa } = cena;
    const pendente = await arquivoNa(empresa, { categoria: 'anexo_baixa', confirmado: false });
    const deOutra = await comprovanteNa(await cenaDePagamento({}, app));
    const daNota = await arquivoNa(empresa, { categoria: 'nota_fiscal' });
    const casos: readonly [string, string, object][] = [
      [pendente, 'arquivo_nao_confirmado', {}],
      [deOutra, 'arquivo_inexistente', {}],
      [daNota, 'arquivo_de_outra_categoria', { esperada: 'anexo_baixa' }],
    ];
    for (const [arquivoId, codigo, extra] of casos) {
      const corpo = { ...INTEGRAL, comprovanteArquivoId: arquivoId };
      const recusa = { status: 422, codigo, detalhes: { arquivoId, ...extra } };
      expect(await recusada(cena, { titulo, corpo })).toEqual(recusa);
    }
  });

  it('a conta inválida é recusada antes do arquivo, e o arquivo, antes do limite de encargos', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const codigoDe = async (corpo: object): Promise<string> =>
      (await recusada(cena, { titulo, corpo })).codigo;
    const invalido = { comprovanteArquivoId: FANTASMA };
    expect(await codigoDe({ ...INTEGRAL, ...invalido, contaId: FANTASMA })).toBe('conta_inexistente');
    expect(await codigoDe({ ...ACIMA_DO_LIMITE, ...invalido })).toBe('arquivo_inexistente');
    const valido = { comprovanteArquivoId: await comprovanteNa(cena) };
    expect(await codigoDe({ ...ACIMA_DO_LIMITE, ...valido })).toBe('baixa_acima_do_aprovado');
  });

  it('o pedido de excesso não recebe comprovante → 400', async () => {
    const cena = await cenaDePagamento({}, app);
    const { tituloId, versao, parcelas } = await novoTitulo(cena);
    const alvo = { versao, parcelaId: parcelas[0], contaId: cena.contaId, dataEfetiva: '2026-12-01' };
    const comprovanteArquivoId = await comprovanteNa(cena);
    const corpo = { ...alvo, ...ACIMA_DO_LIMITE, comprovanteArquivoId };
    const caminho = `/titulos/${tituloId}/baixas/excesso`;
    const recusa = await semGravar(cena, async () => postarEm(cena, cena.sessao, { caminho, corpo }));
    expect(recusa).toMatchObject({ status: 400, codigo: 'validacao' });
    expect(JSON.stringify(recusa.detalhes)).toContain('comprovanteArquivoId');
  });
});

describe('D78 f: o mesmo arquivo em duas baixas do título', () => {
  it('ao pagar e depois → 409 com o anexo que já existe; tirado de uma, serve à outra', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const { tituloId } = titulo;
    const comprovanteArquivoId = await comprovanteNa(cena);
    const primeira = await pagarOk(cena, titulo, { valorPago: '400.00', comprovanteArquivoId });
    const anexoId = await anexoDo(tituloId, comprovanteArquivoId);
    const repetido = { status: 409, codigo: 'anexo_ja_vinculado', detalhes: { anexoId } };
    const agora = depoisDe(titulo, primeira);
    const corpo = { valorPago: '500.00', comprovanteArquivoId };
    expect(await recusada(cena, { titulo: agora, corpo })).toEqual(repetido);

    const segunda = await pagarOk(cena, agora, { valorPago: '100.00' });
    const depois = { arquivoId: comprovanteArquivoId, movimentacaoId: segunda.baixa.id };
    expect(await semGravar(cena, async () => comprovar(cena, tituloId, depois))).toEqual(repetido);

    expect(resultado(await tirar(cena, tituloId, { anexoId }))).toBe('200');
    const terceira = await pagarOk(cena, depoisDe(titulo, segunda), corpo);
    expect(await vinculosDe(tituloId)).toMatchObject([
      { arquivo: comprovanteArquivoId, baixa: primeira.baixa.id, ativo: false },
      { arquivo: comprovanteArquivoId, baixa: terceira.baixa.id, ativo: true },
    ]);
    expect(await saldoDe(cena.contaId)).toBe('9000.00');
  });
});

interface Paga {
  readonly cena: CenaDePagamento;
  readonly titulo: TituloDaCena;
  readonly chave: string;
  readonly baixaId: string;
}

async function pagaCom(cena: CenaDePagamento, corpo: object): Promise<Paga> {
  const titulo = await novoTitulo(cena);
  const chave = novaChave('baixas');
  const { baixa } = registradaDe(await pagar(cena, { titulo, corpo }, { chave }));
  return { cena, titulo, chave, baixaId: baixa.id };
}

/** Pago com o comprovante. */
async function pagaComArquivo(): Promise<Paga & { readonly arquivoId: string }> {
  const cena = await cenaDePagamento({}, app);
  const arquivoId = await comprovanteNa(cena);
  return { ...(await pagaCom(cena, comArquivo(arquivoId))), arquivoId };
}

const comArquivo = (comprovanteArquivoId: string): object => ({ ...INTEGRAL, comprovanteArquivoId });

/** A repetição que só o livro reconhece: devolve a baixa e não grava nada. */
async function repetir({ cena, titulo, chave }: Paga, corpo: object): Promise<string> {
  await perderReserva(chave);
  const antes = await gravadoNa(cena);
  const { baixa } = registradaDe(await pagar(cena, { titulo, corpo }, { chave }));
  expect(await gravadoNa(cena)).toEqual(antes);
  return baixa.id;
}

async function repeticaoRecusada({ cena, titulo, chave }: Paga, corpo: object): Promise<unknown> {
  await perderReserva(chave);
  return recusada(cena, { titulo, corpo }, { chave });
}

describe('a mesma chave outra vez nunca anexa de novo', () => {
  it('em cache: a mesma resposta; com outro arquivo, 409', async () => {
    const { cena, titulo, chave, arquivoId, baixaId } = await pagaComArquivo();
    const antes = await gravadoNa(cena);
    const repetida = await pagar(cena, { titulo, corpo: comArquivo(arquivoId) }, { chave });
    expect(repetida.headers['idempotent-replayed']).toBe('true');
    expect(registradaDe(repetida).baixa.id).toBe(baixaId);
    expect(await gravadoNa(cena)).toEqual(antes);
    const outro = { titulo, corpo: comArquivo(await comprovanteNa(cena)) };
    expect(await recusada(cena, outro, { chave })).toMatchObject({
      status: 409,
      codigo: 'idempotencia_conflito',
    });
    expect(await auditoriasDosDocumentos(titulo.tituloId)).toHaveLength(1);
  });

  it('só pelo livro: o mesmo arquivo e sem arquivo repetem; outro arquivo é 409', async () => {
    const feita = await pagaComArquivo();
    expect(await repetir(feita, comArquivo(feita.arquivoId))).toBe(feita.baixaId);
    expect(await repetir(feita, INTEGRAL)).toBe(feita.baixaId);
    for (const outro of [await comprovanteNa(feita.cena), FANTASMA]) {
      expect(await repeticaoRecusada(feita, comArquivo(outro))).toEqual(CONFLITO);
    }
  });

  it('só pelo livro, com o arquivo já desvinculado: a mesma baixa, e ele não volta', async () => {
    const feita = await pagaComArquivo();
    const { cena, titulo, arquivoId, baixaId } = feita;
    const anexoId = await anexoDo(titulo.tituloId, arquivoId);
    expect(resultado(await tirar(cena, titulo.tituloId, { anexoId }))).toBe('200');
    expect(await repetir(feita, comArquivo(arquivoId))).toBe(baixaId);
    expect(await vinculosDe(titulo.tituloId)).toMatchObject([{ arquivo: arquivoId, ativo: false }]);
  });

  it('paga sem arquivo: com um nunca ligado é 409; com o anexado depois, a mesma baixa', async () => {
    const cena = await cenaDePagamento({}, app);
    const feita = await pagaCom(cena, INTEGRAL);
    const { titulo, baixaId } = feita;
    const arquivoId = await comprovanteNa(cena);
    expect(await repeticaoRecusada(feita, comArquivo(arquivoId))).toEqual(CONFLITO);
    const depois = { arquivoId, movimentacaoId: baixaId };
    expect(resultado(await comprovar(cena, titulo.tituloId, depois))).toBe('201');
    expect(await repetir(feita, comArquivo(arquivoId))).toBe(baixaId);
  });

  it('a chave da baixa A com o arquivo ligado à baixa B do mesmo título → 409', async () => {
    const cena = await cenaDePagamento({}, app);
    const parcial = { valorPago: '400.00' };
    const deA = await comprovanteNa(cena);
    const a = await pagaCom(cena, { ...parcial, comprovanteArquivoId: deA });
    const deB = await comprovanteNa(cena);
    const naVersaoDeB = { ...a.titulo, versao: a.titulo.versao + 1 };
    await pagarOk(cena, naVersaoDeB, { ...parcial, comprovanteArquivoId: deB });
    expect(await repeticaoRecusada(a, { ...parcial, comprovanteArquivoId: deB })).toEqual(CONFLITO);
    expect(await repetir(a, { ...parcial, comprovanteArquivoId: deA })).toBe(a.baixaId);
  });
});

/** Só falha se o comprovante já entrou na mesma transação. */
const FALHA_COM_ANEXO = `if exists (select 1 from titulo_anexos where organizacao_id = new.organizacao_id)
  then raise exception 'falha do teste'; end if`;

describe('RN-18: falha depois do anexo desfaz a baixa inteira', () => {
  it.each([
    ['na auditoria do anexo', 'before insert on auditoria_logs'],
    ['ao baixar a parcela', 'before update on parcelas'],
    ['ao subir a versão do título', 'before update on titulos'],
  ])('%s → 500, nada gravado, e a nova tentativa paga uma vez', async (_caso, evento) => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const chave = novaChave('baixas');
    const corpo = comArquivo(await comprovanteNa(cena));
    const tentar = async (): Promise<Response> => pagar(cena, { titulo, corpo }, { chave });
    const recusa = await comGatilho(cena.empresa, { evento, corpo: FALHA_COM_ANEXO }, async () =>
      semGravar(cena, tentar),
    );
    expect(recusa).toEqual({ status: 500, codigo: 'erro_interno', detalhes: {} });
    expect(await reservasDa(chave)).toBe(0);

    const { baixa } = registradaDe(await tentar());
    expect(await vinculosDe(titulo.tituloId)).toMatchObject([{ baixa: baixa.id, ativo: true }]);
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
    expect(await saldoDe(cena.contaId)).toBe('9000.00');
  });
});
