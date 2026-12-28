import { Component, effect, ElementRef, HostListener, inject, signal, untracked, viewChild } from '@angular/core';
import { LimitesService } from './limites.service';

/** O indicador de uso do Claude na barra de status (mockup 64): janela de 5 horas e semana; clique ou ␣ $ abre os detalhes. */
@Component({
  selector: 'sd-limites-uso',
  template: `
    @if (l.visivel()) {
      <button #botao class="segmento com-divisa-esq limites-uso" [class.aberto]="l.aberto()" (click)="l.alternar()" title="Uso da assinatura do Claude (␣ $)">
        @if (l.janelaDe5h() || l.semana()) {
          <span class="suave">✦ 5h</span>
          @if (l.janelaDe5h(); as j) { <span class="mini-barra" [attr.data-nivel]="j.nivel"><i [style.width.%]="j.pct ?? 100"></i></span><b [attr.data-nivel]="j.nivel">{{ j.rotulo }}</b> }
          @else { <span class="mini-barra"><i style="width: 0"></i></span><b class="suave">—</b> }
          <span class="suave">· sem</span>
          @if (l.semana(); as s) { <span class="mini-barra" [attr.data-nivel]="s.nivel"><i [style.width.%]="s.pct ?? 100"></i></span><b [attr.data-nivel]="s.nivel">{{ s.rotulo }}</b> }
          @else { <span class="mini-barra"><i style="width: 0"></i></span><b class="suave">—</b> }
        } @else if (l.erroDeUso()) {
          <span class="suave">✦ uso</span><b data-nivel="aviso">⚠</b>
        } @else {
          <span class="suave">✦ uso</span><b class="suave">{{ l.lendoAgora() ? '…' : '—' }}</b>
        }
      </button>
      @if (l.aberto()) {
        <div #painel class="painel-limites" role="dialog" aria-label="Uso do Claude" tabindex="-1" [style.right.px]="direita()" [style.bottom.px]="baixo()" (keydown)="teclar($event)">
          <div class="limites-cab"><span class="rotulo">USO DO CLAUDE · ASSINATURA</span><span class="espaco"></span><span class="suave">␣ $</span></div>
          @for (item of [{ nome: 'janela de 5 horas', j: l.janelaDe5h() }, { nome: 'semana', j: l.semana() }]; track item.nome) {
            <div class="limites-sec">
              <div class="limite-linha"><span>{{ item.nome }}</span>
                @if (item.j; as j) { <b [attr.data-nivel]="j.nivel">{{ j.pct !== null ? j.rotulo : j.nivel === 'ok' ? 'dentro do limite' : j.nivel === 'aviso' ? 'perto do limite' : 'no limite' }}</b> }
                @else { <b class="suave">sem dado ainda</b> }
              </div>
              @if (item.j; as j) {
                <div class="mini-barra grande" [attr.data-nivel]="j.nivel"><i [style.width.%]="j.pct ?? 100"></i></div>
                <div class="suave limite-sub">{{ j.renova }}</div>
              } @else {
                <div class="mini-barra grande"><i style="width: 0"></i></div>
                <div class="suave limite-sub">{{ l.lendoAgora() ? 'lendo o uso da conta…' : 'ainda não chegou o uso desta janela' }}</div>
              }
            </div>
          }
          @if (l.erroDeUso(); as erro) { <div class="limite-erro erro-texto">não consegui ler o uso da conta: {{ erro }}</div> }
          <div class="limites-pe">
            <span class="suave">{{ l.lendoAgora() ? 'lendo…' : visto() ? 'visto às ' + visto() : 'sem leitura ainda' }}</span><span class="espaco"></span>
            <span><kbd>r</kbd> atualizar</span><span><kbd>esc</kbd> fechar</span>
          </div>
          <span class="limites-seta" [style.right.px]="seta()"></span>
        </div>
      }
    }
  `,
})
export class LimitesUsoComponent {
  protected readonly l = inject(LimitesService);
  private readonly el = inject(ElementRef<HTMLElement>);
  private readonly botao = viewChild<ElementRef<HTMLButtonElement>>('botao');
  private readonly painel = viewChild<ElementRef<HTMLDivElement>>('painel');
  /** Onde o painel fica: a borda direita junto do indicador, a seta embaixo do meio dele. */
  protected readonly direita = signal(14);
  protected readonly seta = signal(40);
  protected readonly baixo = signal(50);
  private focoAntes: HTMLElement | null = null;

  constructor() {
    effect(() => {
      if (!this.l.aberto()) return;
      untracked(() => {
        this.focoAntes = document.activeElement as HTMLElement | null;
        const r = this.botao()?.nativeElement.getBoundingClientRect();
        if (r) {
          const largura = 380;
          const direita = Math.max(14, Math.min(window.innerWidth - r.right, window.innerWidth - largura - 14));
          this.direita.set(direita);
          this.baixo.set(window.innerHeight - r.top + 10);
          this.seta.set(Math.max(16, Math.min(largura - 30, window.innerWidth - direita - (r.left + r.width / 2) - 8)));
        }
        queueMicrotask(() => this.painel()?.nativeElement.focus());
      });
    });
  }

  protected visto(): string {
    const d = (this.l.janelaDe5h() ?? this.l.semana())?.vistoEm;
    return d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '';
  }

  protected teclar(e: KeyboardEvent): void {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'r') void this.l.atualizar(true);
    else if (e.key === 'Escape') this.fechar();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  private fechar(): void {
    this.l.aberto.set(false);
    this.focoAntes?.focus?.();
    this.focoAntes = null;
  }

  /** Clicar fora do indicador e do painel fecha o painel. */
  @HostListener('document:pointerdown', ['$event'])
  protected aoClicarFora(e: PointerEvent): void {
    if (this.l.aberto() && !(this.el.nativeElement as HTMLElement).contains(e.target as Node)) this.l.aberto.set(false);
  }

  @HostListener('document:keydown.escape')
  protected aoEscape(): void {
    if (this.l.aberto()) this.fechar();
  }
}
