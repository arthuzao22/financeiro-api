import { describe, expect, it } from 'vitest';
import { DataDeNegocio, FUSO_PADRAO } from '../data-de-negocio.js';

// Regra fixa (independente do nome que o ICU considera canônico): grafia IANA, cada parte
// começando em maiúscula, e o `Intl` reconhece. Gravado como veio.
describe('DataDeNegocio.ehFusoValido', () => {
  it.each([
    FUSO_PADRAO,
    'UTC',
    'Etc/UTC',
    'Etc/GMT+3',
    'America/Manaus',
    'America/Argentina/Buenos_Aires',
    'Asia/Kolkata',
    'Asia/Calcutta',
    'Europe/Kyiv',
    'Brazil/East',
    'AMERICA/SAO_PAULO',
  ])('aceita %s', (fuso) => {
    expect(DataDeNegocio.ehFusoValido(fuso)).toBe(true);
  });

  it.each([
    ['fuso inexistente', 'Marte/Base'],
    ['minúsculas', 'america/sao_paulo'],
    ['parte em minúscula', 'America/sao_Paulo'],
    ['deslocamento numérico', '+03:00'],
    ['deslocamento negativo', '-03:00'],
    ['texto vazio', ''],
    ['espaço antes', ' UTC'],
    ['espaço depois', 'UTC '],
    ['barra no fim', 'America/'],
    ['caminho', '../etc/passwd'],
  ])('recusa %s (%j)', (...[, fuso]) => {
    expect(DataDeNegocio.ehFusoValido(fuso)).toBe(false);
  });

  it('um fuso aceito serve para calcular o dia de negócio', () => {
    expect(DataDeNegocio.ehFusoValido('America/Manaus')).toBe(true);
    expect(DataDeNegocio.hoje(new Date('2026-12-11T03:30:00Z'), 'America/Manaus').paraTexto()).toBe(
      '2026-12-10',
    );
  });
});
