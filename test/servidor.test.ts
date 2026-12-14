import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { criarServidor, hojeEmBrasilia } from '../src/servidor.ts';

// Respostas gravadas da BrasilAPI (reduzidas).
const FIXTURES: Record<string, unknown> = {
  '/cep/v2/18035000': {
    cep: '18035000', state: 'SP', city: 'Sorocaba', neighborhood: 'Centro', street: 'Rua Sete de Setembro', service: 'open-cep',
    ibge: { city: '3552205' }, location: { coordinates: { latitude: '-23.50167', longitude: '-47.45806' } },
  },
  '/cnpj/v1/11222333000181': {
    cnpj: '11222333000181', razao_social: 'EMPRESA EXEMPLO LTDA', nome_fantasia: '', descricao_situacao_cadastral: 'ATIVA',
    data_situacao_cadastral: '2010-01-01', data_inicio_atividade: '2010-01-01', descricao_identificador_matriz_filial: 'MATRIZ',
    natureza_juridica: 'Sociedade Empresária Limitada', porte: 'ME', capital_social: 50000, cnae_fiscal: 6201501,
    cnae_fiscal_descricao: 'Desenvolvimento de programas de computador sob encomenda', cnaes_secundarios: [{ codigo: 0, descricao: '' }],
    descricao_tipo_de_logradouro: 'RUA', logradouro: 'EXEMPLO', numero: '100', complemento: '', bairro: 'CENTRO',
    municipio: 'SOROCABA', uf: 'SP', cep: '18035000', ddd_telefone_1: '1533334444', email: null,
    opcao_pelo_simples: true, opcao_pelo_mei: false,
    qsa: [{ nome_socio: 'FULANO DE TAL', qualificacao_socio: 'Sócio-Administrador', data_entrada_sociedade: '2010-01-01' }],
  },
  '/banks/v1': [
    { ispb: '18236120', name: 'NU PAGAMENTOS - IP', code: 260, fullName: 'NU PAGAMENTOS S.A. - INSTITUIÇÃO DE PAGAMENTO' },
    { ispb: '60701190', name: 'ITAÚ UNIBANCO S.A.', code: 341, fullName: 'ITAÚ UNIBANCO S.A.' },
    { ispb: '00000001', name: 'SEM CODIGO', code: null, fullName: 'NU SEM CÓDIGO' },
  ],
  '/ddd/v1/15': { state: 'SP', cities: ['VOTORANTIM', 'SOROCABA', 'ITU'] },
  '/taxas/v1': [{ nome: 'Selic', valor: 13.75 }, { nome: 'CDI', valor: 13.65 }, { nome: 'IPCA', valor: 4.82 }],
  '/cambio/v1/cotacao/USD/2026-12-11': {
    cotacoes: [
      { cotacao_compra: 5.73, cotacao_venda: 5.74, data_hora_cotacao: '2026-12-11 10:11', tipo_boletim: 'ABERTURA' },
      { cotacao_compra: 5.75, cotacao_venda: 5.76, data_hora_cotacao: '2026-12-11 13:09', tipo_boletim: 'FECHAMENTO PTAX' },
    ],
  },
  // BrasilAPI da FIPE fora do ar → fonte alternativa
  'parallelum:/fipe/api/v2/cars/001004-9/years': [{ code: '1999-1' }, { code: '2000-1' }],
  'parallelum:/fipe/api/v2/cars/001004-9/years/2000-1': {
    brand: 'Fiat', model: 'Palio EX 1.0', modelYear: 2000, fuel: 'Gasolina', price: 'R$ 9.486,00', referenceMonth: 'dezembro de 2026',
  },
  'parallelum:/fipe/api/v2/cars/001004-9/years/1999-1': {
    brand: 'Fiat', model: 'Palio EX 1.0', modelYear: 1999, fuel: 'Gasolina', price: 'R$ 9.100,00', referenceMonth: 'dezembro de 2026',
  },
  '/registrobr/v1/exemplo-livre.com.br': { fqdn: 'exemplo-livre.com.br', status: 'AVAILABLE', suggestions: ['net.br'] },
  '/ibge/municipios/v1/SP': [{ nome: 'SOROCABA', codigo_ibge: '3552205' }, { nome: 'SÃO PAULO', codigo_ibge: '3550308' }],
};

const chamadas: string[] = [];
const buscarFalso: typeof fetch = async (entrada) => {
  const url = new URL(String(entrada));
  const caminho = url.host.includes('parallelum') ? `parallelum:${url.pathname}` : url.pathname.replace(/^\/api/, '');
  chamadas.push(caminho);
  if (caminho.startsWith('/fipe/')) return new Response(JSON.stringify({ message: 'FIPE indisponível' }), { status: 500 });
  if (caminho.startsWith('/cambio/') && caminho.endsWith('2026-12-14')) {
    return new Response(JSON.stringify({ message: 'Não é possível consultar a cotação do dia de hoje' }), { status: 400 });
  }
  if (caminho in FIXTURES) return new Response(JSON.stringify(FIXTURES[caminho]), { status: 200 });
  return new Response(JSON.stringify({ message: 'não encontrado' }), { status: 404 });
};

let cliente: Client;

before(async () => {
  // "Hoje" fixo: segunda-feira, 14/12/2026, 10h em Brasília.
  const servidor = criarServidor({ buscar: buscarFalso, agora: () => new Date('2026-12-14T13:00:00Z') });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  cliente = new Client({ name: 'teste', version: '1.0.0' });
  await cliente.connect(ladoCliente);
});

after(() => cliente.close());

async function chamar(nome: string, args: Record<string, unknown> = {}) {
  const r = await cliente.callTool({ name: nome, arguments: args });
  const conteudo = r.content as Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
  const texto = conteudo.find((c) => c.type === 'text')?.text ?? '';
  let dados: any;
  try {
    dados = JSON.parse(texto);
  } catch {
    dados = undefined;
  }
  return { erro: Boolean(r.isError), texto, dados, conteudo };
}

describe('mcp-brasil', () => {
  it('expõe 15 ferramentas, todas somente leitura', async () => {
    const { tools } = await cliente.listTools();
    assert.equal(tools.length, 15);
    for (const t of tools) {
      assert.equal(t.annotations?.readOnlyHint, true, t.name);
      assert.ok(t.description && t.description.length > 30, `${t.name} sem descrição útil`);
    }
  });

  it('calcula "hoje" no fuso de Brasília', () => {
    assert.equal(hojeEmBrasilia(new Date('2026-12-15T02:30:00Z')), '2026-12-14');
  });

  describe('ferramentas locais', () => {
    it('validar_documento aceita CNPJ alfanumérico', async () => {
      const { dados } = await chamar('validar_documento', { documento: '12.ABC.345/01DE-35' });
      assert.deepEqual(dados, { tipo: 'cnpj', valido: true, formatado: '12.ABC.345/01DE-35', alfanumerico: true });
    });

    it('gerar_pix devolve o copia e cola e um PNG válido', async () => {
      const { dados, conteudo } = await chamar('gerar_pix', { chave: 'loja@exemplo.com', nome: 'Loja', cidade: 'Sorocaba', valor: 10 });
      assert.match(dados.copia_e_cola, /^000201.*6304[0-9A-F]{4}$/);
      assert.equal(dados.tipo_chave, 'email');
      const imagem = conteudo.find((c) => c.type === 'image');
      assert.equal(imagem?.mimeType, 'image/png');
      const png = Buffer.from(imagem!.data!, 'base64');
      assert.deepEqual([...png.subarray(1, 4)], [0x50, 0x4e, 0x47]);
      const largura = png.readUInt32BE(16);
      const idat = png.indexOf('IDAT');
      const tamanho = png.readUInt32BE(idat - 4);
      const linhas = inflateSync(png.subarray(idat + 4, idat + 4 + tamanho));
      assert.equal(linhas.length, (largura + 1) * largura);
    });

    it('gerar_pix explica chave inválida', async () => {
      const r = await chamar('gerar_pix', { chave: 'xyz', nome: 'Loja', cidade: 'Sorocaba', imagem: false });
      assert.equal(r.erro, true);
      assert.match(r.texto, /chave PIX/);
    });

    it('ler_pix detecta código adulterado', async () => {
      const { dados: gerado } = await chamar('gerar_pix', { chave: '52998224725', nome: 'Ana', cidade: 'Recife', valor: 50, imagem: false });
      const adulterado = gerado.copia_e_cola.replace('50.00', '90.00');
      const { dados } = await chamar('ler_pix', { codigo: adulterado });
      assert.equal(dados.valido, false);
      assert.match(dados.erros.join(' '), /CRC/);
    });

    it('ler_boleto informa vencimento e prazo sem juros', async () => {
      const { dados } = await chamar('ler_boleto', { codigo: '34191.23454 67890.123457 67890.123457 7 16660000123456' });
      assert.equal(dados.valido, true);
      assert.equal(dados.valor, 1234.56);
      assert.equal(dados.vencimento, '2026-12-20');
      assert.equal(dados.vencimento_em_dia_util, false);
      assert.equal(dados.pagavel_sem_juros_ate, '2026-12-21');
      assert.equal(dados.dias_ate_vencimento, 6);
    });

    it('dias_uteis soma prazos e conta intervalos', async () => {
      const { dados } = await chamar('dias_uteis', { data: '2026-12-24', somar: 1, ate: '2026-12-31' });
      assert.equal(dados.resultado.data, '2026-12-28');
      assert.equal(dados.dias_uteis_ate.dias_uteis, 4);
      const hoje = await chamar('dias_uteis');
      assert.equal(hoje.dados.data, '2026-12-14');
      assert.equal(hoje.dados.eh_dia_util, true);
    });

    it('feriados_nacionais lista o ano', async () => {
      const { dados } = await chamar('feriados_nacionais', { ano: 2027 });
      assert.equal(dados.length, 10);
      assert.equal(dados.find((f: { nome: string }) => f.nome === 'Paixão de Cristo').data, '2027-03-26');
    });
  });

  describe('ferramentas da BrasilAPI', () => {
    it('consultar_cep normaliza o endereço', async () => {
      const { dados } = await chamar('consultar_cep', { cep: '18035-000' });
      assert.equal(dados.cidade, 'Sorocaba');
      assert.deepEqual(dados.coordenadas, { latitude: -23.50167, longitude: -47.45806 });
    });

    it('consultar_cnpj valida antes e só mostra sócios se pedido', async () => {
      const invalido = await chamar('consultar_cnpj', { cnpj: '11.222.333/0001-82' });
      assert.equal(invalido.erro, true);
      assert.ok(!chamadas.includes('/cnpj/v1/11222333000182'), 'não deveria consultar CNPJ inválido');

      const { dados } = await chamar('consultar_cnpj', { cnpj: '11.222.333/0001-81' });
      assert.equal(dados.razao_social, 'EMPRESA EXEMPLO LTDA');
      assert.equal(dados.socios, undefined);
      assert.equal(dados.total_socios, 1);
      assert.deepEqual(dados.atividades_secundarias, []);

      const comSocios = await chamar('consultar_cnpj', { cnpj: '11222333000181', incluir_socios: true });
      assert.equal(comSocios.dados.socios[0].nome, 'FULANO DE TAL');
    });

    it('consultar_banco busca por nome sem acento e por nome comercial', async () => {
      const { dados } = await chamar('consultar_banco', { busca: 'itau' });
      assert.equal(dados.total, 1);
      assert.equal(dados.bancos[0].codigo, 341);
      const nubank = await chamar('consultar_banco', { busca: 'Nubank' });
      assert.equal(nubank.dados.bancos[0].codigo, 260);
    });

    it('tabela_fipe usa a fonte alternativa quando a BrasilAPI cai', async () => {
      const { dados } = await chamar('tabela_fipe', { codigo_fipe: '0010049' });
      assert.equal(dados.fonte, 'parallelum');
      assert.deepEqual(dados.precos.map((p: { ano_modelo: number }) => p.ano_modelo), [2000, 1999]);
      const so2000 = await chamar('tabela_fipe', { codigo_fipe: '001004-9', ano_modelo: 2000 });
      assert.equal(so2000.dados.precos.length, 1);
    });

    it('cotacao_moeda usa o último dia útil com boletim', async () => {
      const { dados } = await chamar('cotacao_moeda', { moeda: 'usd' });
      assert.ok(!chamadas.includes('/cambio/v1/cotacao/USD/2026-12-14'), 'não deveria pedir a cotação de hoje');
      assert.equal(dados.data, '2026-12-11');
      assert.equal(dados.venda, 5.76);
      assert.equal(dados.boletim, 'FECHAMENTO PTAX');
    });

    it('outras consultas', async () => {
      assert.equal((await chamar('consultar_ddd', { ddd: '15' })).dados.cidades[0], 'ITU');
      assert.equal((await chamar('indicadores')).dados.taxas_ao_ano_percentual.Selic, 13.75);
      assert.equal((await chamar('dominio_br', { dominio: 'https://Exemplo-Livre.com.br/' })).dados.disponivel, true);
      assert.equal((await chamar('municipios_uf', { uf: 'sp', busca: 'sao' })).dados.total, 1);
    });

    it('erros da API viram mensagens legíveis', async () => {
      const r = await chamar('consultar_cep', { cep: '00000-000' });
      assert.equal(r.erro, true);
      assert.match(r.texto, /CEP 00000000: não encontrado/);
    });
  });
});
