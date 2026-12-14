// S1.8 · guarda do seed: só banco local, nunca produção, SEED_SENHA obrigatória (sem ecoar valores).
import { describe, expect, it } from 'vitest';
import { Documento } from '../../../../domain/valores/documento.js';
import { ConfiguracaoDoSeed } from '../configuracao-do-seed.js';
import { ErroDoSeed } from '../erro-do-seed.js';
import { PLANO_DO_SEED } from '../plano-do-seed.js';

const SENHA = 'valor-de-teste-do-seed-123';
const LOCAL = 'postgres://zflow_api:dev@localhost:5432/zflow';

function carregar(fonte: NodeJS.ProcessEnv): ConfiguracaoDoSeed {
  return ConfiguracaoDoSeed.carregar(fonte);
}

describe('ConfiguracaoDoSeed', () => {
  it.each(['localhost', '127.0.0.1', '[::1]', 'LOCALHOST'])('aceita o host local %s', (host) => {
    const configuracao = carregar({ DATABASE_URL: `postgres://u:p@${host}:5432/zflow`, SEED_SENHA: SENHA });
    expect(configuracao.senhaDosUsuarios()).toBe(SENHA);
  });

  it('recusa NODE_ENV=production mesmo com banco local', () => {
    expect(() => carregar({ NODE_ENV: 'production', DATABASE_URL: LOCAL, SEED_SENHA: SENHA })).toThrow(
      new ErroDoSeed('o seed não roda com NODE_ENV=production'),
    );
  });

  it.each([
    'postgres://u:p@db.render.com:5432/zflow',
    'postgres://u:p@10.0.0.5:5432/zflow',
    'postgres://u:p@localhost.exemplo.com:5432/zflow',
    'postgres://u:p@localhost:5432/zflow?host=db.render.com',
    'postgres://u:p@localhost:5432/zflow?hostaddr=10.0.0.5',
    'postgres://u:p@localhost:5432/zflow?schema=public&host=db.render.com',
  ])('recusa banco remoto (%s) sem citar o host', (url) => {
    const erro = (): ConfiguracaoDoSeed => carregar({ DATABASE_URL: url, SEED_SENHA: SENHA });
    expect(erro).toThrow(ErroDoSeed);
    expect(erro).toThrow(/só roda no banco local/);
    expect(erro).not.toThrow(/render|10\.0|exemplo/);
  });

  it('aceita os parâmetros da lista fechada no banco local', () => {
    const url = 'postgres://u:p@localhost:5432/zflow?schema=public&sslmode=disable';
    expect(carregar({ DATABASE_URL: url, SEED_SENHA: SENHA }).urlDoBanco).toBe(url);
  });

  it('a URL derivada de DATABASE_URL_MIGRACAO (Render) também passa pela guarda', () => {
    const fonte = {
      DATABASE_URL_MIGRACAO: 'postgres://dono:x@db.remoto.com:5432/zflow',
      APP_DB_SENHA: 'senha-do-banco-com-24-caracteres!',
      SEED_SENHA: SENHA,
    };
    expect(() => carregar(fonte)).toThrow(/só roda no banco local/);
  });

  it('sem URL de banco → pede DATABASE_URL', () => {
    expect(() => carregar({ SEED_SENHA: SENHA })).toThrow(new ErroDoSeed('defina DATABASE_URL'));
  });

  it.each([undefined, ''])('sem SEED_SENHA (%j) → mensagem cita só o nome da variável', (senha) => {
    expect(() => carregar({ DATABASE_URL: LOCAL, SEED_SENHA: senha })).toThrow(
      new ErroDoSeed('defina SEED_SENHA'),
    );
  });

  it('a senha não aparece no JSON da configuração', () => {
    const texto = JSON.stringify(carregar({ DATABASE_URL: LOCAL, SEED_SENHA: SENHA }));
    expect(texto).not.toContain(SENHA);
    expect(texto).not.toContain('dev@');
  });
});

describe('PLANO_DO_SEED', () => {
  it('todo CNPJ tem DV válido e é único', () => {
    const documentos = PLANO_DO_SEED.empresas.map((e) => e.documento);
    expect(documentos.every((d) => Documento.ehValido(d))).toBe(true);
    expect(new Set(documentos).size).toBe(documentos.length);
  });

  it('e-mails únicos no domínio zflow.local', () => {
    const emails = PLANO_DO_SEED.usuarios.map((u) => u.email);
    expect(emails.every((e) => e.endsWith('@zflow.local'))).toBe(true);
    expect(new Set(emails).size).toBe(emails.length);
  });
});
