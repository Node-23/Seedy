/**
 * O `.seedy/requisicoes.http`: o formato .http do IntelliJ. Cada requisição começa numa linha
 * `### Pasta / nome` (a pasta é opcional); o que vem antes da primeira fica como está.
 */
export interface Requisicao {
  /** Pasta e nome (únicos no arquivo). */
  id: string;
  pasta: string;
  nome: string;
  /** Primeira linha "VERBO url", cabeçalhos, linha em branco e corpo. */
  texto: string;
}

export interface ArquivoHttp {
  preambulo: string;
  itens: Requisicao[];
}

const VERBO = /^\s*(GET|POST|PUT|DELETE|PATCH|HEAD)\s+\S/;

export const idDe = (pasta: string, nome: string) => `${pasta}\n${nome}`;

/** Linhas em branco do começo e do fim saem; o resto fica como foi escrito. */
const aparar = (linhas: string[]) => linhas.join('\n').replace(/^(\s*\n)+/, '').replace(/\s+$/, '');

/** `Pasta / nome` → [pasta, nome]. */
export function separarTitulo(titulo: string): [string, string] {
  const i = titulo.indexOf(' / ');
  return i < 0 ? ['', titulo.trim()] : [titulo.slice(0, i).trim(), titulo.slice(i + 3).trim()];
}

export function lerHttp(conteudo: string): ArquivoHttp {
  const blocos: { titulo: string | null; linhas: string[] }[] = [{ titulo: null, linhas: [] }];
  for (const l of conteudo.split(/\r?\n/)) {
    if (l.startsWith('###')) blocos.push({ titulo: l.slice(3).trim(), linhas: [] });
    else blocos[blocos.length - 1].linhas.push(l);
  }
  // Um arquivo que começa direto num pedido (sem ###) também vale.
  const primeiro = blocos[0];
  const temPedido = primeiro.linhas.some((l) => VERBO.test(l));
  const itens: Requisicao[] = [];
  const usados = new Set<string>();
  for (const b of temPedido ? blocos : blocos.slice(1)) {
    const texto = aparar(b.linhas);
    const [pasta, dado] = separarTitulo(b.titulo ?? '');
    const base = dado || (texto.split('\n').find((l) => VERBO.test(l)) ?? 'sem nome').trim();
    let nome = base;
    for (let n = 2; usados.has(idDe(pasta, nome)); n++) nome = `${base} (${n})`;
    usados.add(idDe(pasta, nome));
    itens.push({ id: idDe(pasta, nome), pasta, nome, texto });
  }
  return { preambulo: temPedido ? '' : aparar(primeiro.linhas), itens };
}

export function escreverHttp({ preambulo, itens }: ArquivoHttp): string {
  const blocos = itens.map((r) => `### ${r.pasta ? `${r.pasta} / ` : ''}${r.nome}\n${aparar(r.texto.split(/\r?\n/).map((l) => (l.startsWith('###') ? ` ${l}` : l)))}\n`);
  return [preambulo ? `${preambulo}\n` : '', ...blocos].filter(Boolean).join('\n');
}

/** Verbo e endereço da requisição (sem comentários); sem verbo, é um GET, como no IntelliJ. */
export function primeiraLinha(texto: string): { metodo: string; url: string } | null {
  const l = texto.split(/\r?\n/).find((x) => x.trim() && !/^\s*(#|\/\/)/.test(x));
  const m = l ? /^\s*(?:([A-Za-z]+)\s+)?(\S+)(?:\s+HTTP\/[\d.]+)?\s*$/.exec(l) : null;
  if (!m || (!m[1] && !/^(https?:|\/|\{\{)/.test(m[2]))) return null;
  return { metodo: (m[1] ?? 'GET').toUpperCase(), url: m[2] };
}

/** Verbo + caminho, para saber se duas requisições chamam o mesmo lugar. */
export function alvoDe(texto: string): string {
  const p = primeiraLinha(texto);
  if (!p) return '';
  const caminho = p.url.replace(/^\{\{BASE\}\}|^https?:\/\/[^/]+/, '').replace(/\?.*$/, '').replace(/\/+$/, '');
  return `${p.metodo} ${caminho || '/'}`;
}
