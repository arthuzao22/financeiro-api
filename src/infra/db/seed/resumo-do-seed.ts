/** `criado` nesta execução ou `existente` (encontrado pela chave natural e deixado como estava). */
export type Situacao = 'criado' | 'existente';

export interface ResumoDoSeed {
  readonly usuarios: readonly { readonly email: string; readonly situacao: Situacao }[];
  readonly empresas: readonly {
    readonly nome: string;
    readonly situacao: Situacao;
    readonly papelNoGrupo: 'titular' | 'membro' | 'avulsa';
  }[];
  readonly grupo: { readonly nome: string; readonly situacao: Situacao };
  readonly vinculosCriados: number;
  readonly vinculosDeGrupoCriados: number;
  /** Planos da plataforma (S2.3, provisórios da P-01). */
  readonly planos: readonly { readonly codigo: string; readonly situacao: Situacao }[];
  /** Empresas que receberam agora a cópia do modelo do plano de contas (S3.3). */
  readonly planosDeContasCopiados: number;
}

/** Texto do resumo para o terminal. Nunca leva senha, hash nem documento. */
export function formatarResumo(resumo: ResumoDoSeed): string {
  const linhas = [
    'Seed local concluído.',
    `Grupo: ${resumo.grupo.nome} (${resumo.grupo.situacao})`,
    'Empresas:',
    ...resumo.empresas.map((e) => `  - ${e.nome} [${e.papelNoGrupo}] (${e.situacao})`),
    'Usuários (senha: a de SEED_SENHA na primeira criação):',
    ...resumo.usuarios.map((u) => `  - ${u.email} (${u.situacao})`),
    `Vínculos com empresa criados agora: ${String(resumo.vinculosCriados)}`,
    `Vínculos com grupo criados agora: ${String(resumo.vinculosDeGrupoCriados)}`,
    'Planos (provisórios, P-01):',
    ...resumo.planos.map((p) => `  - ${p.codigo} (${p.situacao})`),
    `Planos de contas copiados do modelo agora: ${String(resumo.planosDeContasCopiados)}`,
  ];
  return `${linhas.join('\n')}\n`;
}
