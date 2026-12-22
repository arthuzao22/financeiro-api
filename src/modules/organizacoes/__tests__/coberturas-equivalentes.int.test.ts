// S5.4c · RN-23: os módulos contratados saem de dois SQLs, um para a empresa ativa (`contratadosNa`, em
// `comTenant`) e outro para várias (`comModulo`, em `comAdmin`, usado ao desligar um módulo). As duas
// leituras têm de dar os mesmos módulos em todo tipo de cobertura.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { montarModulosDaEmpresa, montarModulosDasEmpresas } from '../../../composicao/organizacoes.js';
import { ehSempreAtivo, MODULOS, type Modulo } from '../../../domain/permissoes/modulos.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { hoje, inativarGrupo } from '../../assinaturas/__tests__/cenario-de-assinaturas.js';
import {
  assinar,
  banco,
  criarEmpresa,
  criarGrupo,
  criarUsuario,
  encerrarTudo,
  type OpcoesDeAssinatura,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { criarAdmin } from '../../plataforma/__tests__/cenario-de-plataforma.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const emDias = (dias: number): string => hoje().somarDias(dias).paraTexto();

/** Assinaturas de uma empresa: a própria, a do grupo, e se o grupo está inativo. */
interface Cobertura {
  readonly propria?: OpcoesDeAssinatura;
  readonly grupo?: OpcoesDeAssinatura;
  readonly grupoInativo?: boolean;
  readonly fuso?: string;
}

const BANCARIO: OpcoesDeAssinatura = { modulos: ['bancario'], extras: ['dre'] };
const DO_GRUPO: OpcoesDeAssinatura = { modulos: ['aprovacoes'], extras: ['cobranca'] };
const VENCIDA: OpcoesDeAssinatura = { ...BANCARIO, ate: emDias(-3) };

/** O caso, a cobertura e os módulos contratados esperados, fora os sempre ativos. */
const CASOS: readonly (readonly [string, Cobertura, readonly Modulo[]])[] = [
  ['sem assinatura', {}, []],
  ['própria', { propria: BANCARIO }, ['bancario', 'dre']],
  ['só extras', { propria: { modulos: [], extras: ['aprovacoes'] } }, ['aprovacoes']],
  ['vencida', { propria: VENCIDA }, []],
  ['futura', { propria: { ...BANCARIO, de: emDias(3) } }, []],
  ['grupo ativo', { grupo: DO_GRUPO }, ['aprovacoes', 'cobranca']],
  ['grupo inativo', { grupo: DO_GRUPO, grupoInativo: true }, []],
  ['grupo e própria: vale a do grupo', { grupo: DO_GRUPO, propria: BANCARIO }, ['aprovacoes', 'cobranca']],
  [
    'grupo inativo e própria',
    { grupo: DO_GRUPO, grupoInativo: true, propria: BANCARIO },
    ['bancario', 'dre'],
  ],
  [
    'grupo vencido e própria',
    { grupo: { ...DO_GRUPO, ate: emDias(-3) }, propria: BANCARIO },
    ['bancario', 'dre'],
  ],
  ['grupo e própria vencida', { grupo: DO_GRUPO, propria: VENCIDA }, ['aprovacoes', 'cobranca']],
];

/** Na borda do dia o resultado depende da hora: aqui só se exige que as duas leituras concordem. */
const BORDAS: readonly Cobertura[] = ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/Sao_Paulo'].flatMap(
  (fuso) =>
    [-1, 0, 1].flatMap((dias) => [
      { fuso, propria: { ...BANCARIO, ate: emDias(dias) } },
      { fuso, propria: { ...BANCARIO, de: emDias(dias) } },
    ]),
);

async function empresaCom({ propria, grupo, grupoInativo, fuso }: Cobertura): Promise<string> {
  const grupoId = grupo === undefined ? undefined : await grupoCom(grupo, grupoInativo ?? false);
  const organizacaoId = await criarEmpresa(grupoId === undefined ? {} : { grupoId });
  if (propria !== undefined) await assinar({ organizacaoId }, propria);
  if (fuso !== undefined) {
    await dono.query('update organizacoes set fuso = $2 where id = $1', [organizacaoId, fuso]);
  }
  return organizacaoId;
}

async function grupoCom(assinatura: OpcoesDeAssinatura, inativo: boolean): Promise<string> {
  const { grupoId } = await criarGrupo();
  await assinar({ grupoId }, assinatura);
  if (inativo) await inativarGrupo(grupoId);
  return grupoId;
}

/** Módulos por empresa, lidos de uma vez para todas, em `comAdmin`. */
async function lidosPelaPlataforma(ids: readonly string[]): Promise<Map<string, Modulo[]>> {
  const { id: usuarioId } = await criarAdmin();
  const service = montarModulosDasEmpresas();
  return banco.comAdmin({ usuarioId }, async (tx) => {
    const lidos = new Map(ids.map((id): [string, Modulo[]] => [id, []]));
    for (const modulo of MODULOS) {
      const com = await service.comModulo(tx, { modulo, organizacaoIds: ids });
      for (const id of com) lidos.get(id)?.push(modulo);
    }
    return lidos;
  });
}

/** Módulos por empresa, cada uma lida na própria transação `comTenant`. */
async function lidosPelaEmpresa(ids: readonly string[]): Promise<Map<string, Modulo[]>> {
  const { id: usuarioId } = await criarUsuario();
  const service = montarModulosDaEmpresa({ banco });
  const lidos = new Map<string, Modulo[]>();
  for (const organizacaoId of ids) {
    await vincular(organizacaoId, usuarioId);
    const modulos = await banco.comTenant({ organizacaoId, usuarioId }, async (tx) =>
      service.contratadosNa(tx, organizacaoId),
    );
    lidos.set(organizacaoId, modulos.listar());
  }
  return lidos;
}

describe('RN-23: comModulo (várias empresas) = contratadosNa (uma empresa)', () => {
  const empresas = new Map<string, string>();
  let plataforma = new Map<string, Modulo[]>();
  let tenant = new Map<string, Modulo[]>();

  beforeAll(async () => {
    for (const [caso, cobertura] of CASOS) empresas.set(caso, await empresaCom(cobertura));
    plataforma = await lidosPelaPlataforma([...empresas.values()]);
    tenant = await lidosPelaEmpresa([...empresas.values()]);
  });

  it.each(CASOS)('%s', (caso, _cobertura, esperados) => {
    const id = empresas.get(caso) ?? '';

    expect(plataforma.get(id)).toEqual(tenant.get(id));
    expect(tenant.get(id)?.filter((modulo) => !ehSempreAtivo(modulo))).toEqual(esperados);
  });

  it('vigência que começa ou termina ontem, hoje e amanhã, em três fusos', async () => {
    const ids: string[] = [];
    for (const cobertura of BORDAS) ids.push(await empresaCom(cobertura));

    expect(await lidosPelaPlataforma(ids)).toEqual(await lidosPelaEmpresa(ids));
  });
});
