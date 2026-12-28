import { Injectable, signal } from '@angular/core';
import { ponte } from '../nucleo/ponte';

/** Pedido de aba nova no terminal integrado rodando um comando (ex.: shell num container). */
export interface PedidoDeTerminal {
  titulo: string;
  comando: string[];
  n: number;
}

/** Uma sessão guardada do terminal: o shell com nome, o grupo e o comando que roda ao abrir. */
export interface SessaoSalva {
  id: string;
  nome: string;
  grupo: string | null;
  /** Digitado no shell assim que ele abre (ex.: `claude --continue`). */
  comando: string | null;
}

export interface GrupoDeSessoes {
  nome: string;
  aberto: boolean;
}

/** O `.seedy/terminais.json` do projeto. */
export interface SessoesDoProjeto {
  grupos: GrupoDeSessoes[];
  sessoes: SessaoSalva[];
}

/** Quanto do texto de cada sessão fica guardado para mostrar quando ela volta. */
const LINHAS_GUARDADAS = 1000;

/** Outros módulos pedem abas ao terminal por aqui (o componente observa e abre). */
@Injectable({ providedIn: 'root' })
export class TerminalService {
  readonly pedido = signal<PedidoDeTerminal | null>(null);

  /** Quantas abas cada projeto tem (a janela de trocar de projeto mostra). */
  readonly porProjeto = signal<Record<string, number>>({});
  /** O projeto foi fechado: os shells dele fecham junto. */
  readonly fechado = signal<{ raiz: string; n: number } | null>(null);
  /** Pedido para pôr o foco na lista de sessões (␣ !). */
  readonly focarLista = signal(0);

  fecharDoProjeto(raiz: string): void {
    this.fechado.set({ raiz, n: (this.fechado()?.n ?? 0) + 1 });
  }

  abrir(titulo: string, comando: string[]): void {
    this.pedido.set({ titulo, comando, n: (this.pedido()?.n ?? 0) + 1 });
  }

  irParaSessoes(): void {
    this.focarLista.update((n) => n + 1);
  }

  // ---------- sessões guardadas ----------

  private arquivo(raiz: string): string {
    const sep = raiz.includes('\\') ? '\\' : '/';
    return `${raiz.replace(/[\\/]+$/, '')}${sep}.seedy${sep}terminais.json`;
  }

  /** Lê as sessões do projeto (sem arquivo, nenhuma). */
  async ler(raiz: string): Promise<SessoesDoProjeto> {
    const texto = await ponte.lerArquivo(this.arquivo(raiz)).catch(() => null);
    if (!texto) return { grupos: [], sessoes: [] };
    this.existe.add(raiz);
    const lido = JSON.parse(texto) as Partial<SessoesDoProjeto>;
    const texto_ = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const sessoes = (Array.isArray(lido.sessoes) ? lido.sessoes : [])
      .filter((s) => typeof s?.id === 'string' && typeof s?.nome === 'string')
      .map((s) => ({ id: s.id, nome: s.nome, grupo: texto_(s.grupo), comando: texto_(s.comando) }));
    const grupos = (Array.isArray(lido.grupos) ? lido.grupos : [])
      .filter((g) => typeof g?.nome === 'string' && g.nome.trim())
      .map((g) => ({ nome: g.nome.trim(), aberto: g.aberto !== false }));
    return { grupos, sessoes };
  }

  /** Projetos que já têm o arquivo (os outros só o ganham quando há algo para guardar). */
  private readonly existe = new Set<string>();
  private gravando = new Map<string, ReturnType<typeof setTimeout>>();
  private ultimoGravado = new Map<string, string>();

  /** Grava as sessões do projeto (agrupa as mudanças seguidas numa gravação só). */
  gravar(raiz: string, dados: SessoesDoProjeto): void {
    const texto = JSON.stringify(dados, null, 2) + '\n';
    if (this.ultimoGravado.get(raiz) === texto) return;
    // Só shells sem nome, grupo ou comando: nada a guardar, e o projeto não ganha arquivo à toa.
    const trivial = !dados.grupos.length && dados.sessoes.every((s) => !s.grupo && !s.comando && /^shell \d+$/.test(s.nome));
    if (trivial && !this.existe.has(raiz)) return;
    this.existe.add(raiz);
    clearTimeout(this.gravando.get(raiz));
    this.gravando.set(
      raiz,
      setTimeout(() => {
        this.ultimoGravado.set(raiz, texto);
        void ponte.gravarArquivo(this.arquivo(raiz), texto).catch(() => this.ultimoGravado.delete(raiz));
      }, 300),
    );
  }

  /** Marca o que já está gravado (o arquivo lido não precisa ser gravado de novo). */
  lembrarGravado(raiz: string, dados: SessoesDoProjeto): void {
    this.ultimoGravado.set(raiz, JSON.stringify(dados, null, 2) + '\n');
  }

  // ---------- o texto de cada sessão (fica na máquina, fora do git) ----------

  private chaveDoTexto(raiz: string, id: string): string {
    return `seedy.terminal.${raiz.replace(/\\/g, '/').toLowerCase()}.${id}`;
  }

  guardarTexto(raiz: string, id: string, linhas: string[]): void {
    if (!this.existe.has(raiz)) return;
    let fim = linhas.length;
    while (fim > 0 && !linhas[fim - 1].trim()) fim--;
    const texto = linhas.slice(Math.max(0, fim - LINHAS_GUARDADAS), fim).join('\n');
    try {
      if (texto.trim()) localStorage.setItem(this.chaveDoTexto(raiz, id), JSON.stringify({ texto, em: Date.now() }));
    } catch {
      /* armazenamento cheio: a sessão volta sem o texto anterior */
    }
  }

  lerTexto(raiz: string, id: string): { texto: string; em: number } | null {
    try {
      const v = JSON.parse(localStorage.getItem(this.chaveDoTexto(raiz, id)) ?? 'null');
      return typeof v?.texto === 'string' ? v : null;
    } catch {
      return null;
    }
  }

  apagarTexto(raiz: string, id: string): void {
    localStorage.removeItem(this.chaveDoTexto(raiz, id));
  }
}
