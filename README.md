# mcp-brasil

**Dê ao seu assistente de IA o que ele não sabe sobre o Brasil.**

Um servidor [MCP](https://modelcontextprotocol.io) com 15 ferramentas: CEP, CNPJ, boleto, PIX com QR Code, dias úteis e feriados, câmbio PTAX, Selic/CDI/IPCA, tabela FIPE, municípios do IBGE e domínios `.br`. Funciona com Claude (Desktop e Code), Cursor, VS Code e qualquer cliente MCP.

[![CI](https://github.com/Davidpupp/mcp-brasil/actions/workflows/ci.yml/badge.svg)](https://github.com/Davidpupp/mcp-brasil/actions/workflows/ci.yml)
![MCP](https://img.shields.io/badge/MCP-stdio-f2d53c)
![Node](https://img.shields.io/badge/node-%E2%89%A522.18-3c873a)
![licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue)

<img src="docs/arquitetura.svg" alt="O assistente fala com o mcp-brasil por stdio; o servidor calcula localmente PIX, boleto, documentos e dias úteis, e consulta a BrasilAPI para CEP, CNPJ, câmbio e outros dados públicos" width="860">

## O que dá para pedir

| Você escreve | O que o assistente usa |
| --- | --- |
| "Esse boleto `34191.23454 67890.123457 67890.123457 7 16660000123456` vence quando? Dá para pagar na segunda sem juros?" | `ler_boleto`: valor, banco, vencimento num domingo, **pagável sem juros até segunda** |
| "Gera um PIX de R$ 42 para loja@exemplo.com, Loja Exemplo, Sorocaba." | `gerar_pix`: copia e cola **e o QR Code como imagem** |
| "Me mandaram esse PIX, confere se não foi adulterado." | `ler_pix`: recalcula o CRC16 e mostra recebedor e valor reais |
| "A empresa 06.990.590/0001-23 está ativa? Qual a atividade principal?" | `consultar_cnpj` (o CNPJ é validado antes de sair da máquina) |
| "Contrato assinado hoje, prazo de 15 dias úteis. Que dia vence?" | `dias_uteis`, com feriados nacionais e Páscoa calculados |
| "Quanto fechou o euro?" | `cotacao_moeda`: PTAX do Banco Central do último dia útil |
| "Quanto vale um Palio 2000 na FIPE?" | `tabela_fipe`, com fonte alternativa se a principal cair |
| "`minhapadaria.com.br` está livre?" | `dominio_br`, direto do Registro.br |

## Ferramentas

| Ferramenta | O que faz | Fonte |
| --- | --- | --- |
| `validar_documento` | CPF ou CNPJ, inclusive o **CNPJ alfanumérico** de 2026 | local |
| `ler_boleto` | Linha digitável ou código de barras, aponta o dígito errado, prazo sem juros | local |
| `gerar_pix` | PIX copia e cola + QR Code PNG | local |
| `ler_pix` | Lê e confere o CRC de um PIX | local |
| `dias_uteis` | Soma, subtrai e conta dias úteis | local |
| `feriados_nacionais` | Feriados e pontos facultativos de um ano | local |
| `consultar_cep` | Endereço, código IBGE e coordenadas | BrasilAPI |
| `consultar_cnpj` | Situação, CNAE, endereço, porte, Simples/MEI; sócios só se pedido | BrasilAPI |
| `consultar_banco` | Por código ou nome, inclusive nomes comerciais ("Nubank", "C6") | BrasilAPI |
| `consultar_ddd` | Estado e cidades de um DDD | BrasilAPI |
| `indicadores` | Selic, CDI e IPCA 12 meses | BrasilAPI |
| `cotacao_moeda` | PTAX de compra e venda, por data ou último dia útil | BrasilAPI / Banco Central |
| `tabela_fipe` | Preço por código FIPE e ano-modelo | BrasilAPI, fallback parallelum |
| `municipios_uf` | Municípios de um estado com código IBGE | BrasilAPI / IBGE |
| `dominio_br` | Disponibilidade e expiração de domínios `.br` | BrasilAPI / Registro.br |

As ferramentas locais usam o [**tostão**](https://github.com/Davidpupp/tostao), biblioteca do mesmo autor, e funcionam sem internet.

## Instalação

**Claude Code**

```bash
claude mcp add brasil -- npx -y github:Davidpupp/mcp-brasil
```

**Claude Desktop, Cursor, VS Code e outros** (no arquivo de configuração de MCP do cliente)

```json
{
  "mcpServers": {
    "brasil": {
      "command": "npx",
      "args": ["-y", "github:Davidpupp/mcp-brasil"]
    }
  }
}
```

> No Windows, se o cliente não encontrar o `npx`, use `"command": "cmd"` e `"args": ["/c", "npx", "-y", "github:Davidpupp/mcp-brasil"]`.

**A partir do código** (inicia mais rápido, sem baixar a cada vez)

```bash
git clone https://github.com/Davidpupp/mcp-brasil
cd mcp-brasil && npm install          # compila automaticamente
# no cliente: "command": "node", "args": ["/caminho/para/mcp-brasil/dist/index.js"]
```

Não precisa de chave de API.

## Decisões de projeto

- **Local sempre que possível.** Documento, boleto, PIX e datas são calculados na sua máquina: mais rápido, funciona offline e nada é enviado para terceiros.
- **Valida antes de consultar.** Um CNPJ com dígito errado é recusado sem fazer requisição, com uma mensagem que o modelo consegue repassar.
- **Dados pessoais só quando pedidos.** O quadro de sócios de uma empresa só vem com `incluir_socios: true`.
- **Somente leitura.** Todas as ferramentas declaram `readOnlyHint`, então o cliente sabe que nenhuma delas altera nada.
- **Datas sem surpresa.** Tudo em `AAAA-MM-DD`; "hoje" é calculado no fuso de Brasília, não no do servidor.
- **Resiliente.** Timeout em todas as chamadas, cotação que recua até achar um boletim publicado, fonte alternativa para a FIPE.

## Desenvolvimento

```bash
npm install
npm test                  # 16 testes com um cliente MCP real e respostas gravadas da API
npm run build && node scripts/fumaca.ts   # chama as ferramentas contra as APIs de verdade, via stdio
npm run inspector         # abre o MCP Inspector
```

## Créditos

Dados públicos via [BrasilAPI](https://brasilapi.com.br) (projeto open source da comunidade), Banco Central (PTAX), IBGE, Registro.br e FIPE.

## Licença

MIT © Davi Pupp
