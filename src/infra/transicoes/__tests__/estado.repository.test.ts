import { describe, expect, it } from 'vitest';
import { capturarAppErrorAssincrono } from '../../../domain/estados/__tests__/capturar-app-error.js';
import { ErroConflito, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import { EstadoRepository } from '../estado.repository.js';
import type { MudancaDeStatus } from '../portas.js';
import { COLUNAS_RESERVADAS, TABELAS_COM_ESTADO, type ConfiguracaoDeTabela } from '../tabelas-com-estado.js';
import { ALVO, EXEMPLO_ID, ORGANIZACAO_ID } from './portas-em-memoria.js';
import { txQueCaptura } from './tx-que-captura.js';

const repositorio = new EstadoRepository<'exemplos'>({
  exemplos: { colunas: ['valor_baixado', 'fechado_em'] },
});
const FECHADO_EM = new Date('2026-12-12T10:00:00.000Z');

function mudanca(campos: MudancaDeStatus['campos'] = {}): MudancaDeStatus {
  return { de: 'aberto', para: 'fechado', versao: 3, campos };
}

describe('EstadoRepository (SQL montado, sem banco)', () => {
  it('lerStatus: lê status, organização e versão da tabela da lista, com o id como parâmetro', async () => {
    const { tx, capturados } = txQueCaptura({
      linhas: [{ status: 'aberto', organizacao_id: ORGANIZACAO_ID, versao: 3 }],
    });
    await expect(repositorio.lerStatus(tx, ALVO)).resolves.toEqual({
      status: 'aberto',
      organizacaoId: ORGANIZACAO_ID,
      versao: 3,
    });
    expect(capturados).toEqual([
      {
        texto: 'select status, organizacao_id, versao from "exemplos" where id = $1::uuid',
        valores: [EXEMPLO_ID],
      },
    ]);
  });

  it('lerStatus sem linha (inexistente ou de outra empresa) → 404', async () => {
    const { tx } = txQueCaptura({ linhas: [] });
    const erro = await capturarAppErrorAssincrono(() => repositorio.lerStatus(tx, ALVO));
    expect(erro).toBeInstanceOf(ErroNaoEncontrado);
    expect(erro.status).toBe(404);
    expect(erro.detalhes).toEqual({ recurso: 'exemplos' });
  });

  it('mudarStatus: trava otimista com status e versão, valores sempre como parâmetros', async () => {
    const { tx, capturados } = txQueCaptura({ afetadas: 1 });
    await repositorio.mudarStatus(tx, ALVO, mudanca());
    expect(capturados).toHaveLength(1);
    const [sql] = capturados;
    expect(sql?.texto).toBe(
      'update "exemplos" set status = $1,versao = versao + 1,updated_at = now() ' +
        'where id = $2::uuid and status = $3 and versao = $4',
    );
    expect(sql?.valores).toEqual(['fechado', EXEMPLO_ID, 'aberto', 3]);
  });

  it('mudarStatus: lista vai num parâmetro só, para coluna text[]', async () => {
    const { tx, capturados } = txQueCaptura({ afetadas: 1 });
    await repositorio.mudarStatus(tx, ALVO, mudanca({ valor_baixado: ['um', 'dois'] }));
    expect(capturados[0]?.valores[1]).toEqual(['um', 'dois']);
  });

  it('mudarStatus: campos extras da lista vão no mesmo UPDATE como parâmetros', async () => {
    const { tx, capturados } = txQueCaptura({ afetadas: 1 });
    await repositorio.mudarStatus(tx, ALVO, mudanca({ valor_baixado: '150.25', fechado_em: FECHADO_EM }));
    const [sql] = capturados;
    expect(sql?.texto).toContain(
      'set status = $1,versao = versao + 1,updated_at = now(),"valor_baixado" = $2,"fechado_em" = $3',
    );
    expect(sql?.texto).toContain('and status = $5 and versao = $6');
    expect(sql?.texto).not.toContain('150.25');
    expect(sql?.valores).toEqual(['fechado', '150.25', FECHADO_EM, EXEMPLO_ID, 'aberto', 3]);
  });

  it('valor malicioso num campo extra fica no parâmetro, nunca no texto do SQL', async () => {
    const { tx, capturados } = txQueCaptura({ afetadas: 1 });
    const malicioso = "x'; drop table exemplos; --";
    await repositorio.mudarStatus(tx, ALVO, mudanca({ valor_baixado: malicioso }));
    expect(capturados[0]?.texto).not.toContain('drop table');
    expect(capturados[0]?.valores).toContain(malicioso);
  });

  it('mudarStatus sem linha alterada (corrida) → 409 estado_alterado', async () => {
    const { tx } = txQueCaptura({ afetadas: 0 });
    const erro = await capturarAppErrorAssincrono(() => repositorio.mudarStatus(tx, ALVO, mudanca()));
    expect(erro).toBeInstanceOf(ErroConflito);
    expect(erro.status).toBe(409);
    expect(erro.codigo).toBe('estado_alterado');
    expect(erro.detalhes).toEqual({ de: 'aberto', versao: 3 });
  });

  it.each(COLUNAS_RESERVADAS)(
    'coluna reservada %s em campos extras → Error antes de qualquer SQL',
    async (coluna) => {
      const { tx, capturados } = txQueCaptura();
      await expect(repositorio.mudarStatus(tx, ALVO, mudanca({ [coluna]: 'x' }))).rejects.toThrow(
        'Coluna reservada',
      );
      expect(capturados).toEqual([]);
    },
  );

  it('coluna reservada é recusada mesmo se alguém a puser na lista da tabela', async () => {
    const descuidado = new EstadoRepository<'exemplos'>({ exemplos: { colunas: ['status', 'versao'] } });
    const { tx, capturados } = txQueCaptura();
    await expect(descuidado.mudarStatus(tx, ALVO, mudanca({ versao: 99 }))).rejects.toThrow(
      'Coluna reservada',
    );
    expect(capturados).toEqual([]);
  });

  it('coluna fora da lista da tabela → Error antes de qualquer SQL', async () => {
    const { tx, capturados } = txQueCaptura();
    await expect(repositorio.mudarStatus(tx, ALVO, mudanca({ 'senha"; --': 'x' }))).rejects.toThrow(
      'fora da lista fechada',
    );
    expect(capturados).toEqual([]);
  });

  it('tabela fora do mapa → Error antes de qualquer SQL (leitura e escrita)', async () => {
    const soOutras = new EstadoRepository<string>({ outras: { colunas: ['valor_baixado'] } });
    const { tx, capturados } = txQueCaptura();
    await expect(soOutras.lerStatus(tx, ALVO)).rejects.toThrow('fora da lista fechada');
    await expect(soOutras.mudarStatus(tx, ALVO, mudanca({ valor_baixado: '1.00' }))).rejects.toThrow(
      'fora da lista fechada',
    );
    expect(capturados).toEqual([]);
  });
});

describe('TABELAS_COM_ESTADO', () => {
  it('nenhuma tabela real lista coluna reservada', () => {
    const tabelas: Readonly<Record<string, ConfiguracaoDeTabela>> = TABELAS_COM_ESTADO;
    const reservadas: readonly string[] = COLUNAS_RESERVADAS;
    const conflitos: string[] = [];
    for (const [tabela, { colunas }] of Object.entries(tabelas)) {
      conflitos.push(...colunas.filter((coluna) => reservadas.includes(coluna)).map((c) => `${tabela}.${c}`));
    }
    expect(conflitos).toEqual([]);
  });
});

describe('EstadoRepository em lote (SQL montado, sem banco)', () => {
  const OUTRO_ID = '0193a1b2-0000-7000-8000-0000000000e2';
  const alvos = [
    { id: EXEMPLO_ID, de: 'aberto', para: 'fechado', versao: 3 },
    { id: OUTRO_ID, de: 'aberto', para: 'fechado', versao: 7 },
  ];

  it('lerStatusEmLote: um SELECT por id, devolvido por id', async () => {
    const linha = { organizacao_id: ORGANIZACAO_ID, status: 'aberto' };
    const { tx, capturados } = txQueCaptura({
      linhas: [
        { ...linha, id: OUTRO_ID, versao: 7 },
        { ...linha, id: EXEMPLO_ID, versao: 3 },
      ],
    });

    const lidas = await repositorio.lerStatusEmLote(tx, 'exemplos', [EXEMPLO_ID, OUTRO_ID]);

    expect(lidas.get(EXEMPLO_ID)).toEqual({ status: 'aberto', organizacaoId: ORGANIZACAO_ID, versao: 3 });
    expect(lidas.get(OUTRO_ID)?.versao).toBe(7);
    expect(capturados).toEqual([
      {
        texto: 'select id, status, organizacao_id, versao from "exemplos" where id = any($1::uuid[])',
        valores: [[EXEMPLO_ID, OUTRO_ID]],
      },
    ]);
  });

  it('lerStatusEmLote: faltou uma linha → 404', async () => {
    const { tx } = txQueCaptura({
      linhas: [{ id: EXEMPLO_ID, organizacao_id: ORGANIZACAO_ID, status: 'aberto', versao: 3 }],
    });
    const erro = await capturarAppErrorAssincrono(() =>
      repositorio.lerStatusEmLote(tx, 'exemplos', [EXEMPLO_ID, OUTRO_ID]),
    );
    expect([erro.status, erro.detalhes]).toEqual([404, { recurso: 'exemplos' }]);
  });

  it('mudarStatusEmLote: um UPDATE com status e versão de cada alvo e os campos extras da lista', async () => {
    const { tx, capturados } = txQueCaptura({ afetadas: 2 });
    await repositorio.mudarStatusEmLote(tx, 'exemplos', { alvos, campos: { valor_baixado: '1.00' } });
    expect(capturados).toEqual([
      {
        texto:
          'update "exemplos" set status = u.para,versao = versao + 1,updated_at = now(),"valor_baixado" = $1 ' +
          'from unnest($2::uuid[], $3::text[], $4::text[], $5::int[]) as u(alvo_id, de, para, versao_lida) ' +
          'where id = u.alvo_id and status = u.de and versao = u.versao_lida',
        valores: ['1.00', [EXEMPLO_ID, OUTRO_ID], ['aberto', 'aberto'], ['fechado', 'fechado'], [3, 7]],
      },
    ]);
  });

  it('mudarStatusEmLote: menos linhas que alvos (corrida) → 409 estado_alterado', async () => {
    const { tx } = txQueCaptura({ afetadas: 1 });
    const erro = await capturarAppErrorAssincrono(() =>
      repositorio.mudarStatusEmLote(tx, 'exemplos', { alvos, campos: {} }),
    );
    expect([erro.status, erro.codigo]).toEqual([409, 'estado_alterado']);
  });

  it.each([
    ['reservada', 'versao', 'Coluna reservada'],
    ['fora da lista', 'outra', 'fora da lista fechada'],
  ])('coluna %s em campos extras do lote → Error antes de qualquer SQL', async (_caso, coluna, mensagem) => {
    const { tx, capturados } = txQueCaptura();
    await expect(
      repositorio.mudarStatusEmLote(tx, 'exemplos', { alvos, campos: { [coluna]: 'x' } }),
    ).rejects.toThrow(mensagem);
    expect(capturados).toEqual([]);
  });
});
