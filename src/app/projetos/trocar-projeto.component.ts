import { anexoDeTexto, MenuService } from '../menu/menu.service';
import { Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { EscolhaService } from '../escolha/escolha.service';
import { haQuanto } from '../git/tempo';
import { COR_DO_TIPO, RecentesService, siglaDe } from '../inicio/recentes.service';
import { nomeBase, noApp, ponte } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';
import { TerminalService } from '../terminal/terminal.service';
import { ProjetosService } from './projetos.service';

interface Item {
  caminho: string;
  nome: string;
  sigla: string;
  cor: string;
  aberto: boolean;
  info: string;
  terminais: number;
  sujo: boolean;
  quando: string;
}

/**
 * Trocar de projeto (mockup 51). Teclado: escreva para filtrar, ↑↓ ou ^n ^p escolhem, ⏎ troca,
 * 2 a 9 trocam direto (com o filtro vazio), ^⏎ abre em outra janela, del fecha um aberto ou tira
 * um recente da lista, ^o escolhe outra pasta, esc fecha.
 */
@Component({
  selector: 'sd-trocar-projeto',
  template: `
    @if (s.janela() && !escolha.pedido()) {
      <div class="veu" (mousedown)="s.fecharJanela()"></div>
      <div class="painel trocar" role="dialog" aria-label="Trocar de projeto">
        <div class="painel-faixa"><span class="rotulo">TROCAR DE PROJETO</span><span class="espaco"></span><kbd>Alt+Shift+O</kbd><kbd>esc</kbd></div>
        <input #campo class="novo-arquivo-nome recentes-filtro" placeholder="filtrar…" aria-label="Filtrar" spellcheck="false" autocomplete="off"
               [value]="filtro()" (input)="filtro.set(campo.value); indice.set(0)" (keydown)="teclar($event)">
        <div #lista class="trocar-lista" role="listbox">
          @for (i of itens(); track i.caminho; let n = $index) {
            @if (n === 0 || i.aberto !== itens()[n - 1].aberto) { <div class="rotulo trocar-grupo">{{ i.aberto ? 'ABERTOS' : 'RECENTES' }}</div> }
            <div class="trocar-item" role="option" [class.sel]="n === indice()" [attr.aria-selected]="n === indice()"
                 [style.--cor]="'var(' + i.cor + ')'" (mousedown)="clicar($event, i.caminho)" (contextmenu)="menu($event, i, n)">
              <span class="inicio-sigla" aria-hidden="true">{{ i.sigla }}</span>
              <span class="trocar-nome"><b>{{ i.nome }}</b><small class="suave">{{ i.caminho }}</small></span>
              <span class="trocar-info suave">{{ i.info }}@if (i.terminais) {<span class="trocar-terminais"> · ▶ {{ i.terminais }} {{ i.terminais === 1 ? 'terminal' : 'terminais' }}</span>}@if (i.sujo) {<span class="trocar-sujo"> · ● não salvo</span>}</span>
              <span class="trocar-branch suave">{{ branches()[i.caminho] ? '⎇ ' + branches()[i.caminho] : '' }}</span>
              <span class="trocar-fim suave">@if (!filtro() && i.aberto && n < 9) { <kbd>{{ n === 0 ? '⏎' : n + 1 }}</kbd> } @else { {{ i.quando }} }</span>
            </div>
          } @empty {
            <p class="suave recentes-vazio">{{ filtro() ? 'nenhum projeto com esse nome' : 'nenhum outro projeto ainda: abra uma pasta (ctrl+o)' }}</p>
          }
        </div>
        <div class="completar-acoes suave trocar-acoes">
          <span><span class="destaque-texto">↑↓</span> escolher</span><span><span class="destaque-texto">⏎</span> trocar</span>
          <span><span class="destaque-texto">^⏎</span> outra janela</span><span><span class="destaque-texto">del</span> fechar / tirar da lista</span>
          <span class="espaco"></span>
          <button class="botao" (click)="s.outraPasta()">abrir pasta <kbd>^o</kbd></button>
        </div>
      </div>
    }
  `,
})
export class TrocarProjetoComponent {
  private readonly menus = inject(MenuService);
  protected readonly s = inject(ProjetosService);
  protected readonly escolha = inject(EscolhaService);
  private readonly projeto = inject(ProjetoService);
  private readonly recentes = inject(RecentesService);
  private readonly terminais = inject(TerminalService);
  private readonly campo = viewChild<ElementRef<HTMLInputElement>>('campo');
  private readonly caixa = viewChild<ElementRef<HTMLElement>>('lista');

  protected readonly filtro = signal('');
  protected readonly indice = signal(0);
  protected readonly branches = signal<Record<string, string>>({});

  private readonly todos = computed<Item[]>(() => {
    const atual = this.projeto.raiz();
    const recentes = this.recentes.lista();
    const abertos = this.s.abertos().filter((a) => a.caminho !== atual);
    const item = (caminho: string) => {
      const r = recentes.find((x) => x.caminho === caminho);
      return { caminho, nome: nomeBase(caminho), sigla: siglaDe(caminho), cor: COR_DO_TIPO[r?.tipo ?? 'pasta'] ?? '--texto-suave', tipo: r?.tipo ?? 'pasta', quando: r ? haQuanto(r.quando / 1000) : '' };
    };
    return [
      ...abertos.map((a): Item => {
        const abas = a.sessao.abas.length;
        return { ...item(a.caminho), aberto: true, info: `${abas} ${abas === 1 ? 'aba' : 'abas'}`, terminais: this.terminais.porProjeto()[a.caminho] ?? 0, sujo: a.sessao.abas.some((x) => !!x.alterado) };
      }),
      ...recentes
        .filter((r) => r.caminho !== atual && !abertos.some((a) => a.caminho === r.caminho))
        .map((r): Item => ({ ...item(r.caminho), aberto: false, info: r.tipo, terminais: 0, sujo: false })),
    ];
  });

  protected readonly itens = computed(() => {
    const termos = this.filtro().toLowerCase().split(/\s+/).filter(Boolean);
    return this.todos().filter((i) => termos.every((t) => i.caminho.toLowerCase().includes(t)));
  });

  constructor() {
    effect(() => {
      const campo = this.campo();
      if (!this.s.janela() || !campo) return;
      untracked(() => {
        this.filtro.set('');
        this.indice.set(0);
        void this.lerBranches();
        setTimeout(() => campo.nativeElement.focus());
      });
    });
  }

  private async lerBranches(): Promise<void> {
    if (!noApp()) return;
    const pares = await Promise.all(this.todos().map(async (i) => [i.caminho, await ponte.branchAtual(i.caminho).catch(() => null)] as const));
    this.branches.set(Object.fromEntries(pares.filter((p): p is [string, string] => !!p[1])));
  }

  protected teclar(e: KeyboardEvent): void {
    const itens = this.itens();
    const ctrl = e.ctrlKey || e.metaKey;
    const mover = (d: number) => {
      if (!itens.length) return;
      this.indice.set((this.indice() + d + itens.length) % itens.length);
      setTimeout(() => this.caixa()?.nativeElement.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }));
    };
    const atual = itens[this.indice()];
    if (e.key === 'Escape') this.s.fecharJanela();
    else if (e.key === 'ArrowDown' || (ctrl && e.key === 'n')) mover(1);
    else if (e.key === 'ArrowUp' || (ctrl && e.key === 'p')) mover(-1);
    else if (ctrl && e.key === 'o') void this.s.outraPasta();
    else if (e.key === 'Enter' && atual) void (ctrl ? this.s.outraJanela(atual.caminho) : this.s.trocar(atual.caminho));
    else if (e.key === 'Delete' && atual) void this.tirar(atual);
    else if (!this.filtro() && !ctrl && /^[2-9]$/.test(e.key) && itens[Number(e.key) - 1]?.aberto) void this.s.trocar(itens[Number(e.key) - 1].caminho);
    else return void e.stopPropagation();
    e.preventDefault();
    e.stopPropagation();
  }

  private async tirar(item: Item): Promise<void> {
    if (item.aberto) await this.s.fecharAberto(item.caminho);
    else this.s.tirarDosRecentes(item.caminho);
    this.indice.set(Math.max(0, Math.min(this.indice(), this.itens().length - 1)));
    setTimeout(() => this.campo()?.nativeElement.focus());
  }

  // ---------- botão direito ----------
  /** Só o botão esquerdo troca: o direito abre o menu. */
  protected clicar(e: MouseEvent, caminho: string): void {
    if (e.button !== 0) return;
    e.preventDefault();
    void this.s.trocar(caminho);
  }

  protected menu(e: MouseEvent, i: Item, n: number): void {
    this.indice.set(n);
    this.campo()?.nativeElement.focus();
    this.menus.abrir(e, {
      titulo: i.nome,
      itens: [
        { rotulo: 'Trocar para este', marca: '↗', tecla: '⏎', fazer: () => void this.s.trocar(i.caminho) },
        { rotulo: 'Abrir em outra janela', marca: '⧉', tecla: 'o', fazer: () => void this.s.outraJanela(i.caminho) },
        { rotulo: 'Copiar caminho', marca: '⌘', tecla: 'y', fazer: () => void this.menus.copiar(i.caminho, `copiado: ${i.caminho}`) },
        { rotulo: i.aberto ? 'Fechar o projeto' : 'Tirar da lista', marca: '✕', tecla: 'd', separar: true, fazer: () => void this.tirar(i) },
      ],
      ia: () => anexoDeTexto(`projeto ${i.nome}`, `outro projeto do usuário: ${i.nome} em ${i.caminho}`, '▸'),
    });
  }

}
