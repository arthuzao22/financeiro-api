import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CamposDoFiltroDeTitulos, ordemDosPeriodos, type FiltrosDosTitulos } from './filtros-dos-titulos.js';

/** `GET /titulos/totais`: os filtros da lista, sem cursor nem limite (D53 h). */
export class TotaisDosTitulosValidator extends ValidadorEntrada<FiltrosDosTitulos> {
  protected readonly schema = z.object(CamposDoFiltroDeTitulos).strict().superRefine(ordemDosPeriodos);
}
