// Temporário (S7.F2): resume em anotações os tempos do teste e os planos lentos do Postgres.
import { readFileSync } from 'node:fs';

const MAXIMO = 3500;
const [, , logDoTeste, logDoBanco, minimoMs = '700'] = process.argv;
const anotar = (titulo, texto) =>
  console.log(`::notice title=${titulo}::${texto.slice(0, MAXIMO).replaceAll('%', '%25').replaceAll('\n', '%0A')}`);

const tempos = readFileSync(logDoTeste, 'utf8')
  .split('\n')
  .filter((l) => /^(velha|certa|espalhada|pares no limite|.{3,60}: \d+ ms$)/.test(l.trim()));
anotar('tempos', tempos.join('\n').replace(/(\.\d)\d+/g, '$1'));

const linhas = readFileSync(logDoBanco, 'utf8').split('\n');
const planos = [];
for (let i = 0; i < linhas.length; i += 1) {
  const ms = Number(/duration: ([\d.]+) ms +plan/.exec(linhas[i])?.[1] ?? 0);
  if (ms < Number(minimoMs)) continue;
  let fim = i + 1;
  while (fim < linhas.length && !/^\d{4}-\d\d-\d\d /.test(linhas[fim])) fim += 1;
  const bloco = linhas.slice(i + 1, fim);
  const inicio = bloco.findIndex((l) => l.includes('(cost='));
  const consulta = bloco.slice(0, Math.max(inicio, 0)).join(' ').replace(/\s+/g, ' ');
  if (inicio < 0 || !/extrato_linhas|movimentacoes|parcelas/.test(consulta)) continue;
  if (/^\s*Query Text:\s*(insert|update|delete|create|with c as|with t as|with sem)/i.test(consulta)) continue;
  const plano = bloco
    .slice(inicio)
    .filter((l) => !/Query Parameters|Output:/.test(l))
    .map((l) => l.replace(/\t/g, '').replace(/((?:Filter|Cond|Key): .{70}).*/, '$1').replace(/cost=\S+ /, ''));
  planos.push({ ms, texto: `${linhas[i].slice(11, 23)} ${ms} ms ${consulta.slice(12, 130)}\n${plano.join('\n')}` });
}
anotar('lista', planos.map(({ texto }) => texto.split('\n')[0].slice(0, 100)).join('\n'));
planos.sort((a, b) => b.ms - a.ms);
for (const { texto } of planos.slice(0, 7)) anotar('plano', texto);
