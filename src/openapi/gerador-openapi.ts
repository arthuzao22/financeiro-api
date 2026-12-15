import { z, type ZodType } from 'zod';
import { ehSempreAtivo } from '../domain/permissoes/modulos.js';
import type { RotaDocumentada } from '../shared/http/documentacao.js';
import { StatusHttp } from '../shared/http/status-http.js';

type Json = Record<string, unknown>;
type Direcao = 'input' | 'output';

export interface InfoContrato {
  readonly titulo: string;
  readonly versao: string;
  readonly descricao: string;
}

const EsquemaDeObjeto = z.object({
  properties: z.record(z.string(), z.unknown()),
  required: z.array(z.string()).default([]),
});

const CABECALHO_IDEMPOTENCIA = {
  name: 'Idempotency-Key',
  in: 'header',
  required: true,
  description:
    'Chave única por ação (8 a 100 caracteres). Repetir com o mesmo corpo devolve a mesma resposta; ' +
    'com corpo diferente, 409 idempotencia_conflito.',
  schema: { type: 'string', minLength: 8, maxLength: 100 },
};

const REF_ERRO = { $ref: '#/components/schemas/Erro' };
const METODOS_SEGUROS: ReadonlySet<string> = new Set(['get']);

const DESCRICOES_ERRO: Readonly<Record<number, string>> = {
  [StatusHttp.REQUISICAO_INVALIDA]: 'Dados inválidos (validacao, json_invalido)',
  [StatusHttp.NAO_AUTENTICADO]: 'Sem sessão ou sessão expirada (nao_autenticado)',
  [StatusHttp.PROIBIDO]:
    'Sem permissão (sem_permissao, csrf_invalido, sem_organizacao_ativa, modulo_inativo e códigos específicos)',
  [StatusHttp.NAO_ENCONTRADO]: 'Não encontrado, ou de outra empresa (nao_encontrado)',
  [StatusHttp.CONFLITO]: 'Estado alterado por outra requisição ou chave de idempotência reutilizada',
  [StatusHttp.CORPO_GRANDE]: 'Corpo da requisição grande demais (corpo_grande)',
  [StatusHttp.REGRA_VIOLADA]: 'Regra de negócio recusou (regra_violada e códigos específicos)',
  [StatusHttp.LIMITE_EXCEDIDO]: 'Muitas tentativas (limite_excedido)',
  [StatusHttp.ERRO_INTERNO]: 'Erro interno (erro_interno); o detalhe fica no log com o requestId',
  [StatusHttp.INDISPONIVEL]: 'Serviço indisponível no momento',
};

const ESQUEMA_ERRO = {
  type: 'object',
  required: ['erro'],
  properties: {
    erro: {
      type: 'object',
      required: ['codigo', 'mensagem', 'detalhes', 'requestId'],
      properties: {
        codigo: { type: 'string', description: 'Estável, em snake_case: decida a mensagem por ele' },
        mensagem: { type: 'string' },
        detalhes: { type: 'object', additionalProperties: true },
        requestId: { type: 'string' },
      },
    },
  },
};

const ESQUEMAS_DE_SEGURANCA = {
  cookieSessao: { type: 'apiKey', in: 'cookie', name: 'sid', description: 'Sessão do painel web' },
  csrf: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token', description: 'Mutações com cookie' },
};

function json(schema: Json): Json {
  return { 'application/json': { schema } };
}

/** `x-idempotente: true`, ou `false` com o motivo da exceção (`x-sem-idempotencia`). */
function idempotencia(rota: RotaDocumentada): Json {
  if (rota.semIdempotencia !== undefined) {
    return { 'x-idempotente': false, 'x-sem-idempotencia': rota.semIdempotencia };
  }
  return rota.idempotente === true ? { 'x-idempotente': true } : {};
}

/** Extensões do ZFlow: só entram no JSON quando a rota as declara. */
function extensoes(rota: RotaDocumentada): Json {
  return {
    ...(rota.permissao === undefined ? {} : { 'x-permissao': rota.permissao }),
    ...(rota.modulo === undefined ? {} : { 'x-modulo': rota.modulo }),
    ...idempotencia(rota),
    ...(rota.regras === undefined || rota.regras.length === 0 ? {} : { 'x-regras': rota.regras }),
    ...(rota.acesso === 'admin_plataforma' ? { 'x-somente-admin-plataforma': true } : {}),
  };
}

function repetido(valores: readonly string[]): string | undefined {
  return valores.find((valor, indice) => valores.indexOf(valor) !== indice);
}

/** operationId e método+caminho repetidos sobrescreveriam uma operação em silêncio: falha na geração. */
function conferirUnicidade(rotas: readonly RotaDocumentada[]): void {
  const operacao = repetido(rotas.map((rota) => rota.operacao));
  if (operacao !== undefined) throw new Error(`operationId repetido no contrato: ${operacao}`);
  const rota = repetido(rotas.map(({ metodo, caminho }) => `${metodo} ${caminho}`));
  if (rota !== undefined) throw new Error(`rota repetida no contrato: ${rota}`);
  const ambas = rotas.find((r) => r.idempotente === true && r.semIdempotencia !== undefined);
  if (ambas !== undefined) throw new Error(`idempotente e semIdempotencia juntos: ${ambas.operacao}`);
}

/** `codigos` só para status que a rota declara em `erros` (senão o código ficaria sem resposta). */
function conferirCodigos(rotas: readonly RotaDocumentada[]): void {
  for (const rota of rotas) {
    const fora = Object.keys(rota.codigos ?? {}).filter((status) => !rota.erros.includes(Number(status)));
    if (fora.length > 0) {
      throw new Error(`codigos com status fora de erros em ${rota.operacao}: ${fora.join(', ')}`);
    }
  }
}

/** 403 de quem passa por `contextoOrg` + `exigir` (permissão de empresa). */
const CODIGOS_DE_EMPRESA: readonly string[] = ['sem_organizacao_ativa', 'sem_permissao'];
/**
 * 403 de quem passa por `contextoGrupo`: só `grupo.consolidado.ver`; inclui `modulo_inativo` (módulo
 * `grupos` desligado na empresa, D34). As demais permissões, inclusive
 * `grupo.intragrupo.operar` (conferência da S9, que acrescenta os códigos dela), ficam com os de empresa.
 */
const CODIGOS_DO_CONSOLIDADO: readonly string[] = [
  'sem_organizacao_ativa',
  'sem_vinculo_grupo',
  'modulo_inativo',
  'sem_permissao',
];

/**
 * 403 de quem passa por `exigirAdminPlataforma` (rotas `acesso: 'admin_plataforma'`, S2.3) e,
 * logo depois, pelo `exigirSegundoFator` (2FA do admin, S2.4a).
 */
const CODIGOS_DO_ADMIN: readonly string[] = [
  'somente_admin_plataforma',
  'segundo_fator_nao_cadastrado',
  'segundo_fator_exigido',
];

/** 403 de quem passa por `exigirModulo` (módulo fora dos sempre ativos). */
const CODIGO_DO_MODULO = 'modulo_inativo';

function codigosDaPermissao(rota: RotaDocumentada): readonly string[] {
  if (rota.permissao === undefined) return [];
  return rota.permissao === 'grupo.consolidado.ver' ? CODIGOS_DO_CONSOLIDADO : CODIGOS_DE_EMPRESA;
}

function codigosDoAdmin(rota: RotaDocumentada): readonly string[] {
  return rota.acesso === 'admin_plataforma' ? CODIGOS_DO_ADMIN : [];
}

function codigosDoModulo(rota: RotaDocumentada): readonly string[] {
  return rota.modulo === undefined || ehSempreAtivo(rota.modulo) ? [] : [CODIGO_DO_MODULO];
}

/**
 * Rota `admin_plataforma` (`somente_admin_plataforma`), com `permissao` ou com `modulo` fora dos
 * sempre ativos: o 403 entra em `erros` e os códigos
 * do contexto de acesso (e `modulo_inativo`) entram em `codigos[403]`, antes dos que a rota
 * declarou (sem repetir). A rota não precisa listá-los.
 */
function comCodigosDeAcesso(rota: RotaDocumentada): RotaDocumentada {
  const deAcesso = [...codigosDoAdmin(rota), ...codigosDaPermissao(rota), ...codigosDoModulo(rota)];
  if (deAcesso.length === 0) return rota;
  const { PROIBIDO } = StatusHttp;
  const proibido = [...new Set([...deAcesso, ...(rota.codigos?.[PROIBIDO] ?? [])])];
  const erros = rota.erros.includes(PROIBIDO) ? rota.erros : [...rota.erros, PROIBIDO];
  return { ...rota, erros, codigos: { ...rota.codigos, [PROIBIDO]: proibido } };
}

/** Resposta de erro: descrição padrão do status e, se a rota declarou, os códigos (`x-codigos`). */
function respostaDeErro(rota: RotaDocumentada, status: number, schema: Json): Json {
  const descricao = DESCRICOES_ERRO[status] ?? 'Erro';
  const codigos = rota.codigos?.[status];
  if (codigos === undefined || codigos.length === 0) return { description: descricao, content: json(schema) };
  return {
    description: `${descricao}. Códigos desta rota: ${codigos.join(', ')}`,
    'x-codigos': codigos,
    content: json(schema),
  };
}

/** Monta o documento OpenAPI 3.1 a partir das rotas documentadas e dos schemas Zod delas. */
export class GeradorOpenApi {
  constructor(private readonly info: InfoContrato) {}

  gerar(documentadas: readonly RotaDocumentada[]): Json {
    const rotas = documentadas.map(comCodigosDeAcesso);
    conferirUnicidade(rotas);
    conferirCodigos(rotas);
    const { titulo: title, versao: version, descricao: description } = this.info;
    return {
      openapi: '3.1.0',
      info: { title, version, description },
      servers: [{ url: '/api/v1' }],
      tags: [...new Set(rotas.map((rota) => rota.tag))].map((name) => ({ name })),
      paths: this.caminhos(rotas),
      components: { schemas: { Erro: ESQUEMA_ERRO }, securitySchemes: ESQUEMAS_DE_SEGURANCA },
    };
  }

  private caminhos(rotas: readonly RotaDocumentada[]): Json {
    const caminhos: Record<string, Json> = {};
    for (const rota of rotas) {
      const chave = rota.caminho.replace(/:(\w+)/g, '{$1}');
      caminhos[chave] = { ...caminhos[chave], [rota.metodo]: this.operacao(rota) };
    }
    return caminhos;
  }

  private operacao(rota: RotaDocumentada): Json {
    const parametros = [
      ...this.parametrosDeCaminho(rota),
      ...this.parametrosDeConsulta(rota.consulta),
      ...(rota.idempotente === true ? [CABECALHO_IDEMPOTENCIA] : []),
    ];
    return {
      operationId: rota.operacao,
      tags: [rota.tag],
      summary: rota.resumo,
      security: this.seguranca(rota),
      ...extensoes(rota),
      ...(parametros.length === 0 ? {} : { parameters: parametros }),
      ...(rota.corpo === undefined ? {} : { requestBody: this.corpo(rota.corpo) }),
      responses: this.respostas(rota),
    };
  }

  /** UUID, salvo o que a rota declarar em `parametros`. */
  private parametrosDeCaminho(rota: RotaDocumentada): Json[] {
    const declarados =
      rota.parametros === undefined
        ? {}
        : EsquemaDeObjeto.parse(this.esquema(rota.parametros, 'input')).properties;
    return [...rota.caminho.matchAll(/:(\w+)/g)].map(([, nome = '']) => ({
      name: nome,
      in: 'path',
      required: true,
      schema: declarados[nome] ?? { type: 'string', format: 'uuid' },
    }));
  }

  private parametrosDeConsulta(consulta: ZodType | undefined): Json[] {
    if (consulta === undefined) return [];
    const { properties, required } = EsquemaDeObjeto.parse(this.esquema(consulta, 'input'));
    return Object.entries(properties).map(([nome, schema]) => ({
      name: nome,
      in: 'query',
      required: required.includes(nome),
      schema,
    }));
  }

  private corpo(schema: ZodType): Json {
    return { required: true, content: json(this.esquema(schema, 'input')) };
  }

  private respostas(rota: RotaDocumentada): Json {
    const envelope = this.envelope(rota);
    const sucesso = rota.sucesso ?? StatusHttp.OK;
    const respostas: Json = { [sucesso]: { description: 'Sucesso', content: json(envelope) } };
    const comDados: ReadonlySet<number> = new Set(rota.respostasComDados ?? []);
    for (const status of new Set([...rota.erros, ...comDados, StatusHttp.ERRO_INTERNO])) {
      const schema = comDados.has(status) ? { oneOf: [envelope, REF_ERRO] } : REF_ERRO;
      respostas[status] = respostaDeErro(rota, status, schema);
    }
    return respostas;
  }

  /** { dados }, ou { dados, meta: { proximoCursor } } nas listagens paginadas. */
  private envelope(rota: RotaDocumentada): Json {
    const dados = this.esquema(rota.resposta, 'output');
    if (rota.paginada !== true) return { type: 'object', required: ['dados'], properties: { dados } };
    const proximoCursor = {
      type: ['string', 'null'],
      description: 'Repasse em ?cursor= para a próxima página',
    };
    const meta = { type: 'object', required: ['proximoCursor'], properties: { proximoCursor } };
    return { type: 'object', required: ['dados', 'meta'], properties: { dados, meta } };
  }

  /** publica: sem segurança. Demais: cookie `sid`, mais o X-CSRF-Token nas mutações. */
  private seguranca(rota: RotaDocumentada): Json[] {
    if (rota.acesso === 'publica') return [];
    if (METODOS_SEGUROS.has(rota.metodo)) return [{ cookieSessao: [] }];
    return [{ cookieSessao: [], csrf: [] }];
  }

  private esquema(schema: ZodType, io: Direcao): Json {
    const convertido: Json = { ...z.toJSONSchema(schema, { io, unrepresentable: 'any' }) };
    delete convertido.$schema;
    return convertido;
  }
}
