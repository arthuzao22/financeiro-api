// S8.4 · a geração contra a plataforma (módulo e empresa) e o título manual, e a falha depois de gravar (D64, D120).
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  type CenaDaRetirada,
  cenaDaRetirada,
  conferirRecusa,
  incluirNoGrupo,
  ok,
  retirarDoGrupo,
} from '../../aprovacoes/__tests__/apoio-de-retirada.js';
import {
  assinar,
  banco,
  criarGrupo,
  encerrarAssinatura,
  encerrarTudo,
} from '../../auth/__tests__/cenario-de-auth.js';
import { cenaDaAlcada, lancar, regraNa } from '../../titulos/__tests__/apoio-de-alcada.js';
import {
  type Comando,
  comPausa,
  NA_ABERTURA,
  quemEspera,
} from '../../titulos/__tests__/apoio-de-corridas.js';
import { corpoDe } from '../../titulos/__tests__/apoio-de-titulos.js';
import { RecorrenciaGeracoesRepository } from '../repositories/recorrencia-geracoes.repository.js';
import { RecorrenciasRepository } from '../repositories/recorrencias.repository.js';
import { criada, INICIO, type Recorrencia, texto } from './apoio-das-recorrencias.js';
import {
  geradosDa,
  gerarNoDia,
  gravadosNa,
  NADA_GRAVADO,
  naFila,
  situacaoDa,
  titulosNa,
  workerEm,
} from './apoio-da-geracao.js';

afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const INTACTA = { status: 'ativa', geradas: 0, proxima: texto(INICIO), bloqueio: null, versao: 1 };

interface NoGrupo {
  readonly c: CenaDaRetirada;
  readonly grupoId: string;
  readonly r: Recorrencia;
}

/** Empresa com regra, que só tem `aprovacoes` pelo grupo, e uma recorrência acima da regra. */
async function noGrupo(): Promise<NoGrupo> {
  const c = await cenaDaRetirada();
  const { grupoId } = await criarGrupo();
  await assinar({ grupoId }, { modulos: ['aprovacoes'] });
  await ok(incluirNoGrupo(c, grupoId));
  await encerrarAssinatura(c.assinaturaId);
  return { c, grupoId, r: await criada(c.app, c.ref, { valor: '9000.00' }) };
}

describe('geração × retirar a empresa do grupo, sem impasse', () => {
  it('a geração antes: o título aguarda aprovação, e a retirada espera e é recusada', async () => {
    const { c, grupoId, r } = await noGrupo();
    const [, retirada] = await naFila(
      NA_ABERTURA,
      async () => gerarNoDia(c.ref, r.id, INICIO),
      async () => retirarDoGrupo(c, grupoId),
    );
    conferirRecusa(retirada, [{ organizacaoId: c.empresa, titulos: 1 }]);
    expect(await geradosDa(r.id)).toMatchObject([{ status: 'aguardando_aprovacao' }]);
  });

  it('a retirada antes, já com a trava do módulo: as duas terminam, e o título nasce aberto', async () => {
    const { c, grupoId, r } = await noGrupo();
    // Para a plataforma depois do módulo e antes da empresa: o intervalo em que as duas ordens se cruzam.
    const noGrupoTravado: Comando = ['select 1 from grupos_economicos where id = $1 for update', [grupoId]];
    const [retirada] = await naFila(
      noGrupoTravado,
      async () => retirarDoGrupo(c, grupoId),
      async () => gerarNoDia(c.ref, r.id, INICIO),
    );
    expect(retirada.status, JSON.stringify(retirada.body)).toBe(200);
    expect(await geradosDa(r.id)).toMatchObject([{ status: 'aberto' }]);
  });
});

describe('empresa suspensa no meio', () => {
  it('nada fica gravado, sem falha; reativada, gera', async () => {
    const cena = await cenaDaAlcada();
    await regraNa(cena);
    const { ref } = cena;
    const r = await criada(cena.app, ref, { valor: '9000.00' });
    const mudarStatus = async (status: string): Promise<unknown> =>
      banco.comSistema(
        async (tx) =>
          tx.$executeRaw`update organizacoes set status = ${status} where id = ${ref.empresa}::uuid`,
      );
    const worker = workerEm(INICIO);
    const naPessoa: Comando = ['select 1 from pessoas where id = $1 for update', [ref.pessoaId]];
    await comPausa([naPessoa], async ({ pid, soltar }) => {
      const gerando = worker.gerar(ref, r.id);
      await quemEspera(pid);
      await mudarStatus('suspensa');
      await soltar();
      await gerando;
    });
    expect([worker.rastreador.erros, worker.log]).toEqual([[], []]);
    expect(await gravadosNa(ref)).toEqual(NADA_GRAVADO);
    expect(await situacaoDa(r.id)).toEqual(INTACTA);
    await mudarStatus('ativa');
    await worker.gerar(ref, r.id);
    expect(await geradosDa(r.id)).toMatchObject([{ status: 'aguardando_aprovacao' }]);
  });
});

describe('falha depois de gravar o título', () => {
  it.each(['a geração', 'o avanço'])(
    '%s lança: nada fica, nem bloqueio; refeita, gera uma vez',
    async (onde) => {
      const cena = await cenaDaAlcada();
      await regraNa(cena);
      const r = await criada(cena.app, cena.ref, { valor: '9000.00' });
      const falha = new Error('conexão perdida');
      const passo =
        onde === 'o avanço'
          ? vi.spyOn(RecorrenciasRepository.prototype, 'avancarAposGerar').mockRejectedValueOnce(falha)
          : vi.spyOn(RecorrenciaGeracoesRepository.prototype, 'inserir').mockRejectedValueOnce(falha);
      await expect(gerarNoDia(cena.ref, r.id, INICIO)).rejects.toThrow('recorrencias.gerar-uma: Error');
      expect(passo).toHaveBeenCalledOnce();
      expect(await gravadosNa(cena.ref)).toEqual(NADA_GRAVADO);
      expect(await situacaoDa(r.id)).toEqual(INTACTA);
      await gerarNoDia(cena.ref, r.id, INICIO);
      expect(await gravadosNa(cena.ref)).toMatchObject({
        titulos: 1,
        parcelas: 1,
        solicitacoes: 1,
        geracoes: 1,
      });
    },
  );
});

it('RN-07b: título manual igual em corrida → a geração espera por ele e bloqueia', async () => {
  const cena = await cenaDaAlcada();
  const { ref } = cena;
  const r = await criada(cena.app, ref, { valor: '1500.00' });
  const igual = corpoDe(ref, '1500.00', texto(INICIO));
  const [manual] = await naFila(
    ['lock table parcelas in share mode'],
    async () => lancar(cena, '1500.00', igual),
    async () => gerarNoDia(ref, r.id, INICIO),
  );
  expect(manual.status, JSON.stringify(manual.body)).toBe(201);
  expect(await situacaoDa(r.id)).toMatchObject({ geradas: 0, bloqueio: 'possivel_duplicidade' });
  expect(await titulosNa(ref)).toBe(1);
});
