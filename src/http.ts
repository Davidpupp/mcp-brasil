/** Cliente HTTP mínimo com timeout e mensagens de erro em português. */

export type Buscar = typeof fetch;

export class ErroConsulta extends Error {
  override name = 'ErroConsulta';
  /** Status HTTP da resposta, quando houve resposta. */
  status?: number;
  constructor(mensagem: string, status?: number) {
    super(mensagem);
    this.status = status;
  }
}

const CABECALHOS = {
  Accept: 'application/json',
  'User-Agent': 'mcp-brasil (+https://github.com/Davidpupp/mcp-brasil)',
};

export async function obterJson<T>(buscar: Buscar, url: string, contexto: string, timeoutMs = 15_000): Promise<T> {
  let resposta: Response;
  try {
    resposta = await buscar(url, { headers: CABECALHOS, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const motivo = (e as Error).name === 'TimeoutError' ? 'tempo esgotado' : (e as Error).message;
    throw new ErroConsulta(`${contexto}: não consegui falar com ${new URL(url).host} (${motivo}).`);
  }
  if (resposta.status === 404) throw new ErroConsulta(`${contexto}: não encontrado.`, 404);
  if (!resposta.ok) {
    let detalhe = '';
    try {
      detalhe = ((await resposta.json()) as { message?: string }).message ?? '';
    } catch {
      // corpo não é JSON
    }
    throw new ErroConsulta(`${contexto}: o serviço respondeu ${resposta.status}${detalhe ? ` (${detalhe})` : ''}.`, resposta.status);
  }
  return (await resposta.json()) as T;
}
