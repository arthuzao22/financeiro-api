import { describe, expect, it } from 'vitest';
import {
  AGORA,
  EXCESSO_NO_PAINEL,
  excessoPedidoPor,
  montarBancada,
  nivelDe,
  type Bancada,
  type CenaDaDecisao,
} from './bancada-das-decisoes.js';

const TRAVAS_E_LEITURAS = [
  'trava título',
  'trava solicitação',
  'lê solicitação',
  'lê título',
  'lê decisões',
  'trava vínculo',
  'lê vínculo',
];
const RELEITURA = ['lê solicitação', 'lê título', 'lê decisões'];
const JUSTIFICATIVA = '  Valor acima do combinado  ';
const DOIS_NIVEIS = [nivelDe(1, 1, ['ana']), nivelDe(2, 1, ['bia'])];
const origem = { ip: null, userAgent: null, requestId: 'req' };

const aprovar = async ({ service, ator }: Bancada, versao = 4): ReturnType<typeof service.aprovar> =>
  service.aprovar({ ator, id: 'solicitacao', entrada: { versao }, origem });
const rejeitar = async (
  { service, ator }: Bancada,
  justificativa?: string,
): ReturnType<typeof service.rejeitar> =>
  service.rejeitar({ ator, id: 'solicitacao', entrada: { versao: 4, justificativa }, origem });

describe('DecisoesService.aprovar', () => {
  it('último nível: trava, lê, decide, aprova a solicitação e abre o título no comando seguinte', async () => {
    const bancada = montarBancada();
    const dto = await aprovar(bancada);
    expect(bancada.passos).toEqual([
      ...TRAVAS_E_LEITURAS,
      'INSERT decisão',
      'solicitacoes_aprovacao → aprovada',
      'titulos → aberto',
      'coerência',
      ...RELEITURA,
    ]);
    expect(bancada.titulo).toEqual({ status: 'aberto', versao: 8, campos: { aprovado_em: AGORA } });
    expect(bancada.gravadas).toMatchObject([
      { nivel: 1, usuarioId: 'ana', decisao: 'aprovar', justificativa: null },
    ]);
    expect(dto).toMatchObject({
      id: 'solicitacao',
      versao: 5,
      status: 'aprovada',
      titulo: { status: 'aberto', valorTotal: '9000.00' },
      acoesPermitidas: [],
    });
  });

  it('audita as duas mudanças em nome de quem decidiu; o título, com origem sistema', async () => {
    const bancada = montarBancada();
    await aprovar(bancada);
    expect(bancada.auditorias).toMatchObject([
      { acao: 'aprovacao.aprovar', usuarioId: 'ana', depois: { origem: 'painel' }, origem },
      {
        acao: 'titulo.aprovar',
        usuarioId: 'ana',
        depois: { origem: 'sistema', aprovado_em: AGORA.toISOString() },
        origem,
      },
    ]);
  });

  it('mais um nível: só avança, sem tocar no título', async () => {
    const bancada = montarBancada({ niveis: DOIS_NIVEIS });
    const dto = await aprovar(bancada);
    expect(dto).toMatchObject({ status: 'pendente', nivelAtual: 2, quantidadeDeNiveis: 2, versao: 5 });
    expect(bancada.solicitacao.campos).toEqual({ nivel_atual: 2 });
    expect(bancada.titulo.versao).toBe(7);
    expect(bancada.auditorias.map(({ acao }) => acao)).toEqual(['aprovacao.avancar_nivel']);
    expect(bancada.passos.at(-RELEITURA.length - 1)).toBe('coerência');
  });

  it('falta gente no nível: registra e continua no mesmo', async () => {
    const bancada = montarBancada({ niveis: [nivelDe(1, 2, ['ana', 'bia'])] });
    expect(await aprovar(bancada)).toMatchObject({ status: 'pendente', nivelAtual: 1, acoesPermitidas: [] });
    expect(bancada.solicitacao.campos).toEqual({});
    expect(bancada.auditorias.map(({ acao }) => acao)).toEqual(['aprovacao.registrar_aprovacao']);
  });

  it('vale o papel relido na transação, não o da requisição', async () => {
    const niveis = [{ ordem: 1, aprovacoesMinimas: 1, usuarioIds: [], papel: 'admin_empresa' }] as const;
    expect((await aprovar(montarBancada({ niveis, vinculo: { papel: 'admin_empresa' } }))).status).toBe(
      'aprovada',
    );
    await expect(aprovar(montarBancada({ niveis }))).rejects.toMatchObject({
      codigo: 'aprovador_fora_do_nivel',
    });
  });
});

describe('DecisoesService.rejeitar', () => {
  it('no 1º de dois níveis encerra a solicitação e o título, com a justificativa aparada', async () => {
    const bancada = montarBancada({ niveis: DOIS_NIVEIS });
    expect(await rejeitar(bancada, JUSTIFICATIVA)).toMatchObject({ status: 'rejeitada', nivelAtual: 1 });
    expect(bancada.passos.slice(TRAVAS_E_LEITURAS.length, -RELEITURA.length)).toEqual([
      'INSERT decisão',
      'solicitacoes_aprovacao → rejeitada',
      'titulos → rejeitado',
      'coerência',
    ]);
    const justificativa = 'Valor acima do combinado';
    expect(bancada.gravadas).toMatchObject([{ nivel: 1, decisao: 'rejeitar', justificativa }]);
    expect(bancada.auditorias).toMatchObject([
      { acao: 'aprovacao.rejeitar', depois: { justificativa } },
      { acao: 'titulo.rejeitar', depois: { justificativa } },
    ]);
    expect(bancada.titulo.campos).toEqual({});
  });

  it.each([undefined, '', '   curta   ', 'x'.repeat(9)])(
    'justificativa %j: 422 sem escrita',
    async (texto) => {
      const bancada = montarBancada();
      await expect(rejeitar(bancada, texto)).rejects.toMatchObject({
        status: 422,
        codigo: 'justificativa_obrigatoria',
      });
      expect(bancada.passos).toEqual(TRAVAS_E_LEITURAS);
    },
  );
});

describe('DecisoesService: excesso de multa e juros (D73, D74)', () => {
  it.each([
    ['aprovar', 'aprovada', aprovar],
    ['rejeitar', 'rejeitada', async (b: Bancada) => rejeitar(b, JUSTIFICATIVA)],
  ] as const)('%s: só a solicitação muda; o título fica idêntico', async (acao, status, decidir) => {
    const bancada = montarBancada({ excesso: excessoPedidoPor('bia') });
    const dto = await decidir(bancada);
    expect(dto).toMatchObject({ status, excesso: EXCESSO_NO_PAINEL, titulo: { status: 'aberto' } });
    expect(bancada.passos.slice(TRAVAS_E_LEITURAS.length, -RELEITURA.length)).toEqual([
      'INSERT decisão',
      `solicitacoes_aprovacao → ${status}`,
      'coerência',
    ]);
    expect(bancada.titulo).toEqual({ status: 'aberto', versao: 7, campos: {} });
    expect(bancada.auditorias.map((registro) => registro.acao)).toEqual([`aprovacao.${acao}`]);
  });
});

/** Cada cena tem o defeito da linha e todos os das linhas seguintes. */
const JA_DECIDIU: CenaDaDecisao = {
  niveis: [nivelDe(1, 2, ['ana', 'bia'])],
  decisoes: [{ nivel: 1, usuarioId: 'ana', decisao: 'aprovar' }],
};
const FORA: CenaDaDecisao = { ...JA_DECIDIU, niveis: [nivelDe(1, 2, ['bia', 'davi'])] };
const SOLICITANTE: CenaDaDecisao = { ...FORA, excesso: excessoPedidoPor('ana', 'bia') };
const EDITOR: CenaDaDecisao = { ...SOLICITANTE, editores: ['bia', 'ana'] };
const CRIADOR: CenaDaDecisao = { ...EDITOR, criadorId: 'ana' };
const SUSPENSO: CenaDaDecisao = { ...CRIADOR, vinculo: { ativo: false } };
const ENCERRADA: CenaDaDecisao = { ...SUSPENSO, status: 'substituida' };

describe('DecisoesService: ordem das recusas, sem nenhuma escrita', () => {
  it.each<[string, CenaDaDecisao, object]>([
    ['encerrada', ENCERRADA, { status: 409, codigo: 'transicao_invalida' }],
    [
      'suspenso',
      SUSPENSO,
      { status: 403, codigo: 'sem_permissao', detalhes: { permissao: 'titulos.aprovar' } },
    ],
    [
      'permissão negada',
      { vinculo: { permissoesNegadas: ['titulos.aprovar'] } },
      { codigo: 'sem_permissao' },
    ],
    ['sem vínculo', { vinculo: null }, { codigo: 'sem_permissao' }],
    ['criador', CRIADOR, { status: 403, codigo: 'aprovador_e_criador' }],
    ['editor', EDITOR, { status: 403, codigo: 'aprovador_e_editor' }],
    ['pediu o excesso', SOLICITANTE, { status: 403, codigo: 'aprovador_e_solicitante' }],
    ['fora do nível', FORA, { status: 403, codigo: 'aprovador_fora_do_nivel' }],
    ['já decidiu', JA_DECIDIU, { status: 403, codigo: 'aprovador_ja_decidiu' }],
  ])('%s', async (_caso, cena, recusa) => {
    const bancada = montarBancada(cena);
    await expect(aprovar(bancada)).rejects.toMatchObject(recusa);
    expect(bancada.passos).toEqual(TRAVAS_E_LEITURAS);
  });

  it('versão diferente: 409 antes de olhar o estado, com a versão atual', async () => {
    const bancada = montarBancada(ENCERRADA);
    await expect(aprovar(bancada, 3)).rejects.toMatchObject({
      status: 409,
      codigo: 'estado_alterado',
      detalhes: { versao: 4 },
    });
    expect(bancada.passos).toEqual(TRAVAS_E_LEITURAS);
  });

  it('rejeitar: a segregação recusa antes da justificativa', async () => {
    await expect(rejeitar(montarBancada({ criadorId: 'ana' }))).rejects.toMatchObject({
      codigo: 'aprovador_e_criador',
    });
    await expect(rejeitar(montarBancada({ status: 'aprovada' }))).rejects.toMatchObject({
      codigo: 'transicao_invalida',
      detalhes: { acao: 'rejeitar', de: 'aprovada' },
    });
  });

  it('solicitação que não é da empresa: 404 antes de qualquer trava', async () => {
    const bancada = montarBancada({ existe: false });
    await expect(aprovar(bancada)).rejects.toMatchObject({ status: 404, codigo: 'nao_encontrado' });
    expect(bancada.passos).toEqual([]);
  });
});
