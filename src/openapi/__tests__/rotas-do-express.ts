import { type Express, Router } from 'express';
import { z } from 'zod';

/**
 * Lista as rotas que o Express 5 realmente registrou, para comparar com o contrato.
 *
 * No Express 5 (router 2.x) a camada de um `use('/prefixo', subRouter)` não guarda o prefixo
 * em texto: ele fica preso no `matcher` do path-to-regexp. Por isso o `Router.prototype.use`
 * é instrumentado só enquanto o App é montado (`comRegistroDeMontagem`), anotando o prefixo de
 * cada camada criada. Sub-router montado fora desse registro faz a listagem falhar: nenhuma rota
 * escapa calada.
 */
export interface RotaRegistrada {
  readonly metodo: string;
  readonly caminho: string;
}

const Camada = z.custom<object>((valor) => typeof valor === 'object' && valor !== null);
const Pilha = z.array(Camada);
const Funcao = z.custom<(...argumentos: unknown[]) => unknown>((valor) => typeof valor === 'function');
const RotaDaCamada = z.object({ path: z.string(), methods: z.record(z.string(), z.unknown()) });

const prefixosMontados = new WeakMap<object, string>();

function comoObjeto(valor: unknown): object | null {
  if (typeof valor === 'function') return valor;
  return typeof valor === 'object' ? valor : null;
}

function pilhaDe(alvo: unknown): object[] {
  const objeto = comoObjeto(alvo);
  if (objeto === null) return [];
  const pilha: unknown = Reflect.get(objeto, 'stack');
  return Array.isArray(pilha) ? Pilha.parse(pilha) : [];
}

function juntar(prefixo: string, caminho: string): string {
  const junto = `${prefixo}/${caminho}`.replace(/\/{2,}/g, '/');
  return junto.length > 1 ? junto.replace(/\/$/, '') : junto;
}

/** Executa `montar` com o `Router.prototype.use` anotando o prefixo de cada camada; depois restaura. */
export function comRegistroDeMontagem<T>(montar: () => T): T {
  const prototipo = comoObjeto(Reflect.get(Router, 'prototype'));
  if (prototipo === null) throw new Error('Router.prototype indisponível');
  const original = Funcao.parse(Reflect.get(prototipo, 'use'));
  function use(this: unknown, ...argumentos: unknown[]): unknown {
    const antes = pilhaDe(this).length;
    const resultado: unknown = Reflect.apply(original, this, argumentos);
    const prefixo = typeof argumentos[0] === 'string' ? argumentos[0] : '/';
    for (const camada of pilhaDe(this).slice(antes)) prefixosMontados.set(camada, prefixo);
    return resultado;
  }
  Reflect.set(prototipo, 'use', use);
  try {
    return montar();
  } finally {
    Reflect.set(prototipo, 'use', original);
  }
}

function rotasDaCamada(camada: object, prefixo: string): RotaRegistrada[] {
  const rota = RotaDaCamada.safeParse(Reflect.get(camada, 'route'));
  if (rota.success) {
    return Object.entries(rota.data.methods)
      .filter(([, ativo]) => ativo === true)
      .map(([metodo]) => ({ metodo, caminho: juntar(prefixo, rota.data.path) }));
  }
  const manipulador: unknown = Reflect.get(camada, 'handle');
  if (pilhaDe(manipulador).length === 0) return [];
  const montado = prefixosMontados.get(camada);
  if (montado === undefined) {
    throw new Error(`sub-router em ${prefixo} montado fora de comRegistroDeMontagem: prefixo desconhecido`);
  }
  return percorrer(manipulador, juntar(prefixo, montado));
}

function percorrer(router: unknown, prefixo: string): RotaRegistrada[] {
  return pilhaDe(router).flatMap((camada) => rotasDaCamada(camada, prefixo));
}

/** Rotas registradas no app (método em minúsculas, caminho completo no formato do Express). */
export function rotasRegistradas(app: Express): RotaRegistrada[] {
  return percorrer(Reflect.get(app, 'router'), '/');
}
