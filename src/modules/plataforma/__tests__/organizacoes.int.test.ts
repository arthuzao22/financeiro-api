// S2.4b · /plataforma/organizacoes no Postgres real (docs/04 P08, D36 j): criar com convite do
// primeiro admin (conta "zerada", vínculo convidado admin_empresa, evento no outbox), documento
// repetido, listar com filtros, máquina da empresa (aprovar, rejeitar terminal, suspender com
// revogação das sessões, reativar), trava otimista, justificativa (RN-17), auditoria (RN-18),
// reenvio do convite e idempotência.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MARCADOR_SENHA_INUTILIZAVEL } from '../../../domain/autenticacao/politica-de-senha.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  auditoriasDo,
  criarEmpresa,
  encerrarTudo,
  entrar,
  erroDe,
  lerMe,
  novaApp,
  sessoesDo,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { eventosDo } from '../../auth/__tests__/cenario-de-senha.js';
import {
  contaPeloEmail,
  criarMembro,
  emailNovo,
  montarEmailDeConvite,
  vinculoDoUsuario,
} from '../../equipe/__tests__/cenario-de-equipe.js';
import { OrganizacaoDaPlataformaSchema } from '../openapi/plataforma-empresas.respostas.js';
import { criarAdmin, encerrarDono, entrarComoAdmin } from './cenario-de-plataforma.js';

const ROTA = '/api/v1/plataforma/organizacoes';
const EVENTO_DE_CONVITE = 'equipe.convite_enviado';
const OrganizacaoResposta = z.object({ dados: OrganizacaoDaPlataformaSchema.strict() }).strict();
const ListaResposta = z
  .object({
    dados: z.array(OrganizacaoDaPlataformaSchema.strict()),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();
type Organizacao = z.infer<typeof OrganizacaoDaPlataformaSchema>;

const PESOS_DV1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_DV2 = [6, ...PESOS_DV1];
const preparador = montarEmailDeConvite();

let app: Express;
let admin: SessaoWeb;
let adminId: string;

/** Dígito verificador do CNPJ (módulo 11). */
function digito(base: string, pesos: readonly number[]): string {
  const soma = base.split('').reduce((total, caractere, i) => total + Number(caractere) * (pesos[i] ?? 0), 0);
  const resto = soma % 11;
  return String(resto < 2 ? 0 : 11 - resto);
}

/** CNPJ numérico válido e aleatório (14 dígitos, sem máscara). */
function cnpjNovo(): string {
  const base = Array.from({ length: 12 }, () => String(Math.floor(Math.random() * 10))).join('');
  const comDv1 = base + digito(base, PESOS_DV1);
  return comDv1 + digito(comDv1, PESOS_DV2);
}

function definido<T>(valor: T | null | undefined): T {
  if (valor === null || valor === undefined) throw new Error('esperava um valor');
  return valor;
}

function mascarar(cnpj: string): string {
  return cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

function postar(caminho: string, chave = `chave-${novoUuidV7()}`): request.Test {
  return request(app)
    .post(`${ROTA}${caminho}`)
    .set('Cookie', `sid=${admin.sid}`)
    .set('X-CSRF-Token', admin.csrf)
    .set('Idempotency-Key', chave);
}

function corpoDeCriacao(extra: object = {}): Record<string, unknown> {
  return {
    razaoSocial: 'Padaria Central Ltda',
    nomeFantasia: `Padaria ${novoUuidV7().slice(-6)}`,
    documento: mascarar(cnpjNovo()),
    adminEmail: emailNovo(),
    adminNome: 'Dona da Padaria',
    ...extra,
  };
}

function organizacaoDe(resposta: Response): Organizacao {
  return OrganizacaoResposta.parse(resposta.body).dados;
}

async function ler(id: string): Promise<Response> {
  return request(app).get(`${ROTA}/${id}`).set('Cookie', `sid=${admin.sid}`);
}

async function listar(consulta: string): Promise<Response> {
  return request(app).get(`${ROTA}${consulta}`).set('Cookie', `sid=${admin.sid}`);
}

async function auditoriasDaEmpresa(acao: string, organizacaoId: string): Promise<unknown[]> {
  return (await auditoriasDo(adminId, acao)).filter((a) => a.entidadeId === organizacaoId);
}

beforeAll(async () => {
  app = novaApp();
  const usuario = await criarAdmin();
  adminId = usuario.id;
  admin = await entrarComoAdmin(app, usuario.email);
});

afterAll(async () => {
  await encerrarDono();
  await encerrarTudo();
});

describe('POST /plataforma/organizacoes (S2.4b)', () => {
  it('RN-18: cria a empresa ativa e convida o primeiro admin (conta zerada, vínculo convidado, evento, auditoria)', async () => {
    const corpo = corpoDeCriacao({ uf: 'MG', cidade: 'Belo Horizonte' });
    const resposta = await postar('').send(corpo);

    expect(resposta.status).toBe(201);
    const criada = organizacaoDe(resposta);
    expect(criada).toMatchObject({
      razaoSocial: 'Padaria Central Ltda',
      documento: String(corpo.documento).replace(/\D/g, ''),
      uf: 'MG',
      cidade: 'Belo Horizonte',
      email: null,
      fuso: 'America/Sao_Paulo',
      status: 'ativa',
      grupoId: null,
      origemCadastro: 'plataforma',
      aprovadoPor: adminId,
      versao: 1,
      acoesPermitidas: ['suspender'],
    });
    expect(criada.aprovadoEm).not.toBeNull();

    const conta = definido(await contaPeloEmail(String(corpo.adminEmail)));
    expect(conta).toMatchObject({ nome: 'Dona da Padaria', ativo: true });
    expect(conta.senhaHash.startsWith(MARCADOR_SENHA_INUTILIZAVEL)).toBe(true);
    const vinculo = definido(await vinculoDoUsuario(criada.id, conta.id));
    expect(vinculo).toMatchObject({ papel: 'admin_empresa', status: 'convidado' });

    const eventos = await eventosDo(vinculo.id, EVENTO_DE_CONVITE);
    expect(eventos).toEqual([
      expect.objectContaining({
        organizacaoId: criada.id,
        payload: { usuarioId: conta.id, organizacaoId: criada.id },
      }),
    ]);
    expect(await preparador.preparar(conta.id, criada.id)).not.toBeNull();

    const criacoes = await auditoriasDaEmpresa('plataforma.organizacao.criada', criada.id);
    expect(criacoes).toHaveLength(1);
    expect(criacoes[0]).toMatchObject({
      organizacaoId: criada.id,
      entidadeTipo: 'organizacao',
      depois: {
        status: 'ativa',
        origemCadastro: 'plataforma',
        primeiroAdmin: { vinculoId: vinculo.id, usuarioId: conta.id, conviteEnviado: true },
      },
    });
  });

  it('documento repetido (com ou sem máscara) → 409 organizacao_documento_existente, nada gravado', async () => {
    const cnpj = cnpjNovo();
    expect((await postar('').send(corpoDeCriacao({ documento: cnpj }))).status).toBe(201);
    const adminEmail = emailNovo();

    const repetida = await postar('').send(corpoDeCriacao({ documento: mascarar(cnpj), adminEmail }));

    expect(repetida.status).toBe(409);
    expect(erroDe(repetida).codigo).toBe('organizacao_documento_existente');
    expect(await contaPeloEmail(adminEmail)).toBeNull();
  });

  it('400: campo desconhecido, documento inválido e status no corpo', async () => {
    for (const extra of [
      { grupoId: novoUuidV7() },
      { documento: '11.111.111/1111-11' },
      { status: 'ativa' },
    ]) {
      const resposta = await postar('').send(corpoDeCriacao(extra));
      expect(resposta.status).toBe(400);
      expect(erroDe(resposta).codigo).toBe('validacao');
    }
  });

  it('replay da Idempotency-Key devolve a mesma empresa sem criar outra', async () => {
    const chave = `chave-${novoUuidV7()}`;
    const corpo = corpoDeCriacao();
    const primeira = await postar('', chave).send(corpo);
    const segunda = await postar('', chave).send(corpo);

    expect(primeira.status).toBe(201);
    expect(segunda.status).toBe(201);
    expect(segunda.headers['idempotent-replayed']).toBe('true');
    expect(organizacaoDe(segunda).id).toBe(organizacaoDe(primeira).id);
  });
});

describe('GET /plataforma/organizacoes (S2.4b)', () => {
  it('obtém e lista com filtros de status e busca (nome e documento com máscara)', async () => {
    const corpo = corpoDeCriacao();
    const criada = organizacaoDe(await postar('').send(corpo));

    expect(organizacaoDe(await ler(criada.id))).toEqual(criada);
    const porDocumento = ListaResposta.parse(
      (await listar(`?busca=${encodeURIComponent(String(corpo.documento))}`)).body,
    );
    expect(porDocumento.dados.map((o) => o.id)).toEqual([criada.id]);
    const porNome = ListaResposta.parse(
      (await listar(`?busca=${encodeURIComponent(String(corpo.nomeFantasia).toUpperCase())}&status=ativa`))
        .body,
    );
    expect(porNome.dados.map((o) => o.id)).toEqual([criada.id]);
    const outroStatus = ListaResposta.parse(
      (await listar(`?busca=${encodeURIComponent(String(corpo.nomeFantasia))}&status=pendente`)).body,
    );
    expect(outroStatus.dados).toEqual([]);
  });

  it('pagina por cursor sem repetir', async () => {
    await criarEmpresa();
    await criarEmpresa();
    const primeira = ListaResposta.parse((await listar('?limite=1')).body);
    expect(primeira.dados).toHaveLength(1);
    const cursor = primeira.meta.proximoCursor ?? '';
    const segunda = ListaResposta.parse((await listar(`?limite=1&cursor=${cursor}`)).body);
    expect(segunda.dados[0]?.id).not.toBe(primeira.dados[0]?.id);
  });

  it('id inexistente → 404; status fora do catálogo → 400', async () => {
    expect((await ler(novoUuidV7())).status).toBe(404);
    expect((await listar('?status=apagada')).status).toBe(400);
  });
});

describe('Máquina da empresa (S2.4b, D36 j)', () => {
  it('RN-18: aprova a pendente (aprovado_por e auditoria); aprovar de novo → 409 transicao_invalida', async () => {
    const id = await criarEmpresa({ status: 'pendente' });
    const resposta = await postar(`/${id}/aprovar`).send({ versao: 1 });

    expect(resposta.status).toBe(200);
    const aprovada = organizacaoDe(resposta);
    expect(aprovada).toMatchObject({ status: 'ativa', versao: 2, aprovadoPor: adminId });
    expect(await auditoriasDaEmpresa('plataforma.organizacao.aprovada', id)).toEqual([
      expect.objectContaining({
        organizacaoId: id,
        antes: { status: 'pendente', versao: 1 },
        depois: { status: 'ativa', versao: 2 },
      }),
    ]);

    const outra = await postar(`/${id}/aprovar`).send({ versao: 2 });
    expect(outra.status).toBe(409);
    expect(erroDe(outra).codigo).toBe('transicao_invalida');
  });

  it('versão diferente da gravada → 409 estado_alterado com a versão atual', async () => {
    const id = await criarEmpresa({ status: 'pendente' });
    const resposta = await postar(`/${id}/aprovar`).send({ versao: 7 });
    expect(resposta.status).toBe(409);
    expect(erroDe(resposta)).toMatchObject({ codigo: 'estado_alterado', detalhes: { versao: 1 } });
  });

  it('RN-17: rejeitar sem justificativa → 422; com justificativa → rejeitada e terminal', async () => {
    const id = await criarEmpresa({ status: 'pendente' });
    const sem = await postar(`/${id}/rejeitar`).send({ versao: 1, justificativa: 'curta' });
    expect(sem.status).toBe(422);
    expect(erroDe(sem).codigo).toBe('justificativa_obrigatoria');

    const justificativa = 'Documentação da empresa não confere';
    const rejeitada = await postar(`/${id}/rejeitar`).send({ versao: 1, justificativa });
    expect(rejeitada.status).toBe(200);
    expect(organizacaoDe(rejeitada)).toMatchObject({ status: 'rejeitada', acoesPermitidas: [] });
    expect(await auditoriasDaEmpresa('plataforma.organizacao.rejeitada', id)).toEqual([
      expect.objectContaining({ depois: { status: 'rejeitada', versao: 2, justificativa } }),
    ]);

    const aprovar = await postar(`/${id}/aprovar`).send({ versao: 2 });
    expect(aprovar.status).toBe(409);
    expect(erroDe(aprovar).codigo).toBe('transicao_invalida');
  });

  it('suspender revoga as sessões abertas na empresa (contagem na auditoria); reativar não as recria', async () => {
    const empresa = await criarEmpresa();
    const membros = [await criarMembro(empresa, { papel: 'admin_empresa' }), await criarMembro(empresa)];
    const sessoes = [];
    for (const membro of membros) sessoes.push(await entrar(app, membro.email));

    const suspensa = await postar(`/${empresa}/suspender`).send({
      versao: 1,
      justificativa: 'Inadimplência há mais de 60 dias',
    });

    expect(suspensa.status).toBe(200);
    expect(organizacaoDe(suspensa)).toMatchObject({ status: 'suspensa', acoesPermitidas: ['reativar'] });
    const [auditoria] = await auditoriasDaEmpresa('plataforma.organizacao.suspensa', empresa);
    expect(auditoria).toMatchObject({ depois: { status: 'suspensa', sessoesRevogadas: 2 } });
    for (const membro of membros) {
      expect((await sessoesDo(membro.usuarioId)).every((s) => s.revogadaEm !== null)).toBe(true);
    }
    expect((await lerMe(app, sessoes[0]?.sid ?? '')).status).toBe(401);

    const reativada = await postar(`/${empresa}/reativar`).send({ versao: 2 });
    expect(reativada.status).toBe(200);
    expect(organizacaoDe(reativada)).toMatchObject({ status: 'ativa', versao: 3 });
    expect((await lerMe(app, sessoes[1]?.sid ?? '')).status).toBe(401);
    expect(await auditoriasDaEmpresa('plataforma.organizacao.reativada', empresa)).toHaveLength(1);
  });

  it('suspender sem justificativa → 422 e nada muda', async () => {
    const empresa = await criarEmpresa();
    const resposta = await postar(`/${empresa}/suspender`).send({ versao: 1 });
    expect(resposta.status).toBe(422);
    expect(organizacaoDe(await ler(empresa))).toMatchObject({ status: 'ativa', versao: 1 });
  });
});

describe('POST /plataforma/organizacoes/:id/convite (S2.4b)', () => {
  it('reenvia o convite do primeiro admin pendente: evento novo e auditoria', async () => {
    const corpo = corpoDeCriacao();
    const criada = organizacaoDe(await postar('').send(corpo));
    const conta = await contaPeloEmail(String(corpo.adminEmail));
    const vinculo = await vinculoDoUsuario(criada.id, conta?.id ?? '');

    const resposta = await postar(`/${criada.id}/convite`).send();

    expect(resposta.status).toBe(200);
    expect(await eventosDo(vinculo?.id ?? '', EVENTO_DE_CONVITE)).toHaveLength(2);
    expect(await auditoriasDaEmpresa('plataforma.organizacao.convite_reenviado', criada.id)).toEqual([
      expect.objectContaining({
        organizacaoId: criada.id,
        depois: { vinculoId: vinculo?.id, usuarioId: conta?.id, conviteEnviado: true },
      }),
    ]);
  });

  it('sem admin convidado → 409 sem_convite_pendente; empresa fora de ativa → 409 organizacao_nao_ativa', async () => {
    const semConvite = await postar(`/${await criarEmpresa()}/convite`).send();
    expect(semConvite.status).toBe(409);
    expect(erroDe(semConvite).codigo).toBe('sem_convite_pendente');

    const pendente = await postar(`/${await criarEmpresa({ status: 'pendente' })}/convite`).send();
    expect(pendente.status).toBe(409);
    expect(erroDe(pendente).codigo).toBe('organizacao_nao_ativa');
  });
});
