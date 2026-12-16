import type { AtorDoTenant } from '../../../domain/permissoes/ator.js';
import type { CoberturaVigente } from '../../organizacoes/services/modulos-da-empresa.service.js';
import type {
  AssinaturaDaOrganizacaoDto,
  AssinaturaDaOrganizacaoMapper,
} from '../mappers/assinatura-da-organizacao.mapper.js';

/** Quem resolve a assinatura que cobre a empresa (RN-23): o `ModulosDaEmpresaService`. */
export interface LeitorDeCobertura {
  vigenteDa(ator: AtorDoTenant): Promise<CoberturaVigente | null>;
}

export interface DependenciasAssinaturaDaOrganizacao {
  readonly cobertura: LeitorDeCobertura;
  readonly mapper: AssinaturaDaOrganizacaoMapper;
}

/**
 * `GET /organizacao/assinatura` (S2.6, D39 4): a assinatura que cobre a empresa ativa hoje, no fuso
 * dela: a do grupo ativo, se houver vigente, senão a própria (RN-23). Mesma leitura dos módulos.
 */
export class AssinaturaDaOrganizacaoService {
  constructor(private readonly deps: DependenciasAssinaturaDaOrganizacao) {}

  async obter(ator: AtorDoTenant): Promise<AssinaturaDaOrganizacaoDto> {
    return this.deps.mapper.paraDto(await this.deps.cobertura.vigenteDa(ator));
  }
}
