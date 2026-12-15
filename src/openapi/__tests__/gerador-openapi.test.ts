import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RotaDocumentada } from '../../shared/http/documentacao.js';
import { GeradorOpenApi } from '../gerador-openapi.js';

const Resposta = z.object({ id: z.uuid() });

const ROTAS: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/publica',
    operacao: 'teste.publica',
    tag: 'Teste',
    resumo: 'Pública',
    acesso: 'publica',
    resposta: Resposta,
    erros: [],
  },
  {
    metodo: 'get',
    caminho: '/titulos',
    operacao: 'titulos.listar',
    tag: 'Títulos',
    resumo: 'Lista paginada',
    acesso: 'sessao',
    consulta: z.object({ cursor: z.string().optional(), limite: z.string() }),
    paginada: true,
    resposta: z.array(Resposta),
    erros: [401, 403],
  },
  {
    metodo: 'post',
    caminho: '/titulos/:id/baixar',
    operacao: 'titulos.baixar',
    tag: 'Títulos',
    resumo: 'Baixa',
    acesso: 'sessao',
    permissao: 'baixas.registrar',
    modulo: 'contas_a_pagar',
    regras: ['RN-13', 'RN-07a'],
    corpo: z.object({ valor: z.string() }).strict(),
    idempotente: true,
    resposta: Resposta,
    erros: [400, 404, 409, 422],
  },
  {
    metodo: 'patch',
    caminho: '/plataforma/empresas/:id',
    operacao: 'plataforma.alterarEmpresa',
    tag: 'Plataforma',
    resumo: 'Admin',
    acesso: 'admin_plataforma',
    idempotente: true,
    resposta: Resposta,
    erros: [],
  },
  {
    metodo: 'get',
    caminho: '/competencias/:competencia',
    operacao: 'competencias.obter',
    tag: 'Títulos',
    resumo: 'Parâmetro não UUID',
    acesso: 'sessao',
    parametros: z.object({ competencia: z.string().regex(/^\d{4}-\d{2}$/) }),
    resposta: Resposta,
    erros: [],
  },
];

const Documento = z.object({
  paths: z.record(z.string(), z.record(z.string(), z.record(z.string(), z.unknown()))),
});

const documento: unknown = new GeradorOpenApi({ titulo: 'teste', versao: '0.0.0', descricao: 'd' }).gerar(
  ROTAS,
);

function operacao(caminho: string, metodo: string): Record<string, unknown> {
  const encontrada = Documento.parse(documento).paths[caminho]?.[metodo];
  if (encontrada === undefined) throw new Error(`${metodo} ${caminho} ausente`);
  return encontrada;
}

describe('GeradorOpenApi', () => {
  it('monta o cabeçalho OpenAPI 3.1 com servidor /api/v1, tags e esquemas de segurança', () => {
    expect(documento).toMatchObject({
      openapi: '3.1.0',
      info: { title: 'teste', version: '0.0.0', description: 'd' },
      servers: [{ url: '/api/v1' }],
      tags: [{ name: 'Teste' }, { name: 'Títulos' }, { name: 'Plataforma' }],
      components: {
        securitySchemes: {
          cookieSessao: { type: 'apiKey', in: 'cookie', name: 'sid' },
          csrf: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' },
        },
      },
    });
  });

  it('rota pública não exige segurança', () => {
    expect(operacao('/publica', 'get').security).toEqual([]);
  });

  it('leitura com sessão exige só o cookie; mutação exige cookie e CSRF', () => {
    expect(operacao('/titulos', 'get').security).toEqual([{ cookieSessao: [] }]);
    expect(operacao('/titulos/{id}/baixar', 'post').security).toEqual([{ cookieSessao: [], csrf: [] }]);
  });

  it('admin_plataforma vira x-somente-admin-plataforma, com cookie e CSRF na mutação', () => {
    const op = operacao('/plataforma/empresas/{id}', 'patch');
    expect(op['x-somente-admin-plataforma']).toBe(true);
    expect(op.security).toEqual([{ cookieSessao: [], csrf: [] }]);
  });

  it('emite x-permissao, x-modulo, x-regras e x-idempotente quando declarados', () => {
    expect(operacao('/titulos/{id}/baixar', 'post')).toMatchObject({
      operationId: 'titulos.baixar',
      tags: ['Títulos'],
      'x-permissao': 'baixas.registrar',
      'x-modulo': 'contas_a_pagar',
      'x-regras': ['RN-13', 'RN-07a'],
      'x-idempotente': true,
    });
  });

  it('não emite extensões que a rota não declarou', () => {
    const op = operacao('/publica', 'get');
    for (const extensao of [
      'x-permissao',
      'x-modulo',
      'x-regras',
      'x-idempotente',
      'x-sem-idempotencia',
      'x-somente-admin-plataforma',
    ]) {
      expect(op).not.toHaveProperty(extensao);
    }
    expect(op).not.toHaveProperty('parameters');
    expect(op).not.toHaveProperty('requestBody');
  });

  it('mutação idempotente leva o header Idempotency-Key obrigatório', () => {
    expect(operacao('/titulos/{id}/baixar', 'post').parameters).toContainEqual(
      expect.objectContaining({ name: 'Idempotency-Key', in: 'header', required: true }),
    );
  });

  it('parâmetro de caminho é uuid por padrão e usa o schema declarado quando há', () => {
    expect(operacao('/titulos/{id}/baixar', 'post').parameters).toContainEqual({
      name: 'id',
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
    expect(operacao('/competencias/{competencia}', 'get').parameters).toMatchObject([
      {
        name: 'competencia',
        in: 'path',
        required: true,
        schema: { type: 'string', pattern: '^\\d{4}-\\d{2}$' },
      },
    ]);
  });

  it('consulta vira parâmetros de query, com required conforme o schema', () => {
    const parametros = operacao('/titulos', 'get').parameters;
    expect(parametros).toContainEqual(
      expect.objectContaining({ name: 'cursor', in: 'query', required: false }),
    );
    expect(parametros).toContainEqual(
      expect.objectContaining({ name: 'limite', in: 'query', required: true }),
    );
  });

  it('corpo .strict() gera additionalProperties: false e é obrigatório', () => {
    expect(operacao('/titulos/{id}/baixar', 'post').requestBody).toMatchObject({
      required: true,
      content: { 'application/json': { schema: { type: 'object', additionalProperties: false } } },
    });
  });

  it('listagem paginada devolve { dados, meta: { proximoCursor } }', () => {
    expect(operacao('/titulos', 'get').responses).toMatchObject({
      200: {
        content: {
          'application/json': {
            schema: {
              required: ['dados', 'meta'],
              properties: {
                dados: { type: 'array' },
                meta: {
                  required: ['proximoCursor'],
                  properties: { proximoCursor: { type: ['string', 'null'] } },
                },
              },
            },
          },
        },
      },
    });
  });

  it('resposta não paginada devolve só { dados }', () => {
    const resposta = operacao('/publica', 'get').responses;
    expect(resposta).toMatchObject({
      200: { content: { 'application/json': { schema: { required: ['dados'] } } } },
    });
    expect(JSON.stringify(resposta)).not.toContain('proximoCursor');
  });

  it('cada erro declarado, mais o 500, aponta para #/components/schemas/Erro', () => {
    const respostas = z
      .record(z.string(), z.unknown())
      .parse(operacao('/titulos/{id}/baixar', 'post').responses);
    // `permissao` declarada → o gerador acrescenta o 403 do contexto de acesso (S1.5).
    expect(Object.keys(respostas).sort()).toEqual(['200', '400', '403', '404', '409', '422', '500']);
    expect(respostas['403']).toMatchObject({ 'x-codigos': ['sem_organizacao_ativa', 'sem_permissao'] });
    for (const status of ['400', '403', '404', '409', '422', '500']) {
      expect(respostas[status]).toMatchObject({
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Erro' } } },
      });
    }
  });

  it('o esquema Erro exige codigo, mensagem, detalhes e requestId', () => {
    expect(documento).toMatchObject({
      components: {
        schemas: {
          Erro: {
            required: ['erro'],
            properties: { erro: { required: ['codigo', 'mensagem', 'detalhes', 'requestId'] } },
          },
        },
      },
    });
  });

  it('dois métodos no mesmo caminho ficam na mesma entrada de paths', () => {
    const leitura: RotaDocumentada = {
      metodo: 'get',
      caminho: '/itens',
      operacao: 'itens.listar',
      tag: 'Teste',
      resumo: 'Lista',
      acesso: 'sessao',
      resposta: Resposta,
      erros: [],
    };
    const criacao: RotaDocumentada = {
      ...leitura,
      metodo: 'post',
      operacao: 'itens.criar',
      idempotente: true,
    };
    const dois = new GeradorOpenApi({ titulo: 't', versao: '0', descricao: 'd' }).gerar([leitura, criacao]);
    expect(Object.keys(Documento.parse(dois).paths['/itens'] ?? {})).toEqual(['get', 'post']);
  });

  describe('códigos de erro por status (codigos → x-codigos)', () => {
    const comCodigos: RotaDocumentada = {
      metodo: 'post',
      caminho: '/entrar',
      operacao: 'teste.entrarComCodigos',
      tag: 'Teste',
      resumo: 'Códigos',
      acesso: 'publica',
      semIdempotencia: 'teste',
      resposta: Resposta,
      erros: [400, 401, 429],
      codigos: { 401: ['credenciais_invalidas'], 429: ['limite_excedido'] },
    };
    const gerador = new GeradorOpenApi({ titulo: 't', versao: '0', descricao: 'd' });

    function respostas(rota: RotaDocumentada): Record<string, unknown> {
      const doc = Documento.parse(gerador.gerar([rota]));
      return z.record(z.string(), z.unknown()).parse(doc.paths[rota.caminho]?.[rota.metodo]?.responses);
    }

    function gerarSo(rota: RotaDocumentada): () => unknown {
      return () => gerador.gerar([rota]);
    }

    it('emite x-codigos e cita os códigos na descrição do status', () => {
      expect(respostas(comCodigos)['401']).toMatchObject({
        'x-codigos': ['credenciais_invalidas'],
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Erro' } } },
      });
      expect(JSON.stringify(respostas(comCodigos)['401'])).toContain(
        'Códigos desta rota: credenciais_invalidas',
      );
      expect(respostas(comCodigos)['429']).toMatchObject({ 'x-codigos': ['limite_excedido'] });
    });

    it('status sem códigos declarados não leva x-codigos', () => {
      expect(respostas(comCodigos)['400']).not.toHaveProperty('x-codigos');
      expect(respostas(comCodigos)['500']).not.toHaveProperty('x-codigos');
    });

    it('lista de códigos vazia não emite x-codigos', () => {
      expect(respostas({ ...comCodigos, codigos: { 401: [] } })['401']).not.toHaveProperty('x-codigos');
    });

    it('recusa codigos com status fora de erros', () => {
      const fora: RotaDocumentada = { ...comCodigos, codigos: { 404: ['nao_encontrado'] } };
      expect(gerarSo(fora)).toThrow(/codigos com status fora de erros em teste\.entrarComCodigos: 404/);
    });
  });

  describe('403 do contexto de acesso em rota com permissao (S1.5)', () => {
    const base: RotaDocumentada = {
      metodo: 'get',
      caminho: '/acesso',
      operacao: 'teste.acesso',
      tag: 'Teste',
      resumo: 'Acesso',
      acesso: 'sessao',
      resposta: Resposta,
      erros: [404],
    };
    const gerador = new GeradorOpenApi({ titulo: 't', versao: '0', descricao: 'd' });

    function respostas(rota: RotaDocumentada): Record<string, unknown> {
      const doc = Documento.parse(gerador.gerar([rota]));
      return z.record(z.string(), z.unknown()).parse(doc.paths[rota.caminho]?.[rota.metodo]?.responses);
    }

    it('permissão de empresa: 403 com x-codigos sem_organizacao_ativa e sem_permissao', () => {
      expect(respostas({ ...base, permissao: 'titulos.ver' })['403']).toMatchObject({
        'x-codigos': ['sem_organizacao_ativa', 'sem_permissao'],
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Erro' } } },
      });
    });

    it('grupo.intragrupo.operar: só sem_organizacao_ativa e sem_permissao (conferência da S9)', () => {
      const resposta = respostas({ ...base, permissao: 'grupo.intragrupo.operar' })['403'];
      expect(resposta).toMatchObject({ 'x-codigos': ['sem_organizacao_ativa', 'sem_permissao'] });
      expect(JSON.stringify(resposta)).not.toContain('sem_vinculo_grupo');
    });

    it('grupo.consolidado.ver: 403 com sem_organizacao_ativa, sem_vinculo_grupo, modulo_inativo e sem_permissao (D34)', () => {
      expect(respostas({ ...base, permissao: 'grupo.consolidado.ver' })['403']).toMatchObject({
        'x-codigos': ['sem_organizacao_ativa', 'sem_vinculo_grupo', 'modulo_inativo', 'sem_permissao'],
      });
    });

    it('403 e códigos já declarados pela rota se juntam sem repetir', () => {
      const rota: RotaDocumentada = {
        ...base,
        permissao: 'titulos.ver',
        erros: [403, 404],
        codigos: { 403: ['sem_permissao', 'modulo_inativo'] },
      };
      expect(respostas(rota)['403']).toMatchObject({
        'x-codigos': ['sem_organizacao_ativa', 'sem_permissao', 'modulo_inativo'],
      });
      expect(Object.keys(respostas(rota)).sort()).toEqual(['200', '403', '404', '500']);
    });

    it('rota sem permissao não ganha 403', () => {
      expect(Object.keys(respostas(base)).sort()).toEqual(['200', '404', '500']);
    });

    it('rota sem permissao que declara 403 mantém só os próprios códigos', () => {
      const rota: RotaDocumentada = { ...base, erros: [403], codigos: { 403: ['csrf_invalido'] } };
      expect(respostas(rota)['403']).toMatchObject({ 'x-codigos': ['csrf_invalido'] });
    });
  });

  describe('403 somente_admin_plataforma em rota admin_plataforma (S2.3)', () => {
    /** Os 403 do contexto do admin: o `exigirAdminPlataforma` e o 2FA (S2.4a, D36). */
    const DO_ADMIN = ['somente_admin_plataforma', 'segundo_fator_nao_cadastrado', 'segundo_fator_exigido'];

    const base: RotaDocumentada = {
      metodo: 'post',
      caminho: '/plataforma/itens',
      operacao: 'teste.plataforma',
      tag: 'Teste',
      resumo: 'Admin',
      acesso: 'admin_plataforma',
      idempotente: true,
      resposta: Resposta,
      erros: [400],
    };
    const gerador = new GeradorOpenApi({ titulo: 't', versao: '0', descricao: 'd' });

    function respostas(rota: RotaDocumentada): Record<string, unknown> {
      const doc = Documento.parse(gerador.gerar([rota]));
      return z.record(z.string(), z.unknown()).parse(doc.paths[rota.caminho]?.[rota.metodo]?.responses);
    }

    it('sem 403 declarado: o gerador acrescenta o 403 com os códigos do admin e do 2FA', () => {
      const geradas = respostas(base);
      expect(Object.keys(geradas).sort()).toEqual(['200', '400', '403', '500']);
      expect(geradas['403']).toMatchObject({
        'x-codigos': DO_ADMIN,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Erro' } } },
      });
    });

    it('403 declarado com csrf_invalido: os códigos do admin vêm antes, sem repetir', () => {
      const rota: RotaDocumentada = {
        ...base,
        erros: [400, 403],
        codigos: { 403: ['csrf_invalido', 'somente_admin_plataforma'] },
      };
      expect(respostas(rota)['403']).toMatchObject({
        'x-codigos': [...DO_ADMIN, 'csrf_invalido'],
      });
    });

    it('a rota admin do contrato de exemplo também leva o 403 com os códigos', () => {
      const geradas = z
        .record(z.string(), z.unknown())
        .parse(operacao('/plataforma/empresas/{id}', 'patch').responses);
      expect(geradas['403']).toMatchObject({ 'x-codigos': DO_ADMIN });
    });

    it('rota de sessão comum nunca recebe somente_admin_plataforma', () => {
      const comum = respostas({ ...base, acesso: 'sessao', permissao: 'titulos.ver' });
      expect(JSON.stringify(comum)).not.toContain('somente_admin_plataforma');
    });
  });

  describe('exceção à idempotência (semIdempotencia)', () => {
    const excecao: RotaDocumentada = {
      metodo: 'post',
      caminho: '/auth/entrar',
      operacao: 'teste.entrar',
      tag: 'Teste',
      resumo: 'Mutação sem chave',
      acesso: 'publica',
      semIdempotencia: 'sem sessão antes do login',
      resposta: Resposta,
      erros: [401],
    };
    const gerador = new GeradorOpenApi({ titulo: 't', versao: '0', descricao: 'd' });

    function gerarSo(rota: RotaDocumentada): () => unknown {
      return () => gerador.gerar([rota]);
    }

    function operacaoDe(rota: RotaDocumentada): Record<string, unknown> {
      const encontrada = Documento.parse(gerador.gerar([rota])).paths[rota.caminho]?.[rota.metodo];
      if (encontrada === undefined) throw new Error(`${rota.operacao} ausente`);
      return encontrada;
    }

    it('emite x-idempotente: false e x-sem-idempotencia com o motivo, sem o header Idempotency-Key', () => {
      const op = operacaoDe(excecao);
      expect(op['x-idempotente']).toBe(false);
      expect(op['x-sem-idempotencia']).toBe('sem sessão antes do login');
      expect(JSON.stringify(op.parameters ?? [])).not.toContain('Idempotency-Key');
    });

    it('idempotente: true não emite x-sem-idempotencia', () => {
      expect(operacao('/titulos/{id}/baixar', 'post')).not.toHaveProperty('x-sem-idempotencia');
    });

    it('recusa idempotente: true junto com semIdempotencia', () => {
      const ambas: RotaDocumentada = { ...excecao, idempotente: true };
      expect(gerarSo(ambas)).toThrow(/idempotente e semIdempotencia juntos: teste\.entrar/);
    });
  });

  describe('status de sucesso, respostas com dados e unicidade', () => {
    const base: RotaDocumentada = {
      metodo: 'post',
      caminho: '/itens',
      operacao: 'itens.criar',
      tag: 'Teste',
      resumo: 'Cria',
      acesso: 'sessao',
      idempotente: true,
      resposta: Resposta,
      erros: [400],
    };
    const gerador = new GeradorOpenApi({ titulo: 't', versao: '0', descricao: 'd' });

    function gerarCom(rotas: readonly RotaDocumentada[]): () => unknown {
      return () => gerador.gerar(rotas);
    }

    function respostasDe(rota: RotaDocumentada): Record<string, unknown> {
      const doc = Documento.parse(gerador.gerar([rota]));
      return z.record(z.string(), z.unknown()).parse(doc.paths['/itens']?.post?.responses);
    }

    it('sucesso: 201 vira a chave da resposta de sucesso, sem 200', () => {
      const respostas = respostasDe({ ...base, sucesso: 201 });
      expect(Object.keys(respostas).sort()).toEqual(['201', '400', '500']);
      expect(respostas['201']).toMatchObject({
        content: { 'application/json': { schema: { required: ['dados'] } } },
      });
    });

    it('sem sucesso declarado, a resposta de sucesso é 200', () => {
      expect(Object.keys(respostasDe(base)).sort()).toEqual(['200', '400', '500']);
    });

    it('respostasComDados: o status vira oneOf [envelope { dados }, Erro]; os demais só Erro', () => {
      const respostas = respostasDe({ ...base, respostasComDados: [500] });
      expect(respostas['500']).toMatchObject({
        content: {
          'application/json': {
            schema: {
              oneOf: [{ type: 'object', required: ['dados'] }, { $ref: '#/components/schemas/Erro' }],
            },
          },
        },
      });
      expect(respostas['400']).toMatchObject({
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Erro' } } },
      });
    });

    it('respostasComDados fora de erros também entra nas respostas', () => {
      expect(Object.keys(respostasDe({ ...base, erros: [], respostasComDados: [503] })).sort()).toEqual([
        '200',
        '500',
        '503',
      ]);
    });

    it('recusa operationId repetido', () => {
      const outra: RotaDocumentada = { ...base, caminho: '/outros' };
      expect(gerarCom([base, outra])).toThrow(/operationId repetido no contrato: itens\.criar/);
    });

    it('recusa método + caminho repetidos com operationId diferente', () => {
      const outra: RotaDocumentada = { ...base, operacao: 'itens.criarDeNovo' };
      expect(gerarCom([base, outra])).toThrow(/rota repetida no contrato: post \/itens/);
    });
  });
});
