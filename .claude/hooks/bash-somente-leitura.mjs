// Guarda dos agentes de leitura (software-architect, finance-analyst, code-reviewer, security-engineer).
// Hook PreToolUse do Bash: recusa (exit 2) comandos que alteram arquivos, Git, dependências,
// banco ou containers, ou que publicam algo. Protege contra engano, não contra má-fé.
// Teste: node .claude/hooks/testar-bash-somente-leitura.mjs
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GIT_OPCOES = String.raw`(?:\s+(?:-C\s+\S+|-c\s+\S+|--no-pager|--git-dir=\S+|--work-tree=\S+))*`;
const NPM_OPCOES = String.raw`(?:\s+(?:--prefix(?:=|\s+)\S+|--workspace(?:=|\s+)\S+|--silent|-s))*`;
const INICIO = String.raw`(?:^|[\s;&|(])`;

/** [padrão, motivo]. Avaliados sobre o comando sem o conteúdo entre aspas. */
export const REGRAS = [
  [new RegExp(`${INICIO}(rm|rmdir|mv|cp|mkdir|touch|chmod|chown|ln|tee|truncate|dd|unlink|install)(?=\\s|$)`), 'altera arquivos'],
  [/\b(sed|perl)\b[^|;&]*\s-i/, 'edita arquivo no lugar (-i)'],
  [new RegExp(`\\bgit${GIT_OPCOES}\\s+(commit|push|pull|fetch|merge|rebase|reset|checkout|switch|restore|stash|clean|add|rm|mv|tag|cherry-pick|revert|apply|am|worktree|init|clone|gc|prune|config|update-index|notes|submodule)\\b`), 'git que altera o repositório'],
  [new RegExp(`\\bgit${GIT_OPCOES}\\s+branch\\s+-[dDmMcCf]`), 'git branch que altera o repositório'],
  [new RegExp(`\\bnpm${NPM_OPCOES}\\s+(install|i|ci|uninstall|un|remove|rm|update|up|upgrade|publish|link|unlink|exec|x|init|pkg|version|dedupe|prune|cache|set|config|rebuild|start|restart|stop)\\b`), 'npm que altera dependências ou sobe processo'],
  [new RegExp(`\\bnpm${NPM_OPCOES}\\s+(?:run|run-script)${NPM_OPCOES}\\s+(dev|start\\S*|worker|format|lint:fix|openapi\\b(?!:)|gerar:api|db:(?!verificar\\b)\\S*|job:\\S*|demo:\\S*|simular:\\S*|plataforma:\\S*|importar:\\S*|android|ios|preview)`), 'script npm que escreve, sobe processo ou mexe no banco'],
  [/\bnpx\s+(?!(?:--no-install\s+)?(?:tsc|eslint|vitest|prettier\s+(?:--check|-c)|prisma\s+(?:validate|migrate\s+(?:status|diff)))\b)/, 'npx fora da lista de leitura'],
  [/(?:^|\s)--(fix|write)\b/, 'corrige ou reescreve arquivos'],
  [/\bprisma\s+(migrate\s+(dev|deploy|reset|resolve)|db\s+(push|pull|seed|execute)|generate|format|studio)\b/, 'prisma que altera banco ou arquivos'],
  [new RegExp(`${INICIO}docker(-compose)?(?=\\s|$)(?!\\s+(ps|logs|images|inspect|version|info|stats)\\b)(?!(\\s+compose)?(\\s+-f\\s+\\S+|\\s+-p\\s+\\S+)*\\s+(ps|logs|config|ls|images)\\b)`), 'docker que altera containers ou volumes'],
  [/\b(eas|eas-cli)\b|\bexpo\s+(start|run|prebuild|install|publish|export|upgrade|login)\b/, 'build ou publicação do app'],
  [/\bcurl\b.*(\s-X\s*(POST|PUT|PATCH|DELETE)|\s--request\s+(POST|PUT|PATCH|DELETE)|\s(-d|--data\S*|-F|--form|-T|--upload-file|-o|--output)\s)/i, 'curl que envia dados ou grava arquivo'],
  [/\bwget\b/, 'download grava arquivo'],
  [/\bpsql\b/, 'acesso direto ao banco'],
  [/\b(node|python3?|py|deno|bun)\s+(-e|--eval|-c|-p|--print)\b/, 'script inline'],
  [/\b(bash|sh|zsh|pwsh|powershell|cmd)(\.exe)?\s+(-c|-command|\/c)\b/i, 'shell aninhado'],
  [/\b(Remove-Item|Set-Content|Add-Content|Out-File|New-Item|Move-Item|Copy-Item|Rename-Item|Clear-Content)\b/i, 'cmdlet que altera arquivos'],
  [/\bfind\b.*\s-(delete|exec|execdir|ok|okdir|fprint\w*)\b/, 'find que executa ou apaga'],
];

const REDIRECIONAMENTOS_INOFENSIVOS = [/\d*>&\d+/g, /&>\s*\/dev\/null/g, /\d*>>?\s*(\/dev\/null|\$null|NUL)\b/gi];

const semAspas = (comando) => comando.replace(/'[^']*'/g, "''").replace(/"(?:\\.|[^"\\])*"/g, '""');

/** Conteúdo de $(...) e `...`, que roda como comando mesmo dentro de aspas duplas. */
const substituicoes = (comando) => [...comando.matchAll(/\$\(([^)]*)\)|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? '');

export function motivoDoBloqueio(comando) {
  const trechos = [semAspas(comando), ...substituicoes(comando).map(semAspas)];
  for (const trecho of trechos) {
    const regra = REGRAS.find(([padrao]) => padrao.test(trecho));
    if (regra) return regra[1];
    const semInofensivos = REDIRECIONAMENTOS_INOFENSIVOS.reduce((texto, padrao) => texto.replace(padrao, ''), trecho);
    if (/>/.test(semInofensivos)) return 'redireciona saída para arquivo';
  }
  return null;
}

function principal() {
  let comando;
  try {
    comando = String(JSON.parse(readFileSync(0, 'utf8'))?.tool_input?.command ?? '');
  } catch {
    process.stderr.write('Bloqueado: a guarda de somente leitura não conseguiu ler o comando.\n');
    process.exit(2);
  }
  const motivo = motivoDoBloqueio(comando);
  if (!motivo) process.exit(0);
  process.stderr.write(
    `Bloqueado (agente somente leitura): ${motivo}.\nComando: ${comando}\n` +
      'Use Read/Grep/Glob ou um comando de leitura. Se a mudança for necessária, registre em "Apoio necessário".\n',
  );
  process.exit(2);
}

const executadoDireto =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (executadoDireto) principal();
