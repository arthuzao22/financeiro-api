// Cena do aviso de cadastro alterado (S6.4g1, migration 08f; D60 g, D74 j): a versão dos dados de pagamento da
// pessoa e a que valia na primeira aprovação do título. Cada passo é uma transação de zflow_app.
import {
  APROVADO,
  type Cena,
  cenaDeAprovacao,
  editadoPor,
  EM_APROVACAO,
  mudarTitulo,
  na,
} from './cena-de-aprovacao.js';
import { aprovarNaConexao } from './cena-de-excesso.js';
import { decidir, inserirSolicitacao, mudarSolicitacao, porPessoas } from './cenario-de-aprovacoes.js';
import { dono, type Executor } from './cenario-de-cadastros.js';

/** Formato do CifradorAesGcm; `letra` muda o conteúdo. */
export const cifrado = (letra: string): string =>
  `v1:${letra.repeat(16)}:${'A'.repeat(22)}:${letra.repeat(4)}`;

type DaPessoa = Pick<Cena, 'organizacaoId' | 'usuarioId' | 'pessoaId'>;

/** UPDATE da pessoa na sessão do criador do título; `mudanca` é o SET, constante do teste. */
export async function mudarPessoa(c: DaPessoa, mudanca: string): Promise<void> {
  await na(c, c.usuarioId, async (x) =>
    x.query(`update pessoas set ${mudanca}, versao = versao + 1 where id = $1`, [c.pessoaId]),
  );
}

export const trocarPix = async (c: DaPessoa, letra: string): Promise<void> =>
  mudarPessoa(c, `dados_bancarios_cifrados = '${cifrado(letra)}'`);

export async function versaoDaPessoa(pessoaId: string, executor: Executor = dono): Promise<unknown> {
  const { rows } = await executor.query<{ versao: number }>(
    `select versao_pagamento as versao from pessoas where id = $1`,
    [pessoaId],
  );
  return rows[0]?.versao;
}

/** A marca do título e o aviso como a S6.4g2 vai calculá-lo. */
export async function marcaDo(tituloId: string, executor: Executor = dono): Promise<unknown> {
  const { rows } = await executor.query(
    `select t.pessoa_versao_aprovada as marca,
            t.aprovado_em is not null and p.versao_pagamento is distinct from t.pessoa_versao_aprovada as avisa
       from titulos t join pessoas p on p.organizacao_id = t.organizacao_id and p.id = t.pessoa_id
      where t.id = $1`,
    [tituloId],
  );
  return rows[0];
}

export const SEM_MARCA = { marca: null, avisa: false };

/** Regra de um nível em que Ana ou Bia bastam. */
export const deUmNivel = async (): Promise<Cena> =>
  cenaDeAprovacao((g) => [porPessoas(1, 1, [g.ana, g.bia])]);

/** Nível único: decide, encerra a solicitação e abre o título. */
export async function aprovarEAbrir(c: Cena, quem: string): Promise<void> {
  await na(c, quem, async (x) => {
    await aprovarNaConexao(c, quem, x);
    await mudarTitulo(c.tituloId, APROVADO, x);
  });
}

export async function rejeitar(c: Cena, quem: string): Promise<void> {
  await na(c, quem, async (x) => {
    await decidir({ ...c, usuarioId: quem, decisao: 'rejeitar' }, x);
    await mudarSolicitacao(c.solicitacaoId, `status = 'rejeitada'`, x);
    await mudarTitulo(c.tituloId, `status = 'rejeitado'`, x);
  });
}

/** Outra solicitação para o título, na sessão do criador. */
export async function novoCiclo(
  c: Cena,
  ciclo: { readonly numero: number; readonly motivo: string },
): Promise<Cena> {
  let solicitacaoId = '';
  await na(c, c.usuarioId, async (x) => {
    solicitacaoId = await inserirSolicitacao({ ...c, ...ciclo }, x);
    await mudarTitulo(c.tituloId, `${EM_APROVACAO}, ${editadoPor(c.usuarioId)}`, x);
  });
  return { ...c, solicitacaoId };
}
