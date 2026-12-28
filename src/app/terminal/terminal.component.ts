import { anexoDeTexto, MenuService } from '../menu/menu.service';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { noApp, ponte } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';
import { TemaService, Tema } from '../tema/tema';
import { LayoutService } from '../layout/layout.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { ConfigService } from '../config/config.service';
import { EscolhaService } from '../escolha/escolha.service';
import { GrupoDeSessoes, SessoesDoProjeto, TerminalService } from './terminal.service';

/** Uma sessão do terminal: um shell com nome. As guardadas (com `id`) voltam quando o projeto abre de novo. */
interface Aba {
  chave: number;
  /** O projeto em que a aba nasceu: ela só aparece nele. */
  raiz: string | null;
  titulo: string;
  /** Sessão guardada em `.seedy/terminais.json`; sem id, a aba é temporária (ex.: shell num container). */
  id: string | null;
  grupo: string | null;
  /** Digitado no shell assim que ele abre (ex.: `claude --continue`). */
  comandoAoAbrir: string | null;
  /** parada: guardada, ainda sem shell; viva: com shell; encerrada: o shell saiu (⏎ abre de novo). */
  estado: 'parada' | 'viva' | 'encerrada';
  idPty: number | null;
  terminal: Terminal;
  ajuste: FitAddon;
  montado: boolean;
  /** Toma o foco ao aparecer. */
  focar: boolean;
  /** Programa da aba no lugar do shell (ex.: docker exec num container). */
  programa?: string[];
  /** Texto da sessão anterior, mostrado em cinza quando ela volta. */
  anterior?: { texto: string; em: number };
  /** Chegou texto desde a última vez que ele foi guardado. */
  mudou: boolean;
  /** O shell já foi pedido ao núcleo (evita abrir dois quando a montagem e a vinda à frente chegam juntas). */
  aberto?: boolean;
}

/** Uma linha da lista de sessões: um grupo ou uma sessão. */
type Linha = { tipo: 'grupo'; nome: string; aberto: boolean; total: number } | { tipo: 'solto' } | { tipo: 'sessao'; aba: Aba; dentro: boolean };

let proximaChave = 1;
const novoId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/**
 * No Windows o shell roda no ConPTY, que redesenha a tela sozinho quando a largura muda. O xterm
 * precisa saber disso: até o build 21376 (Windows 10) ele não pode refluir o texto por conta própria,
 * senão os dois redesenhos se atropelam. O build exato não chega à interface; o Windows 11 (22000+)
 * aparece como versão de plataforma 13 ou mais no User-Agent Client Hints.
 */
let ptyDoWindows: { backend: 'conpty'; buildNumber: number } | undefined;
if (typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)) {
  ptyDoWindows = { backend: 'conpty', buildNumber: 19045 };
  const dados = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(c: string[]): Promise<{ platformVersion?: string }> } }).userAgentData;
  void dados
    ?.getHighEntropyValues(['platformVersion'])
    .then((v) => {
      if (Number((v.platformVersion ?? '').split('.')[0]) >= 13) ptyDoWindows = { backend: 'conpty', buildNumber: 22000 };
    })
    .catch(() => {});
}

/** Painel de terminal com sessões (mockup 65). Cada sessão é um shell de verdade (PTY no núcleo). */
@Component({
  selector: 'sd-terminal',
  template: `
    <section class="painel terminal" aria-label="Terminal">
      <div class="painel-faixa">
        <span class="rotulo">TERMINAL</span>
        @if (ativaAba(); as a) {
          <span class="terminal-trilha" (contextmenu)="menuDaAba($event, a)">
            @if (a.grupo) { <span class="terminal-grupo-chip">{{ a.grupo }}</span><span class="suave">›</span> }
            <b>{{ a.titulo }}</b>
            @if (a.comandoAoAbrir) { <span class="suave">· {{ resumo(a.comandoAoAbrir) }}</span> }
            @if (a.estado === 'encerrada') { <span class="suave">· encerrada</span> }
          </span>
        }
        <button class="botao-icone" aria-label="Nova sessão" title="Nova sessão" (click)="nova()">+</button>
        <span class="espaco"></span>
        <span class="faixa-acoes">
          <kbd>alt f12</kbd>
          <button class="botao-icone" aria-label="Fechar painel" title="Fechar painel" (click)="layout.alternar('terminal')">–</button>
        </span>
      </div>
      <div class="terminal-meio">
        <div class="terminal-corpo">
          @for (aba of abas(); track aba.chave) {
            <div #hospedeiro class="terminal-hospedeiro" [attr.data-chave]="aba.chave" [class.oculto]="aba.chave !== ativa()" (contextmenu)="menuDoTerminal($event, aba)"></div>
          }
        </div>
        @if (mostrarLista()) {
          <div #lista class="terminal-sessoes" tabindex="0" role="listbox" aria-label="Sessões do terminal" (keydown)="teclarNaLista($event)" (focus)="ajustarSelecao()">
            <div class="terminal-sessoes-cab"><span class="rotulo">SESSÕES</span><span class="espaco"></span><button class="sessoes-nova" (click)="nova()">+ nova</button><kbd>n</kbd></div>
            <div class="terminal-sessoes-lista">
              @for (l of linhas(); track $index; let i = $index) {
                @switch (l.tipo) {
                  @case ('grupo') {
                    <div class="sessoes-grupo" [class.sel]="listaFocada() && i === sel()" (click)="sel.set(i); alternarGrupo(l.nome)" (contextmenu)="menuDoGrupo($event, l.nome)">
                      {{ l.aberto ? '▾' : '▸' }} {{ l.nome }}<span class="sessoes-total">{{ l.total }}</span>
                    </div>
                  }
                  @case ('solto') { <div class="sessoes-solto">SEM GRUPO</div> }
                  @case ('sessao') {
                    <div class="sessoes-item" role="option" [class.dentro]="l.dentro" [class.ativa]="l.aba.chave === ativa()" [class.sel]="listaFocada() && i === sel()"
                      [attr.aria-selected]="l.aba.chave === ativa()" (click)="sel.set(i); ativar(l.aba.chave)" (contextmenu)="menuDaAba($event, l.aba)">
                      <span class="sessoes-estado" [attr.data-estado]="l.aba.estado">{{ l.aba.estado === 'viva' ? '●' : '○' }}</span>
                      <span class="sessoes-nome">{{ l.aba.titulo }}</span>
                      <span class="sessoes-cmd">{{ l.aba.estado === 'parada' ? 'parada' : l.aba.estado === 'encerrada' ? 'encerrada' : resumo(l.aba.comandoAoAbrir ?? '') }}</span>
                    </div>
                  }
                }
              }
            </div>
            <div class="terminal-sessoes-pe">
              <span><b>j k</b> andar · <b>⏎</b> abrir · <b>r</b> renomear</span>
              <span><b>g</b> grupo · <b>c</b> comando ao abrir</span>
              <span><b>x</b> fechar · <b>esc</b> volta ao terminal</span>
            </div>
          </div>
        }
      </div>
    </section>
  `,
})
export class TerminalComponent {
  private readonly menus = inject(MenuService);
  private readonly config = inject(ConfigService);
  protected readonly layout = inject(LayoutService);
  private readonly projeto = inject(ProjetoService);
  private readonly tema = inject(TemaService);
  private readonly mensagens = inject(MensagensService);
  private readonly escolha = inject(EscolhaService);
  private readonly terminais = inject(TerminalService);
  private readonly hospedeiros = viewChildren<ElementRef<HTMLDivElement>>('hospedeiro');
  private readonly lista = viewChild<ElementRef<HTMLDivElement>>('lista');

  protected readonly abas = signal<Aba[]>([]);
  protected readonly ativa = signal<number | null>(null);
  protected readonly doProjeto = computed(() => this.abas().filter((a) => a.raiz === this.projeto.raiz()));
  protected readonly ativaAba = computed(() => this.abas().find((a) => a.chave === this.ativa()) ?? null);
  /** Os grupos de cada projeto, na ordem da lista. */
  private readonly gruposPorRaiz = signal<Record<string, GrupoDeSessoes[]>>({});
  protected readonly grupos = computed(() => this.gruposPorRaiz()[this.projeto.raiz() ?? ''] ?? []);
  /** A linha marcada na lista (o foco do teclado). */
  protected readonly sel = signal(0);
  protected readonly listaFocada = signal(false);
  /** Projetos cujas sessões já foram lidas do `.seedy/terminais.json`. */
  private readonly carregados = signal<Set<string>>(new Set());
  /** A aba que estava na frente em cada projeto. */
  private readonly ultimaAtiva = new Map<string | null, number>();
  /** O último projeto visto, para saber quando o shell novo veio de uma troca. */
  private raizVista: string | null = null;
  private observador: ResizeObserver | null = null;

  /** Pedida pelo ␣ ! (aparece mesmo com uma sessão só, até o esc). */
  private readonly listaPedida = signal(false);
  /** A lista aparece com duas sessões ou mais, com algum grupo ou quando pedida. */
  protected readonly mostrarLista = computed(() => this.doProjeto().length >= 2 || this.grupos().length > 0 || this.listaPedida());

  protected readonly linhas = computed<Linha[]>(() => {
    const abas = this.doProjeto();
    const grupos = [...this.grupos()];
    for (const a of abas) if (a.grupo && !grupos.some((g) => g.nome === a.grupo)) grupos.push({ nome: a.grupo, aberto: true });
    const linhas: Linha[] = [];
    for (const g of grupos) {
      const dele = abas.filter((a) => a.grupo === g.nome);
      linhas.push({ tipo: 'grupo', nome: g.nome, aberto: g.aberto, total: dele.length });
      if (g.aberto) for (const aba of dele) linhas.push({ tipo: 'sessao', aba, dentro: true });
    }
    const soltas = abas.filter((a) => !a.grupo);
    if (soltas.length && grupos.length) linhas.push({ tipo: 'solto' });
    for (const aba of soltas) linhas.push({ tipo: 'sessao', aba, dentro: false });
    return linhas;
  });

  constructor() {
    afterNextRender(() => {
      const corpo = document.querySelector('.terminal-corpo');
      this.observador = new ResizeObserver(() => this.ajustarAtiva());
      if (corpo) this.observador.observe(corpo);
    });

    // Monta no DOM as abas novas assim que o hospedeiro delas aparece.
    effect(() => {
      for (const ref of this.hospedeiros()) {
        const chave = Number(ref.nativeElement.dataset['chave']);
        const aba = this.abas().find((a) => a.chave === chave);
        if (aba && !aba.montado) this.montar(aba, ref.nativeElement);
      }
    });

    // Abriu um projeto: as sessões guardadas dele voltam (paradas; o shell abre quando a sessão vem à frente).
    effect(() => {
      const raiz = this.projeto.raiz();
      if (!raiz || !this.projeto.pronto() || untracked(this.carregados).has(raiz)) return;
      untracked(() => void this.carregar(raiz));
    });

    // Trocou de projeto: vêm à frente os terminais dele (os outros continuam rodando, escondidos).
    effect(() => {
      const raiz = this.projeto.raiz();
      this.carregados();
      untracked(() => {
        const dele = this.abas().filter((a) => a.raiz === raiz);
        const lembrada = this.ultimaAtiva.get(raiz) ?? this.lembradaGuardada(raiz);
        this.ativa.set((dele.find((a) => a.chave === lembrada) ?? dele.at(-1))?.chave ?? null);
      });
    });
    effect(() => {
      const aba = this.ativaAba();
      if (!aba) return;
      this.ultimaAtiva.set(aba.raiz, aba.chave);
      if (aba.raiz && aba.id) localStorage.setItem(this.chaveDaAtiva(aba.raiz), aba.id);
    });

    // O painel só é escondido (não destruído), para os shells continuarem vivos.
    effect(() => {
      // Sem projeto (tela de início) não abre shell: ele nasceria na pasta errada.
      const raiz = this.projeto.raiz();
      // Trocando de projeto, o foco fica no editor: o shell novo não o toma.
      const trocou = !!this.raizVista && !!raiz && this.raizVista !== raiz;
      if (raiz) this.raizVista = raiz;
      if (!this.layout.disposicao().visiveis.terminal || !this.projeto.pronto() || !raiz || !this.carregados().has(raiz)) return;
      if (!untracked(this.abas).some((a) => a.raiz === raiz)) void this.nova(undefined, !trocou);
      queueMicrotask(() => this.ajustarAtiva());
    });

    // A sessão da frente, se estava parada, ganha o shell quando o painel está aberto.
    effect(() => {
      const aba = this.ativaAba();
      if (!aba || aba.estado !== 'parada' || !this.layout.disposicao().visiveis.terminal) return;
      untracked(() => queueMicrotask(() => this.iniciar(aba)));
    });

    // As sessões guardadas do projeto vão para o `.seedy/terminais.json` a cada mudança.
    effect(() => {
      const raiz = this.projeto.raiz();
      const abas = this.doProjeto();
      const grupos = this.grupos();
      if (!raiz || !this.carregados().has(raiz)) return;
      untracked(() => this.terminais.gravar(raiz, this.dados(abas, grupos)));
    });

    // Fechou um projeto: os shells dele fecham junto (as sessões guardadas ficam para a próxima vez).
    effect(() => {
      const fechado = this.terminais.fechado();
      if (!fechado) return;
      untracked(() => {
        const dele = this.abas().filter((a) => a.raiz === fechado.raiz);
        for (const aba of dele) this.descartar(aba);
        this.abas.update((l) => l.filter((a) => !dele.includes(a)));
        this.carregados.update((c) => (c.delete(fechado.raiz), new Set(c)));
      });
    });

    effect(() => {
      const contagem: Record<string, number> = {};
      for (const a of this.abas()) if (a.raiz) contagem[a.raiz] = (contagem[a.raiz] ?? 0) + 1;
      untracked(() => this.terminais.porProjeto.set(contagem));
    });

    effect(() => {
      const t = this.tema.tema();
      for (const aba of this.abas()) this.aplicarTema(aba.terminal, t);
      queueMicrotask(() => this.ajustarAtiva());
    });

    effect(() => {
      const pedido = this.layout.pedidoDeFoco();
      if (pedido?.id === 'terminal') queueMicrotask(() => this.focarAtiva());
    });

    // ␣ !: abre o painel e põe o foco na lista de sessões.
    effect(() => {
      if (!this.terminais.focarLista()) return;
      untracked(() => {
        this.layout.mostrar('terminal');
        this.listaPedida.set(true);
        setTimeout(() => this.lista()?.nativeElement.focus(), 30);
      });
    });

    // Outros módulos pedem uma aba rodando um comando (ex.: shell num container).
    effect(() => {
      const pedido = this.terminais.pedido();
      if (!pedido) return;
      untracked(() => {
        void this.abrirPrograma(pedido.comando, pedido.titulo);
        this.layout.mostrar('terminal');
      });
    });

    // O texto de cada sessão guardada fica na máquina, para ela voltar com o que tinha.
    const guardar = () => {
      for (const aba of this.abas()) if (aba.mudou) this.guardarTexto(aba);
    };
    const intervalo = setInterval(guardar, 5000);
    window.addEventListener('beforeunload', guardar);

    inject(DestroyRef).onDestroy(() => {
      clearInterval(intervalo);
      window.removeEventListener('beforeunload', guardar);
      this.observador?.disconnect();
      for (const aba of this.abas()) this.descartar(aba);
    });
  }

  // ---------- sessões ----------

  private async carregar(raiz: string): Promise<void> {
    let lido: SessoesDoProjeto = { grupos: [], sessoes: [] };
    try {
      lido = await this.terminais.ler(raiz);
    } catch {
      this.mensagens.erro('.seedy/terminais.json inválido: as sessões do terminal não foram lidas');
    }
    this.terminais.lembrarGravado(raiz, lido);
    const novas = lido.sessoes.map((s) =>
      this.criarAba(raiz, { titulo: s.nome, id: s.id, grupo: s.grupo, comandoAoAbrir: s.comando, estado: 'parada', focar: false, anterior: this.terminais.lerTexto(raiz, s.id) ?? undefined }),
    );
    this.gruposPorRaiz.update((g) => ({ ...g, [raiz]: lido.grupos }));
    this.abas.update((l) => [...l, ...novas]);
    this.carregados.update((c) => new Set(c).add(raiz));
  }

  private dados(abas: Aba[], grupos: GrupoDeSessoes[]): SessoesDoProjeto {
    const guardadas = abas.filter((a) => a.id);
    const usados = new Set(guardadas.map((a) => a.grupo).filter(Boolean));
    return {
      grupos: grupos.filter((g) => usados.has(g.nome)),
      sessoes: guardadas.map((a) => ({ id: a.id!, nome: a.titulo, grupo: a.grupo, comando: a.comandoAoAbrir })),
    };
  }

  private chaveDaAtiva(raiz: string): string {
    return `seedy.terminal.ativa.${raiz.replace(/\\/g, '/').toLowerCase()}`;
  }

  private lembradaGuardada(raiz: string | null): number | undefined {
    if (!raiz) return undefined;
    const id = localStorage.getItem(this.chaveDaAtiva(raiz));
    return this.abas().find((a) => a.raiz === raiz && a.id === id)?.chave;
  }

  private criarAba(raiz: string | null, dados: Partial<Aba> & { titulo: string }): Aba {
    const terminal = new Terminal({
      // Cursor fixo: piscando, a janela era redesenhada sem parar (13% de um núcleo parado).
      cursorBlink: false,
      allowProposedApi: false,
      scrollback: 5000,
      windowsPty: ptyDoWindows,
      ...this.opcoesDeFonte(this.tema.tema()),
    });
    const ajuste = new FitAddon();
    terminal.loadAddon(ajuste);
    this.aplicarTema(terminal, this.tema.tema());
    return {
      chave: proximaChave++,
      raiz,
      id: null,
      grupo: null,
      comandoAoAbrir: null,
      estado: 'viva',
      idPty: null,
      terminal,
      ajuste,
      montado: false,
      focar: true,
      mudou: false,
      ...dados,
    };
  }

  /** Nome livre para uma sessão nova: shell 1, shell 2... */
  private nomeLivre(): string {
    const usados = new Set(this.doProjeto().map((a) => a.titulo));
    let n = 1;
    while (usados.has(`shell ${n}`)) n++;
    return `shell ${n}`;
  }

  /** Sessão nova (guardada), no grupo dado ou no da sessão da frente. */
  protected async nova(grupo?: string | null, focar = true): Promise<void> {
    const raiz = this.projeto.raiz();
    const g = grupo === undefined ? (this.listaFocada() ? this.grupoDaSelecao() : null) : grupo;
    const aba = this.criarAba(raiz, { titulo: this.nomeLivre(), id: raiz ? novoId() : null, grupo: g, estado: 'parada', focar });
    this.abas.update((l) => [...l, aba]);
    this.ativa.set(aba.chave);
    if (!this.layout.disposicao().visiveis.terminal) this.layout.mostrar('terminal');
  }

  /** Aba temporária rodando um programa no lugar do shell (não vai para as sessões guardadas). */
  private async abrirPrograma(programa: string[], titulo: string): Promise<void> {
    const aba = this.criarAba(this.projeto.raiz(), { titulo, programa, estado: 'parada' });
    this.abas.update((l) => [...l, aba]);
    this.ativa.set(aba.chave);
  }

  protected ativar(chave: number, focar = true): void {
    this.ativa.set(chave);
    queueMicrotask(() => {
      this.ajustarAtiva();
      if (focar) this.focarAtiva();
    });
  }

  protected fechar(chave: number): void {
    const aba = this.abas().find((a) => a.chave === chave);
    if (!aba) return;
    this.descartar(aba, false);
    if (aba.raiz && aba.id) this.terminais.apagarTexto(aba.raiz, aba.id);
    const antes = this.doProjeto();
    const pos = antes.indexOf(aba);
    this.abas.update((l) => l.filter((a) => a !== aba));
    const resto = this.doProjeto();
    if (this.ativa() === chave) this.ativa.set((resto[Math.min(pos, resto.length - 1)] ?? null)?.chave ?? null);
    if (aba.raiz) this.limparGruposVazios(aba.raiz);
    if (resto.length === 0) this.layout.alternar('terminal');
  }

  protected async renomear(aba: Aba): Promise<void> {
    const nome = await this.escolha.perguntar('NOME DA SESSÃO', { valor: aba.titulo, dica: '⏎ renomeia · esc cancela' });
    if (!nome) return this.voltarParaLista();
    aba.titulo = nome;
    this.abas.update((l) => [...l]);
    this.voltarParaLista();
  }

  protected async definirComando(aba: Aba): Promise<void> {
    const digitado = await this.escolha.perguntar('COMANDO AO ABRIR', {
      valor: aba.comandoAoAbrir ?? '',
      placeholder: 'ex.: claude --continue',
      dica: 'roda no shell sempre que a sessão abre · vazio: nenhum · ⏎ salva · esc cancela',
    });
    if (digitado === null && aba.comandoAoAbrir === null) return this.voltarParaLista();
    // perguntar devolve null também quando o texto fica vazio: aí o comando sai.
    aba.comandoAoAbrir = digitado;
    this.abas.update((l) => [...l]);
    this.voltarParaLista();
  }

  protected async escolherGrupo(aba: Aba): Promise<void> {
    const NOVO = '\u0000novo';
    const SEM = '\u0000sem';
    const nomes = [...new Set([...this.grupos().map((g) => g.nome), ...this.doProjeto().map((a) => a.grupo).filter((g): g is string => !!g)])];
    const escolhido = await this.escolha.escolherUm(
      `GRUPO DE ${aba.titulo.toUpperCase()}`,
      [
        ...nomes.map((n) => ({ rotulo: n, detalhe: n === aba.grupo ? 'atual' : undefined, valor: n })),
        { rotulo: 'novo grupo…', valor: NOVO },
        ...(aba.grupo ? [{ rotulo: 'sem grupo', valor: SEM }] : []),
      ],
      '⏎ move a sessão · esc cancela',
    );
    if (escolhido === null) return this.voltarParaLista();
    let grupo: string | null = escolhido === SEM ? null : escolhido;
    if (escolhido === NOVO) {
      grupo = await this.escolha.perguntar('NOME DO GRUPO', { placeholder: 'ex.: Abas', dica: '⏎ cria e move a sessão · esc cancela' });
      if (!grupo) return this.voltarParaLista();
    }
    const raiz = aba.raiz ?? '';
    if (grupo && !this.grupos().some((g) => g.nome === grupo)) this.gruposPorRaiz.update((g) => ({ ...g, [raiz]: [...(g[raiz] ?? []), { nome: grupo!, aberto: true }] }));
    // Abre o grupo de destino para a sessão continuar à vista.
    if (grupo) this.gruposPorRaiz.update((g) => ({ ...g, [raiz]: (g[raiz] ?? []).map((x) => (x.nome === grupo ? { ...x, aberto: true } : x)) }));
    aba.grupo = grupo;
    this.abas.update((l) => [...l]);
    this.limparGruposVazios(raiz);
    this.voltarParaLista(aba);
  }

  protected async renomearGrupo(nome: string): Promise<void> {
    const novo = await this.escolha.perguntar('NOME DO GRUPO', { valor: nome, dica: '⏎ renomeia · esc cancela' });
    if (!novo || novo === nome) return this.voltarParaLista();
    const raiz = this.projeto.raiz() ?? '';
    this.gruposPorRaiz.update((g) => ({ ...g, [raiz]: (g[raiz] ?? []).map((x) => (x.nome === nome ? { ...x, nome: novo } : x)) }));
    for (const a of this.doProjeto()) if (a.grupo === nome) a.grupo = novo;
    this.abas.update((l) => [...l]);
    this.voltarParaLista();
  }

  protected alternarGrupo(nome: string): void {
    const raiz = this.projeto.raiz() ?? '';
    const atuais = this.grupos().some((g) => g.nome === nome) ? this.grupos() : [...this.grupos(), { nome, aberto: true }];
    this.gruposPorRaiz.update((g) => ({ ...g, [raiz]: atuais.map((x) => (x.nome === nome ? { ...x, aberto: !x.aberto } : x)) }));
  }

  /** Um grupo sem sessões some da lista. */
  private limparGruposVazios(raiz: string): void {
    const usados = new Set(this.abas().filter((a) => a.raiz === raiz).map((a) => a.grupo));
    this.gruposPorRaiz.update((g) => ({ ...g, [raiz]: (g[raiz] ?? []).filter((x) => usados.has(x.nome)) }));
  }

  private grupoDaSelecao(): string | null {
    const l = this.linhas()[this.sel()];
    return l?.tipo === 'grupo' ? l.nome : l?.tipo === 'sessao' ? l.aba.grupo : null;
  }

  protected resumo(comando: string): string {
    const c = comando.trim();
    return c.length > 22 ? c.slice(0, 21) + '…' : c;
  }

  // ---------- lista pelo teclado ----------

  protected ajustarSelecao(): void {
    this.listaFocada.set(true);
    const i = this.linhas().findIndex((l) => l.tipo === 'sessao' && l.aba.chave === this.ativa());
    if (i >= 0) this.sel.set(i);
    this.lista()?.nativeElement.addEventListener('blur', () => this.listaFocada.set(false), { once: true });
  }

  private voltarParaLista(aba?: Aba): void {
    setTimeout(() => {
      if (aba) {
        const i = this.linhas().findIndex((l) => l.tipo === 'sessao' && l.aba === aba);
        if (i >= 0) this.sel.set(i);
      }
      this.lista()?.nativeElement.focus();
    }, 20);
  }

  protected teclarNaLista(e: KeyboardEvent): void {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const linhas = this.linhas();
    const andaveis = linhas.map((l, i) => (l.tipo === 'solto' ? -1 : i)).filter((i) => i >= 0);
    const atual = linhas[this.sel()];
    const aba = atual?.tipo === 'sessao' ? atual.aba : null;
    const andar = (d: number) => {
      const pos = andaveis.indexOf(this.sel());
      this.sel.set(andaveis[Math.max(0, Math.min(andaveis.length - 1, (pos < 0 ? 0 : pos) + d))] ?? 0);
    };
    const k = e.key;
    if (k === 'j' || k === 'ArrowDown') andar(1);
    else if (k === 'k' || k === 'ArrowUp') andar(-1);
    else if (k === 'Enter' || k === 'l' || k === 'ArrowRight' || k === 'h' || k === 'ArrowLeft') {
      if (atual?.tipo === 'grupo') {
        const abrir = k === 'Enter' ? !atual.aberto : k === 'l' || k === 'ArrowRight';
        if (abrir !== atual.aberto) this.alternarGrupo(atual.nome);
      } else if (aba && k === 'Enter') this.ativar(aba.chave);
    } else if (k === 'n') void this.nova();
    else if (k === 'r') {
      if (aba) void this.renomear(aba);
      else if (atual?.tipo === 'grupo') void this.renomearGrupo(atual.nome);
    } else if (k === 'g' && aba) void this.escolherGrupo(aba);
    else if (k === 'c' && aba) void this.definirComando(aba);
    else if (k === 'x' && aba) {
      this.fechar(aba.chave);
      this.sel.set(Math.min(this.sel(), this.linhas().length - 1));
      if (this.lista()) this.lista()!.nativeElement.focus();
    } else if (k === 'Escape') {
      this.listaPedida.set(false);
      this.focarAtiva();
    }
    else return;
    e.preventDefault();
    e.stopPropagation();
    if (k === 'j' || k === 'k' || k === 'ArrowDown' || k === 'ArrowUp') {
      // A sessão marcada vem à frente (sem tirar o foco da lista).
      const l = this.linhas()[this.sel()];
      if (l?.tipo === 'sessao') this.ativar(l.aba.chave, false);
      queueMicrotask(() => this.lista()?.nativeElement.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }));
    }
  }

  // ---------- shell ----------

  private async montar(aba: Aba, el: HTMLDivElement): Promise<void> {
    aba.montado = true;
    aba.terminal.open(el);
    try {
      aba.ajuste.fit();
    } catch {
      // painel oculto: o tamanho vem quando a aba aparecer
    }
    aba.terminal.onData((dados) => {
      if (aba.idPty !== null) void ponte.terminal.escrever(aba.idPty, dados);
      else if (aba.estado === 'encerrada' && dados === '\r') this.iniciar(aba, true);
    });
    aba.terminal.onResize(({ cols, rows }) => {
      if (aba.idPty !== null) void ponte.terminal.redimensionar(aba.idPty, cols, rows);
    });
    // A sessão da frente abre o shell assim que monta (as outras esperam vir à frente).
    untracked(() => {
      if (aba.estado === 'viva' || (aba.chave === this.ativa() && this.layout.disposicao().visiveis.terminal)) this.iniciar(aba);
    });
  }

  /** Abre o shell da sessão (na primeira vez depois de voltar, mostra antes o texto anterior em cinza). */
  private iniciar(aba: Aba, deNovo = false): void {
    if (!aba.montado || (aba.aberto && !deNovo)) return;
    aba.aberto = true;
    if (aba.estado === 'parada' || deNovo) aba.estado = 'viva';
    untracked(() => this.abas.update((l) => [...l]));
    try {
      aba.ajuste.fit();
    } catch {
      /* sem tamanho ainda */
    }
    if (aba.anterior) {
      const quando = new Date(aba.anterior.em);
      const hora = `${String(quando.getHours()).padStart(2, '0')}:${String(quando.getMinutes()).padStart(2, '0')}`;
      const dia = quando.toDateString() === new Date().toDateString() ? 'hoje' : quando.toLocaleDateString('pt-BR');
      aba.terminal.write('\x1b[90m' + aba.anterior.texto.split('\n').join('\r\n') + '\x1b[0m\r\n');
      aba.terminal.write(`\x1b[90m──────── sessão restaurada · até ${dia} ${hora} ────────\x1b[0m\r\n`);
      aba.anterior = undefined;
    } else if (deNovo) {
      aba.terminal.write('\r\n\x1b[90m──────── sessão aberta de novo ────────\x1b[0m\r\n');
    }
    if (aba.focar) aba.terminal.focus();
    void this.abrirShell(aba);
  }

  private async abrirShell(aba: Aba): Promise<void> {
    if (!noApp()) {
      aba.terminal.writeln('O terminal funciona dentro do app (npm run tauri dev).');
      if (aba.comandoAoAbrir) aba.terminal.writeln(`\x1b[90m(no app, a sessão rodaria: ${aba.comandoAoAbrir})\x1b[0m`);
      return;
    }
    try {
      const shell = this.config.atual().terminal.shell ? [this.config.atual().terminal.shell!, ...this.config.atual().terminal.argumentos] : null;
      // O comando ao abrir só vai quando o shell já mostrou o prompt e ficou quieto: escrito logo que o PTY
      // abre, o PowerShell (e outros) ainda não lê a entrada e o comando se perdia.
      let pendente = aba.programa ? null : aba.comandoAoAbrir;
      let quieto: ReturnType<typeof setTimeout> | undefined;
      const mandarPendente = () => {
        if (pendente && aba.idPty !== null) void ponte.terminal.escrever(aba.idPty, pendente + '\r');
        pendente = null;
      };
      aba.idPty = await ponte.terminal.abrir(
        aba.raiz,
        aba.terminal.cols,
        aba.terminal.rows,
        (texto) => {
          aba.terminal.write(texto);
          aba.mudou = true;
          if (pendente) {
            clearTimeout(quieto);
            quieto = setTimeout(mandarPendente, 350);
          }
        },
        () => {
          aba.idPty = null;
          aba.aberto = false;
          aba.estado = 'encerrada';
          aba.terminal.writeln('\r\n\x1b[90m[processo encerrado · ⏎ abre de novo]\x1b[0m');
          this.abas.update((l) => [...l]);
        },
        aba.programa ?? null,
        shell,
      );
      // Shell que não escreve nada ao abrir: o comando vai mesmo assim depois de um tempo.
      if (pendente) setTimeout(() => quieto === undefined && mandarPendente(), 4000);
    } catch (e) {
      this.mensagens.falha('não consegui abrir o terminal', e);
      aba.terminal.writeln(`Erro ao abrir o shell: ${e}`);
      aba.aberto = false;
      aba.estado = 'encerrada';
      this.abas.update((l) => [...l]);
    }
  }

  private guardarTexto(aba: Aba): void {
    aba.mudou = false;
    if (!aba.raiz || !aba.id || !aba.montado) return;
    const b = aba.terminal.buffer.normal;
    const linhas: string[] = [];
    for (let i = 0; i < b.length; i++) linhas.push(b.getLine(i)?.translateToString(true) ?? '');
    this.terminais.guardarTexto(aba.raiz, aba.id, linhas);
  }

  private descartar(aba: Aba, guardar = true): void {
    if (guardar && aba.mudou) this.guardarTexto(aba);
    if (aba.idPty !== null) void ponte.terminal.fechar(aba.idPty);
    aba.terminal.dispose();
  }

  private ajustarAtiva(): void {
    const aba = this.ativaAba();
    if (!aba?.montado) return;
    try {
      aba.ajuste.fit();
    } catch {
      // painel oculto: sem tamanho para medir
      return;
    }
    // As sessões escondidas ocupam o mesmo espaço, mas não se medem (display: none). Ganham o tamanho
    // da sessão da frente já, para não voltarem à frente com a largura antiga (o texto se atropelava
    // quando a lista de sessões aparecia e estreitava o terminal).
    const { cols, rows } = aba.terminal;
    for (const outra of this.abas()) {
      if (outra === aba || !outra.montado || (outra.terminal.cols === cols && outra.terminal.rows === rows)) continue;
      outra.terminal.resize(cols, rows);
    }
  }

  private focarAtiva(): void {
    this.ativaAba()?.terminal.focus();
  }

  private opcoesDeFonte(t: Tema) {
    const f = t.fontes.codigo;
    return { fontFamily: `"${f.familia}", ${t.fontes.reserva}`, fontSize: f.tamanho, lineHeight: 1.2 };
  }

  private aplicarTema(terminal: Terminal, t: Tema): void {
    const c = t.cores;
    const [black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite] =
      t.terminal.ansi;
    terminal.options.theme = {
      background: c.painel,
      foreground: c.texto,
      cursor: c.destaque,
      cursorAccent: c.textoSobreDestaque,
      selectionBackground: c.destaque + '55',
      black, red, green, yellow, blue, magenta, cyan, white,
      brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite,
    };
    Object.assign(terminal.options, this.opcoesDeFonte(t));
  }

  // ---------- botão direito ----------
  protected menuDoTerminal(e: MouseEvent, aba: Aba): void {
    const t = aba.terminal;
    const selecao = t.getSelection();
    this.menus.abrir(e, {
      titulo: aba.titulo,
      itens: [
        { rotulo: 'Copiar', marca: '⧉', tecla: 'c', desligado: !selecao, fazer: () => (void this.menus.copiar(selecao), t.focus()) },
        { rotulo: 'Colar', marca: '▣', tecla: 'v', fazer: () => void navigator.clipboard.readText().then((x) => (t.paste(x), t.focus())).catch(() => this.mensagens.erro('não consegui ler a área de transferência')) },
        { rotulo: 'Selecionar tudo', marca: '▦', tecla: 's', fazer: () => t.selectAll() },
        { rotulo: 'Limpar', marca: '⌫', tecla: 'l', fazer: () => (t.clear(), t.focus()) },
        { rotulo: 'Nova sessão', marca: '＋', tecla: 'n', separar: true, fazer: () => void this.nova() },
        { rotulo: 'Fechar esta sessão', marca: '✕', tecla: 'f', perigo: true, fazer: () => this.fechar(aba.chave) },
      ],
      ia: () => anexoDeTexto(selecao ? `terminal: ${selecao.trim().split('\n')[0].slice(0, 40)}` : `terminal ${aba.titulo}`, selecao || this.ultimasLinhas(t), '>_'),
    });
  }

  protected menuDaAba(e: MouseEvent, aba: Aba): void {
    this.menus.abrir(e, {
      titulo: aba.titulo,
      itens: [
        { rotulo: 'Ir para esta sessão', marca: '>_', tecla: '⏎', fazer: () => this.ativar(aba.chave) },
        ...(aba.id
          ? [
              { rotulo: 'Renomear', marca: '✎', tecla: 'r', fazer: () => void this.renomear(aba) },
              { rotulo: 'Mudar de grupo', marca: '▤', tecla: 'g', fazer: () => void this.escolherGrupo(aba) },
              { rotulo: 'Comando ao abrir', marca: '▶', tecla: 'c', fazer: () => void this.definirComando(aba) },
            ]
          : []),
        { rotulo: 'Nova sessão', marca: '＋', tecla: 'n', separar: true, fazer: () => void this.nova(aba.grupo) },
        { rotulo: 'Fechar esta sessão', marca: '✕', tecla: 'f', perigo: true, fazer: () => this.fechar(aba.chave) },
      ],
      ia: () => anexoDeTexto(`terminal ${aba.titulo}`, this.ultimasLinhas(aba.terminal), '>_'),
    });
  }

  protected menuDoGrupo(e: MouseEvent, nome: string): void {
    this.menus.abrir(e, {
      titulo: nome,
      itens: [
        { rotulo: 'Nova sessão neste grupo', marca: '＋', tecla: 'n', fazer: () => void this.nova(nome) },
        { rotulo: 'Renomear o grupo', marca: '✎', tecla: 'r', fazer: () => void this.renomearGrupo(nome) },
      ],
    });
  }

  /** O fim do que está no terminal (o que a IA recebe sem seleção). */
  private ultimasLinhas(t: Terminal): string {
    const b = t.buffer.active;
    const linhas: string[] = [];
    for (let i = Math.max(0, b.length - 80); i < b.length; i++) linhas.push(b.getLine(i)?.translateToString(true) ?? '');
    return linhas.join('\n').trim();
  }
}
