// Apoio das corridas de POST /titulos/:id/baixas/excesso (S6.4e3): a cena, as ações da rota e a coerência do que
// ficou gravado.
import type { Express } from 'express';
import type { Response } from 'supertest';
import {
  inserirRegra,
  porPessoas,
  type RegraDoCenario,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { historiaDo } from '../../aprovacoes/__tests__/apoio-de-encerramento.js';
import { erroDe, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import type { Comando } from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar, manual, parcela } from '../../titulos/__tests__/apoio-de-edicao.js';
import { desativarRegra, type MembroLogado, novoMembro, pedir } from './apoio-do-pedido-de-excesso.js';
import { corpoDe, EM_DIA, novaSala, type Sala, semAprovacao } from './apoio-do-teto.js';
import { pagar, type TituloDaCena } from './cenario-da-rota-de-baixas.js';

export interface CenaDeCorrida extends Sala {
  /** Um nível, uma aprovação, de Ana ou de Bia. */
  readonly regra: RegraDoCenario;
  /** As duas pagam, editam e decidem. */
  readonly ana: MembroLogado;
  readonly bia: MembroLogado;
}

/** Empresa nova: três logins dos trinta do app. */
export async function cenaDeCorrida(app: Express): Promise<CenaDeCorrida> {
  const sala = await novaSala(app);
  await desativarRegra(sala.regra);
  const [ana, bia] = [await novoMembro(sala), await novoMembro(sala)];
  const niveis = [porPessoas(1, 1, [ana.usuarioId, bia.usuarioId])];
  const regra = await inserirRegra({ organizacaoId: sala.empresa, valorMinimo: '5000.00', niveis });
  return { ...sala, regra, ana, bia };
}

export const TETO = 5_000_000n;
export const umTitulo = async (cena: CenaDeCorrida): Promise<TituloDaCena> => semAprovacao(cena, [100_000n]);

/** O pedido para quitar a parcela única. */
export const pedirPor = async (
  cena: CenaDeCorrida,
  titulo: TituloDaCena,
  { sessao, teto = TETO }: { readonly sessao: SessaoWeb; readonly teto?: bigint },
): Promise<Response> => pedir(cena, { titulo, corpo: corpoDe(100_000n, teto) }, { sessao });

export const quitar = async (cena: CenaDeCorrida, titulo: TituloDaCena, encargos = 0n): Promise<Response> =>
  pagar(cena, { titulo, corpo: corpoDe(100_000n, encargos) });

/** Bia troca a parcela por outra igual. */
export async function trocar(
  { app, bia }: CenaDeCorrida,
  { tituloId, versao }: TituloDaCena,
): Promise<Response> {
  const parcelamento = manual(parcela('1000.00', EM_DIA));
  const corpo = { versao, parcelamento, confirmarDuplicidade: true, justificativa: 'Cobrança refeita' };
  return editar(app, bia.sessao, { id: tituloId, corpo });
}

export const resultado = (resposta: Response): unknown =>
  resposta.status < 400 ? resposta.status : [resposta.status, erroDe(resposta).codigo];
export const ALTERADO = [409, 'estado_alterado'];
export const DESNECESSARIO = [422, 'excesso_desnecessario'];

/** 5xx, e 429, que esconderia a corrida. */
export const falhas = (respostas: readonly Response[]): unknown[] =>
  respostas.filter(({ status }) => status >= 500 || status === 429).map(resultado);

export const noTitulo = ({ tituloId }: TituloDaCena): Comando => [
  'select 1 from titulos where id = $1 for update',
  [tituloId],
];

export const statusDo = async (id: string): Promise<string> => (await historiaDo(id)).status;

/** Parcela com dois pendentes, pendente em parcela encerrada e pedido decidido por quem estava na lista. */
export async function incoerentes({ empresa }: CenaDeCorrida): Promise<unknown[]> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `select 'dois pendentes' as erro, s.parcela_id as id from solicitacoes_aprovacao s
      where s.organizacao_id = $1 and s.status = 'pendente' and s.parcela_id is not null
      group by s.parcela_id having count(*) > 1
     union all
     select 'pendente em parcela encerrada', p.id from solicitacoes_aprovacao s
       join parcelas p on p.id = s.parcela_id
      where s.organizacao_id = $1 and s.status = 'pendente' and p.status in ('liquidada', 'cancelada')
     union all
     select 'quem pediu decidiu', s.id from solicitacoes_aprovacao s
       join aprovacao_decisoes d on d.solicitacao_id = s.id
      where s.organizacao_id = $1 and d.usuario_id = any(s.solicitantes)`,
    [empresa],
  );
  return rows;
}
