import { describe, expect, it } from 'vitest';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { PayloadDaAprovacaoAberta } from '../eventos/eventos-de-aprovacoes.js';
import {
  MOTIVOS_DA_ABERTURA,
  MOTIVOS_DA_SOLICITACAO,
  SolicitacoesRepository,
} from '../repositories/solicitacoes.repository.js';

const ID = '01980000-0000-7000-8000-000000000001';

async function lerMotivo(motivo: string): Promise<unknown> {
  const linha = {
    ...{ id: ID, versao: 1, titulo_id: ID, status: 'aprovada', motivo },
    ...{ created_at: new Date(0), nivel_atual: null, regra_snapshot: null, excesso: null },
  };
  const tx = txInerte();
  Object.assign(tx, { $queryRaw: async () => Promise.resolve([linha]) });
  const [lida] = await new SolicitacoesRepository().ler(tx, { organizacaoId: ID, ids: [ID] });
  return lida?.motivo;
}

describe('S6.4c2 · motivos da solicitação (D74 d)', () => {
  it('a abertura do título não ganha o excesso; a leitura, sim', () => {
    expect(MOTIVOS_DA_ABERTURA).toEqual(['criacao', 'alteracao', 'reenvio', 'reaplicacao']);
    expect(MOTIVOS_DA_SOLICITACAO).toEqual([...MOTIVOS_DA_ABERTURA, 'excesso_na_baixa']);
  });

  it.each(MOTIVOS_DA_SOLICITACAO)('%s: o banco e o evento são lidos', async (motivo) => {
    expect(await lerMotivo(motivo)).toBe(motivo);
    const payload = { motivo, autorId: ID };
    expect(PayloadDaAprovacaoAberta.parse(payload)).toEqual(payload);
  });

  it('motivo desconhecido segue recusado nos dois', async () => {
    await expect(lerMotivo('outro')).rejects.toThrow();
    expect(PayloadDaAprovacaoAberta.safeParse({ motivo: 'outro', autorId: ID }).success).toBe(false);
  });
});
