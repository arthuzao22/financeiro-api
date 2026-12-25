import { expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { titulo as dadosDoTitulo } from '../../titulos/__tests__/bancada-da-edicao.js';
import { TituloMapper } from '../../titulos/mappers/titulo.mapper.js';
import { BaixaMapper } from '../mappers/baixa.mapper.js';

it('BaixaMapper: valores em string decimal, data em texto, o título e o aviso como vieram', () => {
  const ator = Ator.doVinculo(
    { usuarioId: 'caio', organizacaoId: 'empresa', papel: 'financeiro' },
    ModulosAtivos.semAssinatura(),
  );
  const dataEfetiva = DataDeNegocio.deTexto('2027-03-11');
  const titulo = new TituloMapper().paraDto(dadosDoTitulo(), ator, dataEfetiva);
  const alocacao = {
    principal: Dinheiro.deCentavos(100_000n),
    multa: Dinheiro.deCentavos(2000n),
    juros: Dinheiro.deCentavos(333n),
    desconto: Dinheiro.deCentavos(1000n),
  };
  const valorPago = Dinheiro.deCentavos(101_333n);
  const dados = { id: 'mov', parcelaId: 'p1', contaId: 'conta', dataEfetiva, valorPago, alocacao };
  const dto = new BaixaMapper().paraDto(dados, titulo, true);
  expect(dto.titulo).toBe(titulo);
  expect(dto.cadastroAlterado).toBe(true);
  expect(dto.baixa).toEqual({
    id: 'mov',
    parcelaId: 'p1',
    contaId: 'conta',
    dataEfetiva: '2027-03-11',
    valorPago: '1013.33',
    principal: '1000.00',
    multa: '20.00',
    juros: '3.33',
    desconto: '10.00',
  });
});
