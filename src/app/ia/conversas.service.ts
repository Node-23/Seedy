import { Injectable, signal } from '@angular/core';
import { ponte } from '../nucleo/ponte';

/** Uma linha da lista de conversas (mockup 54). */
export interface ResumoDaConversa {
  id: string;
  titulo: string;
  /** Última mudança (ms). */
  quando: number;
  alterados: number;
  tokens: number;
  resumida: boolean;
  /** "plano parado no passo 3 de 6". */
  situacao?: string;
}

interface Indice {
  atual: string | null;
  conversas: ResumoDaConversa[];
}

/** Cópias dos arquivos para voltar um pedido: passou disto, ficam de fora as mais antigas. */
const LIMITE_DOS_PONTOS = 3_000_000;

/**
 * As conversas da IA de cada projeto, em `.seedy/conversas/` (fora do git): `indice.json` com a lista,
 * `<id>.json` com a conversa e `<id>.pontos.json` com os arquivos de antes de cada pedido.
 */
@Injectable({ providedIn: 'root' })
export class ConversasService {
  readonly lista = signal<ResumoDaConversa[]>([]);
  /** A lista aberta sobre o chat (ctrl+h). */
  readonly janela = signal(false);

  private arquivo(raiz: string, nome: string): string {
    const sep = raiz.includes('\\') ? '\\' : '/';
    return [raiz.replace(/[\\/]+$/, ''), '.seedy', 'conversas', nome].join(sep);
  }

  /** Lê de novo a cada vez: outra janela do Seedy pode estar no mesmo projeto. */
  async indice(raiz: string): Promise<Indice> {
    try {
      const i = JSON.parse(await ponte.lerArquivo(this.arquivo(raiz, 'indice.json'))) as Indice;
      if (Array.isArray(i.conversas)) return i;
    } catch {
      /* ainda não há conversas */
    }
    return { atual: null, conversas: [] };
  }

  private async gravarIndice(raiz: string, indice: Indice): Promise<void> {
    indice.conversas.sort((a, b) => b.quando - a.quando);
    await ponte.gravarArquivo(this.arquivo(raiz, 'indice.json'), JSON.stringify(indice, null, 1));
  }

  async carregar(raiz: string): Promise<Indice> {
    const i = await this.indice(raiz);
    this.lista.set(i.conversas);
    return i;
  }

  async ler(raiz: string, id: string): Promise<{ conversa: string; pontos: string }> {
    const [conversa, pontos] = await Promise.all([`${id}.json`, `${id}.pontos.json`].map((n) => ponte.lerArquivo(this.arquivo(raiz, n)).catch(() => '')));
    return { conversa, pontos };
  }

  async guardar(raiz: string, resumo: ResumoDaConversa, conversa: string, pontos: unknown[], daTela: boolean): Promise<void> {
    let l = pontos;
    let texto = l.length ? JSON.stringify(l) : '';
    while (texto.length > LIMITE_DOS_PONTOS && l.length) {
      l = l.slice(1);
      texto = l.length ? JSON.stringify(l) : '';
    }
    await ponte.gravarArquivo(this.arquivo(raiz, `${resumo.id}.json`), conversa);
    if (texto || (await ponte.lerArquivo(this.arquivo(raiz, `${resumo.id}.pontos.json`)).catch(() => ''))) await ponte.gravarArquivo(this.arquivo(raiz, `${resumo.id}.pontos.json`), texto);
    const i = await this.indice(raiz);
    i.conversas = [...i.conversas.filter((c) => c.id !== resumo.id), resumo];
    if (daTela) i.atual = resumo.id;
    await this.gravarIndice(raiz, i);
    if (daTela) this.lista.set(i.conversas);
  }

  /** Qual conversa volta ao reabrir o projeto. Não cria a pasta só para dizer que não há nenhuma. */
  async marcarAtual(raiz: string, id: string | null): Promise<void> {
    const i = await this.indice(raiz);
    if (!i.conversas.length || i.atual === id) return;
    await this.gravarIndice(raiz, { ...i, atual: id });
  }

  async renomear(raiz: string, id: string, titulo: string): Promise<void> {
    const i = await this.indice(raiz);
    i.conversas = i.conversas.map((c) => (c.id === id ? { ...c, titulo } : c));
    await this.gravarIndice(raiz, i);
    this.lista.set(i.conversas);
  }

  /** Vai para a lixeira do sistema. */
  async apagar(raiz: string, id: string): Promise<void> {
    const i = await this.indice(raiz);
    if (!i.conversas.some((c) => c.id === id)) return;
    await this.gravarIndice(raiz, { atual: i.atual === id ? null : i.atual, conversas: i.conversas.filter((c) => c.id !== id) });
    this.lista.set(i.conversas.filter((c) => c.id !== id));
    for (const n of [`${id}.json`, `${id}.pontos.json`]) await ponte.arquivos.apagar(this.arquivo(raiz, n)).catch(() => undefined);
  }
}
