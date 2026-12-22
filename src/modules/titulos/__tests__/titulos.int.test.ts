// S4.3 · POST /titulos: caminho feliz e as conferências principais no Postgres real (smoke do
// backend). As bordas, o 403 por papel, a idempotência e a corrida ficam com o QA.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { linhaBancaria } from '../../../domain/titulos/__tests__/montar-linha.js';
import {
  auditoriasDo,
  corpoSimples,
  criar,
  referencias,
  tituloDe,
  titulosDaEmpresa,
} from './cenario-de-titulos.js';

afterAll(encerrarTudo);

const BASE_DO_PARCELAMENTO = {
  modo: 'partes_iguais',
  quantidade: 1,
  primeiroVencimento: '2027-01-15',
  intervalo: { unidade: 'meses', quantidade: 1 },
};

describe('POST /titulos', () => {
  it('RN-06: 3 parcelas de 10000 (3333 · 3333 · 3334), rateio 66.6667/33.3333 com centro, conta e encargos; auditado', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const corpo = {
      ...corpoSimples(ref),
      documentoNumero: 'NF 123',
      contaPrevistaId: ref.contaId,
      parcelamento: {
        modo: 'partes_iguais',
        valorTotal: '100.00',
        quantidade: 3,
        primeiroVencimento: '2027-01-31',
        intervalo: { unidade: 'meses', quantidade: 1 },
      },
      rateio: {
        modo: 'percentual',
        linhas: [
          { categoriaId: ref.categorias[0], centroDeCustoId: ref.centroId, percentual: '66.6667' },
          { categoriaId: ref.categorias[1], percentual: '33.3333' },
        ],
      },
      encargos: { multa: '2', jurosAoMes: '1', desconto: '1.00', descontoAte: '2027-01-20' },
    };

    const resposta = await criar(app, ref.sessao, corpo);

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
    const titulo = tituloDe(resposta);
    expect(titulo).toMatchObject({
      tipo: 'pagar',
      status: 'aberto',
      pessoa: { id: ref.pessoaId, nome: 'Fornecedor X' },
      competencia: '2026-12',
      valorTotal: '100.00',
      saldo: '100.00',
      criadoPor: ref.usuarioId,
      versao: 1,
      acoesPermitidas: ['editar', 'cancelar', 'anexar'],
    });
    expect(titulo.parcelas.map((p) => [p.numero, p.valor, p.vencimento, p.contaPrevistaId])).toEqual([
      [1, '33.33', '2027-01-31', ref.contaId],
      [2, '33.33', '2027-02-28', ref.contaId],
      [3, '33.34', '2027-03-31', ref.contaId],
    ]);
    expect(titulo.parcelas[0]?.encargos).toEqual({
      multa: '2.0000',
      jurosAoMes: '1.0000',
      desconto: '1.00',
      descontoAte: '2027-01-20',
    });
    expect(titulo.rateio).toEqual({
      modo: 'percentual',
      linhas: [
        {
          categoriaId: ref.categorias[0],
          centroDeCustoId: ref.centroId,
          valor: '66.67',
          percentual: '66.6667',
        },
        { categoriaId: ref.categorias[1], centroDeCustoId: null, valor: '33.33', percentual: '33.3333' },
      ],
    });
    const auditorias = await auditoriasDo(titulo.id);
    expect(auditorias.map((a) => a.acao)).toEqual(['titulo.criar']);
    expect(auditorias[0]?.depois).toMatchObject({
      valorTotal: '100.00',
      confirmouDuplicidade: false,
      rateio: { modo: 'percentual', linhas: [{ natureza: 'despesa' }, { natureza: 'despesa' }] },
    });
  });

  it('UUID em maiúsculas é o mesmo id (RFC 9562): pessoa, categoria, centro e conta → 201', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const linha = {
      categoriaId: ref.categorias[0].toUpperCase(),
      centroDeCustoId: ref.centroId.toUpperCase(),
      valor: '1500.00',
    };

    const resposta = await criar(app, ref.sessao, {
      ...corpoSimples(ref),
      pessoaId: ref.pessoaId.toUpperCase(),
      contaPrevistaId: ref.contaId.toUpperCase(),
      rateio: { modo: 'valor', linhas: [linha] },
    });

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
    const titulo = tituloDe(resposta);
    expect(titulo.rateio.linhas[0]).toMatchObject({
      categoriaId: ref.categorias[0],
      centroDeCustoId: ref.centroId,
    });
    expect([titulo.pessoa.id, titulo.parcelas[0]?.contaPrevistaId]).toEqual([ref.pessoaId, ref.contaId]);
  });

  it('RN-07b: mesma pessoa, valor e vencimento → 422 possivel_duplicidade sem gravar; confirmado → 201 e auditado', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const primeiro = tituloDe(await criar(app, ref.sessao, corpoSimples(ref)));

    const recusa = await criar(app, ref.sessao, corpoSimples(ref));

    expect(recusa.status).toBe(422);
    expect(erroDe(recusa)).toMatchObject({
      codigo: 'possivel_duplicidade',
      detalhes: {
        haMais: false,
        existentes: [
          { tituloId: primeiro.id, numero: 1, valor: '1500.00', descricao: 'Aluguel de dezembro' },
        ],
      },
    });
    expect(await titulosDaEmpresa(ref.empresa)).toBe(1);

    const confirmado = await criar(app, ref.sessao, {
      ...corpoSimples(ref),
      confirmarDuplicidade: true,
      justificativa: 'Segunda via com outra nota',
    });

    expect(confirmado.status).toBe(201);
    const auditorias = await auditoriasDo(tituloDe(confirmado).id);
    expect(auditorias.map((a) => a.acao)).toEqual(['titulo.criar', 'titulo.confirmar_duplicidade']);
    expect(auditorias[1]?.depois).toMatchObject({
      justificativa: 'Segunda via com outra nota',
      existentes: [{ tituloId: primeiro.id }],
      haMais: false,
    });
  });

  it('RN-07a: linha digitável coerente grava só dígitos; repetida → 409 linha_digitavel_duplicada', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const linha = linhaBancaria({ fator: '1692', valor: '0000150000' });
    const corpo = { ...corpoSimples(ref), linhaDigitavel: linha };

    const criado = await criar(app, ref.sessao, corpo);
    expect(criado.status, JSON.stringify(criado.body)).toBe(201);
    expect(tituloDe(criado).linhaDigitavel).toBe(linha);

    const repetida = await criar(app, ref.sessao, {
      ...corpo,
      descricao: 'Outro',
      confirmarDuplicidade: true,
      justificativa: 'Confirmo a duplicidade',
    });
    expect([repetida.status, erroDe(repetida).codigo]).toEqual([409, 'linha_digitavel_duplicada']);
  });

  it('D52 d: linha com valor diferente da parcela → 422 linha_digitavel_divergente', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const linha = linhaBancaria({ fator: '1692', valor: '0000100000' });

    const resposta = await criar(app, ref.sessao, { ...corpoSimples(ref), linhaDigitavel: linha });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'linha_digitavel_divergente',
      detalhes: { campos: ['valor'], valorDaLinha: '1000.00' },
    });
  });

  it('D52 e, f: pessoa e categoria de fora → 422 com os ids; conta inativa → 422', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const outra = await referencias(app);

    const pessoa = await criar(app, ref.sessao, { ...corpoSimples(ref), pessoaId: outra.pessoaId });
    expect(erroDe(pessoa)).toMatchObject({
      codigo: 'pessoa_inexistente',
      detalhes: { pessoaId: outra.pessoaId },
    });

    const rateio = { modo: 'valor', linhas: [{ categoriaId: outra.categorias[0], valor: '1500.00' }] };
    const categoria = await criar(app, ref.sessao, { ...corpoSimples(ref), rateio });
    expect(erroDe(categoria)).toMatchObject({
      codigo: 'categoria_inexistente',
      detalhes: { categoriaIds: [outra.categorias[0]] },
    });

    const conta = await criar(app, ref.sessao, { ...corpoSimples(ref), contaPrevistaId: outra.contaId });
    expect(erroDe(conta).codigo).toBe('conta_inexistente');
    expect(await titulosDaEmpresa(ref.empresa)).toBe(0);
  });

  it('M1: 31ª escrita no mesmo minuto pelo mesmo usuário na empresa → 429 limite_excedido; outro usuário segue', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const outro = await referencias(app);
    const corpoDe = (centavos: number): object => {
      const valor = `${String(centavos)}.00`;
      return {
        ...corpoSimples(ref),
        parcelamento: { ...BASE_DO_PARCELAMENTO, valorTotal: valor },
        rateio: { modo: 'valor', linhas: [{ categoriaId: ref.categorias[0], valor }] },
      };
    };

    for (let i = 1; i <= 30; i += 1) {
      expect((await criar(app, ref.sessao, corpoDe(i))).status).toBe(201);
    }
    const excedente = await criar(app, ref.sessao, corpoDe(31));

    expect([excedente.status, erroDe(excedente).codigo]).toEqual([429, 'limite_excedido']);
    expect(await titulosDaEmpresa(ref.empresa)).toBe(30);
    expect((await criar(app, outro.sessao, corpoSimples(outro))).status).toBe(201);
  }, 30_000);
});
