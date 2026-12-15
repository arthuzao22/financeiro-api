// npm run plataforma:resetar-2fa -- <e-mail> --confirmar (S2.4a, D36): o operador reseta o 2FA de um
// usuário que perdeu o app e os códigos. Segredo novo (pendente), códigos zerados, sessões
// revogadas e auditoria `auth.segundo_fator.resetado`. Sem `--confirmar`, não muda nada.
import { montarScriptDeReset } from './composicao/segundo-fator.js';
import { Env } from './config/env.js';
import type { ResultadoDoReset } from './modules/auth/services/reset-de-segundo-fator.service.js';

const FLAG_DE_CONFIRMACAO = '--confirmar';
/** `process.argv`: [node, script, ...argumentos]. */
const INICIO_DOS_ARGUMENTOS = 2;
const USO = 'Uso: npm run plataforma:resetar-2fa -- <e-mail> --confirmar\n';

const MENSAGENS: Readonly<Record<ResultadoDoReset, string>> = {
  resetado: '2FA resetado: o usuário refaz o cadastro no próximo login.',
  sem_cadastro: 'O usuário não tem 2FA cadastrado: nada a resetar.',
  usuario_inexistente: 'Nenhum usuário com esse e-mail.',
};

function argumentos(): { email: string; confirmado: boolean } {
  const lista = process.argv.slice(INICIO_DOS_ARGUMENTOS);
  const email = lista.find((argumento) => !argumento.startsWith('--')) ?? '';
  return { email: email.trim(), confirmado: lista.includes(FLAG_DE_CONFIRMACAO) };
}

async function principal(): Promise<void> {
  const { email, confirmado } = argumentos();
  if (email === '' || !confirmado) {
    process.stderr.write(`Reset recusado: informe o e-mail e ${FLAG_DE_CONFIRMACAO}.\n${USO}`);
    process.exitCode = 1;
    return;
  }
  const script = montarScriptDeReset(Env.carregar(process.env));
  const { host, banco } = script.destino;
  process.stdout.write(`Destino: banco "${banco}" em ${host}. Resetando o 2FA de ${email}...\n`);
  try {
    const { resultado, sessoesRevogadas } = await script.reset.resetar(email);
    process.stdout.write(`${MENSAGENS[resultado]} Sessões revogadas: ${String(sessoesRevogadas)}.\n`);
  } finally {
    await script.encerrar();
  }
}

try {
  await principal();
} catch (erro) {
  process.stderr.write(`Reset falhou (${erro instanceof Error ? erro.message : String(erro)}).\n`);
  process.exitCode = 1;
}
