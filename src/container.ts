import { montarCentralDeAprovacoes, montarRegrasDeAprovacao } from './composicao/aprovacoes.js';
import { montarArmazenamento, montarArquivos, montarServicoDeArquivos } from './composicao/arquivos.js';
import { type ControllersAssinaturas, montarAssinaturas } from './composicao/assinaturas.js';
import { montarAuditoria } from './composicao/auditoria.js';
import { montarAuth } from './composicao/auth.js';
import { montarAvulsas } from './composicao/avulsas.js';
import { montarBaixas, montarEstornos } from './composicao/baixas.js';
import { montarCadastro } from './composicao/cadastro.js';
import { montarCentrosDeCusto } from './composicao/centros-de-custo.js';
import { montarContasFinanceiras } from './composicao/contas-financeiras.js';
import { montarBase, montarRedis, type Base } from './composicao/base.js';
import { montarEquipe } from './composicao/equipe.js';
import { montarImportacoes, montarMapeamentosCsv } from './composicao/extratos.js';
import { montarConciliacao, montarExtratos } from './composicao/conciliacao.js';
import { montarLivroNasContas, montarMovimentacoes } from './composicao/movimentacoes.js';
import { montarNotificacoes } from './composicao/notificacoes.js';
import { type MiddlewaresContainer, montarMiddlewares } from './composicao/middlewares.js';
import { montarOrganizacoes } from './composicao/organizacoes.js';
import { montarPessoas } from './composicao/pessoas.js';
import { montarPlataforma } from './composicao/plataforma.js';
import {
  montarCategorias,
  montarEstruturaDre,
  montarModeloDaPlataforma,
} from './composicao/plano-de-contas.js';
import { montarRecorrencias } from './composicao/recorrencias.js';
import { montarSaude } from './composicao/saude.js';
import { montarSenha } from './composicao/senha.js';
import { montarParcelas, montarTitulos } from './composicao/titulos.js';
import type { Env } from './config/env.js';
import type { ConexaoRedis } from './infra/redis/conexao-redis.js';
import type { CentralDeAprovacoesController } from './modules/aprovacoes/controllers/central-de-aprovacoes.controller.js';
import type { RegrasDeAprovacaoController } from './modules/aprovacoes/controllers/regras-de-aprovacao.controller.js';
import type { PlataformaAuditoriaController } from './modules/auditoria/controllers/plataforma-auditoria.controller.js';
import type { ArquivosService } from './modules/arquivos/services/arquivos.service.js';
import type { ArquivosController } from './modules/arquivos/controllers/arquivos.controller.js';
import type { AvulsasController } from './modules/avulsas/controllers/avulsas.controller.js';
import type { BaixasController } from './modules/baixas/controllers/baixas.controller.js';
import type { EstornosController } from './modules/baixas/controllers/estornos.controller.js';
import type { SenhaController } from './modules/auth/controllers/senha.controller.js';
import type { SegundoFatorController } from './modules/auth/controllers/segundo-fator.controller.js';
import type { WebAuthController } from './modules/auth/controllers/web-auth.controller.js';
import type { CadastroController } from './modules/cadastro/controllers/cadastro.controller.js';
import type { CentrosDeCustoController } from './modules/centros-de-custo/controllers/centros-de-custo.controller.js';
import type { ConciliacaoController } from './modules/conciliacao/controllers/conciliacao.controller.js';
import type { ExtratosController } from './modules/conciliacao/controllers/extratos.controller.js';
import type { ContasController } from './modules/contas-financeiras/controllers/contas.controller.js';
import type { EquipeController } from './modules/equipe/controllers/equipe.controller.js';
import type { ImportacoesController } from './modules/extratos/controllers/importacoes.controller.js';
import type { MapeamentosCsvController } from './modules/extratos/controllers/mapeamentos-csv.controller.js';
import type { ContasExtratoController } from './modules/movimentacoes/controllers/contas-extrato.controller.js';
import type { MovimentacoesController } from './modules/movimentacoes/controllers/movimentacoes.controller.js';
import type { NotificacoesController } from './modules/notificacoes/controllers/notificacoes.controller.js';
import type { OrganizacaoController } from './modules/organizacoes/controllers/organizacao.controller.js';
import type { PessoasController } from './modules/pessoas/controllers/pessoas.controller.js';
import type { ControllersPlataforma } from './modules/plataforma/plataforma.routes.js';
import type { CategoriasController } from './modules/plano-de-contas/controllers/categorias.controller.js';
import type { EstruturaDreController } from './modules/plano-de-contas/controllers/estrutura-dre.controller.js';
import type { ModeloDaPlataformaController } from './modules/plano-de-contas/controllers/modelo-da-plataforma.controller.js';
import type { RecorrenciasController } from './modules/recorrencias/controllers/recorrencias.controller.js';
import type { SaudeController } from './modules/saude/controllers/saude.controller.js';
import type { ParcelasController } from './modules/titulos/controllers/parcelas.controller.js';
import type { TitulosController } from './modules/titulos/controllers/titulos.controller.js';

/** Tudo que a API usa, montado uma única vez. O worker monta só a `Base` (`src/worker.ts`). */
export interface Container extends Base {
  /** Valkey da API (rate limit); null sem `REDIS_URL`. Quem monta o container fecha. */
  readonly redis: ConexaoRedis | null;
  readonly controllers: {
    readonly saude: SaudeController;
    readonly auth: WebAuthController;
    /** Esqueci a senha, redefinir e aceitar convite (S1.4). */
    readonly senha: SenhaController;
    /** 2FA do próprio usuário (S2.4a). */
    readonly segundoFator: SegundoFatorController;
    /** Dados da empresa ativa (S1.6). */
    readonly organizacao: OrganizacaoController;
    /** Vínculos da empresa ativa: convite, papel, suspensão (S1.7). */
    readonly equipe: EquipeController;
    /** Rotas do admin da plataforma: planos (S2.3), empresas e grupos (S2.4b). */
    readonly plataforma: ControllersPlataforma;
    /** Autocadastro público e confirmação do e-mail (S2.5). */
    readonly cadastro: CadastroController;
    /** Assinaturas: as da plataforma e a que cobre a empresa ativa (S2.6). */
    readonly assinaturas: ControllersAssinaturas;
    /** Envio direto ao storage, confirmação e URL de leitura (S2.7). */
    readonly arquivos: ArquivosController;
    /** Notificações do próprio usuário: listar, contar e marcar como lida (S2.8). */
    readonly notificacoes: NotificacoesController;
    /** Trilha de auditoria da plataforma (S2.9). */
    readonly auditoria: PlataformaAuditoriaController;
    /** Modelo Zanart do plano de contas e da DRE (S3.2). */
    readonly modeloPlanoDeContas: ModeloDaPlataformaController;
    /** Clientes e fornecedores da empresa ativa (S3.4). */
    readonly pessoas: PessoasController;
    /** Plano de contas da empresa ativa (S3.5). */
    readonly categorias: CategoriasController;
    /** Estrutura da DRE da empresa ativa (S3.5). */
    readonly estruturaDre: EstruturaDreController;
    /** Contas financeiras da empresa ativa (S3.6). */
    readonly contas: ContasController;
    /** Centros de custo da empresa ativa (S3.7). */
    readonly centrosDeCusto: CentrosDeCustoController;
    /** Títulos a pagar e a receber da empresa ativa (S4.3, S4.4). */
    readonly titulos: TitulosController;
    /** Agenda por parcela da empresa ativa (S4.4). */
    readonly parcelas: ParcelasController;
    /** Recorrências de títulos da empresa ativa (S8.3). */
    readonly recorrencias: RecorrenciasController;
    /** Baixas de parcelas, uma ou várias de uma vez, da empresa ativa (S6.4b, S6.6c). */
    readonly baixas: BaixasController;
    /** Estorno de baixas e de avulsas da empresa ativa (S6.7c, S6.8b). */
    readonly estornos: EstornosController;
    /** Transferências, tarifas, rendimentos e ajustes de saldo da empresa ativa (S6.8c, S6.8d). */
    readonly avulsas: AvulsasController;
    /** O livro da empresa ativa, só leitura (S6.9b). */
    readonly movimentacoes: MovimentacoesController;
    /** Extrato por dia e saldos das contas da empresa ativa (S6.9c, S6.9d). */
    readonly livroNasContas: ContasExtratoController;
    /** Importação do extrato do banco da empresa ativa (S7.3b). */
    readonly importacoes: ImportacoesController;
    /** Modelos de leitura do extrato CSV da empresa ativa (S7.5). */
    readonly mapeamentosCsv: MapeamentosCsvController;
    /** Conciliação do extrato com o livro da empresa ativa: sugestões (S7.6). */
    readonly conciliacao: ConciliacaoController;
    /** Lançar a partir da linha do extrato (S7.7b). */
    readonly extratos: ExtratosController;
    /** Regras de aprovação da empresa ativa (S5.3). */
    readonly regrasDeAprovacao: RegrasDeAprovacaoController;
    /** Pendentes, histórico, aprovar e rejeitar títulos da empresa ativa (S5.5b, S5.5c). */
    readonly centralDeAprovacoes: CentralDeAprovacoesController;
  };
  readonly middlewares: MiddlewaresContainer;
}

type ControllersDaEmpresa = Pick<
  Container['controllers'],
  | 'pessoas'
  | 'categorias'
  | 'estruturaDre'
  | 'contas'
  | 'centrosDeCusto'
  | 'titulos'
  | 'parcelas'
  | 'recorrencias'
  | 'baixas'
  | 'estornos'
  | 'avulsas'
  | 'movimentacoes'
  | 'livroNasContas'
  | 'importacoes'
  | 'mapeamentosCsv'
  | 'conciliacao'
  | 'extratos'
  | 'regrasDeAprovacao'
  | 'centralDeAprovacoes'
>;

/** Cadastros (S3), títulos (S4), aprovações (S5), baixas, avulsas e livro (S6), extratos e conciliação (S7), recorrências (S8) da empresa ativa. */
function montarControllersDaEmpresa(base: Base, arquivos: ArquivosService): ControllersDaEmpresa {
  return {
    pessoas: montarPessoas(base),
    categorias: montarCategorias(base),
    estruturaDre: montarEstruturaDre(base),
    contas: montarContasFinanceiras(base),
    centrosDeCusto: montarCentrosDeCusto(base),
    titulos: montarTitulos(base, arquivos),
    parcelas: montarParcelas(base),
    recorrencias: montarRecorrencias(base),
    baixas: montarBaixas(base, arquivos),
    estornos: montarEstornos(base),
    avulsas: montarAvulsas(base),
    movimentacoes: montarMovimentacoes(base),
    livroNasContas: montarLivroNasContas(base),
    importacoes: montarImportacoes(base, arquivos),
    mapeamentosCsv: montarMapeamentosCsv(base),
    conciliacao: montarConciliacao(base),
    extratos: montarExtratos(base),
    regrasDeAprovacao: montarRegrasDeAprovacao(base),
    centralDeAprovacoes: montarCentralDeAprovacoes(base),
  };
}

export function montarContainer(env: Env): Container {
  const base = montarBase(env);
  const redis = montarRedis(env, base.logger);
  const auth = montarAuth(base);
  const arquivos = montarServicoDeArquivos(base, montarArmazenamento(base));
  return {
    ...base,
    redis,
    controllers: {
      saude: montarSaude(base.banco, redis),
      auth: auth.controller,
      senha: montarSenha(base),
      segundoFator: auth.segundoFator.controller,
      organizacao: montarOrganizacoes(base),
      equipe: montarEquipe(base, auth.sessoes),
      plataforma: montarPlataforma(base, auth.sessoes),
      cadastro: montarCadastro(base),
      assinaturas: montarAssinaturas(base),
      arquivos: montarArquivos(arquivos),
      notificacoes: montarNotificacoes(base),
      auditoria: montarAuditoria(base),
      modeloPlanoDeContas: montarModeloDaPlataforma(base),
      ...montarControllersDaEmpresa(base, arquivos),
    },
    middlewares: montarMiddlewares(base, auth, redis),
  };
}
