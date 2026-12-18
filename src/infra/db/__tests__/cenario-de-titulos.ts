// Cenário dos testes de banco das migrations 06 titulos e 06b titulos_protecoes (S4.2, docs/04
// P11, D51): empresa com usuário, pessoa, categoria analítica e conta, e linhas de titulos,
// parcelas e titulo_rateios. Por padrão grava como dono (ignora o RLS, mas não os gatilhos); com um
// executor (conexão de comoApp), grava como zflow_app. Os gatilhos só deixam nascer título aberto
// ou aguardando_aprovacao e parcela aberta sem baixa: os outros estados se alcançam por UPDATE,
// como o ExecutorDeTransicao faz (baixarParcela, levarTituloA, cancelarTitulo).
import { randomUUID } from 'node:crypto';
import {
  criarEmpresa,
  dono,
  type Executor,
  inserirAnalitica,
  inserirConta,
  inserirPessoa,
} from './cenario-de-cadastros.js';

/** O que um título precisa existir antes: empresa, criador, pessoa, categoria e conta. */
export interface EmpresaDeTitulos {
  readonly organizacaoId: string;
  readonly usuarioId: string;
  readonly pessoaId: string;
  readonly categoriaId: string;
  readonly contaId: string;
}

export async function criarUsuario(): Promise<string> {
  const id = randomUUID();
  await dono.query(`insert into usuarios (id, nome, email, senha_hash) values ($1, 'Criador', $2, 'hash')`, [
    id,
    `${id}@teste.local`,
  ]);
  return id;
}

export async function criarEmpresaDeTitulos(): Promise<EmpresaDeTitulos> {
  const organizacaoId = await criarEmpresa();
  return {
    organizacaoId,
    usuarioId: await criarUsuario(),
    pessoaId: await inserirPessoa({ organizacaoId, ehFornecedor: true }),
    categoriaId: await inserirAnalitica({ organizacaoId }),
    contaId: await inserirConta({ organizacaoId }),
  };
}

export interface NovoTitulo {
  readonly organizacaoId: string;
  readonly pessoaId: string;
  readonly criadoPor: string;
  readonly tipo?: string;
  readonly descricao?: string;
  readonly documentoNumero?: string | null;
  readonly linhaDigitavel?: string | null;
  readonly competencia?: string;
  readonly valorTotal?: string;
  readonly status?: string;
  readonly aprovadoEm?: string | null;
  readonly canceladoMotivo?: string | null;
  readonly versao?: number;
}

const PADRAO_DO_TITULO = {
  tipo: 'pagar',
  descricao: 'Aluguel',
  documentoNumero: null,
  linhaDigitavel: null,
  competencia: '2026-12-01',
  valorTotal: '100.00',
  status: 'aberto',
  aprovadoEm: null,
  canceladoMotivo: null,
  versao: 1,
} as const;

export async function inserirTitulo(dados: NovoTitulo, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  const t = { ...PADRAO_DO_TITULO, ...dados };
  await executor.query(
    `insert into titulos (id, organizacao_id, tipo, pessoa_id, descricao, documento_numero, linha_digitavel,
                          competencia, valor_total, status, criado_por, aprovado_em, cancelado_motivo, versao)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      id,
      t.organizacaoId,
      t.tipo,
      t.pessoaId,
      t.descricao,
      t.documentoNumero,
      t.linhaDigitavel,
      t.competencia,
      t.valorTotal,
      t.status,
      t.criadoPor,
      t.aprovadoEm,
      t.canceladoMotivo,
      t.versao,
    ],
  );
  return id;
}

/** Título padrão (aberto, R$ 100,00) da empresa do cenário. */
export async function inserirTituloDa(
  empresa: EmpresaDeTitulos,
  dados: Partial<NovoTitulo> = {},
  executor: Executor = dono,
): Promise<string> {
  const base = {
    organizacaoId: empresa.organizacaoId,
    pessoaId: empresa.pessoaId,
    criadoPor: empresa.usuarioId,
  };
  return inserirTitulo({ ...base, ...dados }, executor);
}

export interface NovaParcela {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly numero?: number;
  readonly valor?: string;
  readonly vencimento?: string;
  readonly dataProgramada?: string | null;
  readonly contaPrevistaId?: string | null;
  readonly valorBaixado?: string;
  readonly status?: string;
  readonly multaPct?: string;
  readonly jurosMesPct?: string;
  readonly descontoValor?: string;
  readonly descontoAte?: string | null;
  readonly versao?: number;
}

const PADRAO_DA_PARCELA = {
  numero: 1,
  valor: '100.00',
  vencimento: '2026-12-10',
  dataProgramada: null,
  contaPrevistaId: null,
  valorBaixado: '0.00',
  status: 'aberta',
  multaPct: '0',
  jurosMesPct: '0',
  descontoValor: '0.00',
  descontoAte: null,
  versao: 1,
} as const;

export async function inserirParcela(dados: NovaParcela, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  const p = { ...PADRAO_DA_PARCELA, ...dados };
  await executor.query(
    `insert into parcelas (id, organizacao_id, titulo_id, numero, valor, vencimento, data_programada,
                           conta_prevista_id, valor_baixado, status, multa_pct, juros_mes_pct,
                           desconto_valor, desconto_ate, versao)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      id,
      p.organizacaoId,
      p.tituloId,
      p.numero,
      p.valor,
      p.vencimento,
      p.dataProgramada,
      p.contaPrevistaId,
      p.valorBaixado,
      p.status,
      p.multaPct,
      p.jurosMesPct,
      p.descontoValor,
      p.descontoAte,
      p.versao,
    ],
  );
  return id;
}

export interface NovoRateio {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly categoriaId: string;
  readonly centroCustoId?: string | null;
  readonly valor?: string;
  readonly percentual?: string | null;
}

export async function inserirRateio(dados: NovoRateio, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  await executor.query(
    `insert into titulo_rateios (id, organizacao_id, titulo_id, categoria_id, centro_custo_id, valor, percentual)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      dados.organizacaoId,
      dados.tituloId,
      dados.categoriaId,
      dados.centroCustoId ?? null,
      dados.valor ?? '100.00',
      dados.percentual ?? null,
    ],
  );
  return id;
}

/** Linha digitável canônica de teste (o banco só confere o formato; os DVs são do domínio). */
export function linhaDeTeste(digitos = 47): string {
  const semente = randomUUID().replace(/\D/g, '');
  return semente.padEnd(digitos, '7').slice(0, digitos);
}

/**
 * Baixa (ou estorno) do principal da parcela: valor_baixado e status no mesmo UPDATE, com o status
 * de situacaoApos (RN-13).
 */
export async function baixarParcela(
  id: string,
  valorBaixado: string,
  executor: Executor = dono,
): Promise<void> {
  await executor.query(
    `update parcelas
        set valor_baixado = $2::numeric,
            status = case when $2::numeric = 0 then 'aberta'
                          when $2::numeric < valor then 'parcial'
                          else 'liquidada' end,
            versao = versao + 1, updated_at = now()
      where id = $1`,
    [id, valorBaixado],
  );
}

/** Transição do título por UPDATE, como dono (rejeitado, liquidado, aberto com aprovado_em...). */
export async function levarTituloA(
  id: string,
  status: string,
  aprovadoEm: string | null = null,
): Promise<void> {
  await dono.query(
    `update titulos set status = $2, aprovado_em = $3, versao = versao + 1, updated_at = now() where id = $1`,
    [id, status, aprovadoEm],
  );
}

/** Cancela o título e as parcelas abertas dele (como o cancelamento da S4.7). */
export async function cancelarTitulo(id: string, motivo = 'Lançado em duplicidade'): Promise<void> {
  await dono.query(`update parcelas set status = 'cancelada' where titulo_id = $1 and status = 'aberta'`, [
    id,
  ]);
  await dono.query(`update titulos set status = 'cancelado', cancelado_motivo = $2 where id = $1`, [
    id,
    motivo,
  ]);
}
