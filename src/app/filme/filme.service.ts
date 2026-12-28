import { inject, Injectable, isDevMode, signal } from '@angular/core';
import { EditorService } from '../editor/editor.service';
import { DiffService } from '../git/diff.service';
import { GitService } from '../git/git.service';
import { LayoutService } from '../layout/layout.service';
import { ArquivoDoFilme, ponte } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';
import { Filme, lerLog, montar } from './filme';

/** Quantos commits o filme lê (os mais novos), para abrir rápido em repositório grande. */
export const LIMITE_DO_FILME = 5000;

/**
 * Histórico em filme (mockup 63, `Alt+Shift+9` ou `␣ ~`): o histórico do git do projeto passando
 * como um filme, commit a commit, com uma raia por branch.
 */
@Injectable({ providedIn: 'root' })
export class FilmeService {
  private readonly projeto = inject(ProjetoService);
  private readonly layout = inject(LayoutService);
  private readonly editor = inject(EditorService);
  private readonly git = inject(GitService);
  private readonly diffs = inject(DiffService);

  readonly filme = signal<(Filme & { raiz: string; todas: boolean }) | null>(null);
  readonly carregando = signal(false);
  readonly erro = signal<string | null>(null);
  /** Todas as branches (e remotas e tags) ou só a atual. */
  readonly todas = signal(true);
  private readonly arquivosLidos = new Map<string, ArquivoDoFilme[]>();

  constructor() {
    if (isDevMode()) Object.assign(window, { seedyFilme: this });
  }

  async alternar(): Promise<void> {
    if (this.layout.tela() === 'filme') return this.fechar();
    this.layout.tela.set('filme');
    const f = this.filme();
    if (!f || f.raiz !== this.projeto.raiz()) await this.carregar();
  }

  fechar(): void {
    this.layout.tela.set('editor');
    queueMicrotask(() => this.editor.focar());
  }

  async carregar(): Promise<void> {
    const raiz = this.projeto.raiz();
    if (!raiz || this.carregando()) return;
    const todas = this.todas();
    this.carregando.set(true);
    this.erro.set(null);
    try {
      const texto = await ponte.filme.log(raiz, todas, LIMITE_DO_FILME);
      if (raiz !== this.projeto.raiz()) return;
      this.arquivosLidos.clear();
      this.filme.set({ ...montar(lerLog(texto)), raiz, todas });
    } catch (e) {
      this.filme.set(null);
      this.erro.set(String(e instanceof Error ? e.message : e));
    } finally {
      this.carregando.set(false);
    }
  }

  async trocarBranches(): Promise<void> {
    this.todas.update((t) => !t);
    await this.carregar();
  }

  /** Arquivos que o commit `i` mudou (guardados depois da primeira leitura). */
  async arquivos(i: number): Promise<ArquivoDoFilme[]> {
    const f = this.filme();
    const c = f?.commits[i];
    if (!f || !c) return [];
    const lido = this.arquivosLidos.get(c.hash);
    if (lido) return lido;
    const pai = c.pais.length ? f.commits[c.pais[0]].hash : null;
    const lista = await ponte.filme.arquivos(f.raiz, c.hash, pai).catch(() => []);
    this.arquivosLidos.set(c.hash, lista);
    return lista;
  }

  /** Abre o commit na tela do Git. */
  verNoGit(i: number): void {
    const c = this.filme()?.commits[i];
    if (!c) return;
    this.git.irParaCommit.set(c.hash);
    this.layout.tela.set('git');
  }

  /** Diff lado a lado de um arquivo do commit, contra o primeiro pai. */
  async diff(i: number, a: ArquivoDoFilme): Promise<void> {
    const f = this.filme();
    const c = f?.commits[i];
    if (!f || !c) return;
    const pai = c.pais.length ? f.commits[c.pais[0]].hash : null;
    const [antes, depois] = await Promise.all([
      pai && a.letra !== 'A' ? this.git.conteudo(pai, a.relativo) : Promise.resolve(''),
      a.letra !== 'D' ? this.git.conteudo(c.hash, a.relativo) : Promise.resolve(''),
    ]);
    this.diffs.abrir({
      titulo: `${a.relativo} · ${c.curto}`,
      antes,
      depois,
      rotuloAntes: pai ? pai.slice(0, 7) : 'nada',
      rotuloDepois: c.curto,
      caminho: a.relativo,
    });
  }
}
