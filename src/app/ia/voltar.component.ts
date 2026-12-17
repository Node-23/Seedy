import { Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { EscolhaService } from '../escolha/escolha.service';
import { DiffService } from '../git/diff.service';
import { nomeBase } from '../nucleo/ponte';
import { FerramentasService } from './ferramentas.service';
import { IaService } from './ia.service';
import { ArquivoQueVolta, PontosService } from './pontos.service';

/**
 * Voltar para antes de um pedido (mockup 52, Alt+Z). Teclado: j k escolhem o pedido, ⏎ volta o
 * código e a conversa, c só o código, d mostra o diff de um arquivo, esc fecha.
 */
@Component({
  selector: 'sd-voltar',
  template: `
    @if (pontos.janela() !== null) {
      <div class="veu" (mousedown)="fechar()"></div>
      <div #caixa class="painel ia-voltar" role="dialog" aria-label="Voltar para antes de um pedido" tabindex="-1" (keydown)="teclar($event)">
        <div class="painel-faixa"><span class="rotulo">VOLTAR PARA ANTES DE UM PEDIDO</span><span class="espaco"></span><kbd>Alt+Z</kbd></div>
        <div class="ia-voltar-lista" role="listbox" aria-label="Pedidos">
          @for (p of linhas(); track p.id) {
            <div class="ia-voltar-item" role="option" [class.sel]="p.id === pontos.janela()" [attr.aria-selected]="p.id === pontos.janela()" (click)="pontos.janela.set(p.id)">
              <span class="suave">{{ p.hora }}</span><span class="nome">{{ p.texto }}</span>
              <span class="suave">{{ p.arquivos }} arq.</span><span class="git-mais">+{{ p.mais }}</span><span class="git-menos">−{{ p.menos }}</span>
            </div>
          }
        </div>
        <div class="ia-voltar-arquivos">
          <div class="rotulo">O QUE VOLTA@if (seguintes()) {<span>{{ seguintes() === 1 ? ' · E O PEDIDO SEGUINTE' : ' · E OS ' + seguintes() + ' PEDIDOS SEGUINTES' }}</span>}</div>
          @for (a of arquivos(); track a.caminho) {
            <div><span [class.git-menos]="a.antes === null" [class.destaque-texto]="a.antes !== null">{{ a.antes === null ? 'apaga' : 'volta' }}</span><span class="nome">{{ relativo(a.caminho) }}</span>@if (a.mexido) {<span class="aviso-texto">⚠ mudou depois da IA: isso sai junto</span>}</div>
          }
          <p class="suave">Não volta: comandos rodados, banco de dados, commits e containers.</p>
        </div>
        <div class="ia-voltar-acoes">
          <button class="botao destaque" [disabled]="voltando()" (click)="voltar(true)">⟲ código e conversa <kbd>⏎</kbd></button>
          <button class="botao" [disabled]="voltando()" (click)="voltar(false)">só o código <kbd>c</kbd></button>
          <button class="botao" (click)="verDiff()">ver o diff <kbd>d</kbd></button>
          <span class="espaco"></span><span class="suave"><kbd>esc</kbd> cancelar</span>
        </div>
      </div>
    }
  `,
})
export class VoltarComponent {
  protected readonly pontos = inject(PontosService);
  private readonly ia = inject(IaService);
  private readonly ferramentas = inject(FerramentasService);
  private readonly escolha = inject(EscolhaService);
  private readonly diff = inject(DiffService);
  private readonly caixa = viewChild<ElementRef<HTMLElement>>('caixa');

  protected readonly arquivos = signal<ArquivoQueVolta[]>([]);
  protected readonly voltando = signal(false);
  protected readonly linhas = computed(() =>
    this.pontos.comMudancas().map((p) => ({
      id: p.id,
      texto: p.texto,
      hora: new Date(p.quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      arquivos: p.arquivos.length,
      ...this.pontos.conta(p.arquivos),
    })),
  );
  protected readonly seguintes = computed(() => this.linhas().findIndex((l) => l.id === this.pontos.janela()));

  constructor() {
    effect(() => {
      const id = this.pontos.janela();
      const caixa = this.caixa()?.nativeElement;
      if (id === null || !caixa) return;
      untracked(() => {
        if (!caixa.contains(document.activeElement)) caixa.focus();
        void this.pontos.oQueVolta(id).then((l) => this.pontos.janela() === id && this.arquivos.set(l));
      });
    });
  }

  protected relativo(caminho: string): string {
    return this.ferramentas.relativo(caminho);
  }

  protected fechar(): void {
    this.pontos.janela.set(null);
    this.arquivos.set([]);
  }

  protected async voltar(comConversa: boolean): Promise<void> {
    const id = this.pontos.janela();
    if (id === null || this.voltando()) return;
    this.voltando.set(true);
    try {
      if (await this.ia.voltarPara(id, comConversa)) this.fechar();
    } finally {
      this.voltando.set(false);
    }
  }

  protected async verDiff(): Promise<void> {
    const l = this.arquivos();
    if (!l.length) return;
    this.fechar();
    const a = l.length === 1 ? l[0] : await this.escolha.escolherUm('VER O DIFF DE', l.map((x) => ({ rotulo: nomeBase(x.caminho), detalhe: this.relativo(x.caminho), valor: x })));
    if (a) this.diff.abrir({ titulo: `${nomeBase(a.caminho)} · o que a IA mudou`, antes: a.antes ?? '', depois: a.depois, rotuloAntes: 'antes do pedido', rotuloDepois: 'como a IA deixou', caminho: a.caminho });
  }

  protected teclar(e: KeyboardEvent): void {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const l = this.linhas();
    const i = l.findIndex((x) => x.id === this.pontos.janela());
    const mover = (d: number) => {
      this.pontos.janela.set(l[Math.max(0, Math.min(l.length - 1, i + d))].id);
      setTimeout(() => this.caixa()?.nativeElement.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }));
    };
    if (e.key === 'Escape') this.fechar();
    else if (e.key === 'j' || e.key === 'ArrowDown') mover(1);
    else if (e.key === 'k' || e.key === 'ArrowUp') mover(-1);
    else if (e.key === 'Enter' && !(e.target as HTMLElement).closest('button')) void this.voltar(true);
    else if (e.key === 'c') void this.voltar(false);
    else if (e.key === 'd') void this.verDiff();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
