// S7.4 (QA) · desfazer uma importação de 10.000 linhas que outra, também confirmada, repete inteira: o aviso
// `reimportar` (D97) compara as duas. Limite folgado: pega custo que explode com o volume, não máquina lenta.
import { afterAll, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  confirmarOk,
  desfazerOk,
  encerrarBancadas,
  importar,
  novaBancada,
  novaCena,
  ofx,
} from './apoio-das-importacoes.js';

afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

const VOLUME = 10_000;
const LIMITE_MS = 15_000;

it('D97, D100: 10.000 linhas iguais às de outra importação', async () => {
  const cena = await novaCena(novaBancada());
  const texto = ofx(
    Array.from({ length: VOLUME }, (_, i) => ({ valor: -1n, fitid: `V${String(i)}`, memo: `L${String(i)}` })),
  );
  const a = await importar(cena, texto);
  await confirmarOk(cena, a);
  const b = await importar(cena, texto);
  expect((await confirmarOk(cena, b)).contadores).toMatchObject({ jaImportadas: VOLUME });
  const inicio = performance.now();
  const { linhasAnuladas, reimportar } = await desfazerOk(cena, a);
  const tempo = performance.now() - inicio;
  expect(linhasAnuladas).toBe(VOLUME);
  expect(reimportar).toMatchObject([{ importacaoId: b, linhas: VOLUME }]);
  // Medido: 0,5 s.
  expect(tempo).toBeLessThan(LIMITE_MS);
}, 120_000);
