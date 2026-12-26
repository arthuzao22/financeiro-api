import { dataDoOfx } from '../data-do-extrato.js';
import type { AvisoDoArquivo, ExtratoLido } from '../leitor-de-extrato.js';
import type { SaldoInformado } from '../saldo-informado.js';
import { valorDoOfx } from '../valor-do-extrato.js';
import type { BlocoDoOfx } from './bloco-do-ofx.js';

type ResumoDaLeitura = Pick<ExtratoLido, 'saldoInformado' | 'avisos' | 'pendentes'>;

function lerSaldo(bloco: BlocoDoOfx): SaldoInformado | null {
  const valor = valorDoOfx(bloco.campo('BALAMT').texto);
  const data = dataDoOfx(bloco.campo('DTASOF').texto);
  return typeof valor === 'string' || typeof data === 'string' ? null : { valor, data };
}

/**
 * O `LEDGERBAL` mais recente, que serve só para conferir (se não der para ler, é aviso, e não recusa), e a
 * contagem dos pendentes.
 */
export function resumoDoOfx(extratos: readonly BlocoDoOfx[]): ResumoDaLeitura {
  const blocos = extratos.flatMap((extrato) => extrato.filhosDoTipo('LEDGERBAL'));
  const lidos = blocos.flatMap((bloco) => lerSaldo(bloco) ?? []);
  const [saldoInformado = null] = lidos.toSorted((um, outro) => um.data.diasAte(outro.data));
  const pendentes = extratos.flatMap((extrato) => extrato.filhosDoTipo('STMTTRNP')).length;
  const avisos: AvisoDoArquivo[] = [];
  if (lidos.length < blocos.length) avisos.push('saldo_informado_ilegivel');
  if (pendentes > 0) avisos.push('lancamentos_pendentes');
  return { saldoInformado, avisos, pendentes };
}
