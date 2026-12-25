import { describe, expect, it } from 'vitest';
import { cadastroAlterado, cadastroAlteradoNaBaixa, type TituloComCadastro } from '../aviso-de-cadastro.js';
import { STATUS_DO_TITULO, TIPOS_DO_TITULO } from '../titulo.maquina.js';

const TITULOS = TIPOS_DO_TITULO.flatMap((tipo) =>
  STATUS_DO_TITULO.flatMap((status) => [true, false].map((dadosMudaram) => ({ tipo, status, dadosMudaram }))),
);
const queAvisam = (avisa: (titulo: TituloComCadastro) => boolean): string[] =>
  TITULOS.filter(avisa).map(({ tipo, status, dadosMudaram }) => `${tipo} ${status} ${String(dadosMudaram)}`);

describe('aviso de cadastro alterado (D79)', () => {
  it('no título: só a pagar, aberto e com os dados mudados', () => {
    expect(queAvisam(cadastroAlterado)).toEqual(['pagar aberto true']);
  });

  it('na baixa: só a pagar, aberto ou liquidado, e com os dados mudados', () => {
    const avisam = queAvisam(cadastroAlteradoNaBaixa).sort();
    expect(avisam).toEqual(['pagar aberto true', 'pagar liquidado true']);
  });
});
