import { Component, computed, ElementRef, inject, signal, viewChild } from '@angular/core';
import { anexoDeTexto, MenuService } from '../menu/menu.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { ProjetoService } from '../nucleo/projeto.service';
import { ConversasService, ResumoDaConversa } from './conversas.service';
import { IaService } from './ia.service';

const DIA = 86_400_000;

function grupoDe(quando: number): string {
  const hoje = new Date().setHours(0, 0, 0, 0);
  return quando >= hoje ? 'HOJE' : quando >= hoje - 6 * DIA ? 'ESTA SEMANA' : 'ANTES';
}

/**
 * As conversas do projeto (mockup 54, ctrl+h no chat). Teclado: escreva para buscar (título e
 * mensagens), ↑↓ escolhem, ⏎ abre, ctrl+n começa outra, F2 renomeia, del apaga, esc fecha.
 */
@Component({
  selector: 'sd-conversas',
  template: `
    <div class="ia-conversas-fundo" (mousedown)="s.janela.set(false)"></div>
    <div class="painel ia-conversas" role="dialog" aria-label="Conversas da IA" (keydown)="teclar($event)">
      <input #campo class="novo-arquivo-nome" placeholder="buscar nas conversas…" aria-label="Buscar nas conversas" spellcheck="false" autocomplete="off"
             [value]="filtro()" (input)="buscar(campo.value)">
      <div #lista class="ia-conversas-lista" role="listbox">
        @for (c of itens(); track c.id; let n = $index) {
          @if (n === 0 || grupo(c) !== grupo(itens()[n - 1])) { <div class="rotulo ia-conversas-grupo">{{ grupo(c) }}</div> }
          <div class="ia-conversas-item" role="option" [class.sel]="n === indice()" [attr.aria-selected]="n === indice()" (click)="abrir(c)" (contextmenu)="menu($event, c, n)">
            <span [class.destaque-texto]="c.id === ia.conversa()" [class.suave]="c.id !== ia.conversa()">{{ c.id === ia.conversa() ? '●' : '○' }}</span>
            <span class="ia-conversas-nome">
              @if (renomeando() === c.id) {
                <input #novoNome class="ia-conversas-renomear" aria-label="Novo nome" spellcheck="false" [value]="c.titulo" (click)="$event.stopPropagation()" (keydown)="teclarNome($event, c, novoNome.value)" (blur)="renomeando.set(null)">
              } @else { <b>{{ c.titulo }}</b> }
              <small [class.aviso-texto]="!!c.situacao" [class.suave]="!c.situacao">{{ c.situacao || info(c) }}</small>
            </span>
            <span class="suave">{{ quando(c) }}</span>
          </div>
        } @empty { <p class="suave recentes-vazio">{{ filtro() ? 'nenhuma conversa com isso' : 'nenhuma conversa ainda' }}</p> }
      </div>
      <div class="ia-conversas-pe suave"><span><b>⏎</b> abrir</span><span><b>ctrl+n</b> nova</span><span><b>F2</b> renomear</span><span><b>del</b> apagar</span></div>
    </div>
  `,
})
export class ConversasComponent {
  protected readonly s = inject(ConversasService);
  protected readonly ia = inject(IaService);
  private readonly projeto = inject(ProjetoService);
  private readonly mensagens = inject(MensagensService);
  private readonly menus = inject(MenuService);
  private readonly campo = viewChild.required<ElementRef<HTMLInputElement>>('campo');
  private readonly caixa = viewChild.required<ElementRef<HTMLElement>>('lista');
  private readonly novoNome = viewChild<ElementRef<HTMLInputElement>>('novoNome');

  protected readonly filtro = signal('');
  protected readonly indice = signal(0);
  protected readonly renomeando = signal<string | null>(null);
  /** Texto das conversas, lido do disco só quando você começa a buscar. */
  private readonly textos = signal<Record<string, string>>({});
  private lendo = false;

  protected readonly itens = computed(() => {
    const termos = this.filtro().toLowerCase().split(/\s+/).filter(Boolean);
    const textos = this.textos();
    return this.s.lista().filter((c) => termos.every((t) => c.titulo.toLowerCase().includes(t) || !!textos[c.id]?.includes(t)));
  });

  constructor() {
    setTimeout(() => {
      this.campo().nativeElement.focus();
      this.indice.set(Math.max(0, this.itens().findIndex((c) => c.id === this.ia.conversa())));
    });
  }

  protected grupo(c: ResumoDaConversa): string {
    return grupoDe(c.quando);
  }

  protected info(c: ResumoDaConversa): string {
    const partes = [c.alterados ? `${c.alterados} ${c.alterados === 1 ? 'arquivo alterado' : 'arquivos alterados'}` : 'sem alterações', `${Math.max(1, Math.round(c.tokens / 1000))} mil tokens`];
    if (c.resumida) partes.push('resumida');
    return partes.join(' · ');
  }

  protected quando(c: ResumoDaConversa): string {
    const d = new Date(c.quando);
    const g = grupoDe(c.quando);
    if (g === 'HOJE') return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return g === 'ESTA SEMANA' ? d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '') : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  }

  protected buscar(texto: string): void {
    this.filtro.set(texto);
    this.indice.set(0);
    if (!this.lendo && texto.trim()) void this.lerTextos();
  }

  private async lerTextos(): Promise<void> {
    this.lendo = true;
    const raiz = this.projeto.raiz();
    for (const c of raiz ? this.s.lista() : []) {
      const { conversa } = await this.s.ler(raiz!, c.id);
      try {
        const itens = (JSON.parse(conversa) as { itens: { texto?: string }[] }).itens;
        this.textos.update((t) => ({ ...t, [c.id]: itens.map((i) => i.texto ?? '').join('\n').toLowerCase() }));
      } catch {
        /* arquivo estragado: a busca fica só no título */
      }
    }
  }

  protected async abrir(c: ResumoDaConversa): Promise<void> {
    if (await this.ia.abrirConversa(c.id)) this.s.janela.set(false);
  }

  private renomear(c: ResumoDaConversa): void {
    this.renomeando.set(c.id);
    setTimeout(() => this.novoNome()?.nativeElement.select());
  }

  protected teclarNome(e: KeyboardEvent, c: ResumoDaConversa, nome: string): void {
    e.stopPropagation();
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    if (e.key === 'Enter' && nome.trim()) void this.ia.renomearConversa(c.id, nome.trim());
    this.renomeando.set(null);
    this.campo().nativeElement.focus();
  }

  private async apagar(c: ResumoDaConversa): Promise<void> {
    if (await this.ia.apagarConversa(c.id)) this.mensagens.mostrar(`"${c.titulo}" foi para a lixeira`);
    this.indice.set(Math.max(0, Math.min(this.indice(), this.itens().length - 1)));
    this.campo().nativeElement.focus();
  }

  protected teclar(e: KeyboardEvent): void {
    const l = this.itens();
    const c = l[this.indice()];
    const ctrl = e.ctrlKey || e.metaKey;
    const mover = (d: number) => {
      if (l.length) this.indice.set((this.indice() + d + l.length) % l.length);
      setTimeout(() => this.caixa().nativeElement.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }));
    };
    if (e.key === 'Escape' || (ctrl && e.key === 'h')) this.s.janela.set(false);
    else if (e.key === 'ArrowDown') mover(1);
    else if (e.key === 'ArrowUp') mover(-1);
    else if (ctrl && e.key === 'n') void this.ia.novaConversa().then((ok) => ok && this.s.janela.set(false));
    else if (e.key === 'Enter' && c) void this.abrir(c);
    else if (e.key === 'F2' && c) this.renomear(c);
    // Com texto na busca, del é do campo.
    else if (e.key === 'Delete' && c && !this.filtro()) void this.apagar(c);
    else return void e.stopPropagation();
    e.preventDefault();
    e.stopPropagation();
  }

  protected menu(e: MouseEvent, c: ResumoDaConversa, n: number): void {
    this.indice.set(n);
    this.menus.abrir(e, {
      titulo: c.titulo,
      itens: [
        { rotulo: 'Abrir', marca: '↗', tecla: '⏎', fazer: () => void this.abrir(c) },
        { rotulo: 'Renomear', marca: '✎', tecla: 'r', fazer: () => this.renomear(c) },
        { rotulo: 'Apagar', marca: '✕', tecla: 'd', separar: true, fazer: () => void this.apagar(c) },
      ],
      ia: () => anexoDeTexto(`conversa ${c.titulo}`, `outra conversa do usuário com você neste projeto: "${c.titulo}" (.seedy/conversas/${c.id}.json)`, '✦'),
    });
  }
}
