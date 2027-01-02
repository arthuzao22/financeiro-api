// S8.3b · PATCH /recorrencias/:id no Postgres real (D116, D117, D118).
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comoApp, dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { mudando, sessaoDe } from '../../../infra/db/__tests__/cenario-de-recorrencias.js';
import { encerrarTudo, entrar, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { type Referencias, referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import { referenciasExtras } from '../../titulos/__tests__/apoio-de-titulos.js';
import {
  auditoriasDa,
  bloquearEConfirmar,
  criada,
  gerarEm,
  HOJE,
  INICIO,
  ler,
  mudar,
  noBanco,
  porBaixoDe,
  type Recorrencia,
  recorrenciaDe,
  recusaDe,
  texto,
} from './apoio-das-recorrencias.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

let app: Express;
let ref: Referencias;

const editar = async (id: string, corpo: object): ReturnType<typeof mudar> =>
  mudar(app, ref.sessao, { metodo: 'patch', url: `/${id}`, corpo });

/** Edita na versão lida e confere que o GET devolve o mesmo que o PATCH. */
async function editada({ id, versao }: Recorrencia, troca: object): Promise<Recorrencia> {
  const resposta = recorrenciaDe(await editar(id, { versao, ...troca }));
  expect(recorrenciaDe(await ler(app, ref.sessao, `/${id}`))).toEqual(resposta);
  return resposta;
}

const recusada = async ({ id, versao }: Recorrencia, troca: object): Promise<unknown[]> =>
  recusaDe(await editar(id, { versao, ...troca }));

describe('campo por campo', () => {
  beforeAll(async () => {
    app = novaApp();
    ref = await referencias(app);
  });

  it('cada campo muda sozinho, e o resto fica como estava', async () => {
    const pessoaId = await referenciasExtras.outraPessoa(ref);
    const rateio = [
      { categoriaId: ref.categorias[1], centroDeCustoId: ref.centroId, percentual: '30.0000' },
      { categoriaId: ref.categorias[0], centroDeCustoId: null, percentual: '70.0000' },
    ];
    const encargos = { multa: '2.0000', jurosAoMes: '1.0000', desconto: '50.00', descontoDias: 0 };
    const fim = texto(INICIO.somarMeses(6));
    const trocas: [object, object?][] = [
      [{ pessoaId }, { pessoa: { id: pessoaId } }],
      [{ descricao: 'Aluguel da loja' }],
      [{ contaPrevistaId: ref.contaId }],
      [{ contaPrevistaId: null }],
      [{ competencia: 'mes_anterior' }],
      [{ rateio }],
      [{ encargos }],
      [{ encargos: null }],
      [{ diaDeReferencia: 10 }],
      [{ diaDeReferencia: null }],
      [{ fim }],
      [{ fim: null, ocorrenciasMax: 12 }],
      [{ ocorrenciasMax: null }],
      [{ antecedenciaDias: 15 }],
      [{ frequencia: 'personalizada', intervalo: { unidade: 'semanas', quantidade: 2 } }],
      [{ frequencia: 'anual', intervalo: null }],
    ];
    let atual = await criada(app, ref);
    for (const [troca, esperado = troca] of trocas) {
      const depois = await editada(atual, troca);
      const { pessoa } = depois;
      const gerarEmNovo = texto(INICIO.somarDias(-depois.antecedenciaDias));
      const resto = { ...atual, versao: atual.versao + 1, pessoa, gerarEm: gerarEmNovo };
      expect(depois).toMatchObject(esperado);
      expect(depois).toEqual({ ...resto, ...troca, ...('pessoaId' in troca && { pessoaId: undefined }) });
      atual = depois;
    }
  });

  it('D118 b: a próxima data vai para o início novo', async () => {
    const inicio = texto(INICIO.somarMeses(1).noDia(20));
    const depois = await editada(await criada(app, ref), { inicio });
    expect([depois.inicio, depois.proximaData]).toEqual([inicio, inicio]);
    expect(depois.valores.map((valor) => valor.vigenteDesde)).toEqual([texto(INICIO)]);
  });

  it('D118 c: início mais cedo que o primeiro valor leva o valor junto, e a auditoria mostra', async () => {
    const antes = await criada(app, ref);
    const inicio = texto(HOJE);
    const depois = await editada(antes, { inicio });
    expect(depois.valores).toMatchObject([
      { valor: '1500.00', vigenteDesde: inicio },
      { id: antes.valores[0]?.id, valor: '1500.00', vigenteDesde: texto(INICIO) },
    ]);
    const mudou = { inicio, proximaData: inicio, valores: [{ vigenteDesde: inicio }, {}], versao: 2 };
    expect((await auditoriasDa(antes.id)).at(-1)).toMatchObject({
      acao: 'recorrencia.editar',
      depois: mudou,
    });
  });

  it('pausada também se edita, e a data marcada segue a mesma regra', async () => {
    const { id } = await criada(app, ref);
    const { e } = noBanco(ref, id);
    await comoApp(sessaoDe(e), mudando(id, { status: 'pausada', proxima_data: texto(INICIO.somarMeses(2)) }));
    const pausada = recorrenciaDe(await ler(app, ref.sessao, `/${id}`));
    const depois = await editada(pausada, {
      frequencia: 'personalizada',
      intervalo: { unidade: 'meses', quantidade: 3 },
    });
    expect([depois.status, depois.proximaData]).toEqual(['pausada', texto(INICIO.somarMeses(3))]);
  });

  it('sem mudança de fato: devolve a atual sem gravar nem auditar', async () => {
    const antes = await criada(app, ref);
    const igual = { inicio: antes.inicio, encargos: null, fim: null, rateio: antes.rateio };
    expect(await editada(antes, { ...igual, descricao: ' Aluguel ' })).toEqual(antes);
    expect(await auditoriasDa(antes.id)).toHaveLength(1);
  });
});

describe('recusas, sem gravar', () => {
  beforeAll(async () => {
    app = novaApp();
    ref = await referencias(app);
  });

  it('422 nas datas, no rateio e nos encargos', async () => {
    const r = await criada(app, ref, { ocorrenciasMax: 12 });
    const invalida = (motivo: string): unknown[] => [422, 'recorrencia_invalida', { motivo }];
    const doDesconto = (motivo: string): unknown[] => [422, 'encargos_invalidos', { motivo }];
    const encargos = { multa: '0', jurosAoMes: '0', desconto: '1500.00', descontoDias: 0 };
    const linha = (percentual: string): object => ({ categoriaId: ref.categorias[0], percentual });
    const casos: [object, unknown[]][] = [
      [{ inicio: texto(HOJE.somarDias(-1)) }, invalida('inicio_no_passado')],
      [{ inicio: texto(HOJE.somarMeses(61)) }, invalida('inicio_distante')],
      [{ fim: texto(INICIO) }, invalida('fim_e_quantidade')],
      [{ frequencia: 'personalizada' }, invalida('intervalo_obrigatorio')],
      [{ encargos }, doDesconto('desconto_maior_que_parcela')],
      [
        { encargos: { ...encargos, desconto: '5', descontoDias: 1 } },
        doDesconto('desconto_antes_da_geracao'),
      ],
      [{ rateio: [linha('99')] }, [422, 'rateio_nao_fecha', {}]],
    ];
    for (const [troca, esperado] of casos) expect(await recusada(r, troca)).toEqual(esperado);
    expect(recorrenciaDe(await ler(app, ref.sessao, `/${r.id}`))).toEqual(r);
    expect(await auditoriasDa(r.id)).toHaveLength(1);
  });

  it('400: tipo, valor, campo desconhecido, só a versão e sem versão', async () => {
    const { id } = await criada(app, ref);
    const corpos = [
      { versao: 1, tipo: 'receber' },
      { versao: 1, valor: '10.00' },
      { versao: 1, organizacaoId: ref.empresa },
      { versao: 1, justificativa: 'Só a justificativa' },
      { descricao: 'Sem versão' },
    ];
    for (const corpo of corpos) {
      expect(recusaDe(await editar(id, corpo)).slice(0, 2)).toEqual([400, 'validacao']);
    }
  });

  it('D118 a: cancelada não se edita', async () => {
    const r = await criada(app, ref);
    const { e } = noBanco(ref, r.id);
    await comoApp(sessaoDe(e), mudando(r.id, { status: 'cancelada', proxima_data: null }));
    const recusa = await recusada({ ...r, versao: 2 }, { descricao: 'Outra' });
    expect(recusa).toEqual([422, 'recorrencia_nao_editavel', { status: 'cancelada' }]);
  });
});

describe('referências e títulos gerados', () => {
  beforeAll(async () => {
    app = novaApp();
    ref = await referencias(app);
  });

  it('só o que entra de novo é conferido', async () => {
    const x = referenciasExtras;
    const outra = await referencias(app);
    const r = await criada(app, ref);
    const naCategoria = (categoriaId: string): object => ({ rateio: [{ categoriaId, percentual: '100' }] });
    const casos: [string, object][] = [
      ['pessoa_inexistente', { pessoaId: outra.pessoaId }],
      ['pessoa_inativa', { pessoaId: await x.pessoaInativa(ref) }],
      ['categoria_inativa', naCategoria(await x.categoriaInativa(ref))],
      ['categoria_sintetica', naCategoria(await x.categoriaSintetica(ref))],
      ['centro_custo_inexistente', { rateio: [{ ...r.rateio[0], centroDeCustoId: outra.centroId }] }],
      ['conta_inativa', { contaPrevistaId: await x.contaInativa(ref) }],
    ];
    for (const [codigo, troca] of casos) {
      expect((await recusada(r, troca)).slice(0, 2)).toEqual([422, codigo]);
    }
  });

  it('a categoria já vinculada e desativada não trava a edição', async () => {
    const r = await criada(app, ref);
    await dono.query('update categorias set ativo = false where id = $1', [ref.categorias[0]]);
    const rateio = [
      { categoriaId: ref.categorias[0], percentual: '50' },
      { categoriaId: ref.categorias[1], percentual: '50' },
    ];
    const depois = await editada(r, { rateio });
    await dono.query('update categorias set ativo = true where id = $1', [ref.categorias[0]]);
    expect(depois.rateio.map(({ percentual }) => percentual)).toEqual(['50.0000', '50.0000']);
  });

  it('D117 e: depois do 1º título as datas não mudam; término e o resto, sim', async () => {
    const r = await criada(app, ref);
    await gerarEm(noBanco(ref, r.id), INICIO);
    const gerada = recorrenciaDe(await ler(app, ref.sessao, `/${r.id}`));
    const datas = { inicio: texto(INICIO.somarDias(1)), frequencia: 'anual', diaDeReferencia: 10 };
    const campos = ['frequencia', 'diaDeReferencia', 'inicio'];
    expect(await recusada(gerada, datas)).toEqual([422, 'recorrencia_com_titulos', { campos }]);
    const semData = [422, 'recorrencia_invalida', { motivo: 'termino_sem_proxima_data' }];
    expect(await recusada(gerada, { ocorrenciasMax: 1 })).toEqual(semData);
    expect(await recusada(gerada, { fim: texto(INICIO) })).toEqual(semData);

    const proximaData = texto(INICIO.somarMeses(1));
    const troca = { fim: proximaData, inicio: gerada.inicio, descricao: 'Última' };
    expect(await editada(gerada, troca)).toMatchObject({
      fim: proximaData,
      proximaData,
      descricao: 'Última',
    });
  });
});

describe('RN-08, RN-17 e o bloqueio', () => {
  beforeAll(async () => {
    app = novaApp();
    ref = await referencias(app);
  });

  it('RN-08: só a edição sensível registra quem editou, uma vez, e nunca quem criou', async () => {
    const joao = await criarMembro(ref.empresa, { papel: 'financeiro' });
    const sessao = await entrar(app, joao.email);
    const { id } = await criada(app, ref);
    const passos: [typeof sessao, object, string[]][] = [
      [ref.sessao, { ocorrenciasMax: 12 }, []],
      [sessao, { descricao: 'Outra', antecedenciaDias: 5, competencia: 'mes_anterior' }, []],
      [sessao, { ocorrenciasMax: 10 }, [joao.usuarioId]],
      [sessao, { rateio: [{ categoriaId: ref.categorias[1], percentual: '100' }] }, [joao.usuarioId]],
    ];
    for (const [indice, [quem, troca, editores]] of passos.entries()) {
      const corpo = { versao: indice + 1, ...troca };
      recorrenciaDe(await mudar(app, quem, { metodo: 'patch', url: `/${id}`, corpo }));
      expect((await porBaixoDe(id))?.editores).toEqual(editores);
    }
    const ultima = (await auditoriasDa(id)).at(-1);
    expect(ultima).toMatchObject({ acao: 'recorrencia.editar', usuario: joao.usuarioId });
  });

  it('D118 e: conta prevista tira só o bloqueio; campo sensível tira também a confirmação', async () => {
    const { id } = await criada(app, ref);
    await bloquearEConfirmar(noBanco(ref, id));
    const confirmadaPor = ref.usuarioId;
    const confirmada = { confirmadaPor, justificativa: 'São dois contratos' };
    const lida = recorrenciaDe(await ler(app, ref.sessao, `/${id}`));
    const comDescricao = await editada(lida, { descricao: 'Outra' });
    expect(await porBaixoDe(id)).toMatchObject({ bloqueio: 'possivel_duplicidade', ...confirmada });
    const comConta = await editada(comDescricao, { contaPrevistaId: ref.contaId });
    expect(comConta.bloqueio).toBeNull();
    expect(await porBaixoDe(id)).toMatchObject({ bloqueio: null, ...confirmada });
    await editada(comConta, { inicio: texto(INICIO.somarDias(5)) });
    expect(await porBaixoDe(id)).toMatchObject({ bloqueio: null, confirmadaPor: null, justificativa: null });
    const [, , daConta, doInicio] = await auditoriasDa(id);
    expect(daConta).toMatchObject({
      antes: { bloqueio: 'possivel_duplicidade' },
      depois: { bloqueio: null },
    });
    expect(doInicio).toMatchObject({
      antes: { duplicidadeConfirmadaPor: confirmadaPor },
      depois: { duplicidadeConfirmadaPor: null },
    });
  });

  it('RN-17: a receber, voltar o início para quando valia menos exige justificativa', async () => {
    const r = await criada(app, ref, { tipo: 'receber', valor: '100.00' });
    const corpo = { versao: 1, valor: '1500.00', vigenteDesde: texto(INICIO.somarMeses(1)) };
    const url = `/${r.id}`;
    const incluido = await mudar(app, ref.sessao, { metodo: 'post', url: `${url}/valores`, corpo });
    expect(incluido.status).toBe(201);
    const depois = { versao: 2, inicio: corpo.vigenteDesde };
    expect((await mudar(app, ref.sessao, { metodo: 'patch', url, corpo: depois })).status).toBe(200);
    const volta = { versao: 3, inicio: texto(INICIO) };
    const recusa = recusaDe(await mudar(app, ref.sessao, { metodo: 'patch', url, corpo: volta }));
    const detalhes = { minimo: 10, motivos: ['valor_reduzido'] };
    expect(recusa).toEqual([422, 'justificativa_obrigatoria', detalhes]);
    const justificada = { ...volta, justificativa: 'Contrato começa antes' };
    const aceita = await mudar(app, ref.sessao, { metodo: 'patch', url, corpo: justificada });
    expect(recorrenciaDe(aceita).valorAtual).toBe('100.00');
  });

  it('RN-17: a receber, aumentar o desconto ou o prazo dele exige justificativa, que fica na auditoria', async () => {
    const encargos = { multa: '0', jurosAoMes: '0', desconto: '50', descontoDias: 5 };
    const r = await criada(app, ref, { tipo: 'receber', antecedenciaDias: 10, encargos });
    const motivos = ['desconto_criado_ou_aumentado'];
    for (const troca of [{ desconto: '50.01' }, { descontoDias: 4 }, { desconto: '10', descontoDias: 0 }]) {
      const recusa = await recusada(r, { encargos: { ...encargos, ...troca }, justificativa: 'curta' });
      expect(recusa).toEqual([422, 'justificativa_obrigatoria', { minimo: 10, motivos }]);
    }
    const menor = await editada(r, { encargos: { ...encargos, desconto: '40', descontoDias: 6 } });
    const justificativa = 'Cliente antigo, acordo de janeiro';
    await editada(menor, { encargos, justificativa });
    expect((await auditoriasDa(r.id)).at(-1)).toMatchObject({
      antes: { encargos: { desconto: '40.00', descontoDias: 6 }, versao: 2 },
      depois: { encargos: { desconto: '50.00', descontoDias: 5 }, versao: 3, justificativa },
    });
  });
});
