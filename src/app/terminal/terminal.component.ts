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
import { TerminalService } from './terminal.service';

interface Aba {
  chave: number;
  /** O projeto em que a aba nasceu: ela só aparece nele. */
  raiz: string | null;
  titulo: string;
  idPty: number | null;
  terminal: Terminal;
  ajuste: FitAddon;
  montado: boolean;
  /** Toma o foco ao aparecer. */
  focar: boolean;
  /** Programa da aba no lugar do shell (ex.: docker exec num container). */
  comando?: string[];
}

let proximaChave = 1;

/** Painel de terminal com abas. Cada aba é um shell de verdade (PTY no núcleo). */
@Component({
  selector: 'sd-terminal',
  template: `
    <section class="painel terminal" aria-label="Terminal">
      <div class="painel-faixa">
        <span class="rotulo">TERMINAL</span>
        <div class="abas" role="tablist">
          @for (aba of doProjeto(); track aba.chave) {
            <div class="aba" role="tab" [attr.aria-selected]="aba.chave === ativa()" [class.ativa]="aba.chave === ativa()" (contextmenu)="menuDaAba($event, aba)">
              <button class="aba-nome" (click)="ativar(aba.chave)">{{ aba.titulo }}</button>
              <button class="aba-fechar" [attr.aria-label]="'Fechar ' + aba.titulo" (click)="fechar(aba.chave)">×</button>
            </div>
          }
          <button class="botao-icone" aria-label="Novo terminal" title="Novo terminal" (click)="novo()">+</button>
        </div>
        <span class="faixa-acoes">
          <kbd>alt f12</kbd>
          <button class="botao-icone" aria-label="Fechar painel" title="Fechar painel" (click)="layout.alternar('terminal')">–</button>
        </span>
      </div>
      <div class="terminal-corpo">
        @for (aba of abas(); track aba.chave) {
          <div #hospedeiro class="terminal-hospedeiro" [attr.data-chave]="aba.chave" [class.oculto]="aba.chave !== ativa()" (contextmenu)="menuDoTerminal($event, aba)"></div>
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
  private readonly terminais = inject(TerminalService);
  private readonly hospedeiros = viewChildren<ElementRef<HTMLDivElement>>('hospedeiro');

  protected readonly abas = signal<Aba[]>([]);
  protected readonly ativa = signal<number | null>(null);
  protected readonly doProjeto = computed(() => this.abas().filter((a) => a.raiz === this.projeto.raiz()));
  /** A aba que estava na frente em cada projeto. */
  private readonly ultimaAtiva = new Map<string | null, number>();
  /** O último projeto visto, para saber quando o shell novo veio de uma troca. */
  private raizVista: string | null = null;
  private observador: ResizeObserver | null = null;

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

    // Trocou de projeto: vêm à frente os terminais dele (os outros continuam rodando, escondidos).
    effect(() => {
      const raiz = this.projeto.raiz();
      untracked(() => {
        const dele = this.abas().filter((a) => a.raiz === raiz);
        const lembrada = this.ultimaAtiva.get(raiz);
        this.ativa.set((dele.find((a) => a.chave === lembrada) ?? dele.at(-1))?.chave ?? null);
      });
    });
    effect(() => {
      const aba = this.abas().find((a) => a.chave === this.ativa());
      if (aba) this.ultimaAtiva.set(aba.raiz, aba.chave);
    });

    // O painel só é escondido (não destruído), para os shells continuarem vivos.
    effect(() => {
      // Sem projeto (tela de início) não abre shell: ele nasceria na pasta errada.
      const raiz = this.projeto.raiz();
      // Trocando de projeto, o foco fica no editor: o shell novo não o toma.
      const trocou = !!this.raizVista && !!raiz && this.raizVista !== raiz;
      if (raiz) this.raizVista = raiz;
      if (!this.layout.disposicao().visiveis.terminal || !this.projeto.pronto() || !raiz) return;
      if (!untracked(this.abas).some((a) => a.raiz === raiz)) void this.novo(undefined, undefined, !trocou);
      queueMicrotask(() => this.ajustarAtiva());
    });

    // Fechou um projeto: os shells dele fecham junto.
    effect(() => {
      const fechado = this.terminais.fechado();
      if (!fechado) return;
      untracked(() => {
        const dele = this.abas().filter((a) => a.raiz === fechado.raiz);
        for (const aba of dele) this.descartar(aba);
        this.abas.update((l) => l.filter((a) => !dele.includes(a)));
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

    // Outros módulos pedem uma aba rodando um comando (ex.: shell num container).
    effect(() => {
      const pedido = this.terminais.pedido();
      if (!pedido) return;
      untracked(() => {
        void this.novo(pedido.comando, pedido.titulo);
        this.layout.mostrar('terminal');
      });
    });

    inject(DestroyRef).onDestroy(() => {
      this.observador?.disconnect();
      for (const aba of this.abas()) this.descartar(aba);
    });
  }

  protected async novo(comando?: string[], titulo?: string, focar = true): Promise<void> {
    const terminal = new Terminal({
      // Cursor fixo: piscando, a janela era redesenhada sem parar (13% de um núcleo parado).
      cursorBlink: false,
      allowProposedApi: false,
      scrollback: 5000,
      ...this.opcoesDeFonte(this.tema.tema()),
    });
    const ajuste = new FitAddon();
    terminal.loadAddon(ajuste);
    this.aplicarTema(terminal, this.tema.tema());
    const chave = proximaChave++;
    const aba: Aba = { chave, raiz: this.projeto.raiz(), titulo: titulo ?? `shell ${chave}`, idPty: null, terminal, ajuste, montado: false, comando, focar };
    this.abas.update((l) => [...l, aba]);
    this.ativa.set(chave);
  }

  protected ativar(chave: number): void {
    this.ativa.set(chave);
    queueMicrotask(() => {
      this.ajustarAtiva();
      this.focarAtiva();
    });
  }

  protected fechar(chave: number): void {
    const aba = this.abas().find((a) => a.chave === chave);
    if (!aba) return;
    this.descartar(aba);
    this.abas.update((l) => l.filter((a) => a !== aba));
    const resto = this.doProjeto();
    if (this.ativa() === chave) this.ativa.set(resto.at(-1)?.chave ?? null);
    if (resto.length === 0) this.layout.alternar('terminal');
  }

  private async montar(aba: Aba, el: HTMLDivElement): Promise<void> {
    aba.montado = true;
    aba.terminal.open(el);
    aba.ajuste.fit();
    if (aba.focar) aba.terminal.focus();

    if (!noApp()) {
      aba.terminal.writeln('O terminal funciona dentro do app (npm run tauri dev).');
      return;
    }
    try {
      aba.idPty = await ponte.terminal.abrir(
        aba.raiz,
        aba.terminal.cols,
        aba.terminal.rows,
        (texto) => aba.terminal.write(texto),
        () => aba.terminal.writeln('\r\n[processo encerrado]'),
        aba.comando ?? null,
        this.config.atual().terminal.shell ? [this.config.atual().terminal.shell!, ...this.config.atual().terminal.argumentos] : null,
      );
      aba.terminal.onData((dados) => {
        if (aba.idPty !== null) void ponte.terminal.escrever(aba.idPty, dados);
      });
      aba.terminal.onResize(({ cols, rows }) => {
        if (aba.idPty !== null) void ponte.terminal.redimensionar(aba.idPty, cols, rows);
      });
      aba.terminal.onTitleChange((titulo) => {
        if (aba.comando) return; // aba de comando (ex.: container) mantém o nome dado
        aba.titulo = titulo.length > 24 ? '…' + titulo.slice(-23) : titulo || aba.titulo;
        this.abas.update((l) => [...l]);
      });
    } catch (e) {
      this.mensagens.falha('não consegui abrir o terminal', e);
      aba.terminal.writeln(`Erro ao abrir o shell: ${e}`);
    }
  }

  private descartar(aba: Aba): void {
    if (aba.idPty !== null) void ponte.terminal.fechar(aba.idPty);
    aba.terminal.dispose();
  }

  private ajustarAtiva(): void {
    const aba = this.abas().find((a) => a.chave === this.ativa());
    if (aba?.montado) {
      try {
        aba.ajuste.fit();
      } catch {
        // painel oculto: sem tamanho para medir
      }
    }
  }

  private focarAtiva(): void {
    this.abas().find((a) => a.chave === this.ativa())?.terminal.focus();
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
        { rotulo: 'Novo terminal', marca: '＋', tecla: 'n', separar: true, fazer: () => void this.novo() },
        { rotulo: 'Fechar este terminal', marca: '✕', tecla: 'f', perigo: true, fazer: () => this.fechar(aba.chave) },
      ],
      ia: () => anexoDeTexto(selecao ? `terminal: ${selecao.trim().split('\n')[0].slice(0, 40)}` : `terminal ${aba.titulo}`, selecao || this.ultimasLinhas(t), '>_'),
    });
  }

  protected menuDaAba(e: MouseEvent, aba: Aba): void {
    this.menus.abrir(e, {
      titulo: aba.titulo,
      itens: [
        { rotulo: 'Ir para este terminal', marca: '>_', tecla: '⏎', fazer: () => this.ativar(aba.chave) },
        { rotulo: 'Novo terminal', marca: '＋', tecla: 'n', fazer: () => void this.novo() },
        { rotulo: 'Fechar este terminal', marca: '✕', tecla: 'f', perigo: true, fazer: () => this.fechar(aba.chave) },
      ],
      ia: () => anexoDeTexto(`terminal ${aba.titulo}`, this.ultimasLinhas(aba.terminal), '>_'),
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
