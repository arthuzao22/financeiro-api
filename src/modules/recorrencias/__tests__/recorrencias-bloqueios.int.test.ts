// S8.4 · o que bloqueia a geração, o aviso e como ela volta (D115 b; D120 e, f, g; RN-07b).
import type { Express } from 'express';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { comoApp, dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { sessaoDe } from '../../../infra/db/__tests__/cenario-de-recorrencias.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { existente } from '../../titulos/__tests__/apoio-de-titulos.js';
import { type Referencias, referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  agindo,
  criada,
  HOJE,
  INICIO,
  mudar,
  noBanco,
  porBaixoDe,
  type Recorrencia,
  recorrenciaDe,
  texto,
} from './apoio-das-recorrencias.js';
import {
  ativar,
  auditadasEm,
  avisosNa,
  datasDa,
  geradosDa,
  gerarNoDia,
  pedidosDa,
  situacaoDa,
  titulosNa,
} from './apoio-da-geracao.js';

const app: Express = novaApp();
let ref: Referencias;
beforeEach(async () => {
  ref = await referencias(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const DATA = texto(INICIO);
const SEGUINTE = texto(INICIO.somarMeses(1));
const acoesDe = async (id: string): Promise<unknown[]> => (await auditadasEm(id)).map(({ acao }) => acao);

/** A recorrência bloqueada por um título igual já lançado. */
async function duplicada(): Promise<Recorrencia> {
  const r = await criada(app, ref, { descricao: 'Aluguel da loja' });
  await existente(ref, { valor: '1500.00', vencimento: DATA });
  await gerarNoDia(ref, r.id, INICIO);
  return r;
}

describe('possível duplicidade (RN-07b)', () => {
  it('nada do título fica; bloqueia, audita e avisa uma vez; o job não tenta de novo', async () => {
    const operador = await criarMembro(ref.empresa, { papel: 'operador' });
    const financeiro = await criarMembro(ref.empresa, { papel: 'financeiro' });
    const r = await duplicada();
    const bloqueada = {
      status: 'ativa',
      geradas: 0,
      proxima: DATA,
      bloqueio: 'possivel_duplicidade',
      versao: 2,
    };
    expect(await situacaoDa(r.id)).toEqual(bloqueada);
    await gerarNoDia(ref, r.id, INICIO.somarMeses(3));
    expect(await situacaoDa(r.id)).toEqual(bloqueada);
    expect(await titulosNa(ref)).toBe(1);
    expect(await auditadasEm(r.id)).toEqual([
      {
        acao: 'recorrencia.bloquear',
        usuario: null,
        antes: { bloqueio: null, versao: 1 },
        depois: {
          bloqueio: 'possivel_duplicidade',
          versao: 2,
          data: DATA,
          recusa: 'possivel_duplicidade',
        },
      },
    ]);
    const avisos = await avisosNa(ref);
    expect(avisos.map(({ usuario }) => usuario).sort()).toEqual([ref.usuarioId, financeiro.usuarioId].sort());
    expect(avisos.some(({ usuario }) => usuario === operador.usuarioId)).toBe(false);
    const dia = DATA.split('-').reverse().join('/');
    expect(avisos[0]).toMatchObject({
      titulo: `Recorrência "Aluguel da loja": o título de ${dia} não foi gerado`,
      dados: { recorrenciaId: r.id, data: DATA, codigo: 'possivel_duplicidade' },
    });
    expect(JSON.stringify(avisos)).not.toContain('1500');
  });

  it('confirmar já no prazo pede a geração na hora', async () => {
    const r = await criada(app, ref, { antecedenciaDias: 90 });
    await existente(ref, { valor: '1500.00', vencimento: DATA });
    await gerarNoDia(ref, r.id, HOJE);
    expect(await pedidosDa(r.id)).toBe(1);
    const confirmar = { versao: 2, data: DATA, justificativa: 'São dois contratos' };
    recorrenciaDe(await agindo(app, ref)(r.id, 'confirmar-duplicidade', confirmar));
    expect(await pedidosDa(r.id)).toBe(2);
  });

  it('confirmada: gera, e a auditoria do título leva quem confirmou e por quê', async () => {
    const r = await duplicada();
    const justificativa = 'São dois contratos';
    const confirmar = { versao: 2, data: DATA, justificativa };
    recorrenciaDe(await agindo(app, ref)(r.id, 'confirmar-duplicidade', confirmar));
    await gerarNoDia(ref, r.id, INICIO);
    const [titulo] = await geradosDa(r.id);
    expect(titulo?.data).toBe(DATA);
    expect(await auditadasEm(titulo?.id ?? '')).toMatchObject([
      { acao: 'titulo.criar', usuario: null, depois: { confirmouDuplicidade: true } },
      {
        acao: 'titulo.confirmar_duplicidade',
        usuario: null,
        depois: { justificativa, confirmadaPor: ref.usuarioId, existentes: [{ valor: '1500.00' }] },
      },
    ]);
    expect(await porBaixoDe(r.id)).toMatchObject({
      bloqueio: null,
      confirmadaPor: null,
      justificativa: null,
    });
    // Vale só para aquela data.
    await existente(ref, { valor: '1500.00', vencimento: SEGUINTE });
    await gerarNoDia(ref, r.id, INICIO.somarMeses(1));
    expect(await situacaoDa(r.id)).toMatchObject({ geradas: 1, bloqueio: 'possivel_duplicidade' });
  });

  it('pulada: segue na seguinte', async () => {
    const r = await duplicada();
    const pular = { versao: 2, data: DATA, justificativa: 'Já foi lançado à mão' };
    recorrenciaDe(await agindo(app, ref)(r.id, 'pular', pular));
    expect(await pedidosDa(r.id)).toBe(0);
    await gerarNoDia(ref, r.id, INICIO.somarMeses(1));
    expect(await datasDa(r.id)).toEqual([SEGUINTE]);
  });

  it('só a conta prevista mudou: tenta, bloqueia de novo e não repete o aviso (D118 e)', async () => {
    const r = await duplicada();
    const corpo = { versao: 2, contaPrevistaId: ref.contaId };
    recorrenciaDe(await mudar(app, ref.sessao, { metodo: 'patch', url: `/${r.id}`, corpo }));
    await gerarNoDia(ref, r.id, INICIO);
    expect(await situacaoDa(r.id)).toMatchObject({ bloqueio: 'possivel_duplicidade', versao: 4 });
    expect(await avisosNa(ref)).toHaveLength(1);
  });

  it('o mesmo título em outra empresa não conta', async () => {
    const outra = await referencias(app);
    await existente(outra, { valor: '1500.00', vencimento: DATA });
    const r = await criada(app, ref);
    await gerarNoDia(ref, r.id, INICIO);
    expect(await datasDa(r.id)).toEqual([DATA]);
  });
});

describe('cadastro que não serve mais (D120 f)', () => {
  it.each(['pessoa', 'categoria', 'centro', 'conta'] as const)(
    '%s inativo: bloqueia; corrigido, gera sozinho',
    async (qual) => {
      const r = await criada(app, ref, {
        contaPrevistaId: ref.contaId,
        rateio: [{ categoriaId: ref.categorias[0], centroDeCustoId: ref.centroId, percentual: '100' }],
      });
      const alvos = {
        pessoa: ['pessoas', ref.pessoaId, 'A pessoa'],
        categoria: ['categorias', ref.categorias[0], 'Uma categoria'],
        centro: ['centros_custo', ref.centroId, 'Um centro de custo'],
        conta: ['contas_financeiras', ref.contaId, 'A conta prevista'],
      } as const;
      const [tabela, id, corpo] = alvos[qual];
      await ativar(tabela, id, false);
      await gerarNoDia(ref, r.id, INICIO);
      const bloqueada = {
        status: 'ativa',
        geradas: 0,
        proxima: DATA,
        bloqueio: 'cadastro_invalido',
        versao: 2,
      };
      expect(await situacaoDa(r.id)).toEqual(bloqueada);
      await gerarNoDia(ref, r.id, INICIO.somarDias(1));
      expect(await situacaoDa(r.id)).toEqual(bloqueada);
      const avisos = await avisosNa(ref);
      expect([await titulosNa(ref), avisos.length]).toEqual([0, 1]);
      expect(avisos[0]?.corpo.startsWith(`${corpo} da recorrência não pode mais`)).toBe(true);
      await ativar(tabela, id, true);
      await gerarNoDia(ref, r.id, INICIO.somarDias(2));
      expect(await situacaoDa(r.id)).toMatchObject({
        geradas: 1,
        proxima: SEGUINTE,
        bloqueio: null,
        versao: 3,
      });
      expect(await acoesDe(r.id)).toEqual(['recorrencia.bloquear', 'recorrencia.gerar']);
    },
  );

  it('RN-07b: a confirmação cai com o bloqueio, e a pessoa é avisada; um título novo igual bloqueia de novo', async () => {
    const r = await criada(app, ref, { contaPrevistaId: ref.contaId });
    await existente(ref, { valor: '1500.00', vencimento: DATA });
    await gerarNoDia(ref, r.id, INICIO);
    const confirmar = { versao: 2, data: DATA, justificativa: 'São dois contratos' };
    recorrenciaDe(await agindo(app, ref)(r.id, 'confirmar-duplicidade', confirmar));
    await ativar('contas_financeiras', ref.contaId, false);
    await gerarNoDia(ref, r.id, INICIO);
    expect(await porBaixoDe(r.id)).toMatchObject({
      bloqueio: 'cadastro_invalido',
      confirmadaPor: null,
      justificativa: null,
    });
    expect((await auditadasEm(r.id)).at(-1)).toEqual({
      acao: 'recorrencia.bloquear',
      usuario: null,
      antes: { bloqueio: null, duplicidadeConfirmadaPor: ref.usuarioId, versao: 3 },
      depois: {
        bloqueio: 'cadastro_invalido',
        duplicidadeConfirmadaPor: null,
        versao: 4,
        data: DATA,
        recusa: 'conta_inativa',
      },
    });
    const aviso = (await avisosNa(ref)).at(-1);
    expect(aviso?.corpo).toContain('A conta prevista da recorrência');
    expect(aviso?.corpo).toContain('A confirmação de duplicidade desta data deixou de valer');

    await existente(ref, { valor: '1500.00', vencimento: DATA });
    await ativar('contas_financeiras', ref.contaId, true);
    await gerarNoDia(ref, r.id, INICIO.somarDias(1));
    expect(await situacaoDa(r.id)).toMatchObject({ geradas: 0, bloqueio: 'possivel_duplicidade' });
    expect(await titulosNa(ref)).toBe(2);
  });

  it('a segunda confirmação que cai avisa de novo, mesmo com o mesmo motivo', async () => {
    const r = await duplicada();
    const agir = agindo(app, ref);
    for (const versao of [2, 5]) {
      const confirmar = { versao, data: DATA, justificativa: 'São dois contratos' };
      recorrenciaDe(await agir(r.id, 'confirmar-duplicidade', confirmar));
      await ativar('pessoas', ref.pessoaId, false);
      await gerarNoDia(ref, r.id, INICIO);
      await ativar('pessoas', ref.pessoaId, true);
      await gerarNoDia(ref, r.id, INICIO);
    }
    const codigos = (await avisosNa(ref)).map(({ dados }) => dados.codigo);
    expect(codigos).toEqual(['possivel_duplicidade', 'cadastro_invalido', 'cadastro_invalido']);
  });

  it('modelo que não forma título: a linha do rateio sem valor bloqueia, e corrigir o valor gera', async () => {
    const r = await criada(app, ref, {
      rateio: ref.categorias.slice(0, 2).map((categoriaId) => ({ categoriaId, percentual: '50' })),
    });
    // A API recusa esse valor: gravado direto, com os gatilhos, como quem criou.
    await comoApp(sessaoDe(noBanco(ref, r.id).e), async (x) =>
      x.query('update recorrencia_valores set valor = 0.01 where recorrencia_id = $1', [r.id]),
    );
    await gerarNoDia(ref, r.id, INICIO);
    expect(await situacaoDa(r.id)).toMatchObject({ geradas: 0, bloqueio: 'modelo_invalido' });
    expect((await auditadasEm(r.id)).at(-1)).toMatchObject({ depois: { recusa: 'rateio_linha_sem_valor' } });
    expect((await avisosNa(ref)).map(({ corpo }) => corpo)).toEqual([
      'O valor, o rateio ou os encargos não formam um título. Corrija a recorrência, e o título sai em seguida.',
    ]);
    const url = `/${r.id}/valores/${r.valores[0]?.id ?? ''}`;
    const corpo = { versao: 2, valor: '10.00' };
    recorrenciaDe(await mudar(app, ref.sessao, { metodo: 'patch', url, corpo }));
    await gerarNoDia(ref, r.id, INICIO);
    expect(await datasDa(r.id)).toEqual([DATA]);
  });

  it('sem ninguém para avisar, bloqueia do mesmo jeito', async () => {
    const r = await criada(app, ref);
    await ativar('pessoas', ref.pessoaId, false);
    await dono.query(`update organizacao_usuarios set papel = 'operador' where organizacao_id = $1`, [
      ref.empresa,
    ]);
    await gerarNoDia(ref, r.id, INICIO);
    expect(await situacaoDa(r.id)).toMatchObject({ bloqueio: 'cadastro_invalido' });
    expect(await avisosNa(ref)).toEqual([]);
  });
});
