import { Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { EditorService } from '../editor/editor.service';
import { lerDiffUnificado } from '../git/diff';
import { MarkdownComponent } from '../ia/markdown.component';
import { LayoutService } from '../layout/layout.service';
import { Agente, AgentesService, EstadoDoAgente } from './agentes.service';

const ROTULOS: Record<EstadoDoAgente, string> = {
  'na-fila': 'na fila',
  pensando: 'pensando…',
  esperando: 'esperando você',
  pronto: 'pronto para revisar',
  parado: 'parado',
  erro: 'deu erro',
  juntado: 'juntado',
};

function tempo(ms: number): string {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} h` : h < 48 ? 'ontem' : `${Math.round(h / 24)} dias`;
}

/** Tela dos agentes em paralelo (mockup 61), Alt+Shift+W: lista, conversa e as mudanças de cada agente. */
@Component({
  selector: 'sd-tela-agentes',
  imports: [MarkdownComponent],
  template: `
    <div class="agentes-tela" tabindex="0" #raiz (keydown)="teclar($event)">
      <div class="debug-faixa agentes-topo">
        <span class="rotulo">AGENTES</span>
        <span class="agentes-contagem">
          @if (s.contagem().pensando) { <span data-estado="pensando">● {{ s.contagem().pensando }} pensando</span> }
          @if (s.contagem().esperando) { <span data-estado="esperando">● {{ s.contagem().esperando }} esperando você</span> }
          @if (s.contagem().pronto) { <span data-estado="pronto">● {{ s.contagem().pronto }} {{ s.contagem().pronto === 1 ? 'pronto' : 'prontos' }}</span> }
          @if (s.contagem().fila) { <span data-estado="na-fila">● {{ s.contagem().fila }} na fila</span> }
          @if (!s.agentes().length) { <span class="suave">nenhum agente ainda</span> }
        </span>
        <span class="espaco"></span>
        <span class="suave agentes-limite">limite de {{ s.limite() }} ao mesmo tempo · seedy.json</span>
        <button class="botao destaque" (click)="s.novo()">+ novo agente <kbd>n</kbd></button>
        <button class="botao" [disabled]="!trabalhando()" (click)="pararAtual()">parar <kbd>s</kbd></button>
      </div>

      @if (s.pedindo(); as p) {
        <div class="agentes-pedido">
          <span class="aviso-texto">◆ agente-{{ p.id }} pede</span>
          <span class="agentes-corta">rodar <code>{{ p.pedido!.comando }}</code> <span class="suave">({{ p.pedido!.motivo }})</span></span>
          <span class="espaco"></span>
          <button class="botao" (click)="s.responder(p.id, true)">deixar <kbd>y</kbd></button>
          <button class="botao" (click)="s.responder(p.id, false)">negar <kbd>N</kbd></button>
          @if (p.id !== s.atual()?.id) { <button class="botao" (click)="s.selecionado.set(p.id)">ver o agente <kbd>{{ p.id }}</kbd></button> }
        </div>
      }

      <div class="agentes-grade">
        <section class="painel agentes-lista" aria-label="Agentes">
          <div class="painel-faixa"><span><span class="rotulo">AGENTES</span> {{ s.agentes().length }}</span><span class="suave">um worktree cada</span></div>
          <div class="agentes-cartoes" #lista>
            @for (a of s.agentes(); track a.id) {
              <div class="agente-cartao" [class.sel]="a.id === s.atual()?.id" (click)="s.selecionado.set(a.id)">
                <b class="agentes-corta">{{ a.titulo }}</b>
                <span class="agente-linha"><span [attr.data-estado]="a.estado">● {{ rotulo(a) }}</span><span class="espaco"></span><span>{{ quando(a) }}</span></span>
                <span class="agente-linha"><span>⎇ {{ a.branch }}</span><span class="espaco"></span>@if (soma(a); as m) {<span class="git-mais">+{{ m.mais }}</span><span class="git-menos">−{{ m.menos }}</span>}</span>
              </div>
            }
            @if (!s.agentes().length) {
              <div class="jvm-vazio suave">
                <p>Cada agente recebe um pedido e trabalha sozinho numa cópia do projeto (um <b>git worktree</b> numa branch própria), editando e rodando comandos sem mexer na sua pasta.</p>
                <p>Aperte <kbd>n</kbd> para criar o primeiro. Quando ele terminar, você vê o diff e junta (<kbd>m</kbd>) ou descarta (<kbd>x</kbd>).</p>
              </div>
            }
          </div>
          <div class="problemas-rodape suave"><span><span class="destaque-texto">j k</span> andar</span><span><span class="destaque-texto">n</span> novo</span><span><span class="destaque-texto">tab</span> conversa</span></div>
        </section>

        <section class="painel agentes-conversa" aria-label="Conversa">
          <div class="painel-faixa">
            <span class="jvm-titulo"><span class="rotulo">CONVERSA</span>@if (s.atual(); as a) {<span>agente-{{ a.id }}</span>}</span>
            <span class="suave agentes-corta">automático · pasta isolada</span>
          </div>
          <div class="agentes-mensagens" #mensagens>
            @if (s.atual(); as a) {
              @for (item of a.itens; track $index) {
                @switch (item.tipo) {
                  @case ('usuario') { <div class="agentes-eu">{{ item.texto }}</div> }
                  @case ('texto') { @if (item.texto) { <div class="agentes-texto"><sd-markdown [texto]="item.texto" /></div> } }
                  @case ('passo') {
                    <div class="agentes-passo"><span [class.sucesso-texto]="item.ok === true" [class.erro-texto]="item.ok === false" [class.aviso-texto]="item.ok === null">{{ item.ok === null ? '…' : item.ok ? '✓' : '✕' }}</span><span>{{ item.rotulo }}</span><span class="agentes-corta">{{ item.detalhe }}</span></div>
                  }
                  @case ('erro') { <div class="agentes-passo erro-texto">{{ item.texto }}</div> }
                }
              }
              @if (a.estado === 'pensando') { <div class="agentes-passo suave">pensando…</div> }
            }
          </div>
          <textarea #campo class="agentes-campo" rows="1" [disabled]="!s.atual() || s.atual()!.estado === 'juntado'" [placeholder]="s.atual() ? 'mandar mais um pedido para este agente…' : 'crie um agente com n'" (keydown)="teclarCampo($event)"></textarea>
        </section>

        <section class="painel agentes-mudancas" aria-label="Mudanças">
          <div class="painel-faixa">
            <span class="jvm-titulo"><span class="rotulo">MUDANÇAS</span>@if (s.atual(); as a) {<span class="suave">{{ a.mudancas.length }} {{ a.mudancas.length === 1 ? 'arquivo' : 'arquivos' }} · comparado a {{ a.base }}</span>}</span>
          </div>
          <div class="agentes-arquivos">
            @for (m of s.atual()?.mudancas ?? []; track m.caminho; let n = $index) {
              <div class="agentes-arquivo" [class.sel]="n === arquivoSel()" (click)="arquivoSel.set(n)" (dblclick)="abrirArquivo()">
                <span class="git-letra" [attr.data-letra]="m.estado">{{ m.estado }}</span><span class="agentes-corta" [title]="m.caminho">{{ m.caminho.slice(m.caminho.lastIndexOf('/') + 1) }}</span><span class="espaco"></span>
                @if (m.mais) { <span class="git-mais">+{{ m.mais }}</span> }
                @if (m.menos) { <span class="git-menos">−{{ m.menos }}</span> }
              </div>
            }
            @if (s.atual() && !s.atual()!.mudancas.length) { <div class="agentes-arquivo suave">@if (s.atual()!.estado === 'juntado') { já está na sua branch } @else { nenhum arquivo mudado ainda }</div> }
          </div>
          <div class="git-diff">
            @for (l of linhasDoDiff(); track $index) {
              <div class="git-diff-linha" [attr.data-tipo]="l.tipo"><span class="git-diff-sinal">{{ l.tipo === 'mais' ? '+' : l.tipo === 'menos' ? '−' : '' }}</span><span>{{ l.texto }}</span></div>
            }
          </div>
          <div class="git-detalhe-acoes">
            <button class="botao destaque" [disabled]="!podeJuntar()" (click)="juntar()">juntar em {{ s.atual()?.base ?? 'sua branch' }} <kbd>m</kbd></button>
            <button class="botao" [disabled]="!s.atual() || s.atual()!.estado === 'juntado'" (click)="abrirPasta()">abrir a pasta <kbd>o</kbd></button>
            <button class="botao" [disabled]="!s.atual()" (click)="descartar()">{{ s.atual()?.estado === 'juntado' ? 'tirar da lista' : 'descartar' }} <kbd>x</kbd></button>
          </div>
          <div class="problemas-rodape suave"><span><span class="destaque-texto">J K</span> arquivo</span><span><span class="destaque-texto">⏎</span> abrir o arquivo</span><span><span class="destaque-texto">a</span> pedir ajuste</span></div>
        </section>
      </div>
    </div>
  `,
})
export class TelaAgentesComponent {
  protected readonly s = inject(AgentesService);
  private readonly layout = inject(LayoutService);
  private readonly editor = inject(EditorService);
  private readonly raiz = viewChild.required<ElementRef<HTMLDivElement>>('raiz');
  private readonly campo = viewChild.required<ElementRef<HTMLTextAreaElement>>('campo');
  private readonly mensagensEl = viewChild.required<ElementRef<HTMLDivElement>>('mensagens');
  private readonly listaEl = viewChild.required<ElementRef<HTMLDivElement>>('lista');

  protected readonly arquivoSel = signal(0);
  private readonly diffTexto = signal('');

  protected readonly linhasDoDiff = computed(() => lerDiffUnificado(this.diffTexto()));
  protected readonly trabalhando = computed(() => this.s.agentes().some((a) => ['pensando', 'esperando', 'na-fila'].includes(a.estado)));
  protected readonly podeJuntar = computed(() => {
    const a = this.s.atual();
    return !!a && !!a.mudancas.length && (a.estado === 'pronto' || a.estado === 'parado' || a.estado === 'erro');
  });

  constructor() {
    effect(() => {
      if (this.layout.tela() === 'agentes') untracked(() => queueMicrotask(() => this.raiz().nativeElement.focus()));
    });
    effect(() => {
      this.s.atual()?.id;
      untracked(() => this.arquivoSel.set(0));
    });
    // O diff do arquivo escolhido (relido quando as mudanças do agente mudam).
    effect(() => {
      const a = this.s.atual();
      const m = a?.mudancas[this.arquivoSel()];
      if (!a || !m) return this.diffTexto.set('');
      const id = a.id;
      void this.s.diff(id, m.caminho).then((t) => this.s.atual()?.id === id && this.diffTexto.set(t));
    });
    // A conversa acompanha o fim.
    effect(() => {
      this.s.atual()?.itens.length;
      untracked(() => setTimeout(() => {
        const el = this.mensagensEl().nativeElement;
        el.scrollTop = el.scrollHeight;
      }));
    });
  }

  protected rotulo(a: Agente): string {
    return a.estado === 'juntado' ? `juntado em ${a.base}` : ROTULOS[a.estado];
  }

  protected quando(a: Agente): string {
    return tempo(a.estado === 'pensando' ? a.criadoEm : a.atualizadoEm);
  }

  protected soma(a: Agente): { mais: number; menos: number } | null {
    if (!a.mudancas.length) return null;
    return a.mudancas.reduce((s, m) => ({ mais: s.mais + m.mais, menos: s.menos + m.menos }), { mais: 0, menos: 0 });
  }

  protected pararAtual(): void {
    const a = this.s.atual();
    if (a && ['pensando', 'esperando', 'na-fila'].includes(a.estado)) this.s.parar(a.id);
    else this.s.pararTodos();
  }

  protected juntar(): void {
    const a = this.s.atual();
    if (a) void this.s.juntar(a.id);
  }

  protected descartar(): void {
    const a = this.s.atual();
    if (a) void this.s.descartar(a.id).then(() => this.raiz().nativeElement.focus());
  }

  protected abrirPasta(): void {
    const a = this.s.atual();
    if (a) void this.s.abrirPasta(a.id);
  }

  protected abrirArquivo(): void {
    const a = this.s.atual();
    const m = a?.mudancas[this.arquivoSel()];
    if (!a || !m || m.estado === 'D' || a.estado === 'juntado') return;
    const sep = a.pasta.includes('\\') ? '\\' : '/';
    this.layout.tela.set('editor');
    void this.editor.abrir(`${a.pasta}${sep}${m.caminho.split('/').join(sep)}`);
  }

  private focarCampo(texto = ''): void {
    const el = this.campo().nativeElement;
    if (el.disabled) return;
    if (texto && !el.value) el.value = texto;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }

  protected teclarCampo(e: KeyboardEvent): void {
    e.stopPropagation();
    const el = e.target as HTMLTextAreaElement;
    if (e.key === 'Escape' || (e.key === 'Tab' && !e.shiftKey)) {
      e.preventDefault();
      this.raiz().nativeElement.focus();
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const a = this.s.atual();
      if (a && el.value.trim()) {
        this.s.mandar(a.id, el.value.trim());
        el.value = '';
      }
    }
  }

  private mover(d: number): void {
    const l = this.s.agentes();
    if (!l.length) return;
    const i = Math.max(0, l.findIndex((a) => a.id === this.s.atual()?.id));
    this.s.selecionado.set(l[Math.max(0, Math.min(l.length - 1, i + d))].id);
    setTimeout(() => this.listaEl().nativeElement.querySelector('.agente-cartao.sel')?.scrollIntoView({ block: 'nearest' }));
  }

  protected teclar(e: KeyboardEvent): void {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const a = this.s.atual();
    const p = this.s.pedindo();
    const k = e.key;
    const arquivos = a?.mudancas.length ?? 0;
    if (k === 'Escape') this.s.fechar();
    else if (k === 'j' || k === 'ArrowDown') this.mover(1);
    else if (k === 'k' || k === 'ArrowUp') this.mover(-1);
    else if (k === 'J') this.arquivoSel.set(Math.min(Math.max(0, arquivos - 1), this.arquivoSel() + 1));
    else if (k === 'K') this.arquivoSel.set(Math.max(0, this.arquivoSel() - 1));
    else if (k === 'n') void this.s.novo();
    else if (k === 'Tab') this.focarCampo();
    else if (k === 'a') {
      const m = a?.mudancas[this.arquivoSel()];
      this.focarCampo(m ? `Em ${m.caminho}: ` : '');
    } else if (k === 'm') this.juntar();
    else if (k === 'x') this.descartar();
    else if (k === 'o') this.abrirPasta();
    else if (k === 's') this.pararAtual();
    else if (k === 'Enter') this.abrirArquivo();
    else if (k === 'y' && p) this.s.responder(p.id, true);
    else if (k === 'N' && p) this.s.responder(p.id, false);
    else if (/^[1-9]$/.test(k) && this.s.doId(Number(k))) this.s.selecionado.set(Number(k));
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
