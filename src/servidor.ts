import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  BANCOS,
  cnpjEhAlfanumerico,
  diasUteisEntre,
  ehDiaUtil,
  feriadoDoDia,
  feriadosNacionais,
  gerarPix,
  gerarQrCode,
  lerBoleto,
  lerPix,
  normalizarCNPJ,
  proximoDiaUtil,
  somarDiasUteis,
  validarCNPJ,
  validarDocumento,
} from 'tostao';
import { z } from 'zod';
import { ErroConsulta, obterJson, type Buscar } from './http.ts';
import { matrizParaPng } from './png.ts';

export const VERSAO = '1.0.0';
const BRASIL_API = 'https://brasilapi.com.br/api';
const FIPE_ALTERNATIVA = 'https://parallelum.com.br/fipe/api/v2';
const DATA_ISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD.');

const SO_LEITURA_OFFLINE = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;
const SO_LEITURA_ONLINE = { readOnlyHint: true, idempotentHint: true, openWorldHint: true } as const;

function json(dados: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(dados, null, 2) }] };
}

async function executar(fn: () => CallToolResult | Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (e) {
    const mensagem = e instanceof Error ? e.message : String(e);
    return { isError: true, content: [{ type: 'text', text: mensagem }] };
  }
}

/** Data de hoje no fuso de Brasília, em AAAA-MM-DD. */
export function hojeEmBrasilia(agora = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
}

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export interface OpcoesServidor {
  /** Implementação de fetch (injetável nos testes). */
  buscar?: Buscar;
  /** Relógio injetável nos testes. */
  agora?: () => Date;
}

export function criarServidor(opcoes: OpcoesServidor = {}): McpServer {
  const buscar = opcoes.buscar ?? fetch;
  const hoje = () => hojeEmBrasilia(opcoes.agora?.() ?? new Date());

  const servidor = new McpServer(
    { name: 'mcp-brasil', title: 'Brasil', version: VERSAO },
    {
      instructions:
        'Ferramentas para dados e cálculos brasileiros. As de documento, boleto, PIX, feriados e dias úteis rodam ' +
        'localmente, sem rede. CEP, CNPJ, bancos, DDD, câmbio, indicadores, FIPE, municípios e domínios .br ' +
        'consultam a BrasilAPI (dados públicos). Datas sempre em AAAA-MM-DD; "hoje" é calculado no fuso de Brasília.',
    },
  );

  // ---------------------------------------------------------------- offline

  servidor.registerTool(
    'validar_documento',
    {
      title: 'Validar CPF ou CNPJ',
      description:
        'Descobre se o texto é CPF ou CNPJ e confere os dígitos verificadores. Aceita o CNPJ alfanumérico (com letras) emitido desde julho de 2026. Não consulta a Receita: para dados da empresa use consultar_cnpj.',
      inputSchema: { documento: z.string().min(1).describe('CPF ou CNPJ, com ou sem máscara') },
      annotations: SO_LEITURA_OFFLINE,
    },
    async ({ documento }) => executar(() => json(validarDocumento(documento))),
  );

  servidor.registerTool(
    'ler_boleto',
    {
      title: 'Ler boleto',
      description:
        'Decodifica linha digitável (47 ou 48 dígitos) ou código de barras (44): banco, valor, vencimento, segmento (contas de consumo e tributos) e validade de cada dígito verificador. Se um dígito estiver errado, diz qual campo e devolve a linha corrigida. Também informa se o vencimento cai em feriado ou fim de semana e até quando pode ser pago sem juros.',
      inputSchema: { codigo: z.string().min(1).describe('Linha digitável ou código de barras; espaços e pontos são ignorados') },
      annotations: SO_LEITURA_OFFLINE,
    },
    async ({ codigo }) =>
      executar(() => {
        const r = lerBoleto(codigo, { referencia: hoje() });
        const extra: Record<string, unknown> = {};
        if (r.vencimento) {
          extra.vencimento_em_dia_util = ehDiaUtil(r.vencimento);
          extra.pagavel_sem_juros_ate = proximoDiaUtil(r.vencimento);
          extra.dias_ate_vencimento = diasCorridos(hoje(), r.vencimento);
        }
        return json({ ...r, ...extra });
      }),
  );

  servidor.registerTool(
    'gerar_pix',
    {
      title: 'Gerar PIX copia e cola',
      description:
        'Gera um PIX estático ("copia e cola", padrão BR Code do Banco Central) e o QR Code em imagem PNG. A chave pode ser CPF, CNPJ, e-mail, telefone ou chave aleatória; o tipo é detectado sozinho.',
      inputSchema: {
        chave: z.string().min(1).describe('Chave PIX do recebedor'),
        nome: z.string().min(1).describe('Nome do recebedor (cortado em 25 caracteres, sem acentos)'),
        cidade: z.string().min(1).describe('Cidade do recebedor (cortada em 15 caracteres)'),
        valor: z.number().positive().optional().describe('Valor em reais. Sem valor, o pagador digita.'),
        txid: z.string().regex(/^[A-Za-z0-9]{1,25}$/).optional().describe('Identificador da cobrança, até 25 letras/números'),
        mensagem: z.string().max(72).optional().describe('Mensagem mostrada ao pagador'),
        imagem: z.boolean().default(true).describe('Incluir o QR Code como imagem PNG'),
      },
      annotations: SO_LEITURA_OFFLINE,
    },
    async ({ chave, nome, cidade, valor, txid, mensagem, imagem }) =>
      executar(() => {
        const codigo = gerarPix({ chave, nome, cidade, valor, txid, descricao: mensagem });
        const lido = lerPix(codigo);
        const resumo = {
          copia_e_cola: codigo,
          tipo_chave: lido.tipoChave,
          chave: lido.chave,
          recebedor: lido.nome,
          cidade: lido.cidade,
          valor: lido.valor ?? null,
          txid: lido.txid,
          crc: lido.crc.calculado,
        };
        const resultado = json(resumo);
        if (imagem) {
          const png = matrizParaPng(gerarQrCode(codigo).modulos, 8, 4);
          resultado.content.push({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' });
        }
        return resultado;
      }),
  );

  servidor.registerTool(
    'ler_pix',
    {
      title: 'Ler PIX copia e cola',
      description:
        'Lê um PIX copia e cola (estático ou dinâmico) e confere o CRC16. Útil para checar se um código recebido foi adulterado: mostra recebedor, chave, valor e o motivo de qualquer inconsistência.',
      inputSchema: { codigo: z.string().min(1).describe('Código PIX copia e cola, começa com 000201') },
      annotations: SO_LEITURA_OFFLINE,
    },
    async ({ codigo }) => executar(() => json(lerPix(codigo))),
  );

  servidor.registerTool(
    'dias_uteis',
    {
      title: 'Calcular dias úteis',
      description:
        'Calcula prazos em dias úteis considerando fins de semana e feriados nacionais (Páscoa calculada, 20 de novembro desde 2024). Informe "somar" para avançar/recuar N dias úteis, ou "ate" para contar os dias úteis entre duas datas (exclui o dia inicial, inclui o final). Sem data, usa hoje em Brasília.',
      inputSchema: {
        data: DATA_ISO.optional().describe('Data base em AAAA-MM-DD; padrão: hoje'),
        somar: z.number().int().optional().describe('Dias úteis a somar (negativo para voltar)'),
        ate: DATA_ISO.optional().describe('Data final para contar dias úteis'),
        facultativos: z.boolean().default(false).describe('Tratar Carnaval, Quarta de Cinzas e Corpus Christi como não úteis'),
        feriados_extras: z.array(DATA_ISO).default([]).describe('Feriados estaduais/municipais em AAAA-MM-DD'),
      },
      annotations: SO_LEITURA_OFFLINE,
    },
    async ({ data, somar, ate, facultativos, feriados_extras }) =>
      executar(() => {
        const base = data ?? hoje();
        const opcoes = { facultativos, extras: feriados_extras };
        const feriado = feriadoDoDia(base, { facultativos });
        const r: Record<string, unknown> = {
          data: base,
          dia_da_semana: diaDaSemana(base),
          eh_dia_util: ehDiaUtil(base, opcoes),
          feriado: feriado?.nome ?? null,
          proximo_dia_util: proximoDiaUtil(base, opcoes),
        };
        if (somar !== undefined) {
          const resultado = somarDiasUteis(base, somar, opcoes);
          r.resultado = { dias_uteis_somados: somar, data: resultado, dia_da_semana: diaDaSemana(resultado) };
        }
        if (ate) r.dias_uteis_ate = { data_final: ate, dias_uteis: diasUteisEntre(base, ate, opcoes), dias_corridos: diasCorridos(base, ate) };
        return json(r);
      }),
  );

  servidor.registerTool(
    'feriados_nacionais',
    {
      title: 'Feriados nacionais',
      description: 'Lista os feriados nacionais de um ano (calculados localmente) e, opcionalmente, os pontos facultativos.',
      inputSchema: {
        ano: z.number().int().min(1950).max(2199).optional().describe('Ano; padrão: ano atual'),
        facultativos: z.boolean().default(false).describe('Incluir Carnaval, Cinzas e Corpus Christi'),
      },
      annotations: SO_LEITURA_OFFLINE,
    },
    async ({ ano, facultativos }) =>
      executar(() => {
        const a = ano ?? Number(hoje().slice(0, 4));
        return json(feriadosNacionais(a, { facultativos }).map((f) => ({ ...f, dia_da_semana: diaDaSemana(f.data) })));
      }),
  );

  // ----------------------------------------------------------------- online

  servidor.registerTool(
    'consultar_cep',
    {
      title: 'Consultar CEP',
      description: 'Endereço de um CEP (logradouro, bairro, cidade, UF, código IBGE e coordenadas quando houver).',
      inputSchema: { cep: z.string().describe('CEP com ou sem traço') },
      annotations: SO_LEITURA_ONLINE,
    },
    async ({ cep }) =>
      executar(async () => {
        const limpo = cep.replace(/\D/g, '');
        if (limpo.length !== 8) throw new TypeError('O CEP deve ter 8 dígitos.');
        const r = await obterJson<CepApi>(buscar, `${BRASIL_API}/cep/v2/${limpo}`, `CEP ${limpo}`);
        const coord = r.location?.coordinates;
        return json({
          cep: r.cep,
          logradouro: r.street || null,
          bairro: r.neighborhood || null,
          cidade: r.city,
          uf: r.state,
          codigo_ibge: r.ibge?.city ?? null,
          coordenadas: coord?.latitude && coord.longitude ? { latitude: Number(coord.latitude), longitude: Number(coord.longitude) } : null,
          fonte: r.service,
        });
      }),
  );

  servidor.registerTool(
    'consultar_cnpj',
    {
      title: 'Consultar CNPJ',
      description:
        'Dados públicos de uma empresa na Receita Federal: razão social, situação cadastral, abertura, atividade (CNAE), endereço, porte, capital social, Simples/MEI. Valida os dígitos antes de consultar. Sócios só vêm se "incluir_socios" for true.',
      inputSchema: {
        cnpj: z.string().describe('CNPJ com ou sem máscara'),
        incluir_socios: z.boolean().default(false).describe('Incluir o quadro de sócios e administradores'),
      },
      annotations: SO_LEITURA_ONLINE,
    },
    async ({ cnpj, incluir_socios }) =>
      executar(async () => {
        const limpo = normalizarCNPJ(cnpj);
        if (!validarCNPJ(limpo)) throw new TypeError(`CNPJ ${cnpj} é inválido (dígitos verificadores não conferem). Nada foi consultado.`);
        if (cnpjEhAlfanumerico(limpo)) {
          throw new TypeError('CNPJ alfanumérico válido, mas a BrasilAPI ainda só consulta CNPJs numéricos.');
        }
        const r = await obterJson<CnpjApi>(buscar, `${BRASIL_API}/cnpj/v1/${limpo}`, `CNPJ ${limpo}`);
        const dados: Record<string, unknown> = {
          cnpj: r.cnpj,
          razao_social: r.razao_social,
          nome_fantasia: r.nome_fantasia || null,
          situacao: r.descricao_situacao_cadastral,
          data_situacao: r.data_situacao_cadastral,
          abertura: r.data_inicio_atividade,
          tipo: r.descricao_identificador_matriz_filial,
          natureza_juridica: r.natureza_juridica,
          porte: r.porte,
          capital_social: r.capital_social,
          atividade_principal: { cnae: r.cnae_fiscal, descricao: r.cnae_fiscal_descricao },
          atividades_secundarias: (r.cnaes_secundarios ?? []).filter((c) => c.codigo).slice(0, 15),
          endereco: {
            logradouro: [r.descricao_tipo_de_logradouro, r.logradouro].filter(Boolean).join(' '),
            numero: r.numero,
            complemento: r.complemento || null,
            bairro: r.bairro,
            municipio: r.municipio,
            uf: r.uf,
            cep: r.cep,
          },
          telefone: r.ddd_telefone_1 || null,
          email: r.email || null,
          simples_nacional: r.opcao_pelo_simples,
          mei: r.opcao_pelo_mei,
          total_socios: r.qsa?.length ?? 0,
        };
        if (incluir_socios) {
          dados.socios = (r.qsa ?? []).map((s) => ({
            nome: s.nome_socio,
            qualificacao: s.qualificacao_socio,
            desde: s.data_entrada_sociedade,
          }));
        }
        return json(dados);
      }),
  );

  servidor.registerTool(
    'consultar_banco',
    {
      title: 'Consultar banco',
      description: 'Busca instituições financeiras pelo código COMPE (ex.: 341) ou por parte do nome (ex.: "nubank").',
      inputSchema: {
        codigo: z.number().int().positive().optional().describe('Código do banco'),
        busca: z.string().min(2).optional().describe('Trecho do nome'),
      },
      annotations: SO_LEITURA_ONLINE,
    },
    async ({ codigo, busca }) =>
      executar(async () => {
        if (codigo !== undefined) {
          const b = await obterJson<BancoApi>(buscar, `${BRASIL_API}/banks/v1/${codigo}`, `Banco ${codigo}`);
          return json(mapearBanco(b));
        }
        if (!busca) throw new TypeError('Informe "codigo" ou "busca".');
        const todos = await obterJson<BancoApi[]>(buscar, `${BRASIL_API}/banks/v1`, 'Lista de bancos');
        const termo = semAcento(busca);
        // Inclui nomes comerciais (ex.: "Nubank", "C6", "Inter"), que não aparecem no nome jurídico.
        const nomeComercial = (codigo: number) => BANCOS[String(codigo).padStart(3, '0')] ?? '';
        const achados = todos
          .filter((b) => b.code && semAcento(`${b.name} ${b.fullName} ${nomeComercial(b.code)}`).includes(termo))
          .slice(0, 20);
        return json({ total: achados.length, bancos: achados.map(mapearBanco) });
      }),
  );

  servidor.registerTool(
    'consultar_ddd',
    {
      title: 'Consultar DDD',
      description: 'Estado e cidades atendidas por um DDD.',
      inputSchema: { ddd: z.string().regex(/^\d{2}$/).describe('DDD com 2 dígitos') },
      annotations: SO_LEITURA_ONLINE,
    },
    async ({ ddd }) =>
      executar(async () => {
        const r = await obterJson<{ state: string; cities: string[] }>(buscar, `${BRASIL_API}/ddd/v1/${ddd}`, `DDD ${ddd}`);
        return json({ ddd, uf: r.state, total_cidades: r.cities.length, cidades: [...r.cities].sort((a, b) => a.localeCompare(b, 'pt-BR')) });
      }),
  );

  servidor.registerTool(
    'indicadores',
    {
      title: 'Selic, CDI e IPCA',
      description: 'Taxas de referência atuais: Selic, CDI e IPCA acumulado em 12 meses (% ao ano).',
      inputSchema: {},
      annotations: SO_LEITURA_ONLINE,
    },
    async () =>
      executar(async () => {
        const r = await obterJson<Array<{ nome: string; valor: number }>>(buscar, `${BRASIL_API}/taxas/v1`, 'Indicadores');
        return json({ consultado_em: hoje(), taxas_ao_ano_percentual: Object.fromEntries(r.map((t) => [t.nome, t.valor])) });
      }),
  );

  servidor.registerTool(
    'cotacao_moeda',
    {
      title: 'Cotação PTAX',
      description:
        'Cotação oficial (PTAX do Banco Central) de uma moeda em reais. Sem data, usa o último dia útil anterior a hoje com boletim publicado, voltando até 8 dias úteis.',
      inputSchema: {
        moeda: z.string().regex(/^[A-Za-z]{3}$/).describe('Código ISO da moeda: USD, EUR, GBP, JPY...'),
        data: DATA_ISO.optional().describe('Data em AAAA-MM-DD'),
      },
      annotations: SO_LEITURA_ONLINE,
    },
    async ({ moeda, data }) =>
      executar(async () => {
        const codigo = moeda.toUpperCase();
        // A BrasilAPI não serve a cotação do dia corrente: sem data, começa no dia útil anterior.
        let dia = data ?? somarDiasUteis(hoje(), -1);
        for (let tentativa = 0; tentativa < (data ? 1 : 8); tentativa++) {
          try {
            const r = await obterJson<CambioApi>(buscar, `${BRASIL_API}/cambio/v1/cotacao/${codigo}/${dia}`, `Cotação ${codigo} em ${dia}`);
            if (r.cotacoes?.length) {
              const fechamento = r.cotacoes.find((c) => /FECHAMENTO/i.test(c.tipo_boletim)) ?? r.cotacoes[r.cotacoes.length - 1]!;
              return json({
                moeda: codigo,
                data: dia,
                compra: fechamento.cotacao_compra,
                venda: fechamento.cotacao_venda,
                boletim: fechamento.tipo_boletim,
                horario: fechamento.data_hora_cotacao,
                boletins_do_dia: r.cotacoes.map((c) => ({ tipo: c.tipo_boletim, compra: c.cotacao_compra, venda: c.cotacao_venda })),
              });
            }
          } catch (e) {
            const recuperavel = e instanceof ErroConsulta && e.status !== undefined && e.status >= 400 && e.status < 500;
            if (data || !recuperavel) throw e;
          }
          dia = somarDiasUteis(dia, -1);
        }
        throw new ErroConsulta(`Nenhuma cotação de ${codigo} encontrada${data ? ` em ${data}` : ' nos últimos dias úteis'}.`);
      }),
  );

  servidor.registerTool(
    'tabela_fipe',
    {
      title: 'Preço na tabela FIPE',
      description:
        'Preço médio de um veículo na tabela FIPE pelo código FIPE (ex.: 001004-9). Sem ano, traz todos os anos-modelo. Usa a BrasilAPI e, se ela estiver fora do ar, uma fonte alternativa (parallelum.com.br).',
      inputSchema: {
        codigo_fipe: z.string().regex(/^\d{6}-?\d$/).describe('Código FIPE do modelo'),
        ano_modelo: z.number().int().min(1950).max(32000).optional().describe('Filtrar por ano-modelo (32000 = zero km)'),
      },
      annotations: SO_LEITURA_ONLINE,
    },
    async ({ codigo_fipe, ano_modelo }) =>
      executar(async () => {
        const codigo = codigo_fipe.includes('-') ? codigo_fipe : `${codigo_fipe.slice(0, 6)}-${codigo_fipe.slice(6)}`;
        let precos: PrecoFipe[];
        let fonte = 'brasilapi';
        try {
          const r = await obterJson<FipeApi[]>(buscar, `${BRASIL_API}/fipe/preco/v1/${codigo}`, `FIPE ${codigo}`);
          precos = r.map((v) => ({
            marca: v.marca,
            modelo: v.modelo,
            ano_modelo: v.anoModelo,
            combustivel: v.combustivel,
            valor: v.valor,
            referencia: v.mesReferencia,
          }));
        } catch (e) {
          const foraDoAr = !(e instanceof ErroConsulta) || e.status === undefined || e.status >= 500;
          if (!foraDoAr) throw e;
          precos = await fipeAlternativa(buscar, codigo, ano_modelo);
          fonte = 'parallelum';
        }
        if (ano_modelo !== undefined) precos = precos.filter((p) => p.ano_modelo === ano_modelo);
        if (!precos.length) throw new ErroConsulta(`FIPE ${codigo}: nenhum preço${ano_modelo ? ` para o ano ${ano_modelo}` : ''}.`, 404);
        return json({ codigo_fipe: codigo, fonte, precos });
      }),
  );

  servidor.registerTool(
    'municipios_uf',
    {
      title: 'Municípios de um estado',
      description: 'Municípios de uma UF com o código IBGE. Use "busca" para filtrar pelo nome.',
      inputSchema: {
        uf: z.string().regex(/^[A-Za-z]{2}$/).describe('Sigla do estado, ex.: SP'),
        busca: z.string().min(2).optional().describe('Trecho do nome do município'),
      },
      annotations: SO_LEITURA_ONLINE,
    },
    async ({ uf, busca }) =>
      executar(async () => {
        const sigla = uf.toUpperCase();
        const r = await obterJson<Array<{ nome: string; codigo_ibge: string }>>(buscar, `${BRASIL_API}/ibge/municipios/v1/${sigla}`, `UF ${sigla}`);
        const termo = busca ? semAcento(busca) : '';
        const lista = termo ? r.filter((m) => semAcento(m.nome).includes(termo)) : r;
        return json({ uf: sigla, total: lista.length, municipios: lista });
      }),
  );

  servidor.registerTool(
    'dominio_br',
    {
      title: 'Domínio .br disponível?',
      description: 'Consulta no Registro.br se um domínio .br está disponível, e quando expira se já tiver dono.',
      inputSchema: { dominio: z.string().describe('Domínio, ex.: minhaempresa.com.br') },
      annotations: SO_LEITURA_ONLINE,
    },
    async ({ dominio }) =>
      executar(async () => {
        const d = dominio.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
        if (!/^[a-z0-9à-ü-]+(\.[a-z0-9-]+)*\.br$/.test(d)) throw new TypeError('Informe um domínio terminado em .br, ex.: minhaempresa.com.br');
        const r = await obterJson<RegistroBrApi>(buscar, `${BRASIL_API}/registrobr/v1/${encodeURIComponent(d)}`, `Domínio ${d}`);
        return json({
          dominio: r.fqdn,
          disponivel: r.status === 'AVAILABLE',
          status: r.status,
          expira_em: r['expires-at']?.slice(0, 10) ?? null,
          servidores_dns: r.hosts ?? [],
          sugestoes: r.suggestions ?? [],
        });
      }),
  );

  return servidor;
}

// ------------------------------------------------------------------ apoio

function diaDaSemana(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' });
}

function diasCorridos(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);
}

interface PrecoFipe {
  marca: string;
  modelo: string;
  ano_modelo: number;
  combustivel: string;
  valor: string;
  referencia: string;
}

/** Fonte alternativa da FIPE: descobre o tipo de veículo e busca os anos mais recentes. */
async function fipeAlternativa(buscar: Buscar, codigo: string, anoModelo?: number): Promise<PrecoFipe[]> {
  for (const tipo of ['cars', 'motorcycles', 'trucks']) {
    let anos: Array<{ code: string }>;
    try {
      anos = await obterJson(buscar, `${FIPE_ALTERNATIVA}/${tipo}/${codigo}/years`, `FIPE ${codigo}`);
    } catch (e) {
      if (e instanceof ErroConsulta && e.status === 404) continue;
      throw e;
    }
    const escolhidos = anoModelo
      ? anos.filter((a) => a.code.startsWith(`${anoModelo}-`))
      : [...anos].sort((a, b) => b.code.localeCompare(a.code, 'en', { numeric: true })).slice(0, 4);
    const precos = await Promise.all(
      escolhidos.map((a) =>
        obterJson<{ brand: string; model: string; modelYear: number; fuel: string; price: string; referenceMonth: string }>(
          buscar,
          `${FIPE_ALTERNATIVA}/${tipo}/${codigo}/years/${a.code}`,
          `FIPE ${codigo} ${a.code}`,
        ),
      ),
    );
    return precos.map((p) => ({
      marca: p.brand,
      modelo: p.model,
      ano_modelo: p.modelYear,
      combustivel: p.fuel,
      valor: p.price,
      referencia: p.referenceMonth,
    }));
  }
  throw new ErroConsulta(`FIPE ${codigo}: não encontrado.`, 404);
}

function mapearBanco(b: BancoApi) {
  return { codigo: b.code, nome: b.name, nome_completo: b.fullName, ispb: b.ispb };
}

interface CepApi {
  cep: string;
  state: string;
  city: string;
  neighborhood?: string;
  street?: string;
  service: string;
  ibge?: { city?: string };
  location?: { coordinates?: { latitude?: string; longitude?: string } };
}

interface CnpjApi {
  cnpj: string;
  razao_social: string;
  nome_fantasia: string;
  descricao_situacao_cadastral: string;
  data_situacao_cadastral: string;
  data_inicio_atividade: string;
  descricao_identificador_matriz_filial: string;
  natureza_juridica: string;
  porte: string;
  capital_social: number;
  cnae_fiscal: number;
  cnae_fiscal_descricao: string;
  cnaes_secundarios?: Array<{ codigo: number; descricao: string }>;
  descricao_tipo_de_logradouro: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  municipio: string;
  uf: string;
  cep: string;
  ddd_telefone_1: string;
  email: string | null;
  opcao_pelo_simples: boolean | null;
  opcao_pelo_mei: boolean | null;
  qsa?: Array<{ nome_socio: string; qualificacao_socio: string; data_entrada_sociedade: string }>;
}

interface BancoApi {
  ispb: string;
  name: string;
  code: number | null;
  fullName: string;
}

interface CambioApi {
  cotacoes?: Array<{ cotacao_compra: number; cotacao_venda: number; data_hora_cotacao: string; tipo_boletim: string }>;
}

interface FipeApi {
  marca: string;
  modelo: string;
  anoModelo: number;
  combustivel: string;
  valor: string;
  mesReferencia: string;
}

interface RegistroBrApi {
  fqdn: string;
  status: string;
  hosts?: string[];
  suggestions?: string[];
  'expires-at'?: string;
}
