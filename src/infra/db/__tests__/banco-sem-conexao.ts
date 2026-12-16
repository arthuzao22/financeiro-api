import { PrismaPg } from '@prisma/adapter-pg';
import { Banco, type ContextoBanco, type OpcoesDeTransacao, type Tx } from '../banco.js';
import { PrismaClient } from '../generated/client.js';

const ENDERECO_INEXISTENTE = 'postgresql://ninguem@127.0.0.1:1/inexistente';

/**
 * `Banco` de unidade: nunca conecta. Cada contexto (`comSistema`, `comTenant`...) e suas opções só
 * são anotados, e a operação recebe `tx`: um `PrismaClient` sem conexão (um `Tx` sem `as`), que os
 * fakes ignoram ou que o teste espiona (`vi.spyOn(banco.tx.idempotencia, ...)`).
 * Uma transação desfeita aparece como `desfeitas` (a operação lançou); o `SET TRANSACTION READ ONLY`
 * do `comSuporte`, como `travadasParaEscrita`.
 */
export class BancoSemConexao extends Banco {
  readonly contextos: ContextoBanco[] = [];
  readonly opcoes: OpcoesDeTransacao[] = [];
  desfeitas = 0;
  travadasParaEscrita = 0;
  readonly tx: Tx = new PrismaClient({
    adapter: new PrismaPg({ connectionString: ENDERECO_INEXISTENTE }),
  });

  constructor() {
    super(ENDERECO_INEXISTENTE);
  }

  override async comContexto<T>(
    contexto: ContextoBanco,
    operacao: (tx: Tx) => Promise<T>,
    opcoes: OpcoesDeTransacao = {},
  ): Promise<T> {
    this.contextos.push(contexto);
    this.opcoes.push(opcoes);
    try {
      return await operacao(this.tx);
    } catch (erro) {
      this.desfeitas += 1;
      throw erro;
    }
  }

  protected override travarEscrita(): Promise<void> {
    this.travadasParaEscrita += 1;
    return Promise.resolve();
  }
}
