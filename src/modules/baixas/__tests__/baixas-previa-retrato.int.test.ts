// S6.5b2 · a prévia lê tudo do mesmo instante: a edição e a baixa confirmadas no meio dela não aparecem pela
// metade, e baixar com a versão devolvida é 409.
import { afterAll, expect, it } from 'vitest';
import { montarLimiteDaPrevia } from '../../../composicao/baixas.js';
import { montarTituloSobBaixa } from '../../../composicao/titulos.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { banco, encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar, manual, parcela, porValor } from '../../titulos/__tests__/apoio-de-edicao.js';
import { tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import { PreviaDaBaixaMapper } from '../mappers/previa-da-baixa.mapper.js';
import { PreviaDaBaixaService } from '../services/previa-da-baixa.service.js';
import { PreviaDaBaixaValidator } from '../validators/previa-da-baixa.validator.js';
import { baixarComo, preverOk } from './apoio-da-previa.js';
import { EM_DIA } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  novoTitulo,
  pagarOk,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** A mesma parcela sobe de R$ 1.000,00 para R$ 2.000,00 e recebe uma baixa, as duas confirmadas. */
async function editarEBaixar(cena: CenaDePagamento, titulo: TituloDaCena, valorPago: string): Promise<void> {
  const corpo = {
    versao: titulo.versao,
    justificativa: 'Fornecedor reviu o valor',
    parcelamento: manual(parcela('2000.00', EM_DIA, titulo.parcelas[0])),
    rateio: porValor([cena.categoriaId, '2000.00']),
  };
  const editado = tituloDe(statusDe(await editar(app, cena.sessao, { id: titulo.tituloId, corpo }), 200));
  expect(editado.parcelas.map(({ id }) => id)).toEqual(titulo.parcelas);
  await pagarOk(cena, { ...titulo, versao: editado.versao }, { valorPago });
}

it.each([
  ['maior que o valor lido da parcela', '1500.00'],
  ['menor que ele', '900.00'],
])('edição e baixa %s, antes de ler as baixas', async (_caso, valorPago) => {
  const cena = await cenaDePagamento({}, app);
  const titulo = await novoTitulo(cena);
  const consulta = { dataEfetiva: EM_DIA, principal: '100.00' };
  const antes = await preverOk(cena, titulo, consulta);
  const limite = montarLimiteDaPrevia({ banco });
  const service = new PreviaDaBaixaService({
    banco,
    titulos: montarTituloSobBaixa(),
    fuso: new FusoDaEmpresaRepository(),
    mapper: new PreviaDaBaixaMapper(),
    agora: () => new Date(),
    limite: {
      limiteDe: async (tx, alvo) => {
        await editarEBaixar(cena, titulo, valorPago);
        return limite.limiteDe(tx, alvo);
      },
    },
  });
  const ator = Ator.doVinculo(
    { usuarioId: cena.usuarioId, organizacaoId: cena.empresa, papel: 'financeiro' },
    ModulosAtivos.semAssinatura(),
  );
  const entrada = new PreviaDaBaixaValidator().validar({ parcelaId: titulo.parcelas[0], ...consulta });

  const previa = await service.calcular({ ator, tituloId: titulo.tituloId, entrada });

  expect(previa).toEqual(antes);
  expect([previa.versao, previa.saldo, previa.limite?.maximo]).toEqual([titulo.versao, '1000.00', '2.00']);
  const recusa = await baixarComo(cena, titulo, previa);
  expect([recusa.status, erroDe(recusa).codigo]).toEqual([409, 'estado_alterado']);
  expect((await preverOk(cena, titulo, consulta)).versao).toBeGreaterThan(titulo.versao);
});
