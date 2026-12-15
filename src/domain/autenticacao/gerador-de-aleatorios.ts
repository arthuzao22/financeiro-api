/** Fonte de bytes aleatórios criptograficamente seguros (injetada para o teste ser determinístico). */
export interface GeradorDeAleatorios {
  bytes(quantidade: number): Buffer;
}
