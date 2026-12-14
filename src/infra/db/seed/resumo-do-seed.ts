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
  ];
  return `${linhas.join('\n')}\n`;
}
