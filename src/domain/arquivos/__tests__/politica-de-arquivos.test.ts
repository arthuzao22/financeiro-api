import { describe, expect, it } from 'vitest';
import type { Permissao } from '../../permissoes/catalogo.js';
import {
  CATEGORIAS_ARQUIVO,
  ehCategoriaArquivo,
  ehMimeAceito,
  PoliticaDeArquivos,
  TAMANHO_MAXIMO_BYTES,
} from '../politica-de-arquivos.js';

const politica = new PoliticaDeArquivos();
const MB = 1_048_576;
const tudo = (): boolean => true;
const nada = (): boolean => false;
const so =
  (...permissoes: Permissao[]) =>
  (permissao: Permissao): boolean =>
    permissoes.includes(permissao);

describe('PoliticaDeArquivos · envio (D40)', () => {
  it('anexo_titulo: PDF, imagens e XML até 10 MB, com titulos.criar ou titulos.editar', () => {
    const base = { categoria: 'anexo_titulo', mime: 'application/pdf', tamanhoBytes: MB } as const;
    expect(politica.recusaDoEnvio({ ...base, pode: so('titulos.criar') })).toBeNull();
    expect(politica.recusaDoEnvio({ ...base, pode: so('titulos.editar') })).toBeNull();
    expect(politica.recusaDoEnvio({ ...base, pode: so('fiscal.registrar') })).toBe('sem_permissao');
    for (const mime of ['image/jpeg', 'image/png', 'image/webp', 'application/xml'] as const) {
      expect(politica.recusaDoEnvio({ ...base, mime, pode: tudo }), mime).toBeNull();
    }
    expect(politica.recusaDoEnvio({ ...base, mime: 'text/csv', pode: tudo })).toBe('tipo_nao_aceito');
    expect(politica.recusaDoEnvio({ ...base, tamanhoBytes: 10 * MB, pode: tudo })).toBeNull();
    expect(politica.recusaDoEnvio({ ...base, tamanhoBytes: 10 * MB + 1, pode: tudo })).toBe('grande_demais');
  });

  it('nota_fiscal: também aceita fiscal.registrar', () => {
    const base = { categoria: 'nota_fiscal', mime: 'application/xml', tamanhoBytes: MB } as const;
    expect(politica.recusaDoEnvio({ ...base, pode: so('fiscal.registrar') })).toBeNull();
    expect(politica.recusaDoEnvio({ ...base, pode: so('titulos.criar') })).toBeNull();
    expect(politica.recusaDoEnvio({ ...base, pode: so('titulos.ver') })).toBe('sem_permissao');
  });

  it('anexo_baixa: PDF e imagens, com baixas.registrar; XML não', () => {
    const base = { categoria: 'anexo_baixa', mime: 'image/png', tamanhoBytes: MB } as const;
    expect(politica.recusaDoEnvio({ ...base, pode: so('baixas.registrar') })).toBeNull();
    expect(politica.recusaDoEnvio({ ...base, pode: so('titulos.criar') })).toBe('sem_permissao');
    expect(politica.recusaDoEnvio({ ...base, mime: 'application/xml', pode: tudo })).toBe('tipo_nao_aceito');
  });

  it('extrato: OFX, CSV e texto até 5 MB, com extratos.importar', () => {
    const base = { categoria: 'extrato', mime: 'application/x-ofx', tamanhoBytes: 5 * MB } as const;
    expect(politica.recusaDoEnvio({ ...base, pode: so('extratos.importar') })).toBeNull();
    expect(politica.recusaDoEnvio({ ...base, mime: 'text/csv', pode: tudo })).toBeNull();
    expect(politica.recusaDoEnvio({ ...base, mime: 'text/plain', pode: tudo })).toBeNull();
    expect(politica.recusaDoEnvio({ ...base, pode: so('conciliacao.operar') })).toBe('sem_permissao');
    expect(politica.recusaDoEnvio({ ...base, tamanhoBytes: 5 * MB + 1, pode: tudo })).toBe('grande_demais');
    expect(politica.recusaDoEnvio({ ...base, mime: 'application/pdf', pode: tudo })).toBe('tipo_nao_aceito');
  });

  it('outro: PDF e imagens, com organizacao.gerenciar', () => {
    const base = { categoria: 'outro', mime: 'application/pdf', tamanhoBytes: MB } as const;
    expect(politica.recusaDoEnvio({ ...base, pode: so('organizacao.gerenciar') })).toBeNull();
    expect(politica.recusaDoEnvio({ ...base, pode: so('cadastros.gerenciar') })).toBe('sem_permissao');
  });

  it('exportacao: nunca por esta rota, nem com todas as permissões', () => {
    const pedido = { categoria: 'exportacao', mime: 'application/pdf', tamanhoBytes: 1, pode: tudo } as const;
    expect(politica.recusaDoEnvio(pedido)).toBe('origem_nao_permitida');
    expect(politica.podeEnviar('exportacao', tudo)).toBe(false);
  });

  it('a permissão é conferida antes do tipo e do tamanho (quem não pode não aprende a regra)', () => {
    const pedido = {
      categoria: 'extrato',
      mime: 'application/pdf',
      tamanhoBytes: 9 * MB,
      pode: nada,
    } as const;
    expect(politica.recusaDoEnvio(pedido)).toBe('sem_permissao');
  });

  it('podeEnviar segue a lista de envio da categoria', () => {
    expect(politica.podeEnviar('anexo_titulo', so('titulos.editar'))).toBe(true);
    expect(politica.podeEnviar('anexo_titulo', so('titulos.ver'))).toBe(false);
  });
});

describe('PoliticaDeArquivos · leitura (D40)', () => {
  it.each([
    ['anexo_titulo', 'titulos.ver'],
    ['nota_fiscal', 'titulos.ver'],
    ['anexo_baixa', 'titulos.ver'],
    ['extrato', 'extratos.importar'],
    ['extrato', 'conciliacao.operar'],
    ['outro', 'cadastros.ver'],
  ] as const)('%s lê com %s', (categoria, permissao) => {
    expect(politica.podeLer(categoria, so(permissao))).toBe(true);
    expect(politica.podeLer(categoria, nada)).toBe(false);
  });

  it('exportacao: ninguém lê por esta rota até a S10', () => {
    expect(politica.podeLer('exportacao', tudo)).toBe(false);
  });
});

describe('PoliticaDeArquivos · chave', () => {
  it('org/<org>/<categoria>/<aaaa>/<mm>/<id>.<ext>, em UTC, com a extensão do tipo', () => {
    const chave = politica.chave({
      organizacaoId: 'org-1',
      categoria: 'extrato',
      mime: 'application/x-ofx',
      id: 'abc',
      agora: new Date('2026-03-31T23:30:00-03:00'),
    });
    expect(chave).toBe('org/org-1/extrato/2026/04/abc.ofx');
  });

  it.each([
    ['image/jpeg', 'jpg'],
    ['application/xml', 'xml'],
    ['text/csv', 'csv'],
    ['text/plain', 'txt'],
  ] as const)('%s → .%s', (mime, extensao) => {
    const agora = new Date('2026-12-01T12:00:00Z');
    const chave = politica.chave({ organizacaoId: 'o', categoria: 'outro', mime, id: 'x', agora });
    expect(chave).toBe(`org/o/outro/2026/12/x.${extensao}`);
  });
});

describe('PoliticaDeArquivos · catálogo', () => {
  it('as categorias são as do CHECK arquivos_categoria_ck', () => {
    expect([...CATEGORIAS_ARQUIVO].sort()).toEqual(
      ['anexo_baixa', 'anexo_titulo', 'exportacao', 'extrato', 'nota_fiscal', 'outro'].sort(),
    );
  });

  it('o teto absoluto é o maior tamanho de categoria (10 MB)', () => {
    const maiores = CATEGORIAS_ARQUIVO.map((categoria) => politica.regra(categoria).tamanhoMaximoBytes);
    expect(TAMANHO_MAXIMO_BYTES).toBe(Math.max(...maiores));
  });

  it('reconhece categoria e mime do banco', () => {
    expect(ehCategoriaArquivo('extrato')).toBe(true);
    expect(ehCategoriaArquivo('documento_motoboy')).toBe(false);
    expect(ehMimeAceito('text/csv')).toBe(true);
    expect(ehMimeAceito('image/heic')).toBe(false);
  });

  it('text/xml fica de fora (exibível inline: XSS); XML só como application/xml', () => {
    expect(ehMimeAceito('text/xml')).toBe(false);
    expect(ehMimeAceito('application/xml')).toBe(true);
  });
});
