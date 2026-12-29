import { z } from 'zod';
import { chaveDoAlvo, semRepetir } from '../../../domain/conciliacao/alvo-da-conciliacao.js';
import type { LinhaPendente } from '../../../domain/conciliacao/candidata.js';
import {
  linhasQueCabem,
  passaDoLimite,
  temSugestoes,
} from '../../../domain/conciliacao/limites-das-sugestoes.js';
import type {
  PontuadorDeConciliacao,
  SugestoesDaLinha,
} from '../../../domain/conciliacao/pontuador-de-conciliacao.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import { DataSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import type { ContasParaConciliarService } from '../../contas-financeiras/services/contas-para-conciliar.service.js';
import type {
  ContaDoExtratoGravado,
  LinhasPendentesService,
  PosicaoNoExtrato,
} from '../../extratos/services/linhas-pendentes.service.js';
import type { LinhaComSugestoesDto, SugestaoMapper } from '../mappers/sugestao.mapper.js';
import type { AjusteDasConsultasRepository } from '../repositories/ajuste-das-consultas.repository.js';
import type { EntradaListarSugestoes } from '../validators/listar-sugestoes.validator.js';
import { daMovimentacao, daParcela } from './candidatas-da-linha.js';
import type { DisputaLida, DisputasService } from './disputas.service.js';

export interface DependenciasDasSugestoes {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly ajuste: AjusteDasConsultasRepository;
  readonly contas: ContasParaConciliarService;
  readonly extrato: Pick<LinhasPendentesService, 'listar'>;
  readonly disputas: DisputasService;
  readonly pontuador: PontuadorDeConciliacao;
  readonly mapper: SugestaoMapper;
}

interface Lida {
  readonly linhas: readonly LinhaPendente[];
  readonly temMais: boolean;
  /** Só as que têm o que sugerir. */
  readonly disputas: readonly DisputaLida[];
  /** Os alvos que passam do limite. */
  readonly demais: ReadonlySet<string>;
}

/** O extrato anda por (data, id), do mais novo para o mais antigo. */
const cursor = new CursorTipado<PosicaoNoExtrato>(z.object({ data: DataSchema, id: UuidSchema }).strict());

/** Conta com 200 mil linhas leva cerca de 2 s; com o banco ocupado, passaria dos 5 s padrão. */
const DURACAO_MAXIMA_MS = 15_000;
/** São várias leituras: uma conciliação entre elas daria sugestão de quem já saiu. */
const NUM_RETRATO_SO = { retratoUnico: true, timeoutMs: DURACAO_MAXIMA_MS } as const;

/**
 * As linhas do extrato que esperam conciliação, com o que pode ser cada uma (`GET /conciliacao/sugestoes`,
 * D100). Tudo calculado na consulta: nada é gravado, e sugerir não concilia (RN-19).
 */
export class SugestoesService {
  constructor(private readonly deps: DependenciasDasSugestoes) {}

  async listar(ator: Ator, entrada: EntradaListarSugestoes): Promise<Pagina<LinhaComSugestoesDto>> {
    const lida = await this.deps.banco.comTenant(
      ator.noBanco(),
      async (tx) => this.ler(tx, ator.organizacaoId, entrada),
      NUM_RETRATO_SO,
    );
    const ultima = lida.linhas.at(-1);
    return {
      itens: this.comSugestoes(lida),
      proximoCursor:
        lida.temMais && ultima !== undefined
          ? cursor.codificar({ data: ultima.data.paraTexto(), id: ultima.id })
          : null,
    };
  }

  private async ler(tx: Tx, organizacaoId: string, entrada: EntradaListarSugestoes): Promise<Lida> {
    const { contaId, limite } = entrada;
    const apos = entrada.cursor === undefined ? null : cursor.decodificar(entrada.cursor);
    await this.deps.ajuste.preparar(tx, DURACAO_MAXIMA_MS);
    await this.deps.contas.exigirAtiva(tx, { organizacaoId, id: contaId });
    const conta: ContaDoExtratoGravado = { organizacaoId, contaId };
    const lidas = await this.deps.extrato.listar(tx, conta, { apos, quantos: limite + 1 });
    const pagina = lidas.slice(0, limite);
    const medidas = await this.deps.disputas.medir(tx, conta, semRepetir(pagina));
    const porAlvo = new Map(medidas.map((disputa) => [chaveDoAlvo(disputa.alvo), disputa]));
    const linhas = linhasQueCabem(pagina, (alvo) => porAlvo.get(chaveDoAlvo(alvo)));
    const daPagina = new Set(linhas.map(chaveDoAlvo));
    const aLer = medidas.filter(
      (disputa) => daPagina.has(chaveDoAlvo(disputa.alvo)) && temSugestoes(disputa),
    );
    const disputas = await this.deps.disputas.ler(tx, conta, aLer);
    const demais = new Set(medidas.filter(passaDoLimite).map(({ alvo }) => chaveDoAlvo(alvo)));
    return { linhas, temMais: lidas.length > linhas.length, disputas, demais };
  }

  private comSugestoes({ linhas, disputas, demais }: Lida): LinhaComSugestoesDto[] {
    const { mapper } = this.deps;
    const daPagina = new Map(linhas.map((linha) => [linha.id, linha]));
    const prontas = disputas.flatMap((disputa) => {
      const sugeridas = new Map(this.pontuar(disputa, daPagina).map((uma) => [uma.linhaId, uma.sugestoes]));
      return linhas
        .filter((linha) => chaveDoAlvo(linha) === chaveDoAlvo(disputa.alvo))
        .map((linha) => mapper.paraDto(linha, sugeridas.get(linha.id) ?? [], disputa));
    });
    const porLinha = new Map(prontas.map((pronta) => [pronta.linha.id, pronta]));
    return linhas.map(
      (linha) => porLinha.get(linha.id) ?? mapper.semSugestoes(linha, demais.has(chaveDoAlvo(linha))),
    );
  }

  /**
   * Um dia e valor por vez, com todas as linhas pendentes que disputam as movimentações dele: o resultado não
   * depende da página. A descrição só pesa na própria linha, e a de quem é de fora da página não foi lida.
   */
  private pontuar(
    { movimentacoes, parcelas, linhas }: DisputaLida,
    daPagina: ReadonlyMap<string, LinhaPendente>,
  ): readonly SugestoesDaLinha[] {
    const candidatas = [...movimentacoes.map(daMovimentacao), ...parcelas.map(daParcela)];
    const pendentes = linhas.map((linha) => daPagina.get(linha.id) ?? { ...linha, descricao: '' });
    return this.deps.pontuador.sugerir(pendentes, candidatas);
  }
}
