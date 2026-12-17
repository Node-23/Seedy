import { Component, computed, ElementRef, inject, input, OnInit, output, signal, viewChild } from '@angular/core';
import { MensagensService } from '../nucleo/mensagens.service';
import { PassoDoPlano, PlanoService } from './plano.service';

/**
 * O cartão do plano na conversa (mockup 53, à esquerda). Teclado: j k escolhem, e edita, o passo
 * novo, x tira, J K movem, ⏎ aprova, r conversa sobre ele, esc descarta.
 */
@Component({
  selector: 'sd-ia-plano',
  template: `
    @if (aberto()) {
      <div #cartao class="ia-plano" role="group" aria-label="Plano da IA para aprovar" tabindex="0" (keydown)="teclar($event)">
        <div class="ia-plano-titulo"><b class="destaque-texto">PLANO</b><span class="suave">{{ passos().length }} {{ passos().length === 1 ? 'passo' : 'passos' }}{{ arquivos() ? ' · ' + arquivos() + (arquivos() === 1 ? ' arquivo' : ' arquivos') : '' }}</span><span class="espaco"></span><kbd>j k</kbd></div>
        <ol class="ia-plano-passos">
          @for (p of passos(); track $index; let i = $index) {
            <li [class.sel]="i === indice()" (click)="indice.set(i)" (dblclick)="editar(i)">
              <span class="ia-plano-numero">{{ i + 1 }}</span>
              <span class="ia-plano-passo">
                @if (editando() === i) {
                  <input #campo aria-label="Passo do plano" spellcheck="false" [value]="p.titulo" (keydown)="teclarCampo($event, campo.value)" (blur)="guardar(campo.value)">
                  <small class="suave">editando: ⏎ guarda</small>
                } @else {
                  {{ p.titulo }}
                  @if (p.arquivos.length) { <small class="suave">{{ p.arquivos.join(' · ') }}</small> }
                }
              </span>
            </li>
          }
        </ol>
        <div class="ia-plano-dicas suave"><span><b>e</b> editar</span><span><b>o</b> novo passo</span><span><b>x</b> tirar</span><span><b>⇧J ⇧K</b> mover</span></div>
      </div>
      <div class="ia-plano-acoes">
        <button class="botao destaque" (click)="aprovar()">✓ aprovar e começar <kbd>⏎</kbd></button>
        <button class="botao" (click)="conversar.emit()">conversar sobre o plano <kbd>r</kbd></button>
        <button class="botao" (click)="s.descartar()">descartar <kbd>esc</kbd></button>
      </div>
    } @else {
      <div class="ia-ferramentas"><div class="ia-passo"><span class="suave">☰</span><span class="destaque-texto ia-passo-nome">plano</span><span class="suave">{{ situacao() }}</span></div></div>
    }
  `,
})
export class PlanoComponent implements OnInit {
  readonly id = input.required<number>();
  readonly conversar = output<void>();

  protected readonly s = inject(PlanoService);
  private readonly mensagens = inject(MensagensService);
  private readonly eu: HTMLElement = inject(ElementRef).nativeElement;
  private readonly cartao = viewChild<ElementRef<HTMLElement>>('cartao');
  private readonly campo = viewChild<ElementRef<HTMLInputElement>>('campo');

  protected readonly passos = signal<PassoDoPlano[]>([]);
  protected readonly indice = signal(0);
  protected readonly editando = signal<number | null>(null);
  protected readonly aberto = computed(() => this.s.plano()?.id === this.id() && this.s.esperando());
  protected readonly arquivos = computed(() => new Set(this.passos().flatMap((p) => p.arquivos)).size);
  protected readonly situacao = computed(() => {
    const p = this.s.plano();
    if (p?.id !== this.id()) return 'substituído ou de antes';
    return { esperando: '', aprovado: `aprovado · ${p.passos.length} passos`, concluido: `concluído · ${p.passos.length} passos`, descartado: 'não aprovado' }[p.estado];
  });

  ngOnInit(): void {
    if (!this.aberto()) return;
    this.passos.set(this.s.plano()!.passos);
    // Só puxa o foco se você já está no chat: no editor, o plano espera.
    setTimeout(() => {
      if (this.eu.closest('sd-ia')?.contains(document.activeElement)) this.focar();
      else this.mensagens.mostrar('a IA mostrou um plano e espera você aprovar no chat');
    });
  }

  focar(): void {
    this.cartao()?.nativeElement.focus();
  }

  protected aprovar(): void {
    this.s.aprovar(this.passos());
  }

  /** Os passos como você os deixou (o campo da conversa manda junto do pedido de mudança). */
  rascunho(): PassoDoPlano[] {
    return this.passos();
  }

  protected editar(i: number): void {
    this.indice.set(i);
    this.editando.set(i);
    setTimeout(() => {
      const c = this.campo()?.nativeElement;
      c?.focus();
      c?.setSelectionRange(c.value.length, c.value.length);
    });
  }

  protected guardar(texto: string): void {
    const i = this.editando();
    if (i === null) return;
    this.editando.set(null);
    const t = texto.trim();
    // Passo novo que ficou vazio some; um que já existia volta ao que era.
    this.passos.update((l) => (t ? l.map((p, n) => (n === i ? { ...p, titulo: t } : p)) : l.filter((p, n) => n !== i || p.titulo)));
    this.indice.set(Math.max(0, Math.min(i, this.passos().length - 1)));
  }

  protected teclarCampo(e: KeyboardEvent, texto: string): void {
    e.stopPropagation();
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    this.guardar(e.key === 'Enter' ? texto : (this.passos()[this.editando()!]?.titulo ?? ''));
    this.focar();
  }

  protected teclar(e: KeyboardEvent): void {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const l = this.passos();
    const i = this.indice();
    const ir = (n: number) => this.indice.set(Math.max(0, Math.min(l.length - 1, n)));
    const mover = (d: number) => {
      const j = i + d;
      if (j < 0 || j >= l.length) return;
      const novo = [...l];
      [novo[i], novo[j]] = [novo[j], novo[i]];
      this.passos.set(novo);
      this.indice.set(j);
    };
    switch (e.key) {
      case 'j': case 'ArrowDown': ir(i + 1); break;
      case 'k': case 'ArrowUp': ir(i - 1); break;
      case 'J': mover(1); break;
      case 'K': mover(-1); break;
      case 'e': if (l[i]) this.editar(i); break;
      case 'o':
        this.passos.set([...l.slice(0, i + 1), { titulo: '', arquivos: [], estado: 'espera' }, ...l.slice(i + 1)]);
        this.editar(l.length ? i + 1 : 0);
        break;
      case 'x': case 'Delete':
        if (l.length === 1) return void this.mensagens.alerta('o plano precisa de ao menos um passo (esc descarta)');
        this.passos.set(l.filter((_, n) => n !== i));
        this.indice.set(Math.min(i, l.length - 2));
        break;
      case 'Enter': this.aprovar(); break;
      case 'r': this.conversar.emit(); break;
      case 'Escape': this.s.descartar(); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
}

/** O andamento do plano aprovado, no alto do chat (mockup 53, à direita). ctrl+j abre e fecha os passos. */
@Component({
  selector: 'sd-ia-andamento',
  template: `
    @if (s.andamento(); as a) {
      <div class="ia-andamento">
        <button class="ia-andamento-titulo" type="button" [attr.aria-expanded]="aberto()" (click)="aberto.set(!aberto())">
          <b class="destaque-texto">PLANO</b><span>{{ a.concluido ? 'concluído' : a.numero + ' de ' + a.total }}</span><span class="suave nome">{{ a.concluido ? '' : a.titulo }}</span><span class="espaco"></span><kbd>ctrl+j</kbd><span class="suave">{{ aberto() ? '▾' : '▸' }}</span>
        </button>
        <div class="ia-andamento-barra" role="progressbar" [attr.aria-valuenow]="a.feitos" aria-valuemin="0" [attr.aria-valuemax]="a.total"><div [style.width.%]="a.porcento"></div></div>
        @if (aberto()) {
          <ol class="ia-plano-passos">
            @for (p of s.plano()!.passos; track $index) {
              <li [class.sel]="p.estado === 'fazendo'" [class.suave]="p.estado === 'feito' || p.estado === 'pulado'"><span class="ia-plano-numero" [attr.data-estado]="p.estado">{{ p.estado === 'feito' ? '✓' : p.estado === 'pulado' ? '–' : $index + 1 }}</span><span class="ia-plano-passo">{{ p.titulo }}</span></li>
            }
          </ol>
        }
      </div>
    }
  `,
})
export class AndamentoComponent {
  protected readonly s = inject(PlanoService);
  readonly aberto = signal(true);
}
