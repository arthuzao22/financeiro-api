import type { TitularDaAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import type { Modulo } from '../../../domain/permissoes/modulos.js';
import type { CoberturaVigente } from '../../organizacoes/services/modulos-da-empresa.service.js';
import type { PlanoResumidoDto } from './assinatura-da-plataforma.mapper.js';

/** A assinatura que cobre a empresa, como a empresa a vê (nunca as observações da plataforma). */
export interface AssinaturaVistaPelaEmpresaDto {
  readonly titular: TitularDaAssinatura;
  readonly plano: PlanoResumidoDto;
  /** Módulos ativos na empresa (os sempre ativos, os do plano e os extras), na ordem do catálogo. */
  readonly modulos: readonly Modulo[];
  readonly vigenteDe: string;
  readonly vigenteAte: string | null;
  /** Só quando a titular é a própria empresa (a do grupo é do grupo). String decimal. */
  readonly mensalidade?: string | undefined;
  /** Só quando a titular é a própria empresa. */
  readonly diaVencimento?: number | undefined;
}

/** `GET /organizacao/assinatura`: null sem assinatura vigente. */
export interface AssinaturaDaOrganizacaoDto {
  readonly assinatura: AssinaturaVistaPelaEmpresaDto | null;
}

/** DTO da empresa: sem `observacoes`; mensalidade e vencimento só da assinatura própria. */
export class AssinaturaDaOrganizacaoMapper {
  paraDto(cobertura: CoberturaVigente | null): AssinaturaDaOrganizacaoDto {
    if (cobertura === null) return { assinatura: null };
    const { assinatura, modulos } = cobertura;
    const base = {
      titular: assinatura.titular,
      plano: { ...assinatura.plano },
      modulos: modulos.listar(),
      vigenteDe: assinatura.vigencia.de.paraTexto(),
      vigenteAte: assinatura.vigencia.ate?.paraTexto() ?? null,
    };
    if (assinatura.titular === 'grupo') return { assinatura: base };
    const condicoes = {
      mensalidade: assinatura.mensalidade.paraDecimal(),
      diaVencimento: assinatura.diaVencimento,
    };
    return { assinatura: { ...base, ...condicoes } };
  }
}
