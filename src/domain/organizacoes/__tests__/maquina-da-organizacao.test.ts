import { describe, expect, it } from 'vitest';
import { ErroPermissao, ErroTransicao } from '../../../shared/errors/index.js';
import { capturarAppError } from '../../estados/__tests__/capturar-app-error.js';
import {
  ACOES_DA_ORGANIZACAO,
  adminComoAtor,
  maquinaDaOrganizacao,
  STATUS_DA_ORGANIZACAO,
  type AcaoDaOrganizacao,
  type StatusDaOrganizacao,
} from '../maquina-da-organizacao.js';

const admin = adminComoAtor('admin-1');
const painel = { ator: admin, origem: 'painel', contexto: null } as const;

const VALIDAS: readonly (readonly [AcaoDaOrganizacao, StatusDaOrganizacao, StatusDaOrganizacao])[] = [
  ['aprovar', 'pendente', 'ativa'],
  ['rejeitar', 'pendente', 'rejeitada'],
  ['suspender', 'ativa', 'suspensa'],
  ['reativar', 'suspensa', 'ativa'],
];

const INVALIDAS = ACOES_DA_ORGANIZACAO.flatMap((acao) =>
  STATUS_DA_ORGANIZACAO.filter(
    (estado) => !VALIDAS.some(([valida, de]) => valida === acao && de === estado),
  ).map((estado) => ({ acao, estado })),
);

describe('maquinaDaOrganizacao (S2.4b)', () => {
  it.each(VALIDAS)('%s: %s → %s', (acao, de, para) => {
    expect(maquinaDaOrganizacao.destino({ ...painel, acao, estado: de })).toBe(para);
  });

  it.each(INVALIDAS)('$acao a partir de $estado → 409 transicao_invalida', ({ acao, estado }) => {
    const erro = capturarAppError(() => maquinaDaOrganizacao.destino({ ...painel, acao, estado }));
    expect(erro).toBeInstanceOf(ErroTransicao);
    expect(erro.status).toBe(409);
    expect(erro.detalhes).toEqual({ maquina: 'organizacao', acao, de: estado });
  });

  it('são 12 transições inválidas (4 ações × 4 estados − 4 válidas)', () => {
    expect(INVALIDAS).toHaveLength(12);
  });

  it('rejeitada é terminal: nenhuma ação sai dela', () => {
    expect(maquinaDaOrganizacao.ehFinal('rejeitada')).toBe(true);
    expect(maquinaDaOrganizacao.acoesPermitidas({ ...painel, estado: 'rejeitada' })).toEqual([]);
  });

  it('só rejeitada é final', () => {
    expect(STATUS_DA_ORGANIZACAO.filter((estado) => maquinaDaOrganizacao.ehFinal(estado))).toEqual([
      'rejeitada',
    ]);
  });

  it('rejeitar e suspender exigem justificativa; aprovar e reativar não', () => {
    expect(ACOES_DA_ORGANIZACAO.filter((acao) => maquinaDaOrganizacao.exigeJustificativa(acao))).toEqual([
      'rejeitar',
      'suspender',
    ]);
  });

  it('acoesPermitidas por estado', () => {
    const acoes = (estado: StatusDaOrganizacao): AcaoDaOrganizacao[] =>
      maquinaDaOrganizacao.acoesPermitidas({ ...painel, estado });
    expect(acoes('pendente')).toEqual(['aprovar', 'rejeitar']);
    expect(acoes('ativa')).toEqual(['suspender']);
    expect(acoes('suspensa')).toEqual(['reativar']);
  });

  it('só a origem painel (as ações são do admin, nunca do sistema)', () => {
    const erro = capturarAppError(() =>
      maquinaDaOrganizacao.destino({ ...painel, origem: 'sistema', acao: 'aprovar', estado: 'pendente' }),
    );
    expect(erro).toBeInstanceOf(ErroPermissao);
    expect(erro.codigo).toBe('origem_nao_permitida');
  });

  it('estado lido do banco: conhecido passa, desconhecido é recusado', () => {
    expect(maquinaDaOrganizacao.estado('ativa')).toBe('ativa');
    expect(() => maquinaDaOrganizacao.estado('apagada')).toThrow();
  });

  it('adminComoAtor não tem permissão de empresa', () => {
    expect(admin.usuarioId).toBe('admin-1');
    expect(admin.pode('organizacao.gerenciar')).toBe(false);
  });
});
