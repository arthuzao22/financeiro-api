import { z } from 'zod';
import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';

const SaudeSchema = z.object({
  status: z.enum(['ok', 'degradado']),
  banco: z.boolean(),
  redis: z
    .boolean()
    .nullable()
    .describe('true pronto, false fora (não muda o status HTTP), null sem Valkey configurado'),
  versao: z.string(),
});

export const ROTAS_SAUDE: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/saude',
    operacao: 'saude.verificar',
    tag: 'Saúde',
    resumo: 'Health check: responde 500 com status degradado se o banco estiver fora',
    acesso: 'publica',
    resposta: SaudeSchema,
    // O limite global (S1.3) vale para todas as rotas, inclusive a saúde.
    erros: [StatusHttp.LIMITE_EXCEDIDO],
    codigos: { [StatusHttp.LIMITE_EXCEDIDO]: ['limite_excedido'] },
    respostasComDados: [StatusHttp.ERRO_INTERNO],
  },
];
