import { Component, computed, effect, ElementRef, inject, OnDestroy, signal, untracked, viewChild } from '@angular/core';
import { EscolhaService } from '../escolha/escolha.service';
import { AnexosService } from '../ia/anexos.service';
import { IaService } from '../ia/ia.service';
import { LayoutService } from '../layout/layout.service';
import { primeiraLinha, separarTitulo } from './arquivo-http';
import { EndpointsService } from './endpoints.service';
import { LinhaDeRequisicao, RequisicoesService } from './requisicoes.service';
import { ModosDeRequisicaoComponent } from './modos.component';

interface ItemDoMenu {
  rotulo: string;
  tecla: string;
  fazer: () => void;
  perigo?: boolean;
}

const FRASE_PARA_A_IA = 'crie uma requisição para cada endpoint do sistema';

/**
 * As requisições salvas (mockups 49 e 50): pastas à esquerda, o pedido e a resposta à direita.
 * Teclado: j/k anda, h/l fecha e abre, n nova, e edita, F2 renomeia, d duplica, del apaga,
 * ctrl+⏎ envia, y curl, o abre o arquivo. O botão direito tem as mesmas ações.
 */
@Component({
  selector: 'sd-requisicoes-salvas',
  imports: [ModosDeRequisicaoComponent],
  template: `
    <div class="testes-tela" tabindex="0" #raiz (keydown)="teclar($event)">
      <div class="debug-faixa testes-topo">
        <span class="aba-titulo">🌐 Requisições</span>
        <sd-modos-requisicao />
        <button class="botao destaque" (click)="nova()">+ nova <kbd>n</kbd></button>
        <button class="botao" [disabled]="!r.atual() || !!r.chamando()" (click)="enviar()">▶ enviar <kbd>⌃⏎</kbd></button>
        <button class="botao" [disabled]="!r.atual()" (click)="curl()">⧉ copiar curl <kbd>y</kbd></button>
        <button class="botao" [disabled]="!s.endpointDeLogin()" (click)="s.alternarLogin()">
          @if (s.sessao(); as ss) { <span class="sucesso-texto">🔑 {{ ss.usuario }}</span> · sair } @else { 🔑 entrar }<kbd>L</kbd>
        </button>
        <span class="espaco"></span>
        <span class="testes-totais">
          @if (!s.ehSpring()) { <span class="suave">projeto sem endpoints lidos do código</span> }
          @else if (s.noAr()) { <span class="sucesso-texto">● :{{ s.porta() }} no ar</span> }
          @else { <span class="suave">○ :{{ s.porta() }} parado</span> }
        </span>
      </div>

      <div class="requisicoes-grade">
        <section class="painel endpoints-lista requisicoes-lista" aria-label="Requisições salvas">
          <div class="painel-faixa"><span class="rotulo">SALVAS</span>
            @if (r.itens().length) { <span class="suave requisicoes-arquivo">.seedy/requisicoes.http</span> }
            <span class="espaco"></span>
            <input #campoBusca class="endpoints-busca" type="text" spellcheck="false" placeholder="/ buscar…" aria-label="Buscar" [value]="r.busca()" (input)="r.busca.set(valor($event)); sel.set(0)" (keydown)="aoDigitarBusca($event)" />
          </div>
          <div class="testes-lista" role="tree" (contextmenu)="abrirMenu($event, null)">
            @for (l of r.linhas(); track l.chave; let i = $index) {
              @if (l.tipo === 'pasta') {
                <div class="endpoint-grupo" role="treeitem" [attr.aria-expanded]="l.aberta" [class.sel]="i === sel()" [id]="'rq-' + i"
                     (click)="sel.set(i); r.alternarPasta(l.pasta)" (contextmenu)="abrirMenu($event, i)">
                  <span class="suave">{{ l.aberta ? '▾' : '▸' }}</span><b>{{ l.pasta }}</b><span class="testes-direita">{{ l.total }}</span>
                </div>
              } @else {
                <div class="endpoint-linha" role="treeitem" [class.sel]="i === sel()" [class.solta]="!l.r.pasta" [id]="'rq-' + i"
                     (click)="escolher(i)" (dblclick)="editar()" (contextmenu)="abrirMenu($event, i)">
                  <span class="verbo" [attr.data-verbo]="r.verboDe(l.r)">{{ r.verboDe(l.r) }}</span><span class="requisicoes-nome" [class.negrito]="i === sel()">{{ l.r.nome }}</span>
                  <span class="testes-direita">
                    @if (r.chamando() === l.r.id) { <span class="aviso-texto">…</span> }
                    @else if (r.resultados().get(l.r.id); as res) {
                      @if (res.resposta; as ok) { <span [class.sucesso-texto]="ok.status < 400" [class.erro-texto]="ok.status >= 400">{{ ok.status }}</span> }
                      @else { <span class="erro-texto">✗</span> }
                    }
                  </span>
                </div>
              }
            } @empty {
              <div class="testes-vazio suave">{{ r.itens().length ? 'nada com essa busca' : 'nenhuma requisição salva ainda' }}</div>
            }
          </div>
          <div class="testes-rodape-lista suave"><span class="destaque-texto">F2</span> renomear · <span class="destaque-texto">d</span> duplicar · <span class="destaque-texto">del</span> apagar · <span class="destaque-texto">o</span> abrir o arquivo</div>
        </section>

        @if (r.atual(); as q) {
          <div class="requisicoes-direita">
            <section class="painel requisicoes-pedido" aria-label="Pedido">
              <div class="painel-faixa"><span class="verbo" [attr.data-verbo]="r.verboDe(q)">{{ r.verboDe(q) }}</span><b>{{ q.nome }}</b><span class="suave">{{ q.pasta }}</span><span class="espaco"></span><span class="suave">editar <kbd>e</kbd></span></div>
              <textarea #campoPedido class="endpoints-pedido requisicoes-texto" spellcheck="false" aria-label="Pedido" [value]="q.texto"
                        (input)="digitar(q.id, valor($event))" (blur)="guardar()" (keydown)="aoDigitarPedido($event)"></textarea>
              <div class="testes-acoes">
                <button class="botao destaque" [disabled]="!!r.chamando()" (click)="enviar()">▶ enviar <kbd>⌃⏎</kbd></button>
                <button class="botao" (click)="guardar()">✓ salvar <kbd>⌃S</kbd></button>
                @if (endpoint(); as ep) { <button class="botao" (click)="s.abrirNoCodigo(ep)">⇢ abrir no código <kbd>⏎</kbd></button> }
                <button class="botao" (click)="mandarParaIa()"><span class="destaque-texto">✦</span> mandar para a IA <kbd>i</kbd></button>
              </div>
            </section>
            <section class="painel requisicoes-resposta" aria-label="Resposta">
              <div class="painel-faixa"><span class="rotulo">RESPOSTA · {{ destino() }}</span><span class="espaco"></span>
                @if (r.chamando() === q.id) { <span class="aviso-texto">chamando…</span> }
                @else if (resultado()?.resposta; as ok) { <span class="endpoint-tag" [class.sucesso-texto]="ok.status < 400" [class.erro-texto]="ok.status >= 400">{{ ok.status }} · {{ ok.ms }} ms</span> }
              </div>
              <div class="endpoints-resposta">
                @if (resultado()?.erro; as erro) { <span class="erro-texto">{{ erro }}</span> }
                @else if (resultado()?.resposta; as ok) { <pre class="testes-pilha">{{ s.corpoDaResposta(ok) || '(sem corpo)' }}</pre> }
                @else { <span class="suave">a resposta aparece aqui. Tokens vêm do .env: use {{ '{{NOME}}' }} no pedido.</span> }
              </div>
            </section>
          </div>
        } @else {
          <section class="painel requisicoes-vazio" aria-label="Requisição">
            <div class="painel-faixa"><span class="rotulo">REQUISIÇÃO</span></div>
            <div class="requisicoes-vazio-corpo">
              <b>Nenhuma requisição ainda</b>
              <p class="suave">Elas ficam em <span class="destaque-texto">.seedy/requisicoes.http</span>, junto do projeto,<br />no mesmo formato .http do IntelliJ.</p>
              <button class="botao destaque" (click)="nova()">+ nova requisição <kbd>n</kbd></button>
              <p class="suave">ou peça à IA <kbd>Alt+A</kbd></p>
              <button class="botao" (click)="pedirParaIa()"><span class="destaque-texto">✦</span> {{ frase }}</button>
            </div>
          </section>
        }
      </div>

      @if (menu(); as m) {
        <div #caixaMenu class="menu-gutter" role="menu" tabindex="-1" [style.left.px]="m.x" [style.top.px]="m.y"
             (keydown)="teclarNoMenu($event)" (focusout)="aoSairDoMenu($event)" (contextmenu)="$event.preventDefault()">
          <div class="menu-gutter-titulo suave">{{ m.titulo }}</div>
          @for (item of m.itens; track item.rotulo; let i = $index) {
            <button class="menu-gutter-item" role="menuitem" [class.sel]="i === selMenu()" [class.erro-texto]="item.perigo" (mouseenter)="selMenu.set(i)" (click)="escolherNoMenu(item)">
              <span>{{ item.rotulo }}</span><span class="espaco"></span><kbd>{{ item.tecla }}</kbd>
            </button>
          }
        </div>
      }
    </div>
  `,
})
export class RequisicoesSalvasComponent implements OnDestroy {
  protected readonly r = inject(RequisicoesService);
  protected readonly s = inject(EndpointsService);
  private readonly anexos = inject(AnexosService);
  private readonly escolha = inject(EscolhaService);
  private readonly ia = inject(IaService);
  private readonly layout = inject(LayoutService);
  protected readonly frase = FRASE_PARA_A_IA;
  protected readonly sel = signal(0);
  protected readonly menu = signal<{ x: number; y: number; titulo: string; itens: ItemDoMenu[] } | null>(null);
  protected readonly selMenu = signal(0);
  private readonly raiz = viewChild.required<ElementRef<HTMLElement>>('raiz');
  private readonly campoBusca = viewChild<ElementRef<HTMLInputElement>>('campoBusca');
  private readonly campoPedido = viewChild<ElementRef<HTMLTextAreaElement>>('campoPedido');
  private readonly caixaMenu = viewChild<ElementRef<HTMLElement>>('caixaMenu');
  /** O que foi digitado e ainda não foi gravado. */
  private rascunho: { id: string; texto: string } | null = null;

  protected readonly resultado = computed(() => this.r.resultados().get(this.r.atual()?.id ?? '') ?? null);
  /** Para onde o pedido escolhido vai (o {{BASE}} e o caminho solto são a aplicação local). */
  protected readonly destino = computed(() => {
    const url = primeiraLinha(this.r.atual()?.texto ?? '')?.url ?? '';
    return /^https?:\/\/[^/?]+/.exec(url)?.[0] ?? this.s.base();
  });
  protected readonly endpoint = computed(() => {
    const q = this.r.atual();
    return q ? this.r.endpointDe(q.texto) : null;
  });

  constructor() {
    queueMicrotask(() => this.focar());
    void this.r.carregar();
    // O cursor da lista acompanha a requisição escolhida (criada, renomeada, filtrada).
    effect(() => {
      const linhas = this.r.linhas();
      const escolhida = this.r.selecionada();
      untracked(() => {
        const i = linhas.findIndex((l) => l.chave === escolhida);
        const naPasta = linhas[this.sel()]?.tipo === 'pasta';
        if (i >= 0 && !naPasta) this.sel.set(i);
        else if (this.sel() >= linhas.length) this.sel.set(Math.max(0, linhas.length - 1));
      });
    });
    // Escolheu outra por fora da lista (a IA, uma criação): o cursor vai para ela.
    effect(() => {
      const escolhida = this.r.selecionada();
      untracked(() => {
        const i = this.r.linhas().findIndex((l) => l.chave === escolhida);
        if (i >= 0) this.sel.set(i);
      });
    });
  }

  ngOnDestroy(): void {
    void this.guardar();
  }

  private focar(): void {
    this.raiz().nativeElement.focus();
  }

  protected valor(e: Event): string {
    return (e.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  private linha(): LinhaDeRequisicao | undefined {
    return this.r.linhas()[this.sel()];
  }

  protected escolher(i: number): void {
    this.sel.set(i);
    const l = this.linha();
    if (l?.tipo === 'requisicao') this.r.selecionada.set(l.r.id);
  }

  // ---------- o texto ----------

  protected digitar(id: string, texto: string): void {
    this.rascunho = { id, texto };
  }

  protected async guardar(): Promise<void> {
    const d = this.rascunho;
    this.rascunho = null;
    if (d && !(await this.r.alterarTexto(d.id, d.texto))) this.rascunho = d;
  }

  protected editar(): void {
    this.campoPedido()?.nativeElement.focus();
  }

  protected async enviar(): Promise<void> {
    const id = this.r.atual()?.id;
    if (!id) return;
    await this.guardar();
    await this.r.enviar(id);
  }

  protected async curl(): Promise<void> {
    const id = this.r.atual()?.id;
    if (!id) return;
    await this.guardar();
    await this.r.copiarCurl(id);
  }

  // ---------- ações ----------

  protected async nova(pasta?: string): Promise<void> {
    await this.guardar();
    const l = this.linha();
    const aqui = pasta ?? (l?.tipo === 'pasta' ? l.pasta : (this.r.atual()?.pasta ?? ''));
    const titulo = await this.escolha.perguntar('NOVA REQUISIÇÃO', { valor: aqui ? `${aqui} / ` : '', placeholder: 'listar reservas', dica: 'use "Pasta / nome" para guardar numa pasta' });
    if (!titulo?.trim()) return void this.focarDepois();
    const [p, nome] = separarTitulo(titulo);
    if (!nome) return void this.focarDepois();
    if (await this.r.criar(p, nome)) setTimeout(() => this.editar(), 50);
  }

  private async renomear(): Promise<void> {
    await this.guardar();
    const l = this.linha();
    if (l?.tipo === 'pasta') {
      const nova = await this.escolha.perguntar('RENOMEAR A PASTA', { valor: l.pasta });
      if (nova?.trim()) await this.r.renomearPasta(l.pasta, nova.trim().replace(/ \/ /g, ' - '));
    } else if (l) {
      const titulo = await this.escolha.perguntar('RENOMEAR', { valor: l.r.pasta ? `${l.r.pasta} / ${l.r.nome}` : l.r.nome, dica: 'use "Pasta / nome" para mudar de pasta' });
      const [p, nome] = separarTitulo(titulo ?? '');
      if (nome) await this.r.renomear(l.r.id, p, nome);
    }
    this.focarDepois();
  }

  private async apagar(): Promise<void> {
    const l = this.linha();
    if (!l) return;
    this.rascunho = null;
    const ids = l.tipo === 'pasta' ? this.r.itens().filter((x) => x.pasta === l.pasta).map((x) => x.id) : [l.r.id];
    const ok = await this.escolha.escolherUm(l.tipo === 'pasta' ? `APAGAR A PASTA ${l.pasta.toUpperCase()}?` : `APAGAR ${l.r.nome.toUpperCase()}?`, [
      { rotulo: 'Apagar', detalhe: l.tipo === 'pasta' ? `${ids.length} ${ids.length === 1 ? 'requisição' : 'requisições'}` : `${this.r.verboDe(l.r)} · sai do requisicoes.http`, valor: true },
      { rotulo: 'Cancelar', valor: false },
    ]);
    if (ok) await this.r.apagar(ids);
    this.focarDepois();
  }

  private async duplicar(): Promise<void> {
    await this.guardar();
    const l = this.linha();
    if (l?.tipo === 'requisicao') await this.r.duplicar(l.r.id);
  }

  protected mandarParaIa(): void {
    const q = this.r.atual();
    if (!q) return;
    const res = this.resultado()?.resposta;
    this.anexos.adicionar({
      id: `requisicao:${q.id}`,
      rotulo: q.nome,
      icone: '🌐',
      texto: `requisição salva "${q.pasta ? `${q.pasta} / ` : ''}${q.nome}" (.seedy/requisicoes.http)\n${q.texto}${res ? `\n\núltima resposta: ${res.status} (${res.ms} ms)\n${res.corpo.slice(0, 4000)}` : ''}`,
    });
  }

  protected pedirParaIa(): void {
    this.ia.rascunho.set(FRASE_PARA_A_IA);
    this.layout.mostrar('ia');
  }

  /** Depois que a janelinha fecha, o teclado volta para a lista. */
  private focarDepois(): void {
    setTimeout(() => this.focar(), 30);
  }

  // ---------- botão direito ----------

  protected abrirMenu(e: MouseEvent, i: number | null): void {
    e.preventDefault();
    e.stopPropagation();
    if (i !== null) this.escolher(i);
    const l = i === null ? null : this.linha();
    const itens: ItemDoMenu[] = !l
      ? [
          { rotulo: 'nova requisição', tecla: 'n', fazer: () => void this.nova('') },
          { rotulo: 'abrir o arquivo', tecla: 'o', fazer: () => void this.r.abrirArquivo() },
        ]
      : l.tipo === 'pasta'
        ? [
            { rotulo: 'nova requisição aqui', tecla: 'n', fazer: () => void this.nova(l.pasta) },
            { rotulo: 'renomear a pasta', tecla: 'F2', fazer: () => void this.renomear() },
            { rotulo: 'apagar a pasta', tecla: 'del', fazer: () => void this.apagar(), perigo: true },
          ]
        : [
            { rotulo: 'editar', tecla: 'e', fazer: () => this.editar() },
            { rotulo: 'renomear', tecla: 'F2', fazer: () => void this.renomear() },
            { rotulo: 'duplicar', tecla: 'd', fazer: () => void this.duplicar() },
            { rotulo: 'enviar', tecla: 'ctrl ⏎', fazer: () => void this.enviar() },
            { rotulo: 'copiar curl', tecla: 'y', fazer: () => void this.curl() },
            { rotulo: 'apagar', tecla: 'del', fazer: () => void this.apagar(), perigo: true },
          ];
    this.selMenu.set(0);
    this.menu.set({ x: e.clientX, y: e.clientY, titulo: !l ? 'REQUISIÇÕES' : l.tipo === 'pasta' ? l.pasta.toUpperCase() : l.r.nome.toUpperCase(), itens });
    setTimeout(() => {
      const el = this.caixaMenu()?.nativeElement;
      if (!el) return;
      // Não sai da janela.
      const r = el.getBoundingClientRect();
      if (r.right > window.innerWidth - 8) el.style.left = `${window.innerWidth - r.width - 8}px`;
      if (r.bottom > window.innerHeight - 8) el.style.top = `${window.innerHeight - r.height - 8}px`;
      el.focus();
    });
  }

  protected escolherNoMenu(item: ItemDoMenu): void {
    this.menu.set(null);
    this.focar();
    item.fazer();
  }

  protected teclarNoMenu(e: KeyboardEvent): void {
    const m = this.menu();
    if (!m) return;
    const n = m.itens.length;
    const porTecla = m.itens.find((i) => i.tecla === e.key || (i.tecla === 'del' && e.key === 'Delete'));
    if (e.key === 'Escape') {
      this.menu.set(null);
      this.focar();
    } else if (e.key === 'j' || e.key === 'ArrowDown') this.selMenu.set((this.selMenu() + 1) % n);
    else if (e.key === 'k' || e.key === 'ArrowUp') this.selMenu.set((this.selMenu() + n - 1) % n);
    else if (e.key === 'Enter') this.escolherNoMenu(m.itens[this.selMenu()]);
    else if (porTecla) this.escolherNoMenu(porTecla);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  protected aoSairDoMenu(e: FocusEvent): void {
    const el = this.caixaMenu()?.nativeElement;
    if (el && !el.contains(e.relatedTarget as Node | null)) this.menu.set(null);
  }

  // ---------- teclado ----------

  protected aoDigitarBusca(e: KeyboardEvent): void {
    if (e.key === 'Escape' || e.key === 'Enter') {
      if (e.key === 'Escape') this.r.busca.set('');
      this.focar();
      e.preventDefault();
    }
    e.stopPropagation();
  }

  protected aoDigitarPedido(e: KeyboardEvent): void {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      this.focar();
      e.preventDefault();
    } else if (ctrl && e.key === 'Enter') {
      void this.enviar();
      e.preventDefault();
    } else if (ctrl && e.code === 'KeyS') {
      void this.guardar();
      e.preventDefault();
    }
    e.stopPropagation();
  }

  protected teclar(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      void this.enviar();
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const linhas = this.r.linhas();
    const atual = this.linha();
    const mover = (d: number) => {
      void this.guardar();
      this.escolher(Math.max(0, Math.min(linhas.length - 1, this.sel() + d)));
      this.raiz().nativeElement.querySelector(`#rq-${this.sel()}`)?.scrollIntoView({ block: 'nearest' });
    };
    switch (e.key) {
      case 'Escape': this.s.fechar(); break;
      case 'j': case 'ArrowDown': mover(1); break;
      case 'k': case 'ArrowUp': mover(-1); break;
      case 'l': case 'ArrowRight': if (atual?.tipo === 'pasta' && !atual.aberta) this.r.alternarPasta(atual.pasta); break;
      case 'h': case 'ArrowLeft': if (atual?.tipo === 'pasta' && atual.aberta) this.r.alternarPasta(atual.pasta); break;
      case 'Enter': {
        const ep = this.endpoint();
        if (atual?.tipo === 'pasta') this.r.alternarPasta(atual.pasta);
        else if (ep) this.s.abrirNoCodigo(ep);
        else this.editar();
        break;
      }
      case 'e': this.editar(); break;
      case 'n': void this.nova(); break;
      case 'F2': void this.renomear(); break;
      case 'd': void this.duplicar(); break;
      case 'Delete': void this.apagar(); break;
      case 'c': void this.enviar(); break;
      case 'y': void this.curl(); break;
      case 'o': void this.r.abrirArquivo(); break;
      case 'L': void this.s.alternarLogin(); break;
      case 'i': this.mandarParaIa(); break;
      case '/': this.campoBusca()?.nativeElement.focus(); break;
      case 'Tab':
        if (e.target !== this.raiz().nativeElement || !this.s.todos().length) return;
        this.r.modo.set('codigo');
        break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
}
