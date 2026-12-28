import { computed, inject, Injectable, isDevMode, signal } from '@angular/core';
import { BuscaService } from '../busca/busca.service';
import { EditorService } from '../editor/editor.service';
import { IaService } from '../ia/ia.service';
import { LayoutService } from '../layout/layout.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { DumpDeThreads, FrameJvm, JvmRodando, MemoriaJvm, ponte, ThreadJvm } from '../nucleo/ponte';

export type AbaJvm = 'threads' | 'memoria';

/** Uma foto da memória (o histograma roda um GC completo antes: é o que está vivo). */
export interface FotoDeMemoria extends MemoriaJvm {
  pid: number;
  em: number;
}

/** `com.x.Feira$Item` → `com/x/Feira` (pacote e classe de fora, com `/`). */
function classeDeFora(classe: string): string {
  return classe.replace(/\[\]$/g, '').split('$')[0].replace(/\./g, '/');
}

/**
 * JVM em execução (mockups 58 e 59), Alt+Shift+I ou `␣ #`: as threads (com deadlock, quem segura qual
 * lock e a pilha com o código do projeto em destaque) e a memória (heap e classes, comparando com a
 * foto anterior para achar o que cresce). Tudo pelo `jcmd` do JDK, sem agente na JVM.
 */
@Injectable({ providedIn: 'root' })
export class JvmService {
  private readonly layout = inject(LayoutService);
  private readonly busca = inject(BuscaService);
  private readonly editor = inject(EditorService);
  private readonly ia = inject(IaService);
  private readonly mensagens = inject(MensagensService);

  readonly jvms = signal<JvmRodando[]>([]);
  readonly pid = signal<number | null>(null);
  readonly info = signal<{ java: number | null; segundos: number | null; lidoEm: number } | null>(null);
  readonly aba = signal<AbaJvm>('threads');
  readonly dump = signal<DumpDeThreads | null>(null);
  readonly dumpEm = signal<number | null>(null);
  /** As fotos de memória desta JVM (a última e a anterior servem para comparar). */
  readonly fotos = signal<FotoDeMemoria[]>([]);
  readonly carregando = signal<string | null>(null);
  readonly erro = signal<string | null>(null);

  readonly atual = computed(() => this.jvms().find((j) => j.pid === this.pid()) ?? null);
  readonly foto = computed(() => this.fotos().at(-1) ?? null);
  readonly anterior = computed(() => (this.fotos().length > 1 ? this.fotos().at(-2)! : null));

  /** Arquivos do projeto por nome (`Feira.java` → caminhos), para achar o código de um frame. */
  private readonly porNome = computed(() => {
    const m = new Map<string, string[]>();
    for (const a of this.busca.indice()?.arquivos ?? []) {
      const nome = a.relativo.slice(a.relativo.lastIndexOf('/') + 1);
      if (!/\.(java|kt|groovy|scala)$/.test(nome)) continue;
      m.set(nome, [...(m.get(nome) ?? []), a.caminho]);
    }
    return m;
  });

  constructor() {
    if (isDevMode()) Object.assign(window, { seedyJvm: this });
  }

  /** O arquivo do projeto de uma classe (null: é de biblioteca, do servidor ou do Java). */
  arquivoDaClasse(classe: string, arquivo?: string | null): string | null {
    const fora = classeDeFora(classe);
    const barra = fora.lastIndexOf('/');
    const pacote = barra < 0 ? '' : fora.slice(0, barra + 1);
    const nomes = arquivo ? [arquivo] : ['java', 'kt'].map((e) => `${fora.slice(barra + 1)}.${e}`);
    for (const nome of nomes) {
      const achado = this.porNome().get(nome)?.find((c) => c.replace(/\\/g, '/').endsWith(`/${pacote}${nome}`));
      if (achado) return achado;
    }
    return null;
  }

  doProjeto(f: FrameJvm): boolean {
    return !!f.arquivo && !!this.arquivoDaClasse(f.classe, f.arquivo);
  }

  /** O primeiro frame do projeto na pilha. */
  frameDoProjeto(t: ThreadJvm): FrameJvm | null {
    return t.frames.find((f) => this.doProjeto(f)) ?? null;
  }

  async abrirTela(): Promise<void> {
    this.layout.tela.set('jvm');
    await this.listar();
  }

  /** Alt+Shift+I: abre a tela ou volta ao editor. */
  async alternar(): Promise<void> {
    if (this.layout.tela() === 'jvm') this.fechar();
    else await this.abrirTela();
  }

  fechar(): void {
    this.layout.tela.set('editor');
    queueMicrotask(() => this.editor.focar());
  }

  async listar(): Promise<void> {
    this.erro.set(null);
    this.carregando.set('procurando as JVMs…');
    try {
      const lista = await ponte.jvm.listar();
      this.jvms.set(lista);
      if (!lista.some((j) => j.pid === this.pid())) {
        // O servidor de aplicação primeiro: é o caso mais comum de olhar threads e memória.
        const escolhida = lista.find((j) => j.nome === 'WildFly' || j.nome === 'Tomcat') ?? lista[0] ?? null;
        await this.escolher(escolhida?.pid ?? null);
      } else await this.atualizar();
    } catch (e) {
      this.erro.set(String(e));
    } finally {
      this.carregando.set(null);
    }
  }

  async escolher(pid: number | null): Promise<void> {
    if (pid !== this.pid()) {
      this.pid.set(pid);
      this.dump.set(null);
      this.fotos.set([]);
      this.info.set(null);
    }
    if (pid === null) return;
    void ponte.jvm.info(pid).then((i) => this.pid() === pid && this.info.set({ ...i, lidoEm: Date.now() }), () => undefined);
    await this.atualizar();
  }

  /** Troca para a próxima JVM da lista (`p`). */
  async proxima(): Promise<void> {
    const l = this.jvms();
    if (l.length < 2) return;
    const i = l.findIndex((j) => j.pid === this.pid());
    await this.escolher(l[(i + 1) % l.length].pid);
  }

  /** Recarrega a aba aberta. */
  async atualizar(): Promise<void> {
    return this.aba() === 'threads' ? this.lerThreads() : this.novaFoto();
  }

  async lerThreads(): Promise<void> {
    const pid = this.pid();
    if (pid === null) return;
    await this.executar('lendo as threads…', async () => {
      const d = await ponte.jvm.threads(pid);
      if (pid !== this.pid()) return;
      this.dump.set(d);
      this.dumpEm.set(Date.now());
    });
  }

  /** Uma foto nova da memória, que fica comparada com a anterior. */
  async novaFoto(): Promise<void> {
    const pid = this.pid();
    if (pid === null) return;
    await this.executar('contando os objetos do heap (roda um GC completo)…', async () => {
      const m = await ponte.jvm.memoria(pid);
      if (pid !== this.pid()) return;
      this.fotos.update((f) => [...f.slice(-9), { ...m, pid, em: Date.now() }]);
    });
  }

  async trocarAba(aba: AbaJvm): Promise<void> {
    this.aba.set(aba);
    if (aba === 'threads' ? !this.dump() : !this.foto()) await this.atualizar();
  }

  async rodarGc(): Promise<void> {
    const pid = this.pid();
    if (pid === null) return;
    await this.executar('rodando o GC…', () => ponte.jvm.gc(pid));
    this.mensagens.mostrar('GC rodou; tire uma foto nova (f) para ver o que ficou');
  }

  async salvarHeap(): Promise<void> {
    const j = this.atual();
    if (!j) return;
    const d = new Date();
    const n = (x: number) => String(x).padStart(2, '0');
    const nome = `seedy-${j.nome.replace(/[^\w.-]+/g, '-')}-${j.pid}-${d.getFullYear()}${n(d.getMonth() + 1)}${n(d.getDate())}-${n(d.getHours())}${n(d.getMinutes())}${n(d.getSeconds())}.hprof`;
    await this.executar('gravando o heap dump…', async () => {
      const caminho = await ponte.jvm.heapDump(j.pid, nome);
      this.mensagens.mostrar(`heap dump salvo em ${caminho}`);
    });
  }

  abrirFrame(f: FrameJvm): void {
    const caminho = this.arquivoDaClasse(f.classe, f.arquivo);
    if (!caminho) return this.mensagens.alerta(`${f.classe} não é do projeto`);
    this.layout.tela.set('editor');
    void this.editor.abrir(caminho, f.linha ?? undefined);
  }

  abrirClasse(classe: string): void {
    const caminho = this.arquivoDaClasse(classe);
    if (!caminho) return this.mensagens.alerta(`${classe} não é do projeto`);
    this.layout.tela.set('editor');
    void this.editor.abrir(caminho);
  }

  /** A pilha de uma thread em texto (para a IA). */
  pilhaEmTexto(t: ThreadJvm, limite = 40): string {
    const linhas = [`"${t.nome}" ${t.estado}`];
    if (t.espera) linhas.push(`  espera <${t.espera.endereco}> (${t.espera.classe})`);
    for (const s of t.segura) linhas.push(`  segura <${s.endereco}> (${s.classe})`);
    for (const f of t.frames.slice(0, limite)) linhas.push(`    at ${f.classe}.${f.metodo}(${f.arquivo ?? '?'}${f.linha ? `:${f.linha}` : ''})`);
    if (t.frames.length > limite) linhas.push(`    … mais ${t.frames.length - limite} frames`);
    return linhas.join('\n');
  }

  async explicarDeadlock(): Promise<void> {
    const d = this.dump();
    const grupo = d?.deadlocks[0];
    if (!d || !grupo) return;
    const pilhas = grupo.map((n) => d.threads.find((t) => t.nome === n)).filter((t): t is ThreadJvm => !!t).map((t) => this.pilhaEmTexto(t));
    await this.perguntar(`A JVM ${this.atual()?.nome ?? ''} (pid ${this.pid()}) está em deadlock entre ${grupo.join(' e ')}.\n\n${pilhas.join('\n\n')}\n\nExplique por que travou. Leia o código do projeto que aparece nas pilhas antes de responder e proponha a correção (ordem dos locks, escopo da transação ou do synchronized).`);
  }

  async explicarThread(t: ThreadJvm): Promise<void> {
    await this.perguntar(`Esta é a pilha de uma thread da JVM ${this.atual()?.nome ?? ''} (pid ${this.pid()}):\n\n${this.pilhaEmTexto(t)}\n\nExplique o que ela está fazendo e se há algo errado. Leia o código do projeto que aparece na pilha antes de responder.`);
  }

  async perguntarQuemSegura(classe: string, linha: string): Promise<void> {
    await this.perguntar(`Na JVM ${this.atual()?.nome ?? ''} (pid ${this.pid()}), a classe ${classe} cresce no heap mesmo depois do GC: ${linha}.\n\nProcure no código do projeto quem cria e quem guarda referências a ${classe} (caches, mapas estáticos, listas que só crescem, listeners não removidos) e diga o que provavelmente segura esses objetos e como corrigir.`);
  }

  private async perguntar(texto: string): Promise<void> {
    this.layout.mostrar('ia');
    await this.ia.enviar(texto);
  }

  private async executar(rotulo: string, fazer: () => Promise<void>): Promise<void> {
    this.erro.set(null);
    this.carregando.set(rotulo);
    try {
      await fazer();
    } catch (e) {
      this.erro.set(String(e));
    } finally {
      this.carregando.set(null);
    }
  }
}
