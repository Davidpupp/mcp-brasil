#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { criarServidor } from './servidor.ts';

const servidor = criarServidor();
await servidor.connect(new StdioServerTransport());
console.error('mcp-brasil pronto (stdio)');
