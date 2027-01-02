import {
  auditoriasDoVinculo,
  criarMembro,
  linhaDoVinculo,
  type StatusDoVinculo,
} from '../../modules/equipe/__tests__/cenario-de-equipe.js';
import { banco } from '../../modules/auth/__tests__/cenario-de-auth.js';
import { inserirRegra, pendenteDe, porPapel } from '../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  dono,
  inserirAnalitica,
  inserirConta,
  inserirPessoa,
} from '../../infra/db/__tests__/cenario-de-cadastros.js';
import { inserirArquivo } from '../../infra/db/__tests__/cenario-de-anexos.js';
import { parConciliado } from '../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { abrir, type EmpresaDeExtratos, importar } from '../../infra/db/__tests__/cenario-de-extratos.js';
import { lancarUm } from '../../infra/db/__tests__/cenario-do-livro.js';
import { criarRecorrencia } from '../../infra/db/__tests__/cenario-de-recorrencias.js';
import { inserirTitulo } from '../../infra/db/__tests__/cenario-de-titulos.js';
import { MODELO_GENERICO } from '../../domain/extratos/csv/modelo-generico.js';
import { novoUuidV7 } from '../../infra/ids/uuid-v7.js';
import type { RotaDoContrato } from './matriz-de-acesso.js';

/**
 * S1.9 · "fornecedores de recurso de B" para a suíte de 404 entre empresas. Toda rota do contrato
 * com `{param}` no caminho precisa de um: ele cria, na empresa dada (a B), o recurso cujo id vai na
 * URL, devolve um retrato para provar que nada mudou e o corpo válido da chamada (para o 404 vir
 * da busca pelo tenant, não da validação). Rota nova com `:id` sem fornecedor faz a suíte falhar.
 */

export interface RecursoDeOutraEmpresa {
  /** Valor de cada `{param}` do caminho. */
  readonly parametros: Readonly<Record<string, string>>;
  /** Estado do recurso (linha e auditoria) para comparar antes e depois. */
  retrato(): Promise<unknown>;
}

export interface FornecedorDeRecurso {
  /** Casa com `MÉTODO /caminho` do contrato (ex.: `POST /equipe/{id}/suspender`). */
  readonly padrao: RegExp;
  /** Corpo válido da escrita (a ação daria certo se o recurso fosse da empresa do ator). */
  readonly corpo?: object;
  /** Consulta válida da leitura que exige uma. */
  readonly consulta?: object;
  criar(organizacaoId: string): Promise<RecursoDeOutraEmpresa>;
}

/** Vínculo de equipe (`/equipe/{id}`) no estado em que a ação seria válida. */
function vinculoDeEquipe(status: StatusDoVinculo): FornecedorDeRecurso['criar'] {
  return async (organizacaoId) => {
    const membro = await criarMembro(organizacaoId, { papel: 'operador', status });
    return {
      parametros: { id: membro.vinculoId },
      retrato: async () => ({
        vinculo: await linhaDoVinculo(membro.vinculoId),
        auditoria: await auditoriasDoVinculo(membro.vinculoId),
      }),
    };
  };
}

/** Arquivo (`/arquivos/{id}`) da empresa dada, gravado pelo sistema; `confirmado` decide o estado. */
function arquivoDaEmpresa(confirmado: boolean): FornecedorDeRecurso['criar'] {
  return async (organizacaoId) => {
    const id = novoUuidV7();
    const chaveStorage = `org/${organizacaoId}/outro/2026/12/${id}.pdf`;
    const confirmadoEm = confirmado ? new Date() : null;
    const dados = { id, organizacaoId, chaveStorage, mime: 'application/pdf', categoria: 'outro' };
    await banco.comSistema(async (tx) =>
      tx.arquivo.create({ data: { ...dados, tamanhoBytes: BigInt(1), confirmadoEm } }),
    );
    return {
      parametros: { id },
      retrato: async () => banco.comSistema(async (tx) => tx.arquivo.findUnique({ where: { id } })),
    };
  };
}

/** Notificação (`/notificacoes/{id}`) de um membro da empresa dada, gravada pelo sistema, não lida. */
const notificacaoDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const membro = await criarMembro(organizacaoId, { papel: 'operador', status: 'ativo' });
  const id = novoUuidV7();
  const dados = { id, organizacaoId, usuarioId: membro.usuarioId, tipo: 'teste', titulo: 'Aviso' };
  await banco.comSistema(async (tx) => tx.notificacao.createMany({ data: [dados] }));
  return {
    parametros: { id },
    retrato: async () => banco.comSistema(async (tx) => tx.notificacao.findUnique({ where: { id } })),
  };
};

/** Pessoa (`/pessoas/{id}`) da empresa dada, gravada pelo sistema; `ativo` decide o estado. */
function pessoaDaEmpresa(ativo: boolean): FornecedorDeRecurso['criar'] {
  return async (organizacaoId) => {
    const id = novoUuidV7();
    await banco.comSistema(
      async (tx) => tx.$executeRaw`
        INSERT INTO pessoas (id, organizacao_id, tipo_pessoa, nome, eh_cliente, ativo)
        VALUES (${id}::uuid, ${organizacaoId}::uuid, 'pf', 'Pessoa de B', true, ${ativo})`,
    );
    return {
      parametros: { id },
      retrato: async () => ({
        pessoa: await banco.comSistema(async (tx) => tx.pessoa.findUnique({ where: { id } })),
        auditoria: await banco.comSistema(async (tx) =>
          tx.auditoriaLog.findMany({ where: { entidadeTipo: 'pessoa', entidadeId: id } }),
        ),
      }),
    };
  };
}

/** Importação de extrato (`/importacoes/{id}`) da empresa dada, em `processando`. */
const importacaoDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const { usuarioId } = await criarMembro(organizacaoId, { papel: 'financeiro' });
  const banco = { organizacaoId, tipo: 'banco', bancoCodigo: '756', agencia: '1', conta: '11' };
  const contaId = await inserirConta(banco);
  const arquivoId = await inserirArquivo(organizacaoId, 'extrato');
  const id = await abrir({ organizacaoId, usuarioId, contaId, outraContaId: contaId, arquivoId }, dono);
  return {
    parametros: { id },
    retrato: async () =>
      (await dono.query<object>('select * from importacoes_extrato where id = $1', [id])).rows,
  };
};

/** Uma conta de banco e um arquivo de extrato na empresa dada. */
async function contaComExtrato(organizacaoId: string): Promise<EmpresaDeExtratos> {
  const { usuarioId } = await criarMembro(organizacaoId, { papel: 'financeiro' });
  const contaId = await inserirConta({
    organizacaoId,
    tipo: 'banco',
    bancoCodigo: '756',
    agencia: '1',
    conta: '12',
  });
  const arquivoId = await inserirArquivo(organizacaoId, 'extrato');
  return { organizacaoId, usuarioId, contaId, outraContaId: contaId, arquivoId };
}

/** Linha do extrato (`/extratos/{linhaId}`) da empresa dada: saída de R$ 12,90, livre para virar tarifa. */
const linhaDoExtratoDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const importacaoId = await importar(await contaComExtrato(organizacaoId));
  const { rows } = await dono.query<{ id: string }>(
    'select id from extrato_linhas where importacao_id = $1',
    [importacaoId],
  );
  const linhaId = rows[0]?.id ?? '';
  return {
    parametros: { linhaId },
    retrato: async () => {
      const { rows: gravado } = await dono.query<object>(
        `select to_jsonb(l) as linha, to_jsonb(c) as conta,
                (select count(*) from movimentacoes m where m.organizacao_id = l.organizacao_id) as livro,
                (select count(*) from conciliacoes k where k.conta_id = l.conta_id) as conciliacoes,
                (select count(*) from auditoria_logs a
                  where a.organizacao_id = l.organizacao_id) as auditorias
           from extrato_linhas l join contas_financeiras c on c.id = l.conta_id where l.id = $1`,
        [linhaId],
      );
      return gravado;
    },
  };
};

/** Conciliação ativa (`/conciliacao/{id}`) da empresa dada: uma linha e uma tarifa de R$ 12,90. */
const conciliacaoDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const { id } = await parConciliado({
    ...(await contaComExtrato(organizacaoId)),
    pessoaId: await inserirPessoa({ organizacaoId }),
    categoriaId: await inserirAnalitica({ organizacaoId }),
  });
  return {
    parametros: { id },
    retrato: async () => {
      const { rows } = await dono.query<object>(
        `select to_jsonb(k) as conciliacao, to_jsonb(c) as conta,
                (select jsonb_agg(to_jsonb(i) order by i.id) from conciliacao_itens i
                  where i.conciliacao_id = k.id) as itens,
                (select count(*) from auditoria_logs a
                  where a.organizacao_id = k.organizacao_id) as auditorias
           from conciliacoes k join contas_financeiras c on c.id = k.conta_id where k.id = $1`,
        [id],
      );
      return rows;
    },
  };
};

/** Modelo geral de CSV (`/mapeamentos-csv/{id}`) da empresa dada. */
const mapeamentoCsvDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const id = novoUuidV7();
  await dono.query(
    `insert into mapeamentos_csv (id, organizacao_id, nome, config) values ($1, $2, 'Modelo de B', $3)`,
    [id, organizacaoId, MODELO_GENERICO.config],
  );
  return {
    parametros: { id },
    retrato: async () => (await dono.query<object>('select * from mapeamentos_csv where id = $1', [id])).rows,
  };
};

/** Linha soma ativa da DRE da empresa dada, gravada pelo sistema. */
async function inserirLinhaDre(organizacaoId: string): Promise<string> {
  const id = novoUuidV7();
  await banco.comSistema(
    async (tx) => tx.$executeRaw`
      INSERT INTO linhas_dre (id, organizacao_id, codigo, nome, ordem, tipo, sinal)
      VALUES (${id}::uuid, ${organizacaoId}::uuid, 'linha_de_b', 'Linha de B', 10, 'soma', 'negativo')`,
  );
  return id;
}

/** Retrato de uma linha do plano (categoria ou linha da DRE) e da auditoria dela. */
async function retratoDoPlano(entidadeTipo: 'categoria' | 'linha_dre', id: string): Promise<unknown> {
  return banco.comSistema(async (tx) => ({
    linha:
      entidadeTipo === 'categoria'
        ? await tx.categoria.findUnique({ where: { id } })
        : await tx.linhaDre.findUnique({ where: { id } }),
    auditoria: await tx.auditoriaLog.findMany({ where: { entidadeTipo, entidadeId: id } }),
  }));
}

/**
 * Categoria (`/categorias/{id}`) da empresa dada: analítica financeira na raiz, numa linha soma, sem
 * função; `ativo` decide o estado.
 */
function categoriaDaEmpresa(ativo: boolean): FornecedorDeRecurso['criar'] {
  return async (organizacaoId) => {
    const linhaDreId = await inserirLinhaDre(organizacaoId);
    const id = novoUuidV7();
    await banco.comSistema(
      async (tx) => tx.$executeRaw`
        INSERT INTO categorias (id, organizacao_id, codigo, nome, natureza, analitica, linha_dre_id, ativo)
        VALUES (${id}::uuid, ${organizacaoId}::uuid, '9.01', 'Categoria de B', 'financeira', true,
                ${linhaDreId}::uuid, ${ativo})`,
    );
    return { parametros: { id }, retrato: async () => retratoDoPlano('categoria', id) };
  };
}

/** Linha da DRE (`/dre/estrutura/{id}`) da empresa dada; `ativo` decide o estado. */
function linhaDreDaEmpresa(ativo: boolean): FornecedorDeRecurso['criar'] {
  return async (organizacaoId) => {
    const id = await inserirLinhaDre(organizacaoId);
    if (!ativo) {
      await banco.comSistema(
        async (tx) => tx.$executeRaw`UPDATE linhas_dre SET ativo = false WHERE id = ${id}::uuid`,
      );
    }
    return { parametros: { id }, retrato: async () => retratoDoPlano('linha_dre', id) };
  };
}

/** Conta financeira (`/contas/{id}`) da empresa dada, caixa com saldo zero; `ativo` decide o estado. */
function contaDaEmpresa(ativo: boolean): FornecedorDeRecurso['criar'] {
  return async (organizacaoId) => {
    const id = novoUuidV7();
    await banco.comSistema(
      async (tx) => tx.$executeRaw`
        INSERT INTO contas_financeiras (id, organizacao_id, tipo, nome, saldo_inicial, data_saldo_inicial,
                                        saldo_atual, ativo)
        VALUES (${id}::uuid, ${organizacaoId}::uuid, 'caixa', 'Caixa de B', 0, '2026-12-01', 0, ${ativo})`,
    );
    return {
      parametros: { id },
      retrato: async () =>
        banco.comSistema(async (tx) => ({
          conta: await tx.contaFinanceira.findUnique({ where: { id } }),
          auditoria: await tx.auditoriaLog.findMany({ where: { entidadeTipo: 'conta', entidadeId: id } }),
        })),
    };
  };
}

/** Centro de custo (`/centros-custo/{id}`) raiz da empresa dada, gravado pelo sistema; `ativo` decide o estado. */
function centroDeCustoDaEmpresa(ativo: boolean): FornecedorDeRecurso['criar'] {
  return async (organizacaoId) => {
    const id = novoUuidV7();
    await banco.comSistema(
      async (tx) => tx.$executeRaw`
        INSERT INTO centros_custo (id, organizacao_id, codigo, nome, ativo)
        VALUES (${id}::uuid, ${organizacaoId}::uuid, 'CC-B', 'Centro de B', ${ativo})`,
    );
    return {
      parametros: { id },
      retrato: async () =>
        banco.comSistema(async (tx) => ({
          centro: await tx.centroCusto.findUnique({ where: { id } }),
          auditoria: await tx.auditoriaLog.findMany({
            where: { entidadeTipo: 'centro_custo', entidadeId: id },
          }),
        })),
    };
  };
}

/** Título (`/titulos/{id}`) a pagar, aberto, com uma parcela, da empresa dada. */
const tituloDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const membro = await criarMembro(organizacaoId, { papel: 'operador', status: 'ativo' });
  const id = await inserirTitulo({
    organizacaoId,
    pessoaId: await inserirPessoa({ organizacaoId, ehFornecedor: true }),
    criadoPor: membro.usuarioId,
    descricao: 'Título de B',
  });
  return {
    parametros: { id },
    retrato: async () =>
      banco.comSistema(async (tx) => ({
        titulo: await tx.$queryRaw<unknown[]>`SELECT * FROM titulos WHERE id = ${id}::uuid`,
        parcelas: await tx.$queryRaw<unknown[]>`SELECT * FROM parcelas WHERE titulo_id = ${id}::uuid`,
        anexos: await tx.$queryRaw<unknown[]>`SELECT * FROM titulo_anexos WHERE titulo_id = ${id}::uuid`,
        nota: await tx.$queryRaw<unknown[]>`SELECT * FROM notas_fiscais WHERE titulo_id = ${id}::uuid`,
        auditoria: await tx.auditoriaLog.findMany({ where: { entidadeTipo: 'titulo', entidadeId: id } }),
      })),
  };
};

/** Recorrência (`/recorrencias/{id}`) mensal, ativa, sem título gerado, da empresa dada. */
const recorrenciaDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const { usuarioId } = await criarMembro(organizacaoId, { papel: 'financeiro' });
  const id = await criarRecorrencia({
    organizacaoId,
    usuarioId,
    pessoaId: await inserirPessoa({ organizacaoId, ehFornecedor: true }),
    categoriaId: await inserirAnalitica({ organizacaoId }),
    contaId: await inserirConta({ organizacaoId }),
  });
  return {
    parametros: { id },
    retrato: async () =>
      banco.comSistema(async (tx) => ({
        recorrencia: await tx.recorrencia.findUnique({
          where: { id },
          include: { rateios: true, valores: true },
        }),
        auditoria: await tx.auditoriaLog.findMany({ where: { entidadeTipo: 'recorrencia', entidadeId: id } }),
      })),
  };
};

/** O valor inicial da recorrência (`/recorrencias/{id}/valores/{valorId}`). */
const valorDaRecorrencia: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const recorrencia = await recorrenciaDaEmpresa(organizacaoId);
  const recorrenciaId = recorrencia.parametros.id ?? '';
  const valor = await banco.comSistema(async (tx) =>
    tx.recorrenciaValor.findFirst({ where: { recorrenciaId } }),
  );
  return { ...recorrencia, parametros: { id: recorrenciaId, valorId: valor?.id ?? '' } };
};

/**
 * Parcela (`/parcelas/{id}`) do título de `tituloDaEmpresa`: o id na URL é o da parcela. O retrato
 * soma ao do título a auditoria da parcela (`parcela.agendar` grava com `entidadeTipo: 'parcela'`).
 */
const parcelaDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const titulo = await tituloDaEmpresa(organizacaoId);
  const tituloId = titulo.parametros.id ?? '';
  const [linha] = await banco.comSistema(
    async (tx) =>
      tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM parcelas WHERE titulo_id = ${tituloId}::uuid`,
  );
  const id = linha?.id ?? '';
  return {
    parametros: { id },
    retrato: async () => ({
      doTitulo: await titulo.retrato(),
      auditoriaDaParcela: await banco.comSistema(async (tx) =>
        tx.auditoriaLog.findMany({ where: { entidadeTipo: 'parcela', entidadeId: id } }),
      ),
    }),
  };
};

/** A baixa (`/movimentacoes/{id}`) que quitou o título de `parcelaDaEmpresa` (S6.7c). */
const baixaDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const parcela = await parcelaDaEmpresa(organizacaoId);
  const parcelaId = parcela.parametros.id ?? '';
  const { rows } = await dono.query<{ usuarioId: string; pessoaId: string }>(
    `select t.criado_por as "usuarioId", t.pessoa_id as "pessoaId"
       from titulos t join parcelas p on p.titulo_id = t.id where p.id = $1`,
    [parcelaId],
  );
  const { usuarioId = '', pessoaId = '' } = rows[0] ?? {};
  const contaId = await inserirConta({ organizacaoId });
  const categoriaId = await inserirAnalitica({ organizacaoId });
  const id = await lancarUm(
    { organizacaoId, usuarioId, pessoaId, categoriaId, contaId },
    { tipo: 'pagamento', valor: '100.00', alocacoes: [{ parcelaId, principal: '100.00' }] },
  );
  return {
    parametros: { id },
    retrato: async () => {
      const { rows: gravado } = await dono.query<object>(
        `select to_jsonb(c) as conta,
                (select count(*) from movimentacoes m where m.organizacao_id = c.organizacao_id) as livro,
                (select count(*) from auditoria_logs a where a.entidade_id = $2) as auditorias
           from contas_financeiras c where c.id = $1`,
        [contaId, id],
      );
      return { doTitulo: await parcela.retrato(), gravado };
    },
  };
};

/**
 * Anexo ativo (`/titulos/{id}/anexos/{anexoId}`) do título de `tituloDaEmpresa`, com um arquivo
 * confirmado da categoria `anexo_titulo` (S4.8). O retrato do título já traz os anexos.
 */
const anexoDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const titulo = await tituloDaEmpresa(organizacaoId);
  const id = titulo.parametros.id ?? '';
  const [arquivoId, anexoId] = [novoUuidV7(), novoUuidV7()];
  const chaveStorage = `org/${organizacaoId}/anexo_titulo/2026/12/${arquivoId}.pdf`;
  await banco.comSistema(async (tx) => {
    const criador = await tx.$queryRaw<{ criado_por: string }[]>`
      SELECT criado_por::text FROM titulos WHERE id = ${id}::uuid`;
    await tx.$executeRaw`
      INSERT INTO arquivos (id, organizacao_id, chave_storage, mime, tamanho_bytes, categoria, confirmado_em)
      VALUES (${arquivoId}::uuid, ${organizacaoId}::uuid, ${chaveStorage}, 'application/pdf', 1,
              'anexo_titulo', now())`;
    await tx.$executeRaw`
      INSERT INTO titulo_anexos (id, organizacao_id, titulo_id, arquivo_id, tipo, vinculado_por)
      VALUES (${anexoId}::uuid, ${organizacaoId}::uuid, ${id}::uuid, ${arquivoId}::uuid, 'boleto',
              ${criador[0]?.criado_por ?? ''}::uuid)`;
  });
  return { parametros: { id, anexoId }, retrato: async () => titulo.retrato() };
};

/** Regra de aprovação ativa (`/aprovacoes/regras/{id}`), com um nível do papel aprovador (S5.3). */
const regraDeAprovacaoDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const { id } = await inserirRegra({ organizacaoId, niveis: [porPapel(1, 1, 'aprovador')] });
  return {
    parametros: { id },
    retrato: async () =>
      banco.comSistema(async (tx) => ({
        regra: await tx.regraAprovacao.findUnique({ where: { id }, include: { niveis: true } }),
        auditoria: await tx.auditoriaLog.findMany({
          where: { entidadeTipo: 'regra_aprovacao', entidadeId: id },
        }),
      })),
  };
};

/** Solicitação pendente (`/aprovacoes/{id}`) de um título aguardando aprovação da empresa dada (S5.5b). */
const solicitacaoDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const { usuarioId } = await criarMembro(organizacaoId, { papel: 'operador', status: 'ativo' });
  const pessoaId = await inserirPessoa({ organizacaoId, ehFornecedor: true });
  const status = 'aguardando_aprovacao';
  const tituloId = await inserirTitulo({ organizacaoId, pessoaId, criadoPor: usuarioId, status });
  const { id } = await pendenteDe(tituloId);
  return {
    parametros: { id },
    retrato: async () => {
      const { rows } = await dono.query<object>(
        `select to_jsonb(s) as solicitacao, to_jsonb(t) as titulo,
                (select count(*) from aprovacao_decisoes d where d.solicitacao_id = s.id) as decisoes,
                (select count(*) from auditoria_logs a where a.entidade_id in (s.id, t.id)) as auditorias
           from solicitacoes_aprovacao s join titulos t on t.id = s.titulo_id where s.id = $1`,
        [id],
      );
      return rows;
    },
  };
};

/** O título de `solicitacaoDaEmpresa` (`/titulos/{id}/aprovacoes`): o id na URL é o do título (S5.5c). */
const tituloEmAprovacaoDaEmpresa: FornecedorDeRecurso['criar'] = async (organizacaoId) => {
  const solicitacao = await solicitacaoDaEmpresa(organizacaoId);
  const { rows } = await dono.query<{ titulo_id: string }>(
    'select titulo_id from solicitacoes_aprovacao where id = $1',
    [solicitacao.parametros.id],
  );
  return { parametros: { id: rows[0]?.titulo_id ?? '' }, retrato: async () => solicitacao.retrato() };
};

/** O mesmo corpo paga e pede o excesso (S6.4b, S6.4e3). */
const PAGAMENTO = {
  versao: 1,
  parcelaId: novoUuidV7(),
  contaId: novoUuidV7(),
  dataEfetiva: '2026-01-05',
  valorPago: '10.00',
};

export const FORNECEDORES: readonly FornecedorDeRecurso[] = [
  {
    padrao: /^PATCH \/equipe\/\{id\}$/,
    corpo: { versao: 1, papel: 'leitura' },
    criar: vinculoDeEquipe('ativo'),
  },
  {
    padrao: /^POST \/equipe\/\{id\}\/suspender$/,
    corpo: { versao: 1 },
    criar: vinculoDeEquipe('ativo'),
  },
  {
    padrao: /^POST \/equipe\/\{id\}\/reativar$/,
    corpo: { versao: 1 },
    criar: vinculoDeEquipe('suspenso'),
  },
  { padrao: /^POST \/arquivos\/\{id\}\/confirmar$/, criar: arquivoDaEmpresa(false) },
  { padrao: /^GET \/arquivos\/\{id\}\/url$/, criar: arquivoDaEmpresa(true) },
  { padrao: /^POST \/notificacoes\/\{id\}\/lida$/, criar: notificacaoDaEmpresa },
  { padrao: /^GET \/pessoas\/\{id\}$/, criar: pessoaDaEmpresa(true) },
  {
    padrao: /^PATCH \/pessoas\/\{id\}$/,
    corpo: { versao: 1, nome: 'Outro nome' },
    criar: pessoaDaEmpresa(true),
  },
  { padrao: /^POST \/pessoas\/\{id\}\/desativar$/, corpo: { versao: 1 }, criar: pessoaDaEmpresa(true) },
  { padrao: /^POST \/pessoas\/\{id\}\/ativar$/, corpo: { versao: 1 }, criar: pessoaDaEmpresa(false) },
  {
    padrao: /^PATCH \/categorias\/\{id\}$/,
    corpo: { versao: 1, nome: 'Outro nome' },
    criar: categoriaDaEmpresa(true),
  },
  {
    padrao: /^POST \/categorias\/\{id\}\/mover$/,
    corpo: { versao: 1, paiId: null },
    criar: categoriaDaEmpresa(true),
  },
  { padrao: /^POST \/categorias\/\{id\}\/desativar$/, corpo: { versao: 1 }, criar: categoriaDaEmpresa(true) },
  { padrao: /^POST \/categorias\/\{id\}\/ativar$/, corpo: { versao: 1 }, criar: categoriaDaEmpresa(false) },
  {
    padrao: /^POST \/categorias\/\{id\}\/atribuir-funcao$/,
    corpo: { versao: 1, funcao: 'juros_pagos' },
    criar: categoriaDaEmpresa(true),
  },
  {
    padrao: /^PATCH \/dre\/estrutura\/\{id\}$/,
    corpo: { versao: 1, nome: 'Outro nome' },
    criar: linhaDreDaEmpresa(true),
  },
  {
    padrao: /^POST \/dre\/estrutura\/\{id\}\/desativar$/,
    corpo: { versao: 1 },
    criar: linhaDreDaEmpresa(true),
  },
  {
    padrao: /^POST \/dre\/estrutura\/\{id\}\/ativar$/,
    corpo: { versao: 1 },
    criar: linhaDreDaEmpresa(false),
  },
  { padrao: /^GET \/contas\/\{id\}$/, criar: contaDaEmpresa(true) },
  {
    padrao: /^GET \/contas\/\{id\}\/extrato$/,
    consulta: { inicio: '2026-12-01', fim: '2026-12-31' },
    criar: contaDaEmpresa(true),
  },
  {
    padrao: /^PATCH \/contas\/\{id\}$/,
    corpo: { versao: 1, nome: 'Outro nome' },
    criar: contaDaEmpresa(true),
  },
  { padrao: /^POST \/contas\/\{id\}\/desativar$/, corpo: { versao: 1 }, criar: contaDaEmpresa(true) },
  { padrao: /^POST \/contas\/\{id\}\/ativar$/, corpo: { versao: 1 }, criar: contaDaEmpresa(false) },
  { padrao: /^GET \/titulos\/\{id\}$/, criar: tituloDaEmpresa },
  { padrao: /^GET \/titulos\/\{id\}\/aprovacoes$/, criar: tituloEmAprovacaoDaEmpresa },
  {
    padrao: /^PATCH \/titulos\/\{id\}$/,
    corpo: { versao: 1, descricao: 'Outra descrição' },
    criar: tituloDaEmpresa,
  },
  {
    padrao: /^POST \/titulos\/\{id\}\/cancelar$/,
    corpo: { versao: 1, justificativa: 'Lançado em duplicidade' },
    criar: tituloDaEmpresa,
  },
  {
    padrao: /^POST \/titulos\/\{id\}\/reaplicar-aprovacao$/,
    corpo: { solicitacaoId: novoUuidV7(), versao: 1 },
    criar: tituloEmAprovacaoDaEmpresa,
  },
  {
    padrao: /^POST \/titulos\/\{id\}\/reenviar-aprovacao$/,
    corpo: { versao: 1 },
    criar: tituloEmAprovacaoDaEmpresa,
  },
  {
    padrao: /^POST \/titulos\/\{id\}\/anexos$/,
    corpo: { arquivoId: novoUuidV7(), tipo: 'nf' },
    criar: tituloDaEmpresa,
  },
  { padrao: /^DELETE \/titulos\/\{id\}\/anexos\/\{anexoId\}$/, criar: anexoDaEmpresa },
  {
    padrao: /^PUT \/titulos\/\{id\}\/nota-fiscal$/,
    corpo: { numero: '123', emitidaEm: '2026-01-05' },
    criar: tituloDaEmpresa,
  },
  {
    padrao: /^GET \/titulos\/\{id\}\/baixas\/previa$/,
    consulta: { parcelaId: PAGAMENTO.parcelaId },
    criar: tituloDaEmpresa,
  },
  { padrao: /^POST \/titulos\/\{id\}\/baixas$/, corpo: PAGAMENTO, criar: tituloDaEmpresa },
  { padrao: /^POST \/titulos\/\{id\}\/baixas\/excesso$/, corpo: PAGAMENTO, criar: tituloDaEmpresa },
  {
    padrao: /^POST \/movimentacoes\/\{id\}\/estornar$/,
    corpo: { dataEfetiva: '2026-12-10', justificativa: 'Pago em duplicidade' },
    criar: baixaDaEmpresa,
  },
  {
    padrao: /^PATCH \/parcelas\/\{id\}\/agendamento$/,
    corpo: { versao: 1, dataProgramada: '2099-01-05' },
    criar: parcelaDaEmpresa,
  },
  { padrao: /^GET \/recorrencias\/\{id\}$/, criar: recorrenciaDaEmpresa },
  {
    padrao: /^PATCH \/recorrencias\/\{id\}$/,
    corpo: { versao: 1, descricao: 'Outra descrição' },
    criar: recorrenciaDaEmpresa,
  },
  {
    padrao: /^POST \/recorrencias\/\{id\}\/valores$/,
    corpo: { versao: 1, valor: '200.00', vigenteDesde: '2027-03-10' },
    criar: recorrenciaDaEmpresa,
  },
  {
    padrao: /^PATCH \/recorrencias\/\{id\}\/valores\/\{valorId\}$/,
    corpo: { versao: 1, valor: '200.00' },
    criar: valorDaRecorrencia,
  },
  { padrao: /^GET \/recorrencias\/\{id\}\/titulos$/, criar: recorrenciaDaEmpresa },
  {
    padrao: /^POST \/recorrencias\/\{id\}\/(pausar|retomar|cancelar|gerar-atrasadas)$/,
    corpo: { versao: 1 },
    criar: recorrenciaDaEmpresa,
  },
  {
    padrao: /^POST \/recorrencias\/\{id\}\/(pular|confirmar-duplicidade)$/,
    corpo: { versao: 1, data: '2027-02-10', justificativa: 'Uma justificativa' },
    criar: recorrenciaDaEmpresa,
  },
  {
    padrao: /^POST \/recorrencias\/\{id\}\/pular-atrasadas$/,
    corpo: { versao: 1, justificativa: 'Uma justificativa' },
    criar: recorrenciaDaEmpresa,
  },
  {
    padrao: /^PATCH \/centros-custo\/\{id\}$/,
    corpo: { versao: 1, nome: 'Outro nome' },
    criar: centroDeCustoDaEmpresa(true),
  },
  {
    padrao: /^POST \/centros-custo\/\{id\}\/mover$/,
    corpo: { versao: 1, paiId: null },
    criar: centroDeCustoDaEmpresa(true),
  },
  {
    padrao: /^POST \/centros-custo\/\{id\}\/desativar$/,
    corpo: { versao: 1 },
    criar: centroDeCustoDaEmpresa(true),
  },
  {
    padrao: /^POST \/centros-custo\/\{id\}\/ativar$/,
    corpo: { versao: 1 },
    criar: centroDeCustoDaEmpresa(false),
  },
  { padrao: /^GET \/importacoes\/\{id\}$/, criar: importacaoDaEmpresa },
  {
    padrao: /^POST \/importacoes\/\{id\}\/confirmar$/,
    corpo: { versao: 1 },
    criar: importacaoDaEmpresa,
  },
  {
    padrao: /^POST \/importacoes\/\{id\}\/descartar$/,
    corpo: { versao: 1 },
    criar: importacaoDaEmpresa,
  },
  {
    padrao: /^POST \/importacoes\/\{id\}\/desfazer$/,
    corpo: { versao: 1, justificativa: 'Conta errada' },
    criar: importacaoDaEmpresa,
  },
  {
    padrao: /^POST \/extratos\/\{linhaId\}\/criar-movimentacao$/,
    corpo: { tipo: 'tarifa', descricao: 'Tarifa do banco', categoriaId: novoUuidV7() },
    criar: linhaDoExtratoDaEmpresa,
  },
  {
    padrao: /^POST \/conciliacao\/\{id\}\/desfazer$/,
    corpo: { justificativa: 'Linha do outro pagamento' },
    criar: conciliacaoDaEmpresa,
  },
  { padrao: /^GET \/mapeamentos-csv\/\{id\}$/, criar: mapeamentoCsvDaEmpresa },
  {
    padrao: /^PATCH \/mapeamentos-csv\/\{id\}$/,
    corpo: { versao: 1, nome: 'Outro nome' },
    criar: mapeamentoCsvDaEmpresa,
  },
  { padrao: /^GET \/aprovacoes\/regras\/\{id\}$/, criar: regraDeAprovacaoDaEmpresa },
  {
    padrao: /^PATCH \/aprovacoes\/regras\/\{id\}$/,
    corpo: { versao: 1, nome: 'Outro nome' },
    criar: regraDeAprovacaoDaEmpresa,
  },
  { padrao: /^POST \/aprovacoes\/\{id\}\/aprovar$/, corpo: { versao: 1 }, criar: solicitacaoDaEmpresa },
  {
    padrao: /^POST \/aprovacoes\/\{id\}\/rejeitar$/,
    corpo: { versao: 1, justificativa: 'Valor acima do contrato' },
    criar: solicitacaoDaEmpresa,
  },
];

/** O fornecedor da rota; sem ele, erro dizendo o que cadastrar. */
export function fornecedorPara(rota: RotaDoContrato): FornecedorDeRecurso {
  const achado = FORNECEDORES.find((fornecedor) => fornecedor.padrao.test(rota.nome));
  if (achado === undefined) {
    throw new Error(
      `${rota.nome} (${rota.operacao}) tem parâmetro de caminho e nenhum fornecedor de recurso de outra ` +
        'empresa: cadastre um em src/__tests__/acesso/fornecedores-de-recurso.ts (FORNECEDORES)',
    );
  }
  return achado;
}
