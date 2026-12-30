import { Auditor } from '../infra/auditoria/auditor.js';
import { AvulsasController } from '../modules/avulsas/controllers/avulsas.controller.js';
import { AvulsaMapper } from '../modules/avulsas/mappers/avulsa.mapper.js';
import { TransferenciaMapper } from '../modules/avulsas/mappers/transferencia.mapper.js';
import { AcessoBancario } from '../modules/avulsas/services/acesso-bancario.js';
import { AvulsasService } from '../modules/avulsas/services/avulsas.service.js';
import { ConferenciaDaAvulsa } from '../modules/avulsas/services/conferencia-da-avulsa.js';
import { LancamentoDeAvulsaService } from '../modules/avulsas/services/lancamento-de-avulsa.service.js';
import { TransacaoNoLivro } from '../modules/avulsas/services/transacao-no-livro.js';
import { TransferenciasService } from '../modules/avulsas/services/transferencias.service.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { montarAlcada } from './aprovacoes.js';
import type { Base } from './base.js';
import { montarCentrosParaLancamento } from './centros-de-custo.js';
import { montarAvisosDaConta, montarContasParaLancamento } from './contas-financeiras.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarLivroDasAvulsas } from './movimentacoes.js';
import { montarModulosDaEmpresa } from './organizacoes.js';
import { montarCategoriasParaLancamento } from './plano-de-contas.js';

function montarTransacao({ banco, logger }: Pick<Base, 'banco' | 'logger'>): TransacaoNoLivro {
  const fuso = new FusoDaEmpresaRepository();
  return new TransacaoNoLivro({ banco, logger, fuso, agora: () => new Date() });
}

const montarAcesso = ({ banco }: Pick<Base, 'banco'>): AcessoBancario =>
  new AcessoBancario({ modulos: montarModulosDaEmpresa({ banco }), vinculos: montarVinculosDaEmpresa() });

/** Tarifa, rendimento e ajuste na transação de quem chama: a rota das avulsas e a da linha (S7.7b). */
export function montarLancamentoDeAvulsa({ banco }: Pick<Base, 'banco'>): LancamentoDeAvulsaService {
  const conferencia = new ConferenciaDaAvulsa({
    categorias: montarCategoriasParaLancamento(),
    centros: montarCentrosParaLancamento(),
    contas: montarContasParaLancamento(),
    alcada: montarAlcada({ banco }),
    acesso: montarAcesso({ banco }),
  });
  const livro = montarLivroDasAvulsas();
  return new LancamentoDeAvulsaService({
    livro,
    conferencia,
    auditor: new Auditor(),
    mapper: new AvulsaMapper(),
  });
}

/** /transferencias (S6.8c) e POST /movimentacoes (S6.8d). O estorno delas fica em `montarEstornos`. */
export function montarAvulsas({ banco, logger }: Pick<Base, 'banco' | 'logger'>): AvulsasController {
  const comum = {
    transacao: montarTransacao({ banco, logger }),
    livro: montarLivroDasAvulsas(),
    acesso: montarAcesso({ banco }),
  };
  return new AvulsasController({
    transferencias: new TransferenciasService({
      ...comum,
      contas: montarContasParaLancamento(),
      avisos: montarAvisosDaConta(),
      auditor: new Auditor(),
      mapper: new TransferenciaMapper(),
    }),
    avulsas: new AvulsasService({
      ...comum,
      lancamento: montarLancamentoDeAvulsa({ banco }),
      mapper: new AvulsaMapper(),
    }),
  });
}
