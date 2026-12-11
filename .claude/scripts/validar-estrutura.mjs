// Valida a estrutura de agentes, Skills, regras e configuração do Claude Code do ZFlow (repositório financeiro-api).
// Rode na raiz: node .claude/scripts/validar-estrutura.mjs
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLAUDE = join(RAIZ, '.claude');

const yaml = carregarYaml();
const erros = [];
const avisos = [];
const erro = (onde, msg) => erros.push(`${onde}: ${msg}`);
const aviso = (onde, msg) => avisos.push(`${onde}: ${msg}`);

const FERRAMENTAS = new Set(['Read', 'Write', 'Edit', 'Grep', 'Glob', 'Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Agent', 'Skill', 'NotebookEdit', 'TodoWrite']);
const MODELOS = new Set(['inherit', 'sonnet', 'opus', 'haiku', 'fable']);
const CORES = new Set(['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan']);
const AGENTES_EMBUTIDOS = new Set(['Explore', 'Plan', 'general-purpose']);
const ESCRITA = ['Write', 'Edit', 'NotebookEdit', 'PowerShell'];
const LIMITE_DESCRICAO = 1536;

function carregarYaml() {
  for (const base of [RAIZ, join(RAIZ, '.claude')]) {
    const pacote = join(base, 'node_modules', 'js-yaml', 'package.json');
    if (existsSync(pacote)) return createRequire(pacote)('js-yaml');
  }
  process.stderr.write('js-yaml não encontrado: rode npm install na raiz (ou npm install js-yaml --prefix .claude).\n');
  process.exit(2);
}

function lerComFrontmatter(arquivo) {
  const texto = readFileSync(arquivo, 'utf8').replace(/^﻿/, '');
  if (!texto.startsWith('---\n') && !texto.startsWith('---\r\n')) return { meta: null, corpo: texto, texto };
  const fim = texto.indexOf('\n---', 4);
  if (fim === -1) return { meta: undefined, corpo: texto, texto };
  try {
    return { meta: yaml.load(texto.slice(4, fim)) ?? {}, corpo: texto.slice(fim + 4), texto };
  } catch (e) {
    return { meta: undefined, corpo: texto, texto, falha: String(e.message).split('\n')[0] };
  }
}

const lista = (valor) => (Array.isArray(valor) ? valor : String(valor ?? '').split(',')).map((v) => String(v).trim()).filter(Boolean);
const linhas = (texto) => texto.split('\n').length;

/** Caminhos citados entre crases que devem existir (ignora globs, placeholders e exemplos). */
function conferirCaminhosCitados(onde, texto) {
  // O painel (zflow-web) é outro repositório: seus caminhos não são conferidos aqui.
  const citados = [...texto.matchAll(/`((?:\.claude|docs|src|prisma|test|contrato)\/[^`\s]+)`/g)].map((m) => m[1]);
  for (const caminho of new Set(citados)) {
    if (/[*<>{}]|\.\.\./.test(caminho)) continue;
    const limpo = caminho.replace(/[),.:;]+$/, '').replace(/\/$/, '');
    if (existsSync(join(RAIZ, limpo))) continue;
    // Abreviação do tipo `docs/03`: vale se existir docs/03-*.md.
    const abreviado = limpo.match(/^docs\/(\d{2})$/);
    if (abreviado && readdirSync(join(RAIZ, 'docs')).some((f) => f.startsWith(`${abreviado[1]}-`))) continue;
    // Código e contrato ainda a construir (plano docs/03): só aviso. Configuração e docs: erro.
    const aConstruir = !/^(\.claude|docs)\//.test(limpo);
    if (aConstruir) aviso(onde, `caminho citado ainda não existe (a construir): ${limpo}`);
    else erro(onde, `caminho citado não existe: ${limpo}`);
  }
}

function validarAgentes() {
  const pasta = join(CLAUDE, 'agents');
  const agentes = new Map();
  for (const nome of readdirSync(pasta).filter((f) => f.endsWith('.md'))) {
    const onde = `agents/${nome}`;
    const { meta, corpo, falha } = lerComFrontmatter(join(pasta, nome));
    if (!meta) { erro(onde, `frontmatter ausente ou inválido${falha ? ` (${falha})` : ''}`); continue; }
    const id = nome.replace(/\.md$/, '');
    if (meta.name !== id) erro(onde, `name "${meta.name}" diferente do arquivo "${id}"`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(meta.name ?? '')) erro(onde, 'name deve ser minúsculo com hífens');
    if (!meta.description) erro(onde, 'description obrigatória');
    else if (meta.description.length > LIMITE_DESCRICAO) erro(onde, `description com ${meta.description.length} caracteres`);
    const ferramentas = [...lista(meta.tools), ...lista(meta.disallowedTools)];
    for (const f of ferramentas) if (!FERRAMENTAS.has(f)) aviso(onde, `ferramenta desconhecida: ${f}`);
    if (meta.model && !MODELOS.has(meta.model)) erro(onde, `model inválido: ${meta.model}`);
    if (meta.color && !CORES.has(meta.color)) erro(onde, `color inválida: ${meta.color}`);
    const somenteLeitura = meta.tools !== undefined && !lista(meta.tools).some((f) => ESCRITA.includes(f));
    const comandos = (meta.hooks?.PreToolUse ?? []).flatMap((h) => h.hooks ?? []).map((h) => h.command ?? '');
    if (somenteLeitura && lista(meta.tools).includes('Bash') && !comandos.some((c) => c.includes('bash-somente-leitura.mjs'))) {
      erro(onde, 'agente somente leitura com Bash precisa da guarda bash-somente-leitura.mjs');
    }
    for (const c of comandos) {
      const script = c.match(/\.claude\/hooks\/[\w.-]+/)?.[0];
      if (script && !existsSync(join(RAIZ, script))) erro(onde, `hook aponta para arquivo inexistente: ${script}`);
    }
    if (!somenteLeitura && !lista(meta.disallowedTools).includes('Agent')) aviso(onde, 'agente com escrita pode chamar outros agentes (Agent não bloqueado)');
    if (!/Pronto quando/i.test(corpo)) aviso(onde, 'sem seção "Pronto quando"');
    if (!/Peça apoio quando/i.test(corpo)) aviso(onde, 'sem seção "Peça apoio quando"');
    conferirCaminhosCitados(onde, corpo);
    agentes.set(id, { meta, somenteLeitura });
  }
  return agentes;
}

function validarSkills(agentes) {
  const pasta = join(CLAUDE, 'skills');
  const skills = new Map();
  for (const dir of readdirSync(pasta, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    const onde = `skills/${dir.name}`;
    const arquivo = join(pasta, dir.name, 'SKILL.md');
    if (!existsSync(arquivo)) { erro(onde, 'SKILL.md ausente'); continue; }
    const { meta, texto, falha } = lerComFrontmatter(arquivo);
    if (!meta) { erro(onde, `frontmatter ausente ou inválido${falha ? ` (${falha})` : ''}`); continue; }
    if (meta.name !== dir.name) erro(onde, `name "${meta.name}" diferente da pasta`);
    const descricao = `${meta.description ?? ''}${meta.when_to_use ?? ''}`;
    if (!meta.description) erro(onde, 'description ausente');
    if (descricao.length > LIMITE_DESCRICAO) erro(onde, `description com ${descricao.length} caracteres (limite ${LIMITE_DESCRICAO})`);
    if (linhas(texto) > 500) erro(onde, `SKILL.md com ${linhas(texto)} linhas (recomendado < 500)`);
    if (meta.context === 'fork') {
      if (!meta.agent) aviso(onde, 'context: fork sem agent (usa general-purpose)');
      else if (!agentes.has(meta.agent) && !AGENTES_EMBUTIDOS.has(meta.agent)) erro(onde, `agent inexistente: ${meta.agent}`);
    }
    const dinamicos = [...texto.matchAll(/(?:^|\s)!`([^`]+)`/gm)].map((m) => m[1]);
    if (dinamicos.some((c) => /\bgit\b/.test(c)) && !meta['allowed-tools']) {
      erro(onde, 'comando dinâmico com git precisa de allowed-tools (ex.: Bash(git status *)), senão a Skill é recusada');
    }
    for (const comando of dinamicos) {
      // O verificador de permissões recusa o que não consegue analisar antes de rodar.
      if (/\$\{/.test(comando)) erro(onde, `comando dinâmico com variável entre chaves é recusado: ${comando}`);
      if (/\$\(|\bfor\b|\bwhile\b/.test(comando)) erro(onde, `comando dinâmico com substituição ou laço: ${comando}`);
      if (!/\|\|\s*(true|echo\b.*)$/.test(comando.trim())) aviso(onde, `comando dinâmico sem "|| true" pode abortar a Skill: ${comando}`);
    }
    for (const ref of readdirSync(join(pasta, dir.name)).filter((f) => f !== 'SKILL.md')) {
      if (!texto.includes(ref)) aviso(onde, `arquivo de apoio não citado no SKILL.md: ${ref}`);
    }
    conferirCaminhosCitados(onde, texto);
    skills.set(dir.name, meta);
  }
  return skills;
}

function validarPreCarga(agentes, skills) {
  for (const [id, { meta }] of agentes) {
    for (const s of lista(meta.skills)) {
      const skill = skills.get(s);
      if (!skill) { erro(`agents/${id}.md`, `skill pré-carregada inexistente: ${s}`); continue; }
      if (skill['disable-model-invocation']) erro(`agents/${id}.md`, `skill ${s} tem disable-model-invocation e não pode ser pré-carregada`);
      if (skill.context === 'fork' && skill.agent === id) aviso(`agents/${id}.md`, `skill ${s} já roda neste agente por fork; pré-carga duplica`);
    }
  }
}

function validarRegrasEConfiguracao() {
  const pasta = join(CLAUDE, 'rules');
  for (const nome of readdirSync(pasta).filter((f) => f.endsWith('.md'))) {
    const { meta, corpo, falha } = lerComFrontmatter(join(pasta, nome));
    if (meta === undefined) erro(`rules/${nome}`, `frontmatter inválido (${falha})`);
    if (meta && meta.paths !== undefined && lista(meta.paths).length === 0) erro(`rules/${nome}`, 'paths vazio');
    conferirCaminhosCitados(`rules/${nome}`, corpo);
  }
  const claudeMd = readFileSync(join(RAIZ, 'CLAUDE.md'), 'utf8');
  if (linhas(claudeMd) > 200) aviso('CLAUDE.md', `${linhas(claudeMd)} linhas (recomendado < 200)`);
  conferirCaminhosCitados('CLAUDE.md', claudeMd);
  try {
    JSON.parse(readFileSync(join(CLAUDE, 'settings.json'), 'utf8'));
  } catch (e) {
    erro('settings.json', `JSON inválido: ${e.message}`);
  }
}

const agentes = validarAgentes();
const skills = validarSkills(agentes);
validarPreCarga(agentes, skills);
validarRegrasEConfiguracao();

process.stdout.write(`Agentes: ${[...agentes.keys()].join(', ')}\n`);
process.stdout.write(`Skills: ${[...skills.keys()].join(', ')}\n`);
for (const a of avisos) process.stdout.write(`AVISO  ${a}\n`);
for (const e of erros) process.stdout.write(`ERRO   ${e}\n`);
process.stdout.write(`${erros.length} erro(s), ${avisos.length} aviso(s)\n`);
process.exit(erros.length === 0 ? 0 : 1);
