/**
 * Codificador PNG mínimo (tons de cinza, 8 bits) para devolver o QR Code do PIX
 * como imagem que o cliente MCP consegue mostrar. Usa só node:zlib.
 */
import { deflateSync } from 'node:zlib';

const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(dados: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of dados) c = TABELA_CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function bloco(tipo: string, dados: Uint8Array): Buffer {
  const tamanho = Buffer.alloc(4);
  tamanho.writeUInt32BE(dados.length);
  const corpo = Buffer.concat([Buffer.from(tipo, 'ascii'), dados]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo));
  return Buffer.concat([tamanho, corpo, crc]);
}

/** Converte a matriz do QR Code (true = escuro) em PNG, com zona de silêncio. */
export function matrizParaPng(modulos: boolean[][], escala = 8, margem = 4): Buffer {
  const n = modulos.length;
  const lado = (n + margem * 2) * escala;
  const bruto = Buffer.alloc((lado + 1) * lado, 255);
  for (let y = 0; y < lado; y++) {
    const inicio = y * (lado + 1);
    bruto[inicio] = 0; // filtro "None"
    const my = Math.floor(y / escala) - margem;
    if (my < 0 || my >= n) continue;
    for (let x = 0; x < lado; x++) {
      const mx = Math.floor(x / escala) - margem;
      if (mx >= 0 && mx < n && modulos[my]![mx]) bruto[inicio + 1 + x] = 0;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(lado, 0);
  ihdr.writeUInt32BE(lado, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 0; // tons de cinza
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloco('IHDR', ihdr),
    bloco('IDAT', deflateSync(bruto)),
    bloco('IEND', new Uint8Array(0)),
  ]);
}
