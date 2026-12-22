// S4.3 · POST /titulos: bordas no Postgres real. Acesso (papéis, sessão, CSRF), referências
// recusadas sem gravar nada, linha digitável L1–L11 (coerência com a parcela), competência e estado
// inicial C1–C6 (C4/C5 com o relógio fixo, no fuso da empresa), encargos e parcelamento/rateio pela
// rota (DTO com as strings exatas) e a auditoria `titulo.criar` com a natureza por linha do rateio.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  linhaBancaria,
  linhaDeArrecadacao,
  trocarDigito,
} from '../../../domain/titulos/__tests__/montar-linha.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { banco, encerrarTudo, entrar, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  contagensDa,
  corpoDe,
  criarPeloService,
  NADA,
  referenciasExtras,
  serviceDeTitulos,
} from './apoio-de-titulos.js';
import { auditoriasDo, corpoSimples, criar, ROTA, referencias, tituloDe } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('Acesso a POST /titulos', () => {
  it.each([['leitura'], ['aprovador']] as const)(
    'papel %s (sem titulos.criar) → 403 sem_permissao; nada gravado',
    async (papel) => {
      const app = novaApp();
      const ref = await referencias(app);
      const membro = await criarMembro(ref.empresa, { papel });
      const sessao = await entrar(app, membro.email);

      const resposta = await criar(app, sessao, corpoSimples(ref));

      expect([resposta.status, erroDe(resposta).codigo]).toEqual([403, 'sem_permissao']);
      expect(await contagensDa(ref.empresa)).toEqual(NADA);
    },
  );

  it('Operador cria (sem cancelar: acoesPermitidas só editar); Financeiro → editar e cancelar', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const operador = await criarMembro(ref.empresa, { papel: 'operador' });
    const financeiro = await criarMembro(ref.empresa, { papel: 'financeiro' });

    const peloOperador = await criar(app, await entrar(app, operador.email), corpoSimples(ref));
    const peloFinanceiro = await criar(app, await entrar(app, financeiro.email), {
      ...corpoSimples(ref),
      parcelamento: { modo: 'manual', parcelas: [{ valor: '1500.00', vencimento: '2027-02-15' }] },
    });

    expect(peloOperador.status).toBe(201);
    expect(tituloDe(peloOperador)).toMatchObject({
      criadoPor: operador.usuarioId,
      acoesPermitidas: ['editar', 'anexar'],
    });
    // S4.8: sem o módulo fiscal na empresa, sem registrar_nota_fiscal.
    expect(tituloDe(peloFinanceiro).acoesPermitidas).toEqual(['editar', 'cancelar', 'anexar']);
  });

  it('sem sessão → 401; sem CSRF → 403 csrf_invalido; sem Idempotency-Key → 400', async () => {
    const app = novaApp();
    const ref = await referencias(app);

    const semSessao = await request(app).post(ROTA).send(corpoSimples(ref));
    const semCsrf = await request(app)
      .post(ROTA)
      .set('Cookie', `sid=${ref.sessao.sid}`)
      .set('Idempotency-Key', 'titulos-sem-csrf')
      .send(corpoSimples(ref));
    const semChave = await request(app)
      .post(ROTA)
      .set('Cookie', `sid=${ref.sessao.sid}`)
      .set('X-CSRF-Token', ref.sessao.csrf)
      .send(corpoSimples(ref));

    expect(semSessao.status).toBe(401);
    expect([semCsrf.status, erroDe(semCsrf).codigo]).toEqual([403, 'csrf_invalido']);
    expect([semChave.status, erroDe(semChave).codigo]).toEqual([400, 'idempotency_key_obrigatoria']);
    expect(await contagensDa(ref.empresa)).toEqual(NADA);
  });

  it('D52 l: empresa sem assinatura cria (contas a pagar e a receber sempre ativos)', async () => {
    const app = novaApp();
    const ref = await referencias(app);

    const pagar = await criar(app, ref.sessao, corpoSimples(ref));
    const receber = await criar(app, ref.sessao, { ...corpoSimples(ref), tipo: 'receber' });

    expect([pagar.status, receber.status]).toEqual([201, 201]);
  });

  it('campo desconhecido no corpo (status, organizacaoId) → 400 e nada gravado', async () => {
    const app = novaApp();
    const ref = await referencias(app);

    const status = await criar(app, ref.sessao, { ...corpoSimples(ref), status: 'liquidado' });
    const empresa = await criar(app, ref.sessao, { ...corpoSimples(ref), organizacaoId: ref.empresa });

    expect([status.status, empresa.status]).toEqual([400, 400]);
    expect(await contagensDa(ref.empresa)).toEqual(NADA);
  });
});

describe('Referências do título (D52 e, f): recusadas sem gravar nada', () => {
  it('C6: pessoa inativa → 422 pessoa_inativa com o id', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const inativa = await referenciasExtras.pessoaInativa(ref);

    const resposta = await criar(app, ref.sessao, { ...corpoSimples(ref), pessoaId: inativa });

    expect(erroDe(resposta)).toMatchObject({ codigo: 'pessoa_inativa', detalhes: { pessoaId: inativa } });
    expect(resposta.status).toBe(422);
    expect(await contagensDa(ref.empresa)).toEqual(NADA);
  });

  it('categoria inativa / sintética → 422 categoria_inativa / categoria_sintetica com os ids', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const inativa = await referenciasExtras.categoriaInativa(ref);
    const sintetica = await referenciasExtras.categoriaSintetica(ref);
    const comCategoria = (categoriaId: string): object => ({
      ...corpoSimples(ref),
      rateio: { modo: 'valor', linhas: [{ categoriaId, valor: '1500.00' }] },
    });

    const r1 = await criar(app, ref.sessao, comCategoria(inativa));
    const r2 = await criar(app, ref.sessao, comCategoria(sintetica));

    expect(erroDe(r1)).toMatchObject({ codigo: 'categoria_inativa', detalhes: { categoriaIds: [inativa] } });
    expect(erroDe(r2)).toMatchObject({
      codigo: 'categoria_sintetica',
      detalhes: { categoriaIds: [sintetica] },
    });
    expect(await contagensDa(ref.empresa)).toEqual(NADA);
  });

  it('centro inativo / de outra empresa → 422 centro_custo_inativo / centro_custo_inexistente', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const outra = await referencias(app);
    const inativo = await referenciasExtras.centroInativo(ref);
    const comCentro = (centroDeCustoId: string): object => ({
      ...corpoSimples(ref),
      rateio: {
        modo: 'valor',
        linhas: [{ categoriaId: ref.categorias[0], centroDeCustoId, valor: '1500.00' }],
      },
    });

    const r1 = await criar(app, ref.sessao, comCentro(inativo));
    const r2 = await criar(app, ref.sessao, comCentro(outra.centroId));

    expect(erroDe(r1)).toMatchObject({
      codigo: 'centro_custo_inativo',
      detalhes: { centroDeCustoIds: [inativo] },
    });
    expect(erroDe(r2)).toMatchObject({
      codigo: 'centro_custo_inexistente',
      detalhes: { centroDeCustoIds: [outra.centroId] },
    });
    expect(await contagensDa(ref.empresa)).toEqual(NADA);
  });

  it('conta prevista inativa → 422 conta_inativa; nada gravado', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const inativa = await referenciasExtras.contaInativa(ref);

    const resposta = await criar(app, ref.sessao, { ...corpoSimples(ref), contaPrevistaId: inativa });

    expect(erroDe(resposta)).toMatchObject({
      codigo: 'conta_inativa',
      detalhes: { contaPrevistaId: inativa },
    });
    expect(await contagensDa(ref.empresa)).toEqual(NADA);
  });

  it('pessoaId que não existe em lugar nenhum → 422 pessoa_inexistente', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const fantasma = '019b0000-0000-7000-8000-0000000000ff';

    const resposta = await criar(app, ref.sessao, { ...corpoSimples(ref), pessoaId: fantasma });

    expect(erroDe(resposta)).toMatchObject({
      codigo: 'pessoa_inexistente',
      detalhes: { pessoaId: fantasma },
    });
  });
});

/** Boleto do banco 001 com o fator e o valor (10 dígitos, centavos) dados. */
const boleto = (fator: string, valor: string): string => linhaBancaria({ fator, valor });
/** Fator 1746 = 10/03/2027 (ciclo atual). */
const MARCO = '1746';

describe('Linha digitável coerente com a parcela única (D52 d; RN-07a)', () => {
  it('L1: boleto de 1500.00 com fator de 10/03/2027 e parcela igual → 201, gravada só com dígitos', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const linha = boleto(MARCO, '0000150000');

    const resposta = await criar(app, ref.sessao, {
      ...corpoDe(ref, '1500.00', '2027-03-10'),
      linhaDigitavel: linha,
    });

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
    expect(tituloDe(resposta).linhaDigitavel).toBe(linha);
  });

  it('L2/L3/L4: diverge no valor, no vencimento ou nos dois → 422 com os campos e o lido; a linha não volta', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const linha = boleto(MARCO, '0000150000');

    const valor = await criar(app, ref.sessao, {
      ...corpoDe(ref, '1500.01', '2027-03-10'),
      linhaDigitavel: linha,
    });
    const venc = await criar(app, ref.sessao, {
      ...corpoDe(ref, '1500.00', '2027-03-11'),
      linhaDigitavel: linha,
    });
    const dois = await criar(app, ref.sessao, {
      ...corpoDe(ref, '1500.01', '2027-03-11'),
      linhaDigitavel: linha,
    });

    expect(erroDe(valor)).toMatchObject({
      codigo: 'linha_digitavel_divergente',
      detalhes: { campos: ['valor'], valorDaLinha: '1500.00' },
    });
    expect(erroDe(venc).detalhes).toEqual({ campos: ['vencimento'], vencimentoDaLinha: '2027-03-10' });
    expect(erroDe(dois).detalhes).toEqual({
      campos: ['valor', 'vencimento'],
      valorDaLinha: '1500.00',
      vencimentoDaLinha: '2027-03-10',
    });
    for (const r of [valor, venc, dois]) {
      expect(r.status).toBe(422);
      expect(JSON.stringify(r.body)).not.toContain(linha);
    }
    expect(await contagensDa(ref.empresa)).toEqual(NADA);
  });

  it('L5/L6: valor zerado confere só o vencimento; fator 0000 confere só o valor', async () => {
    const app = novaApp();
    const ref = await referencias(app);

    const semValor = await criar(app, ref.sessao, {
      ...corpoDe(ref, '777.00', '2027-03-11'),
      linhaDigitavel: boleto(MARCO, '0000000000'),
    });
    const semVencimento = await criar(app, ref.sessao, {
      ...corpoDe(ref, '1500.01', '2030-01-01'),
      linhaDigitavel: boleto('0000', '0000150000'),
    });
    const ok = await criar(app, ref.sessao, {
      ...corpoDe(ref, '1500.00', '2030-01-01'),
      linhaDigitavel: boleto('0000', '0000150000'),
    });

    expect(erroDe(semValor).detalhes).toEqual({ campos: ['vencimento'], vencimentoDaLinha: '2027-03-10' });
    expect(erroDe(semVencimento).detalhes).toEqual({ campos: ['valor'], valorDaLinha: '1500.00' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  });

  it('L7/L8: arrecadação com valor (3º dígito 6) confere só o valor; 3º dígito 7 não confere nada', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const comValor = linhaDeArrecadacao({ identificador: '6', valor: '00000123450' });
    const semValor = linhaDeArrecadacao({ identificador: '7', valor: '00000123450' });

    const diverge = await criar(app, ref.sessao, {
      ...corpoDe(ref, '1234.51', '2027-03-10'),
      linhaDigitavel: comValor,
    });
    const confere = await criar(app, ref.sessao, {
      ...corpoDe(ref, '1234.50', '2027-03-10'),
      linhaDigitavel: comValor,
    });
    const livre = await criar(app, ref.sessao, {
      ...corpoDe(ref, '1.00', '2027-04-10'),
      linhaDigitavel: semValor,
    });

    expect(erroDe(diverge).detalhes).toEqual({ campos: ['valor'], valorDaLinha: '1234.50' });
    expect(confere.status, JSON.stringify(confere.body)).toBe(201);
    expect(livre.status, JSON.stringify(livre.body)).toBe(201);
  });

  it('L9: linha com 2 parcelas → 400 em linhaDigitavel', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const corpo = {
      ...corpoDe(ref, '1500.00', '2027-03-10'),
      parcelamento: {
        modo: 'manual',
        parcelas: [
          { valor: '750.00', vencimento: '2027-03-10' },
          { valor: '750.00', vencimento: '2027-04-10' },
        ],
      },
      linhaDigitavel: boleto(MARCO, '0000150000'),
    };

    const resposta = await criar(app, ref.sessao, corpo);

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).detalhes).toMatchObject({ campos: [{ caminho: 'linhaDigitavel' }] });
  });

  it('L10: DV errado → 422 linha_digitavel_invalida sem devolver a linha', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const errada = trocarDigito(boleto(MARCO, '0000150000'), 2);

    const resposta = await criar(app, ref.sessao, {
      ...corpoDe(ref, '1500.00', '2027-03-10'),
      linhaDigitavel: errada,
    });

    expect([resposta.status, erroDe(resposta).codigo]).toEqual([422, 'linha_digitavel_invalida']);
    expect(JSON.stringify(resposta.body)).not.toContain(errada);
    expect(await contagensDa(ref.empresa)).toEqual(NADA);
  });

  it('L11: com pontos e espaços é aceita e gravada só com dígitos', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const d = boleto(MARCO, '0000150000');
    const formatada = `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10, 15)}.${d.slice(15, 21)} ${d.slice(21, 26)}.${d.slice(26, 32)} ${d.slice(32, 33)} ${d.slice(33)}`;

    const resposta = await criar(app, ref.sessao, {
      ...corpoDe(ref, '1500.00', '2027-03-10'),
      linhaDigitavel: formatada,
    });

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
    expect(tituloDe(resposta).linhaDigitavel).toBe(d);
  });
});

describe('Parcelamento, rateio e encargos pela rota (RN-06, D52 b, i): DTO com as strings exatas', () => {
  it('RN-06 C1 C3 E8: manual em abril e maio com competência 2027-03 → parcelas abertas, sem baixa, sem encargos', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const corpo = {
      ...corpoDe(ref, '100.00', '2027-04-10'),
      parcelamento: {
        modo: 'manual',
        parcelas: [
          { valor: '60.00', vencimento: '2027-05-10' },
          { valor: '40.00', vencimento: '2027-04-10' },
        ],
      },
      rateio: { modo: 'valor', linhas: [{ categoriaId: ref.categorias[0], valor: '100.00' }] },
    };

    const titulo = tituloDe(await criar(app, ref.sessao, corpo));

    expect(titulo).toMatchObject({
      competencia: '2027-03',
      status: 'aberto',
      valorTotal: '100.00',
      valorBaixado: '0.00',
      saldo: '100.00',
      linhaDigitavel: null,
      documentoNumero: null,
      aprovadoEm: null,
      canceladoMotivo: null,
      versao: 1,
    });
    expect(titulo.parcelas).toEqual([
      expect.objectContaining({ numero: 1, valor: '40.00', vencimento: '2027-04-10', saldo: '40.00' }),
      expect.objectContaining({ numero: 2, valor: '60.00', vencimento: '2027-05-10', saldo: '60.00' }),
    ]);
    for (const parcela of titulo.parcelas) {
      expect(parcela).toMatchObject({
        status: 'aberta',
        valorBaixado: '0.00',
        vencida: false,
        dataProgramada: null,
        contaPrevistaId: null,
        versao: 1,
        encargos: { multa: '0.0000', jurosAoMes: '0.0000', desconto: '0.00', descontoAte: null },
      });
    }
    expect(titulo.rateio).toEqual({
      modo: 'valor',
      linhas: [{ categoriaId: ref.categorias[0], centroDeCustoId: null, valor: '100.00', percentual: null }],
    });
  });

  it('D52 i E1/E9: 100.00 em 3 com desconto 33.32 até 05/03, multa 2 e juros 1 → iguais nas 3 parcelas', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const corpo = {
      ...corpoDe(ref, '100.00', '2027-03-10'),
      parcelamento: {
        modo: 'partes_iguais',
        valorTotal: '100.00',
        quantidade: 3,
        primeiroVencimento: '2027-03-10',
        intervalo: { unidade: 'meses', quantidade: 1 },
      },
      encargos: { multa: '2', jurosAoMes: '1', desconto: '33.32', descontoAte: '2027-03-05' },
    };

    const titulo = tituloDe(await criar(app, ref.sessao, corpo));

    expect(titulo.parcelas.map((p) => [p.valor, p.vencimento])).toEqual([
      ['33.33', '2027-03-10'],
      ['33.33', '2027-04-10'],
      ['33.34', '2027-05-10'],
    ]);
    expect(titulo.parcelas.map((p) => p.encargos)).toEqual(
      Array(3).fill({ multa: '2.0000', jurosAoMes: '1.0000', desconto: '33.32', descontoAte: '2027-03-05' }),
    );
  });

  it('D52 i E2/E5: desconto que não cabe numa parcela → 422 encargos_invalidos com a parcela; nada gravado', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const corpo = {
      ...corpoDe(ref, '60.00', '2027-03-10'),
      parcelamento: {
        modo: 'manual',
        parcelas: [
          { valor: '50.00', vencimento: '2027-03-10' },
          { valor: '10.00', vencimento: '2027-04-10' },
        ],
      },
      encargos: { multa: '0', jurosAoMes: '0', desconto: '20.00', descontoAte: '2027-03-01' },
    };

    const resposta = await criar(app, ref.sessao, corpo);

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'encargos_invalidos',
      detalhes: { motivo: 'desconto_maior_que_parcela', parcela: 2 },
    });
    expect(await contagensDa(ref.empresa)).toEqual(NADA);
  });

  it('RN-06 P4/R3/R8: recusas do domínio pela rota → 422 com o código; nada gravado', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const iguais = {
      modo: 'partes_iguais',
      valorTotal: '0.02',
      quantidade: 3,
      primeiroVencimento: '2027-03-10',
      intervalo: { unidade: 'meses', quantidade: 1 },
    };
    const pct = (a: string, b: string): object => ({
      modo: 'percentual',
      linhas: [
        { categoriaId: ref.categorias[0], percentual: a },
        { categoriaId: ref.categorias[1], percentual: b },
      ],
    });

    const p4 = await criar(app, ref.sessao, { ...corpoDe(ref, '0.02', '2027-03-10'), parcelamento: iguais });
    const r3 = await criar(app, ref.sessao, {
      ...corpoDe(ref, '0.01', '2027-03-10'),
      rateio: pct('66.6667', '33.3333'),
    });
    const r8 = await criar(app, ref.sessao, {
      ...corpoDe(ref, '100.00', '2027-03-10'),
      rateio: pct('50', '49.9999'),
    });

    expect(erroDe(p4)).toMatchObject({
      codigo: 'parcelamento_invalido',
      detalhes: { motivo: 'parcela_sem_valor' },
    });
    expect(erroDe(r3).codigo).toBe('rateio_linha_sem_valor');
    expect(erroDe(r8).codigo).toBe('rateio_nao_fecha');
    for (const r of [p4, r3, r8]) expect(r.status).toBe(422);
    expect(await contagensDa(ref.empresa)).toEqual(NADA);
  });

  it('RN-06 R1/R16 + D52 c: rateio percentual sobre o total de 3 parcelas; auditoria com a natureza por linha', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const receita = await referenciasExtras.categoriaDeReceita(ref);
    const corpo = {
      ...corpoDe(ref, '100.00', '2027-03-10'),
      parcelamento: {
        modo: 'partes_iguais',
        valorTotal: '100.00',
        quantidade: 3,
        primeiroVencimento: '2027-03-10',
        intervalo: { unidade: 'meses', quantidade: 1 },
      },
      rateio: {
        modo: 'percentual',
        linhas: [
          { categoriaId: ref.categorias[0], centroDeCustoId: ref.centroId, percentual: '66.6667' },
          { categoriaId: receita, percentual: '33.3333' },
        ],
      },
    };

    const titulo = tituloDe(await criar(app, ref.sessao, corpo));
    const [auditoria] = await auditoriasDo(titulo.id);

    expect(titulo.rateio.linhas.map((l) => [l.valor, l.percentual])).toEqual([
      ['66.67', '66.6667'],
      ['33.33', '33.3333'],
    ]);
    expect(auditoria?.acao).toBe('titulo.criar');
    expect(auditoria?.depois).toEqual({
      tipo: 'pagar',
      status: 'aberto',
      pessoaId: ref.pessoaId,
      descricao: 'Compra de insumos',
      documentoNumero: null,
      linhaDigitavel: null,
      competencia: '2027-03',
      valorTotal: '100.00',
      versao: 1,
      confirmouDuplicidade: false,
      alcada: 'modulo_desligado',
      parcelas: titulo.parcelas.map((p) => ({
        id: p.id,
        numero: p.numero,
        valor: p.valor,
        vencimento: p.vencimento,
        contaPrevistaId: null,
        multa: '0.0000',
        jurosAoMes: '0.0000',
        desconto: '0.00',
        descontoAte: null,
      })),
      rateio: {
        modo: 'percentual',
        linhas: [
          {
            categoriaId: ref.categorias[0],
            natureza: 'despesa',
            centroDeCustoId: ref.centroId,
            valor: '66.67',
            percentual: '66.6667',
          },
          {
            categoriaId: receita,
            natureza: 'receita',
            centroDeCustoId: null,
            valor: '33.33',
            percentual: '33.3333',
          },
        ],
      },
    });
  });

  it('competência gravada no dia 1 do mês; criado_por é o usuário da sessão', async () => {
    const app = novaApp();
    const ref = await referencias(app);

    const titulo = tituloDe(await criar(app, ref.sessao, corpoSimples(ref)));

    const [linha] = await banco.comSistema(
      async (tx) => tx.$queryRaw<{ competencia: string; criado_por: string }[]>`
        SELECT competencia::text AS competencia, criado_por::text AS criado_por FROM titulos WHERE id = ${titulo.id}::uuid`,
    );
    expect(linha).toEqual({ competencia: '2026-12-01', criado_por: ref.usuarioId });
  });
});

describe('"Hoje" no fuso da empresa (C4, C5; relógio fixo no service)', () => {
  it('C4: parcela de 16/12/2026 criada em 16/12 às 23h30 de São Paulo (02h30 UTC do dia 17) → não vencida', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const service = serviceDeTitulos({ agora: () => new Date('2026-12-17T02:30:00Z') });

    const titulo = await criarPeloService(service, ref, corpoDe(ref, '100.00', '2026-12-16'));

    expect(titulo.parcelas.map((p) => [p.vencimento, p.vencida, p.status])).toEqual([
      ['2026-12-16', false, 'aberta'],
    ]);
  });

  it('C4: à meia-noite de São Paulo (03h00 UTC do dia 17) a mesma parcela já está vencida', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const service = serviceDeTitulos({ agora: () => new Date('2026-12-17T03:00:00Z') });

    const titulo = await criarPeloService(service, ref, corpoDe(ref, '100.00', '2026-12-16'));

    expect(titulo.parcelas[0]?.vencida).toBe(true);
  });

  it('C5: parcela de 01/12/2026 criada em 17/12/2026 → 201, vencida true e status aberta', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const service = serviceDeTitulos({ agora: () => new Date('2026-12-17T15:00:00Z') });

    const titulo = await criarPeloService(service, ref, corpoDe(ref, '100.00', '2026-12-01'));

    expect(titulo.parcelas.map((p) => [p.vencida, p.status, p.saldo])).toEqual([[true, 'aberta', '100.00']]);
    expect(titulo.status).toBe('aberto');
  });

  it('L1 com hoje fixo em 17/12/2026: fator 1746 é 10/03/2027 (ciclo mais próximo de hoje)', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const service = serviceDeTitulos({ agora: () => new Date('2026-12-17T15:00:00Z') });
    const linha = boleto(MARCO, '0000150000');

    const titulo = await criarPeloService(service, ref, {
      ...corpoDe(ref, '1500.00', '2027-03-10'),
      linhaDigitavel: linha,
    });

    expect(titulo.linhaDigitavel).toBe(linha);
  });
});
