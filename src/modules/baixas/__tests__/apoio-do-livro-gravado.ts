// O que a baixa deixou no banco, lido pelo dono, e falhas do banco provocadas por gatilho do teste.
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';

const LIVRO = `(select jsonb_agg(jsonb_build_object('conta', m.conta_id, 'data', m.data_efetiva,
    'valor', m.valor::text, 'tipo', m.tipo, 'sentido', m.sentido) order by m.id)
  from movimentacoes m where m.organizacao_id = $1)`;
const ALOCACOES = `(select jsonb_agg(jsonb_build_object('parcela', a.parcela_id, 'principal', a.principal::text,
    'multa', a.multa::text, 'juros', a.juros::text, 'desconto', a.desconto::text) order by a.movimentacao_id)
  from movimentacao_alocacoes a where a.organizacao_id = $1)`;
const CLASSIFICACOES = `(select coalesce(jsonb_object_agg(c.componente, g.funcao || ' ' || c.valor), '{}')
  from movimentacao_classificacoes c join categorias g on g.id = c.categoria_id where c.organizacao_id = $1)`;
const PARCELAS = `(select jsonb_agg(concat_ws(' ', p.valor_baixado, p.status, p.versao) order by p.numero)
  from parcelas p where p.organizacao_id = $1)`;
const TITULOS = `(select jsonb_agg(concat_ws(' ', t.status, t.versao) order by t.id)
  from titulos t where t.organizacao_id = $1)`;
const CONTAS = `(select jsonb_agg(c.saldo_atual::text order by c.id)
  from contas_financeiras c where c.organizacao_id = $1)`;
const AUDITORIAS = `(select jsonb_agg(l.acao order by l.acao) from auditoria_logs l
  where l.organizacao_id = $1 and l.acao ~ '^(baixa|parcela|titulo)[.]')`;
const ENCARGOS_AUDITADOS = `(select jsonb_agg(jsonb_build_array(l.depois -> 'encargosSugeridos',
    l.depois -> 'encargosInformados') order by l.entidade_id)
  from auditoria_logs l where l.organizacao_id = $1 and l.acao in ('baixa.pagar', 'baixa.receber'))`;

/** Tudo da empresa, então uma linha a mais em qualquer tabela aparece. */
export async function livroGravadoNa(empresa: string): Promise<unknown> {
  const { rows } = await dono.query<{ gravado: unknown }>(
    `select jsonb_build_object('livro', ${LIVRO}, 'alocacoes', ${ALOCACOES},
       'classificacoes', ${CLASSIFICACOES}, 'parcelas', ${PARCELAS}, 'titulos', ${TITULOS},
       'contas', ${CONTAS}, 'auditorias', ${AUDITORIAS}, 'encargos', ${ENCARGOS_AUDITADOS}) as gravado`,
    [empresa],
  );
  return rows[0]?.gravado;
}

export interface GatilhoDeTeste {
  /** `before update on parcelas`, por exemplo. */
  readonly evento: string;
  /** Só no COMMIT. */
  readonly adiado?: boolean;
  readonly corpo: string;
}

/** Um gatilho do teste, só para esta empresa, enquanto a ação roda. */
export async function comGatilho<T>(
  empresa: string,
  { evento, adiado = false, corpo }: GatilhoDeTeste,
  acao: () => Promise<T>,
): Promise<T> {
  const [tabela = ''] = evento.split(' ').slice(-1);
  const [tipo, adiamento] = adiado
    ? ['constraint trigger', 'deferrable initially deferred']
    : ['trigger', ''];
  await dono.query(`
    create function qa_falha() returns trigger language plpgsql as $f$ begin ${corpo}; return new; end $f$;
    create ${tipo} zz_qa_falha ${evento} ${adiamento} for each row
      when (new.organizacao_id = '${empresa}') execute function qa_falha()`);
  try {
    return await acao();
  } finally {
    await dono.query(`drop trigger zz_qa_falha on ${tabela}; drop function qa_falha()`);
  }
}

/** A reserva da requisição some (venceu) com a primeira ainda em curso. */
export async function perderReserva(chave: string): Promise<void> {
  await dono.query('delete from idempotencia where chave = $1', [chave]);
}

export async function reservasDa(chave: string): Promise<number> {
  const { rows } = await dono.query('select 1 from idempotencia where chave = $1', [chave]);
  return rows.length;
}
