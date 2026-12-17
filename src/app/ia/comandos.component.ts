import { Component, computed, effect, ElementRef, inject, input, OnDestroy, OnInit, output, signal, untracked, viewChild } from '@angular/core';
import { anexoDeTexto, MenuService } from '../menu/menu.service';
import { Comando, ComandosService } from './comandos.service';

const GRUPOS = { projeto: 'DO PROJETO', claude: 'DO PROJETO', pessoal: 'MEUS', pronto: 'PRONTOS', chat: 'DO CHAT' };

/**
 * A lista que abre ao digitar `/` no chat (mockup 56). O foco fica no campo, que repassa as teclas:
 * ↑↓ escolhem, ⏎ usa, tab completa, ctrl+e edita, ctrl+n cria com o nome digitado, del apaga.
 */
@Component({
  selector: 'sd-ia-comandos',
  template: `
    <div class="painel ia-comandos" role="listbox" aria-label="Comandos da IA" (mousedown)="$event.preventDefault()">
      <div #lista class="ia-comandos-lista">
        @for (c of itens(); track c.origem + c.nome; let i = $index) {
          @if (i === 0 || grupo(c) !== grupo(itens()[i - 1])) { <div class="rotulo ia-conversas-grupo">{{ grupo(c) }}</div> }
          <div class="ia-comandos-item" role="option" [class.sel]="i === indice()" [attr.aria-selected]="i === indice()" (click)="usar.emit(c)" (contextmenu)="menu($event, c, i)">
            <span class="ia-comandos-nome"><b class="destaque-texto">/{{ c.nome }}</b>@if (c.argumento) {<span class="suave"> {{ c.argumento }}</span>}</span>
            <span class="ia-comandos-descricao">{{ c.descricao }}</span>
            @if (c.origem === 'claude' || c.atalho) { <small class="suave">{{ c.atalho || 'claude' }}</small> }
          </div>
        } @empty { <p class="suave recentes-vazio">nenhum comando com esse nome: <b class="destaque-texto">ctrl+n</b> cria /{{ filtro() }}</p> }
      </div>
      <div class="ia-conversas-pe suave"><span><b>⏎</b> usar</span><span><b>ctrl+e</b> editar</span><span><b>ctrl+n</b> novo</span><span><b>del</b> apagar</span></div>
    </div>
  `,
})
export class ComandosComponent implements OnInit, OnDestroy {
  /** O que foi digitado depois da barra. */
  readonly filtro = input.required<string>();
  readonly usar = output<Comando>();
  readonly completar = output<Comando>();
  /** Saiu da lista para o editor (criou ou abriu um comando). */
  readonly saiu = output<void>();

  private readonly s = inject(ComandosService);
  private readonly menus = inject(MenuService);
  private readonly caixa = viewChild.required<ElementRef<HTMLElement>>('lista');

  protected readonly itens = computed(() => this.s.filtrar(this.filtro()));
  protected readonly indice = signal(0);

  constructor() {
    effect(() => {
      this.filtro();
      untracked(() => this.escolher(0));
    });
  }

  ngOnDestroy(): void {
    this.s.listaAberta.set(false);
  }

  ngOnInit(): void {
    this.s.listaAberta.set(true);
    void this.s.carregar();
  }

  protected grupo(c: Comando): string {
    return GRUPOS[c.origem];
  }

  private escolher(i: number): void {
    this.indice.set(i);
    setTimeout(() => {
      const caixa = this.caixa().nativeElement;
      if (i === 0) caixa.scrollTop = 0;
      else caixa.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
    });
  }

  private async criar(): Promise<void> {
    if (await this.s.criar(this.filtro())) this.saiu.emit();
  }

  private async editar(c: Comando): Promise<void> {
    await this.s.editar(c);
    if (c.origem !== 'chat') this.saiu.emit();
  }

  private async apagar(c: Comando): Promise<void> {
    await this.s.apagar(c);
    this.escolher(Math.max(0, Math.min(this.indice(), this.itens().length - 1)));
  }

  /** Teclas do campo do chat; true = a lista usou. */
  teclar(e: KeyboardEvent): boolean {
    const l = this.itens();
    const c: Comando | undefined = l[this.indice()];
    const ctrl = e.ctrlKey || e.metaKey;
    const campo = e.target as HTMLInputElement;
    if (e.key === 'ArrowDown' && l.length) this.escolher((this.indice() + 1) % l.length);
    else if (e.key === 'ArrowUp' && l.length) this.escolher((this.indice() + l.length - 1) % l.length);
    else if (e.key === 'Enter' && !ctrl && !e.shiftKey && c) this.usar.emit(c);
    else if (e.key === 'Tab' && !e.shiftKey && c) this.completar.emit(c);
    else if (ctrl && e.code === 'KeyE' && c) void this.editar(c);
    else if (ctrl && e.code === 'KeyN') void this.criar();
    // No meio do texto, del é do campo.
    else if (e.key === 'Delete' && !ctrl && c && campo.selectionStart === campo.value.length) void this.apagar(c);
    else return false;
    return true;
  }

  protected menu(e: MouseEvent, c: Comando, i: number): void {
    this.indice.set(i);
    this.menus.abrir(e, {
      titulo: `/${c.nome}`,
      itens: [
        { rotulo: 'Usar', marca: '↗', tecla: '⏎', fazer: () => this.usar.emit(c) },
        ...(c.origem === 'chat' ? [] : [{ rotulo: c.origem === 'claude' ? 'Ver' : 'Editar', marca: '✎', tecla: 'e', fazer: () => void this.editar(c) }]),
        ...(c.caminho && c.origem !== 'claude' ? [{ rotulo: 'Apagar', marca: '✕', tecla: 'd', separar: true, fazer: () => void this.apagar(c) }] : []),
      ],
      ia: () => anexoDeTexto(`/${c.nome}`, `comando /${c.nome} do chat da IA: ${c.descricao}\n\n${c.corpo}`, '✦'),
    });
  }
}
