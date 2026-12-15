// S2.2 · x-modulo e o 403 modulo_inativo no contrato (docs/04 P08).
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RotaDocumentada } from '../../shared/http/documentacao.js';
import { ROTAS_DOCUMENTADAS } from '../contrato.js';
import { GeradorOpenApi } from '../gerador-openapi.js';

const gerador = new GeradorOpenApi({ titulo: 'Teste', versao: '0.0.0', descricao: 'Teste' });

const base: RotaDocumentada = {
  metodo: 'get',
  caminho: '/x',
  operacao: 'teste.x',
  tag: 'Teste',
  resumo: 'Teste',
  acesso: 'sessao',
  resposta: z.object({}),
  erros: [],
};

const Operacao = z.object({
  'x-modulo': z.string().optional(),
  responses: z.record(z.string(), z.object({ 'x-codigos': z.array(z.string()).optional() })),
});

function operacao(rota: RotaDocumentada): z.infer<typeof Operacao> {
  const documento = z
    .object({ paths: z.record(z.string(), z.record(z.string(), z.unknown())) })
    .parse(gerador.gerar([rota]));
  return Operacao.parse(documento.paths['/x']?.get);
}

describe('x-modulo e modulo_inativo (S2.2)', () => {
  it('módulo por plano: x-modulo e 403 com modulo_inativo, mesmo sem permissao', () => {
    const op = operacao({ ...base, modulo: 'bancario' });
    expect(op['x-modulo']).toBe('bancario');
    expect(op.responses['403']?.['x-codigos']).toEqual(['modulo_inativo']);
  });

  it('com permissao: os códigos do contexto, modulo_inativo e os da rota, sem repetir', () => {
    const op = operacao({
      ...base,
      modulo: 'fiscal',
      permissao: 'fiscal.registrar',
      erros: [403],
      codigos: { 403: ['modulo_inativo', 'csrf_invalido'] },
    });
    expect(op.responses['403']?.['x-codigos']).toEqual([
      'sem_organizacao_ativa',
      'sem_permissao',
      'modulo_inativo',
      'csrf_invalido',
    ]);
  });

  it('D34: grupo.consolidado.ver (contextoGrupo) leva modulo_inativo entre os códigos do contexto', () => {
    const op = operacao({ ...base, modulo: 'grupos', permissao: 'grupo.consolidado.ver' });
    expect(op.responses['403']?.['x-codigos']).toEqual([
      'sem_organizacao_ativa',
      'sem_vinculo_grupo',
      'modulo_inativo',
      'sem_permissao',
    ]);
  });

  it('módulo sempre ativo: só x-modulo, sem modulo_inativo', () => {
    const op = operacao({ ...base, modulo: 'nucleo', permissao: 'equipe.gerenciar' });
    expect(op['x-modulo']).toBe('nucleo');
    expect(op.responses['403']?.['x-codigos']).toEqual(['sem_organizacao_ativa', 'sem_permissao']);
    expect(operacao({ ...base, modulo: 'contas_a_receber' }).responses['403']).toBeUndefined();
  });

  it('rotas de empresa atuais (/organizacao, /equipe) declaram o módulo nucleo; auth e saúde não têm módulo', () => {
    const deEmpresa = ROTAS_DOCUMENTADAS.filter(
      (rota) => rota.caminho.startsWith('/organizacao') || rota.caminho.startsWith('/equipe'),
    );
    expect(deEmpresa.length).toBeGreaterThan(0);
    expect(deEmpresa.every((rota) => rota.modulo === 'nucleo')).toBe(true);
    const semModulo = ROTAS_DOCUMENTADAS.filter((rota) => /^\/(auth|saude)/.test(rota.caminho));
    expect(semModulo.every((rota) => rota.modulo === undefined)).toBe(true);
  });
});
