import { Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { LayoutService } from '../layout/layout.service';
import { OcorrenciaDuplicada, ponte } from '../nucleo/ponte';
import { DuplicadoService } from './duplicado.service';

interface LinhaLado {
  numero: number;
  /** O texto com as palavras-chave e os textos coloridos (já escapado). */
  html: string;
  /** Dentro do trecho repetido. */
  dup: boolean;
  /** Linha do trecho que não é igual à do outro lado. */
  dif: boolean;
}

const CONTEXTO = 2;

const PALAVRAS = new Set('abstract async await boolean break byte case catch char class const continue default do double else enum export extends false final finally float for fun function if implements import in instanceof int interface let long new null override package private protected public return short static super switch synchronized this throw throws true try typeof val var void when while'.split(' '));

const escapar = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Palavras-chave e textos com as cores da sintaxe (o resto escapado como está). */
function colorir(linha: string): string {
  return linha.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`)|([A-Za-z_]\w*)|([^"'`A-Za-z_]+)/g, (_, str: string, palavra: string, resto: string) => {
    if (str) return `<span class="s">${escapar(str)}</span>`;
    if (palavra) return PALAVRAS.has(palavra) ? `<span class="k">${palavra}</span>` : palavra;
    return escapar(resto);
  });
}

/** Tela do código duplicado (mockup 62): os dois lugares lado a lado e a lista de trechos repetidos. */
@Component({
  selector: 'sd-tela-duplicado',
  template: `
    <div class="duplicado-tela" tabindex="0" #raiz (keydown)="teclar($event)">
      <section class="painel duplicado-lados" aria-label="Lado a lado">
        <div class="painel-faixa">
          <span class="jvm-titulo"><span class="rotulo">LADO A LADO</span><span class="suave">o que muda está em amarelo</span></span>
          <span class="suave agentes-corta">nomes de variáveis ignorados</span>
        </div>
        @if (par(); as p) {
          <div class="duplicado-colunas">
            @for (lado of [p.a, p.b]; track $index; let n = $index) {
              <div class="duplicado-coluna">
                <div class="duplicado-cabeca"><span class="agentes-corta">{{ nome(lado.o.relativo) }}</span><span class="suave">{{ lado.o.inicio }}–{{ lado.o.fim }}</span><span class="espaco"></span><button class="jvm-link" (click)="s.abrir(lado.o)">abrir</button></div>
                <div class="duplicado-codigo">
                  @for (l of lado.linhas; track l.numero) {
                    <div class="duplicado-linha" [class.dup]="l.dup" [class.dif]="l.dif" (dblclick)="abrirLinha(lado.o, l.numero)"><span class="duplicado-n">{{ l.numero }}</span><span [innerHTML]="l.html"></span></div>
                  }
                </div>
              </div>
            }
          </div>
        } @else {
          <div class="jvm-vazio suave">@if (s.procurando()) { procurando trechos repetidos… } @else if (s.grupos().length) { escolha um trecho } @else if (s.resultado()) { nenhum trecho repetido de 6 linhas ou mais. } @else { aperte <kbd>r</kbd> para procurar }</div>
        }
      </section>

      <section class="painel duplicado-lista" aria-label="Duplicado">
        <div class="painel-faixa"><span class="jvm-titulo"><span class="rotulo">DUPLICADO</span><span class="suave">{{ s.grupos().length }} trechos</span></span><kbd>␣ =</kbd></div>
        <div class="duplicado-resumo suave">
          @if (s.resultado(); as r) { {{ r.linhasRepetidas.toLocaleString('pt-BR') }} linhas repetidas em {{ s.lugares() }} lugares · mín. 6 linhas<br />{{ r.arquivos.toLocaleString('pt-BR') }} arquivos Java, Kotlin, TS e JS · sem testes }
          @else if (s.procurando()) { procurando… } @else { Java, Kotlin, TS e JS · testes de fora }
          @if (s.erro(); as e) { <br /><span class="erro-texto">{{ e }}</span> }
        </div>
        <div class="duplicado-grupos" #lista>
          @for (g of s.grupos(); track $index; let n = $index) {
            <div class="duplicado-grupo" [class.sel]="n === sel()" (click)="escolher(n)" (dblclick)="s.abrir(g.ocorrencias[0])">
              <span class="duplicado-grupo-titulo"><b>{{ g.linhas }} linhas</b><span class="suave">· {{ g.ocorrencias.length }} lugares</span><span class="espaco"></span>@if (g.quaseIguais && n === sel()) {<span class="aviso-texto">quase iguais</span>}</span>
              @for (o of g.ocorrencias.slice(0, 3); track $index; let i = $index) {
                <span class="duplicado-oc agentes-corta" [class.on]="n === sel() && i === lado()">{{ nome(o.relativo) }}:{{ o.inicio }}–{{ o.fim }}</span>
              }
              @if (g.ocorrencias.length > 3) { <span class="duplicado-oc">… e mais {{ g.ocorrencias.length - 3 }}</span> }
            </div>
          }
        </div>
        <div class="git-detalhe-acoes">
          <button class="botao" [disabled]="s.procurando()" (click)="s.procurar()">↻ procurar de novo <kbd>r</kbd></button>
          <button class="botao" [disabled]="!grupo()" (click)="extrair()">extrair com a IA <kbd>a</kbd></button>
        </div>
        <div class="problemas-rodape suave"><span><span class="destaque-texto">j k</span> andar</span><span><span class="destaque-texto">tab</span> outro lugar</span><span><span class="destaque-texto">⏎</span> abrir</span><span><span class="destaque-texto">esc</span> fechar</span></div>
      </section>
    </div>
  `,
})
export class TelaDuplicadoComponent {
  protected readonly s = inject(DuplicadoService);
  private readonly layout = inject(LayoutService);
  private readonly raiz = viewChild.required<ElementRef<HTMLDivElement>>('raiz');
  private readonly listaEl = viewChild.required<ElementRef<HTMLDivElement>>('lista');

  protected readonly sel = signal(0);
  /** Qual lugar do trecho fica à esquerda (tab troca). */
  protected readonly lado = signal(0);
  private readonly textos = signal(new Map<string, string[]>());

  protected readonly grupo = computed(() => this.s.grupos()[this.sel()] ?? null);

  protected readonly par = computed(() => {
    const g = this.grupo();
    if (!g || g.ocorrencias.length < 2) return null;
    const a = g.ocorrencias[this.lado() % g.ocorrencias.length];
    const b = g.ocorrencias[(this.lado() + 1) % g.ocorrencias.length];
    const ta = this.textos().get(a.caminho);
    const tb = this.textos().get(b.caminho);
    if (!ta || !tb) return null;
    const difA = new Set<number>();
    const difB = new Set<number>();
    a.linhas.forEach((n, i) => {
      const m = b.linhas[i];
      if (m !== undefined && ta[n - 1]?.trim() !== tb[m - 1]?.trim()) {
        difA.add(n);
        difB.add(m);
      }
    });
    const montar = (o: OcorrenciaDuplicada, t: string[], dif: Set<number>): LinhaLado[] => {
      const linhas: LinhaLado[] = [];
      for (let n = Math.max(1, o.inicio - CONTEXTO); n <= Math.min(t.length, o.fim + CONTEXTO); n++) {
        linhas.push({ numero: n, html: colorir(t[n - 1].replace(/\t/g, '    ')), dup: n >= o.inicio && n <= o.fim, dif: dif.has(n) });
      }
      return linhas;
    };
    return { a: { o: a, linhas: montar(a, ta, difA) }, b: { o: b, linhas: montar(b, tb, difB) } };
  });

  constructor() {
    effect(() => {
      if (this.layout.tela() === 'duplicado') untracked(() => queueMicrotask(() => this.raiz().nativeElement.focus()));
    });
    effect(() => {
      this.s.resultado();
      untracked(() => {
        this.sel.set(0);
        this.lado.set(0);
        this.textos.set(new Map());
      });
    });
    // Lê os arquivos do trecho escolhido (uma vez por arquivo).
    effect(() => {
      const g = this.grupo();
      if (!g) return;
      for (const o of g.ocorrencias.slice(0, 6)) {
        if (untracked(() => this.textos().has(o.caminho))) continue;
        void ponte.lerArquivo(o.caminho).then(
          (t) => this.textos.update((m) => new Map(m).set(o.caminho, t.split(/\r?\n/))),
          () => this.textos.update((m) => new Map(m).set(o.caminho, [])),
        );
      }
    });
  }

  protected nome(rel: string): string {
    return rel.slice(rel.lastIndexOf('/') + 1);
  }

  protected escolher(n: number): void {
    this.sel.set(n);
    this.lado.set(0);
    setTimeout(() => this.listaEl().nativeElement.querySelector('.duplicado-grupo.sel')?.scrollIntoView({ block: 'nearest' }));
  }

  protected abrirLinha(o: OcorrenciaDuplicada, linha: number): void {
    this.s.abrir({ ...o, inicio: linha });
  }

  protected extrair(): void {
    const g = this.grupo();
    if (g) void this.s.extrairComIa(g);
  }

  protected teclar(e: KeyboardEvent): void {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const g = this.grupo();
    const n = this.s.grupos().length;
    const k = e.key;
    if (k === 'Escape') this.s.fechar();
    else if (k === 'j' || k === 'ArrowDown') this.escolher(Math.min(n - 1, this.sel() + 1));
    else if (k === 'k' || k === 'ArrowUp') this.escolher(Math.max(0, this.sel() - 1));
    else if (k === 'Tab' && g) this.lado.set((this.lado() + 1) % g.ocorrencias.length);
    else if (k === 'Enter' && g) this.s.abrir(g.ocorrencias[this.lado() % g.ocorrencias.length]);
    else if (k === 'r') void this.s.procurar();
    else if (k === 'a') this.extrair();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
