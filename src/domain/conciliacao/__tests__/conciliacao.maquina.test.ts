import { describe, expect, it } from 'vitest';
import type { AtorDaTransicao, Origem } from '../../estados/tipos.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import {
  maquinaDaConciliacao as maquina,
  STATUS_DA_CONCILIACAO,
  type StatusDaConciliacao,
} from '../conciliacao.maquina.js';

const atorCom = (permissao: Permissao): AtorDaTransicao => ({
  usuarioId: 'ana',
  pode: (pedida) => pedida === permissao,
});
const desfazer = (
  estado: StatusDaConciliacao,
  origem: Origem = 'painel',
  permissao: Permissao = 'conciliacao.desfazer',
): StatusDaConciliacao =>
  maquina.destino({ acao: 'desfazer', estado, origem, ator: atorCom(permissao), contexto: null });
const comCodigo = (codigo: string): unknown => expect.objectContaining({ codigo });

describe('Máquina da conciliação', () => {
  it('RN-17, RN-19: desfazer a ativa, com justificativa', () => {
    expect(desfazer('ativa')).toBe('desfeita');
    expect(maquina.exigeJustificativa('desfazer')).toBe(true);
    expect(STATUS_DA_CONCILIACAO.filter((estado) => maquina.ehFinal(estado))).toEqual(['desfeita']);
  });

  it('recusa desfazer de novo, por outra origem ou sem a permissão', () => {
    expect(() => desfazer('desfeita')).toThrow(comCodigo('transicao_invalida'));
    expect(() => desfazer('ativa', 'sistema')).toThrow(comCodigo('origem_nao_permitida'));
    expect(() => desfazer('ativa', 'painel', 'conciliacao.operar')).toThrow(comCodigo('sem_permissao'));
  });
});
