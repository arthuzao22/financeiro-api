import type { TitularDaAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import {
  CONFLITOS_DA_RETIRADA,
  RESUMO_DA_RETIRADA,
} from '../../aprovacoes/openapi/retirada-do-modulo.openapi.js';
import { EncerrarAssinaturaValidator } from '../validators/encerrar-assinatura.validator.js';
import { NovaAssinaturaValidator } from '../validators/nova-assinatura.validator.js';
import {
  AssinaturaDaOrganizacaoSchema,
  AssinaturaDaPlataformaSchema,
  AssinaturasDoTitularSchema,
} from './assinaturas.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
} = StatusHttp;
const TAG = 'Plataforma: planos e assinaturas';

const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
const VALIDACAO_DE_ESCRITA = ['validacao', 'idempotency_key_obrigatoria', 'data_invalida'];
const IDEMPOTENCIA = ['requisicao_em_andamento', 'idempotencia_conflito'];
const ERROS_DE_ESCRITA = [
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
];

/** O que muda entre a rota da empresa e a do grupo. */
interface Variante {
  readonly titular: TitularDaAssinatura;
  readonly segmento: 'organizacoes' | 'grupos';
  readonly sufixo: 'DaOrganizacao' | 'DoGrupo';
  /** Conflitos do titular no POST de criação. */
  readonly conflitosDoTitular: readonly string[];
  readonly resumoDoTitular: string;
}

const EMPRESA: Variante = {
  titular: 'empresa',
  segmento: 'organizacoes',
  sufixo: 'DaOrganizacao',
  conflitosDoTitular: ['organizacao_nao_ativa', 'empresa_coberta_pelo_grupo', 'estado_alterado'],
  resumoDoTitular:
    'Empresa fora de ativa: 409 organizacao_nao_ativa; num grupo ativo com assinatura que alcança ' +
    'vigenteDe: 409 empresa_coberta_pelo_grupo (RN-23). Hoje e o padrão de vigenteDe no fuso da empresa',
};

const GRUPO: Variante = {
  titular: 'grupo',
  segmento: 'grupos',
  sufixo: 'DoGrupo',
  conflitosDoTitular: ['grupo_inativo', 'assinatura_propria_agendada'],
  resumoDoTitular:
    'Grupo inativo: 409 grupo_inativo. Hoje no fuso da empresa titular. P-16: cada empresa do grupo ' +
    'com assinatura própria que passa do fim do mês pago (max(fim do mês de hoje no fuso dela, início ' +
    'da do grupo − 1)) tem a própria encerrada nesse dia (plataforma.assinatura.encerrada, motivo ' +
    'entrada_no_grupo); própria que só começa depois: 409 assinatura_propria_agendada e nada é gravado',
};

function listar(v: Variante): RotaDocumentada {
  return {
    metodo: 'get',
    caminho: `/plataforma/${v.segmento}/:id/assinaturas`,
    operacao: `plataforma.assinaturas.listar${v.sufixo}`,
    tag: TAG,
    resumo: `Assinaturas do titular (${v.titular}): a vigente hoje e o histórico por vigenteDe decrescente`,
    acesso: 'admin_plataforma',
    regras: ['RN-23'],
    resposta: AssinaturasDoTitularSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  };
}

function resumoDeCriar(v: Variante): string {
  return (
    'Nova vigência pela última versão do titular: começa depois de vigenteDe → 409 vigencia_retroativa; ' +
    'no mesmo dia → troca as condições (versao + 1, plataforma.assinatura.alterada); antes e ainda ' +
    'valendo em vigenteDe → fecha na véspera e cria (plataforma.assinatura.criada, depois.anterior). ' +
    'vigenteDe antes de hoje: 422 vigencia_no_passado; plano inexistente: 404; plano inativo quando ' +
    'o plano muda: 422 plano_inativo; extra já no plano: 422 modulo_ja_no_plano; corrida na ' +
    `exclusion constraint: 409 vigencia_sobreposta. ${RESUMO_DA_RETIRADA} Com vigenteDe depois de ` +
    `hoje, não recusa. ${v.resumoDoTitular}`
  );
}

function conflitosDeCriar(v: Variante): readonly string[] {
  return [
    'vigencia_retroativa',
    'vigencia_sobreposta',
    ...v.conflitosDoTitular,
    ...CONFLITOS_DA_RETIRADA,
    ...IDEMPOTENCIA,
  ];
}

function criar(v: Variante): RotaDocumentada {
  return {
    metodo: 'post',
    caminho: `/plataforma/${v.segmento}/:id/assinaturas`,
    operacao: `plataforma.assinaturas.criar${v.sufixo}`,
    tag: TAG,
    resumo: resumoDeCriar(v),
    acesso: 'admin_plataforma',
    regras: ['RN-18', 'RN-23'],
    idempotente: true,
    corpo: new NovaAssinaturaValidator().paraOpenApi(),
    resposta: AssinaturaDaPlataformaSchema,
    erros: ERROS_DE_ESCRITA,
    codigos: {
      [REQUISICAO_INVALIDA]: VALIDACAO_DE_ESCRITA,
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [CONFLITO]: conflitosDeCriar(v),
      [REGRA_VIOLADA]: ['vigencia_no_passado', 'plano_inativo', 'modulo_ja_no_plano'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  };
}

function encerrar(v: Variante): RotaDocumentada {
  return {
    metodo: 'post',
    caminho: `/plataforma/${v.segmento}/:id/assinaturas/encerrar`,
    operacao: `plataforma.assinaturas.encerrar${v.sufixo}`,
    tag: TAG,
    resumo:
      'Encerra em ate (padrão: hoje no fuso do titular) a assinatura que vale nesse dia. ate antes de ' +
      'hoje, ou antes do início de uma agendada: 422 encerramento_invalido; nenhuma valendo de hoje em ' +
      'diante: 409 sem_assinatura_vigente; já com fim, só antecipar (senão 409 transicao_invalida). ' +
      'Auditado em plataforma.assinatura.encerrada (antes e depois do vigenteAte)',
    acesso: 'admin_plataforma',
    regras: ['RN-18', 'RN-23'],
    idempotente: true,
    corpo: new EncerrarAssinaturaValidator().paraOpenApi(),
    resposta: AssinaturaDaPlataformaSchema,
    erros: ERROS_DE_ESCRITA,
    codigos: {
      [REQUISICAO_INVALIDA]: VALIDACAO_DE_ESCRITA,
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [CONFLITO]: ['sem_assinatura_vigente', 'transicao_invalida', ...IDEMPOTENCIA],
      [REGRA_VIOLADA]: ['encerramento_invalido'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  };
}

/** Assinaturas (S2.6, D39): as da plataforma, por empresa ou grupo, e a que cobre a empresa ativa. */
export const ROTAS_ASSINATURAS: readonly RotaDocumentada[] = [
  ...[EMPRESA, GRUPO].flatMap((variante) => [listar(variante), criar(variante), encerrar(variante)]),
  {
    metodo: 'get',
    caminho: '/organizacao/assinatura',
    operacao: 'organizacao.assinatura',
    tag: TAG,
    resumo:
      'A assinatura que cobre a empresa ativa hoje, no fuso dela (RN-23): a do grupo ativo, se houver ' +
      'vigente, senão a própria; null sem nenhuma. Mensalidade e dia de vencimento só quando a titular ' +
      'é a própria empresa; as observações da plataforma nunca saem',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: 'organizacao.gerenciar',
    regras: ['RN-23'],
    resposta: AssinaturaDaOrganizacaoSchema,
    erros: [NAO_AUTENTICADO, LIMITE_EXCEDIDO],
    codigos: { [NAO_AUTENTICADO]: SEM_SESSAO, [LIMITE_EXCEDIDO]: LIMITE },
  },
];
