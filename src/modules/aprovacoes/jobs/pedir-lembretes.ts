import type { Banco } from '../../../infra/db/banco.js';
import type { EnfileiradorDeJobs } from '../../../infra/jobs/tarefa-da-fila.js';
import type {
  PessoaNaEmpresa,
  VinculosDaEmpresaService,
} from '../../equipe/services/vinculos-da-empresa.service.js';
import type {
  CentralDeAprovacoesRepository,
  LeitorNaEmpresa,
} from '../repositories/central-de-aprovacoes.repository.js';
import { MODULOS_COM_PENDENTE, PERMISSAO_DE_APROVAR } from '../services/situacao-da-solicitacao.js';
import { jobDoLembrete } from './pedido-de-lembrete.js';

export interface DependenciasDosPedidos {
  readonly banco: Banco;
  readonly central: Pick<CentralDeAprovacoesRepository, 'resumir'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'naEmpresa'>;
  readonly fila: EnfileiradorDeJobs;
}

/** Enfileira o resumo do dia de quem, na empresa, tem agora o que decidir (S5.6e). */
export class PedirLembretes {
  constructor(private readonly deps: DependenciasDosPedidos) {}

  /** Quem pode aprovar, tenha ou não o que decidir. */
  async aprovadores(organizacaoId: string): Promise<PessoaNaEmpresa[]> {
    const { banco, vinculos } = this.deps;
    const pessoas = await banco.comSistema(async (tx) =>
      vinculos.naEmpresa(tx, { organizacaoId, modulos: MODULOS_COM_PENDENTE }),
    );
    return pessoas.filter((pessoa) => pessoa.pode(PERMISSAO_DE_APROVAR));
  }

  /** `data`: o dia de Brasília. Uma transação por pessoa: a contagem lenta de uma não custa o resumo das outras. */
  async daPessoa({ organizacaoId, leitor }: LeitorNaEmpresa, data: string): Promise<void> {
    const { banco, central, fila } = this.deps;
    const { quantas } = await banco.comSistema(async (tx) => central.resumir(tx, { organizacaoId, leitor }));
    if (quantas === 0) return;
    await fila.enfileirar(jobDoLembrete({ organizacaoId, usuarioId: leitor.usuarioId, data }));
  }
}
