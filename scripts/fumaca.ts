/**
 * Teste de fumaça: sobe o servidor compilado por stdio (como um cliente MCP real
 * faria) e chama as ferramentas contra a BrasilAPI de verdade.
 *   npm run build && node scripts/fumaca.ts
 */
import { writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const cliente = new Client({ name: 'fumaca', version: '1.0.0' });
await cliente.connect(new StdioClientTransport({ command: process.execPath, args: ['dist/index.js'] }));

const chamadas: Array<[string, Record<string, unknown>]> = [
  ['consultar_cep', { cep: '01310-100' }],
  ['consultar_cnpj', { cnpj: '06.990.590/0001-23' }],
  ['consultar_banco', { busca: 'nubank' }],
  ['consultar_ddd', { ddd: '15' }],
  ['indicadores', {}],
  ['cotacao_moeda', { moeda: 'EUR' }],
  ['dominio_br', { dominio: 'registro.br' }],
  ['municipios_uf', { uf: 'SP', busca: 'sorocaba' }],
  ['tabela_fipe', { codigo_fipe: '001004-9' }],
  ['dias_uteis', { somar: 10 }],
  ['gerar_pix', { chave: 'loja@exemplo.com', nome: 'Loja Exemplo', cidade: 'Sorocaba', valor: 42 }],
];

let falhas = 0;
for (const [nome, args] of chamadas) {
  const r = await cliente.callTool({ name: nome, arguments: args });
  const conteudo = r.content as Array<{ type: string; text?: string; data?: string }>;
  const texto = conteudo.find((c) => c.type === 'text')?.text ?? '';
  const imagem = conteudo.find((c) => c.type === 'image');
  if (imagem?.data) writeFileSync(process.argv[2] ?? 'pix-fumaca.png', Buffer.from(imagem.data, 'base64'));
  if (r.isError) falhas++;
  console.log(`${r.isError ? '✖' : '✔'} ${nome.padEnd(18)} ${texto.replace(/\s+/g, ' ').slice(0, 110)}${imagem ? ' [+PNG]' : ''}`);
}
await cliente.close();
console.log(`\n${chamadas.length - falhas}/${chamadas.length} ferramentas responderam sem erro`);
