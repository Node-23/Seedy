import { Component, computed, DestroyRef, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { EditorService } from '../editor/editor.service';
import { LayoutService } from '../layout/layout.service';
import { anexoDeTexto, MenuService } from '../menu/menu.service';
import { ArquivoCoberto } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';
import { chaveDoCaminho, CoberturaService, porcento } from './cobertura.service';

/**
 * Painel de cobertura (mockup 57), `␣ %`: o total de linhas e ramos e as classes, da menos para a mais
 * coberta. Teclado: j/k andam, ⏎ abre a classe na primeira linha que não rodou, r roda de novo,
 * m liga e desliga a margem, esc volta ao editor.
 */
@Component({
  selector: 'sd-cobertura',
  template: `
    <section class="painel cobertura" aria-label="Cobertura de testes">
      <div class="painel-faixa"><span class="rotulo">COBERTURA</span><span class="espaco"></span><kbd>␣ %</kbd></div>
      @if (c.relatorio(); as r) {
        <div class="cobertura-resumo">
          <div class="cobertura-total"><span class="cobertura-grande">{{ pct(r.linhas) }}%</span><span class="suave">das linhas · {{ r.linhas.cobertas }} de {{ r.linhas.total }}</span></div>
          <div class="cobertura-barra"><i [style.width.%]="pct(r.linhas)"></i></div>
          <div class="suave cobertura-origem">
            {{ pct(r.ramos) }}% dos ramos · <span class="texto">{{ ferramenta() }}</span> com JaCoCo<br />
            {{ r.arquivos.length }} {{ r.arquivos.length === 1 ? 'classe' : 'classes' }} · {{ quando(r.geradoEm) }} · sem mudar o {{ arquivoDeBuild() }}
          </div>
        </div>
        <div #lista class="cobertura-lista" role="listbox" tabindex="0" (keydown)="teclar($event)">
          <div class="cobertura-cabeca suave"><span>MENOS COBERTAS PRIMEIRO</span><span class="espaco"></span><span>LINHAS</span></div>
          @for (a of c.classes(); track a.caminho; let n = $index) {
            <div class="cobertura-classe" role="option" [class.sel]="n === indice()" [attr.aria-selected]="n === indice()" [title]="a.pacote + '.' + a.classe"
              (click)="indice.set(n); c.abrir(a)" (contextmenu)="menu($event, a, n)">
              <span>{{ a.classe }}</span><span class="suave cobertura-pacote">{{ pacoteCurto(a.pacote) }}</span>
              <span class="cobertura-mini"><i [attr.data-faixa]="faixa(a)" [style.width.%]="pct(a.linhas)"></i></span>
              <span class="cobertura-pct" [attr.data-faixa]="faixa(a)">{{ pct(a.linhas) }}%</span>
            </div>
          }
        </div>
      } @else {
        <div class="cobertura-vazio suave" #lista tabindex="0" (keydown)="teclar($event)">
          @if (c.rodando()) { <p>Rodando os testes com o JaCoCo…</p><p>A saída fica na tela de testes (Alt+Shift+T).</p> }
          @else if (c.lendo()) { <p>Lendo o relatório…</p> }
          @else {
            <p>Nenhum relatório do JaCoCo neste projeto ainda.</p>
            <p>O Seedy roda os testes com o agente do JaCoCo sem mexer no pom.xml nem no build.gradle.</p>
          }
        </div>
      }
      <div class="cobertura-acoes">
        <button class="botao" [disabled]="c.rodando()" (click)="c.rodar()">↻ {{ c.relatorio() ? 'rodar de novo' : 'rodar com cobertura' }} <kbd>r</kbd></button>
        <button class="botao" [class.ligado]="c.margem()" (click)="c.alternarMargem()">margem {{ c.margem() ? 'ligada' : 'desligada' }} <kbd>m</kbd></button>
      </div>
      <div class="problemas-rodape suave">
        <span><span class="destaque-texto">j k</span> andar</span><span><span class="destaque-texto">⏎</span> abrir</span><span><span class="destaque-texto">esc</span> fechar</span>
      </div>
    </section>
  `,
})
export class CoberturaComponent {
  protected readonly c = inject(CoberturaService);
  private readonly editor = inject(EditorService);
  private readonly layout = inject(LayoutService);
  private readonly projeto = inject(ProjetoService);
  private readonly menus = inject(MenuService);
  private readonly lista = viewChild<ElementRef<HTMLDivElement>>('lista');
  protected readonly indice = signal(0);
  private readonly agora = signal(Date.now());

  protected readonly pct = porcento;
  protected readonly ferramenta = computed(() => (this.arquivoDeBuild() === 'pom.xml' ? 'mvn test' : 'gradle test'));
  protected readonly arquivoDeBuild = computed(() => (this.c.relatorio()?.arquivos.some((a) => /[\\/]build[\\/]/.test(a.caminho)) ? 'build.gradle' : 'pom.xml'));

  constructor() {
    effect(() => {
      const pedido = this.layout.pedidoDeFoco();
      if (pedido?.id !== 'cobertura') return;
      untracked(() => queueMicrotask(() => this.lista()?.nativeElement.focus()));
    });
    // A classe aberta no editor fica marcada na lista.
    effect(() => {
      const caminho = this.editor.ativo();
      const i = caminho ? this.c.classes().findIndex((a) => chaveDoCaminho(a.caminho) === chaveDoCaminho(caminho)) : -1;
      if (i >= 0) untracked(() => this.indice.set(i));
    });
    effect(() => {
      const n = this.c.classes().length;
      untracked(() => this.indice.set(Math.min(this.indice(), Math.max(0, n - 1))));
    });
    const relogio = setInterval(() => this.agora.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(relogio));
  }

  protected faixa(a: ArquivoCoberto): 'baixa' | 'media' | 'alta' {
    const p = porcento(a.linhas);
    return p < 40 ? 'baixa' : p < 60 ? 'media' : 'alta';
  }

  /** `com.mana.fair.service` → `fair/service` (o que distingue no projeto). */
  protected pacoteCurto(pacote: string): string {
    const partes = pacote.split('.');
    return partes.slice(Math.max(0, partes.length - 2)).join('/');
  }

  protected quando(ms: number): string {
    const min = Math.round((this.agora() - ms) / 60_000);
    if (min < 1) return 'agora';
    if (min < 60) return `há ${min} min`;
    const h = Math.round(min / 60);
    return h < 24 ? `há ${h} h` : new Date(ms).toLocaleDateString('pt-BR');
  }

  protected teclar(e: KeyboardEvent): void {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const lista = this.c.classes();
    const mover = (d: number) => {
      this.indice.set(Math.max(0, Math.min(lista.length - 1, this.indice() + d)));
      setTimeout(() => this.lista()?.nativeElement.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }));
    };
    if (e.key === 'j' || e.key === 'ArrowDown') mover(1);
    else if (e.key === 'k' || e.key === 'ArrowUp') mover(-1);
    else if (e.key === 'Enter' && lista[this.indice()]) this.c.abrir(lista[this.indice()]);
    else if (e.key === 'r') void this.c.rodar();
    else if (e.key === 'm') this.c.alternarMargem();
    else if (e.key === 'Escape') this.editor.focar();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  protected menu(e: MouseEvent, a: ArquivoCoberto, n: number): void {
    this.indice.set(n);
    const raiz = this.projeto.raiz() ?? '';
    const rel = a.caminho.startsWith(raiz) ? a.caminho.slice(raiz.length + 1).replace(/\\/g, '/') : a.caminho;
    const faltam = a.marcas.filter((m) => m[1] !== 2).map((m) => (m[1] === 0 ? `${m[0]}` : `${m[0]} (${m[2]} de ${m[3]} ramos)`));
    this.menus.abrir(e, {
      titulo: a.classe,
      itens: [
        { rotulo: 'Abrir na primeira linha sem teste', marca: '⇢', tecla: '⏎', fazer: () => this.c.abrir(a) },
        { rotulo: 'Copiar caminho', marca: '⧉', tecla: 'y', fazer: () => void this.menus.copiar(rel, `copiado: ${rel}`) },
      ],
      ia: () => anexoDeTexto(`cobertura de ${a.classe}`, `${rel}: ${porcento(a.linhas)}% das linhas e ${porcento(a.ramos)}% dos ramos cobertos pelos testes.\nLinhas sem teste: ${faltam.join(', ') || 'nenhuma'}.`, '◐'),
    });
  }
}
