import { describe, expect, it } from 'vitest';
import { Ator, type DadosAtor } from '../../../domain/permissoes/ator.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { OrganizacaoMapper } from '../mappers/organizacao.mapper.js';
import { OrganizacaoSchema } from '../openapi/organizacoes.respostas.js';
import type { DadosDaOrganizacao } from '../repositories/organizacoes.repository.js';

const DADOS: DadosDaOrganizacao = {
  id: '0195f0c2-7b3a-7000-8000-000000000001',
  razaoSocial: 'Loja Centro Ltda',
  nomeFantasia: 'Loja Centro',
  documento: '11222333000181',
  email: 'contato@loja.com',
  telefone: '(11) 3333-4444',
  cep: '01310100',
  logradouro: 'Av. Paulista',
  numero: '1000',
  complemento: null,
  bairro: 'Bela Vista',
  cidade: 'São Paulo',
  uf: 'SP',
  fuso: 'America/Sao_Paulo',
  status: 'ativa',
  grupoId: null,
  versao: 3,
};

const ORGANIZACAO_ID = '0195f0c2-7b3a-7000-8000-000000000001';
const USUARIO_ID = '0195f0c2-7b3a-7000-8000-0000000000aa';

function ator(papel: Papel, ajustes: Pick<DadosAtor, 'permissoesExtra' | 'permissoesNegadas'> = {}): Ator {
  // Sem assinatura (D34): as permissões que o mapper lê (organizacao.gerenciar) são do nucleo.
  const dados = { usuarioId: USUARIO_ID, organizacaoId: ORGANIZACAO_ID, papel, ...ajustes };
  return Ator.doVinculo(dados, ModulosAtivos.semAssinatura());
}

const ADMIN = ator('admin_empresa');

/** CPF com DV válido (o clássico de exemplo) e a máscara de `Documento.toString()`. */
const CPF = '52998224725';
const CPF_MASCARADO = '***.982.247-**';
/** Mesmo CPF com o último DV trocado. */
const CPF_DV_INVALIDO = '52998224726';
const CNPJ = '11222333000181';

const documentoPara = (documento: string, quem: Ator): string =>
  new OrganizacaoMapper().paraDto({ ...DADOS, documento }, quem).documento;

describe('OrganizacaoMapper', () => {
  it('copia campo a campo e o DTO cumpre o contrato sem campo a mais', () => {
    const dto = new OrganizacaoMapper().paraDto(DADOS, ADMIN);
    expect(dto).toEqual(DADOS);
    expect(OrganizacaoSchema.strict().parse(dto)).toEqual(dto);
  });

  it('nunca repassa origem do cadastro, aprovação nem datas internas que vierem na linha', () => {
    const linha = {
      ...DADOS,
      origemCadastro: 'autocadastro',
      aprovadoPor: '0195f0c2-7b3a-7000-8000-000000000002',
      aprovadoEm: new Date('2026-12-01T12:00:00Z'),
      createdAt: new Date('2026-12-01T12:00:00Z'),
    };
    const dto = new OrganizacaoMapper().paraDto(linha, ADMIN);
    expect(dto).not.toHaveProperty('origemCadastro');
    expect(dto).not.toHaveProperty('aprovadoPor');
    expect(dto).not.toHaveProperty('aprovadoEm');
    expect(dto).not.toHaveProperty('createdAt');
    expect(Object.keys(dto)).toHaveLength(17);
  });

  it('mantém grupo e nulos como vieram', () => {
    const grupoId = '0195f0c2-7b3a-7000-8000-000000000009';
    const dto = new OrganizacaoMapper().paraDto({ ...DADOS, grupoId, email: null, uf: null }, ADMIN);
    expect(dto).toMatchObject({ grupoId, email: null, uf: null });
  });
});

describe('OrganizacaoMapper: documento por papel (D31)', () => {
  it('admin_empresa (organizacao.gerenciar) vê o CPF em claro', () => {
    expect(documentoPara(CPF, ADMIN)).toBe(CPF);
  });

  it.each<Papel>(['leitura', 'operador', 'financeiro', 'aprovador'])('%s vê o CPF mascarado', (papel) => {
    expect(documentoPara(CPF, ator(papel))).toBe(CPF_MASCARADO);
  });

  it.each<Papel>(['admin_empresa', 'financeiro', 'aprovador', 'operador', 'leitura'])(
    '%s vê o CNPJ em claro',
    (papel) => {
      expect(documentoPara(CNPJ, ator(papel))).toBe(CNPJ);
    },
  );

  it('organizacao.gerenciar como extra → CPF em claro', () => {
    expect(documentoPara(CPF, ator('leitura', { permissoesExtra: ['organizacao.gerenciar'] }))).toBe(CPF);
  });

  it('organizacao.gerenciar negada ao admin → CPF mascarado', () => {
    expect(documentoPara(CPF, ator('admin_empresa', { permissoesNegadas: ['organizacao.gerenciar'] }))).toBe(
      CPF_MASCARADO,
    );
  });

  it('CPF gravado com DV inválido → todo mascarado para quem não gerencia; em claro para quem gerencia', () => {
    expect(documentoPara(CPF_DV_INVALIDO, ator('leitura'))).toBe('***.***.***-**');
    expect(documentoPara(CPF_DV_INVALIDO, ADMIN)).toBe(CPF_DV_INVALIDO);
  });

  it('CNPJ alfanumérico segue em claro para todos', () => {
    expect(documentoPara('12ABC34501DE35', ator('leitura'))).toBe('12ABC34501DE35');
  });
});
