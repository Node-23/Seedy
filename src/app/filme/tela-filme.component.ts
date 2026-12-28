import { Component, computed, DestroyRef, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { LayoutService } from '../layout/layout.service';
import { ArquivoDoFilme } from '../nucleo/ponte';
import { CommitDoFilme, contar, CORES_DOS_RAMOS, Filme, PASSO_NO_DIA } from './filme';
import { FilmeService, LIMITE_DO_FILME } from './filme.service';

/** Velocidades, em commits por segundo. */
const VELOCIDADES = [0.5, 1, 2, 4, 8, 16, 32, 64, 128];
/** Espaço entre commits, entre linhas e entre dias (no modo "por dia"), no mundo. */
const DX = 66;
const ESPACO_LINHA = 92;
const TOPO = 70;
const BALDES = 120;
/** Transparência dos commits à frente do atual, com a árvore travada. */
const FRENTE = 0.4;

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const dataCurta = (ms: number) => {
  const d = new Date(ms);
  return `${d.getDate()} ${MESES[d.getMonth()]}`;
};
const dataLonga = (ms: number) => {
  const d = new Date(ms);
  return `${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const mesAno = (ms: number) => {
  const d = new Date(ms);
  return `${MESES[d.getMonth()]} ${d.getFullYear()}`;
};

/** Tela do histórico em filme (mockup 63). */
@Component({
  selector: 'sd-tela-filme',
  template: `
    <div class="filme-tela" tabindex="0" #raiz (keydown)="teclar($event)">
      <div class="filme-esquerda">
        <div class="painel filme-controles">
          <span class="rotulo">HISTÓRICO</span>
          <span class="espaco"></span>
          <button class="botao" [class.ligado]="tocando()" (click)="alternarTocar()">{{ tocando() ? '❚❚ pausar' : '▶ tocar' }} <kbd>espaço</kbd></button>
          <span class="filme-velocidade"><kbd (click)="mudarVelocidade(-1)">−</kbd> {{ velocidadeTexto() }} <kbd (click)="mudarVelocidade(1)">+</kbd></span>
          <button class="botao" [class.ligado]="porDia()" (click)="porDia.set(!porDia())">por dia <kbd>e</kbd></button>
          <button class="botao" [class.ligado]="suave()" (click)="suave.set(!suave())">câmera suave <kbd>s</kbd></button>
          <button class="botao" [class.ligado]="travada()" (click)="alternarTrava()" title="travada, a árvore guarda o que já apareceu: voltar não apaga os commits da frente">travar <kbd>t</kbd></button>
          <button class="botao" (click)="s.trocarBranches()">branches: {{ s.todas() ? 'todas' : 'a atual' }} <kbd>b</kbd></button>
        </div>
        <div class="painel filme-palco" #palco>
          <canvas #tela (wheel)="rolar($event)" (pointerdown)="agarrar($event)" (dblclick)="escolherNoPonto($event)"></canvas>
          @if (s.carregando()) {
            <div class="filme-aviso suave">lendo o histórico do git…</div>
          } @else if (s.erro(); as e) {
            <div class="filme-aviso erro-texto">{{ e }}</div>
          } @else if (!total()) {
            <div class="filme-aviso suave">o projeto não tem commits (ou não é um repositório git)</div>
          }
        </div>
        <div class="painel filme-linha-tempo">
          <div class="filme-barras" (click)="irParaData($event)">
            @for (b of baldes(); track $index) {
              <b [class.ja]="$index <= baldeAtual()" [style.height.px]="b"></b>
            }
            @if (total()) { <span class="filme-cabeca" [style.left.%]="cabeca()"></span> }
          </div>
          <div class="filme-datas suave">
            <span>{{ inicioTexto() }}</span><span class="espaco"></span>
            <span class="destaque-texto">{{ commitAtual() ? dataCurtaAno(commitAtual()!.data) : '' }}</span><span class="espaco"></span>
            <span>{{ fimTexto() }}</span>
          </div>
        </div>
      </div>

      <section class="painel filme-lateral" aria-label="Agora">
        <div class="painel-faixa">
          <span class="jvm-titulo"><span class="rotulo">AGORA</span>@if (total()) {<span class="suave">commit {{ (atual() + 1).toLocaleString('pt-BR') }} de {{ total().toLocaleString('pt-BR') }}</span>}</span>
          @if (truncado()) { <span class="suave filme-truncado">últimos {{ limite.toLocaleString('pt-BR') }}</span> }
        </div>
        @if (commitAtual(); as c) {
          <div class="filme-sec">
            <span class="suave">{{ c.curto }}@if (c.pais.length > 1) { · merge de {{ c.pais.length }} pais }</span><br />
            <b>{{ c.autor }}</b><span class="suave">&nbsp;· {{ dataLonga(c.data) }}</span>
            @if (c.refs.length) { <br /><span class="filme-refs">@for (r of c.refs; track r) {<span class="git-ref">{{ r }}</span>}</span> }
          </div>
          <div class="filme-sec filme-mensagem">{{ c.mensagem }}</div>
          <div class="filme-sec filme-arquivos">
            <span class="rotulo">ARQUIVOS</span>
            @for (a of arquivos().slice(0, 12); track a.relativo; let i = $index) {
              <span class="filme-arquivo" [class.sel]="i === arquivoSel()" [title]="a.relativo" (click)="arquivoSel.set(i)" (dblclick)="diff()">
                <span class="git-letra" [attr.data-letra]="a.letra">{{ a.letra }}</span><span class="filme-nome">{{ nome(a.relativo) }}</span>
                <span class="git-mais">+{{ a.mais }}</span><span class="git-menos">−{{ a.menos }}</span>
              </span>
            } @empty {
              <span class="suave">{{ lendoArquivos() ? 'lendo…' : 'nenhum arquivo mudou' }}</span>
            }
            @if (arquivos().length > 12) { <span class="suave">… e mais {{ arquivos().length - 12 }}</span> }
          </div>
        }
        <div class="filme-ramos">
          @if (contagens().length) { <div class="filme-ramo cab"><span>BRANCHES</span><span>commits</span><span>deu</span><span>recebeu</span></div> }
          @for (r of contagens().slice(0, 10); track r.ramo) {
            <div class="filme-ramo" [class.on]="commitAtual()?.ramo === r.ramo">
              <span class="filme-ramo-nome"><i [style.background]="corDoRamo(r.ramo)"></i>{{ nomeDoRamo(r.ramo) }}</span>
              <span>{{ r.commits }}</span><span>{{ r.deu }}</span><span>{{ r.recebeu }}</span>
            </div>
          }
        </div>
        <div class="git-detalhe-acoes">
          <button class="botao" [disabled]="!commitAtual()" (click)="s.verNoGit(atual())">ver no Git <kbd>⏎</kbd></button>
          <button class="botao" [disabled]="!arquivos().length" (click)="diff()">diff <kbd>d</kbd></button>
        </div>
      </section>
    </div>
  `,
})
export class TelaFilmeComponent {
  protected readonly s = inject(FilmeService);
  private readonly layout = inject(LayoutService);
  private readonly raiz = viewChild.required<ElementRef<HTMLDivElement>>('raiz');
  private readonly palco = viewChild.required<ElementRef<HTMLDivElement>>('palco');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('tela');
  protected readonly limite = LIMITE_DO_FILME;

  protected readonly tocando = signal(true);
  protected readonly velocidade = signal(3);
  protected readonly porDia = signal(false);
  protected readonly suave = signal(true);
  /** Travada: a árvore fica até o commit mais adiante que já apareceu, e voltar não apaga os da frente. */
  protected readonly travada = signal(false);
  private alcance = 0;
  /** O commit que está entrando agora (os anteriores já estão na tela). */
  protected readonly atual = signal(0);
  protected readonly arquivos = signal<ArquivoDoFilme[]>([]);
  protected readonly lendoArquivos = signal(false);
  protected readonly arquivoSel = signal(0);

  /** Posição contínua do filme (em commits). */
  private pos = 0;
  private chegada = 0;
  private cam = { x: -200, y: 0, zoom: 1 };
  private livre = false;
  private cores = new Map<string, string>();
  private coresLidas = 0;

  protected readonly total = computed(() => this.s.filme()?.commits.length ?? 0);
  protected readonly truncado = computed(() => this.total() >= LIMITE_DO_FILME);
  protected readonly commitAtual = computed(() => this.s.filme()?.commits[this.atual()] ?? null);
  protected readonly contagens = computed(() => {
    const f = this.s.filme();
    return f ? contar(f, this.atual()) : [];
  });
  protected readonly velocidadeTexto = computed(() => {
    const v = VELOCIDADES[this.velocidade()];
    return `${v.toLocaleString('pt-BR')} commit${v === 1 ? '' : 's'}/s`;
  });
  private readonly faixaDeDatas = computed(() => {
    const cs = this.s.filme()?.commits ?? [];
    let min = Infinity;
    let max = -Infinity;
    for (const c of cs) {
      min = Math.min(min, c.data);
      max = Math.max(max, c.data);
    }
    return cs.length ? { min, max: Math.max(max, min + 1) } : null;
  });
  protected readonly baldes = computed(() => {
    const f = this.faixaDeDatas();
    const cs = this.s.filme()?.commits ?? [];
    if (!f) return [];
    const n = new Array<number>(BALDES).fill(0);
    for (const c of cs) n[Math.min(BALDES - 1, Math.floor(((c.data - f.min) / (f.max - f.min)) * BALDES))]++;
    const maior = Math.max(...n, 1);
    return n.map((x) => (x ? 3 + Math.round((x / maior) * 23) : 1));
  });
  protected readonly cabeca = computed(() => {
    const f = this.faixaDeDatas();
    const c = this.commitAtual();
    return f && c ? ((c.data - f.min) / (f.max - f.min)) * 100 : 0;
  });
  protected readonly baldeAtual = computed(() => Math.floor((this.cabeca() / 100) * BALDES));
  protected readonly inicioTexto = computed(() => (this.faixaDeDatas() ? mesAno(this.faixaDeDatas()!.min) : ''));
  protected readonly fimTexto = computed(() => (this.faixaDeDatas() ? mesAno(this.faixaDeDatas()!.max) : ''));

  protected readonly dataLonga = dataLonga;
  protected dataCurtaAno(ms: number): string {
    return `${dataCurta(ms)} ${new Date(ms).getFullYear()}`;
  }

  constructor() {
    effect(() => {
      if (this.layout.tela() === 'filme') untracked(() => queueMicrotask(() => this.raiz().nativeElement.focus()));
    });
    // Filme novo: começa do início, tocando.
    effect(() => {
      this.s.filme();
      untracked(() => {
        this.pos = 0;
        this.atual.set(0);
        this.alcance = 0;
        this.chegada = performance.now();
        this.cam = { x: -200, y: 0, zoom: this.cam.zoom };
        this.livre = false;
        this.tocando.set(true);
      });
    });
    // Arquivos do commit atual, depois que ele para de mudar (no filme rápido, só quando pausa).
    let espera: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      const i = this.atual();
      this.s.filme();
      const rapido = this.tocando() && VELOCIDADES[this.velocidade()] > 4;
      clearTimeout(espera);
      if (rapido) return;
      this.lendoArquivos.set(true);
      espera = setTimeout(async () => {
        const lista = await this.s.arquivos(i);
        if (this.atual() !== i) return;
        this.arquivos.set(lista);
        this.arquivoSel.set(0);
        this.lendoArquivos.set(false);
      }, 120);
    });

    let quadro = 0;
    let antes = performance.now();
    const laco = (agora: number) => {
      const dt = Math.min(0.1, (agora - antes) / 1000);
      antes = agora;
      if (this.layout.tela() === 'filme') this.desenhar(dt, agora);
      quadro = requestAnimationFrame(laco);
    };
    quadro = requestAnimationFrame(laco);
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(quadro));
  }

  // ---------- mundo ----------

  private xDe(c: CommitDoFilme, i: number): number {
    return this.porDia() ? c.xDia : i * DX;
  }

  private yDe(f: Filme, c: CommitDoFilme): number {
    return TOPO + f.ramos[c.ramo].linha * ESPACO_LINHA;
  }

  private cor(nome: string): string {
    return this.cores.get(nome) ?? '#888';
  }

  protected corDoRamo(r: number): string {
    const f = this.s.filme();
    return `var(${CORES_DOS_RAMOS[f?.ramos[r]?.cor ?? 0]})`;
  }

  protected nomeDoRamo(r: number): string {
    return this.s.filme()?.ramos[r]?.nome ?? '';
  }

  protected nome(rel: string): string {
    return rel.slice(rel.lastIndexOf('/') + 1);
  }

  private lerCores(agora: number): void {
    if (agora - this.coresLidas < 500 && this.cores.size) return;
    this.coresLidas = agora;
    const st = getComputedStyle(document.documentElement);
    for (const n of [...CORES_DOS_RAMOS, '--painel-elevado', '--painel', '--selecao', '--borda', '--sombra', '--texto', '--texto-suave', '--fundo'])
      this.cores.set(n, st.getPropertyValue(n).trim() || '#888');
  }

  /** Primeiro índice com x ≥ `x` (os x só crescem). */
  private indiceEm(f: Filme, x: number): number {
    if (!this.porDia()) return Math.max(0, Math.floor(x / DX));
    let a = 0;
    let b = f.commits.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (this.xDe(f.commits[m], m) < x) a = m + 1;
      else b = m;
    }
    return a;
  }

  // ---------- desenho ----------

  private desenhar(dt: number, agora: number): void {
    const cv = this.canvas().nativeElement;
    const caixa = this.palco().nativeElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.floor(caixa.width));
    const H = Math.max(1, Math.floor(caixa.height));
    if (cv.width !== W * dpr || cv.height !== H * dpr) {
      cv.width = W * dpr;
      cv.height = H * dpr;
      cv.style.width = W + 'px';
      cv.style.height = H + 'px';
    }
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.lerCores(agora);
    const f = this.s.filme();
    const fundo = this.cor('--painel-elevado');
    ctx.fillStyle = fundo;
    ctx.fillRect(0, 0, W, H);
    const z = this.cam.zoom;

    // Andar do filme.
    const n = f?.commits.length ?? 0;
    if (f && n) {
      if (this.tocando()) {
        this.pos = Math.min(n - 1, this.pos + VELOCIDADES[this.velocidade()] * dt);
        if (this.pos >= n - 1) this.tocando.set(false);
      }
      const i = Math.floor(this.pos);
      if (i !== this.atual()) {
        this.atual.set(i);
        this.chegada = agora;
      }
    }
    const atual = this.atual();
    if (this.travada()) this.alcance = Math.max(this.alcance, atual);
    /** Até onde a árvore aparece: o commit atual, ou o mais adiante já visto com a árvore travada. */
    const fim = this.travada() ? Math.min(this.alcance, n - 1) : atual;

    // Câmera: o commit atual a 62% da largura; a altura segue a linha dele quando não cabe tudo.
    if (f && n && !this.livre) {
      const c = f.commits[atual];
      const alvoX = this.xDe(c, atual) - (W / z) * 0.62;
      const alturaTotal = TOPO * 2 + (f.linhas - 1) * ESPACO_LINHA;
      const alvoY = alturaTotal * z <= H ? -(H / z - alturaTotal) / 2 : Math.min(Math.max(this.yDe(f, c) - (H / z) * 0.45, 0), alturaTotal - H / z);
      const k = 1 - Math.exp(-dt * (this.suave() ? 1.6 : 7));
      this.cam.x += (alvoX - this.cam.x) * k;
      this.cam.y += (alvoY - this.cam.y) * (1 - Math.exp(-dt * (this.suave() ? 1.2 : 5)));
    }
    const sx = (x: number) => (x - this.cam.x) * z;
    const sy = (y: number) => (y - this.cam.y) * z;

    // Quadriculado de planta.
    const passo = 28 * z;
    ctx.strokeStyle = this.cor('--selecao');
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = -(((this.cam.x * z) % passo) + passo) % passo; x < W; x += passo) {
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, H);
    }
    for (let y = -(((this.cam.y * z) % passo) + passo) % passo; y < H; y += passo) {
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(W, Math.round(y) + 0.5);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (!f || !n) return;

    const familia = getComputedStyle(cv).fontFamily;
    const i0 = Math.max(0, this.indiceEm(f, this.cam.x - 200 / z) - 1);
    const i1 = Math.min(fim, this.indiceEm(f, this.cam.x + W / z + 200 / z) + 40);
    // Entrada do commit novo: rápida, para acabar antes do próximo mesmo no filme acelerado.
    const t = Math.min(1, (agora - this.chegada) / Math.min(220, 900 / VELOCIDADES[this.velocidade()]));

    // Guias das linhas que têm uma branch viva agora.
    const vivas = this.ramosNaTela(f, i0, i1, fim);
    ctx.setLineDash([2 * z, 6 * z]);
    ctx.lineWidth = 2 * z;
    for (const [linha, r] of vivas) {
      ctx.strokeStyle = this.cor(CORES_DOS_RAMOS[f.ramos[r].cor]);
      ctx.globalAlpha = 0.12;
      const y = sy(TOPO + linha * ESPACO_LINHA);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // No modo "por dia", a data no começo de cada dia.
    if (this.porDia()) {
      ctx.font = `10.5px ${familia}`;
      ctx.lineWidth = 1;
      for (let i = i0; i <= i1; i++) {
        const c = f.commits[i];
        if (c.noDia) continue;
        const x = sx(c.xDia) - (PASSO_NO_DIA * z) / 2 - 8 * z;
        if (x < -60 || x > W) continue;
        ctx.strokeStyle = this.cor('--selecao');
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, 22);
        ctx.lineTo(Math.round(x) + 0.5, H);
        ctx.stroke();
        ctx.fillStyle = this.cor('--texto-suave');
        ctx.fillText(dataCurta(c.data), x + 4, 16);
      }
    }

    // Ligações (de cada pai até o filho).
    ctx.lineWidth = 2.5 * z;
    for (let i = i0; i <= i1; i++) {
      const c = f.commits[i];
      const x = sx(this.xDe(c, i));
      const y = sy(this.yDe(f, c));
      c.pais.forEach((p, k) => {
        const cp = f.commits[p];
        const px = sx(this.xDe(cp, p));
        const py = sy(this.yDe(f, cp));
        // Merge: a cor da branch que veio; saída de branch: a cor da nova.
        const ramo = k > 0 ? cp.ramo : c.ramo;
        ctx.strokeStyle = this.cor(CORES_DOS_RAMOS[f.ramos[ramo].cor]);
        ctx.globalAlpha = i === atual ? t : i > atual ? FRENTE : 1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        if (Math.abs(py - y) < 1) ctx.lineTo(x, y);
        else {
          // Reto na linha do pai e a curva só no fim, para não cruzar as outras linhas na diagonal.
          const fx = Math.max(px, x - 90 * z);
          ctx.lineTo(fx, py);
          ctx.bezierCurveTo(fx + (x - fx) * 0.5, py, fx + (x - fx) * 0.5, y, x, y);
        }
        ctx.stroke();
      });
    }
    ctx.globalAlpha = 1;

    // Commits.
    ctx.font = `${Math.max(8, 9.5 * z)}px ${familia}`;
    ctx.textAlign = 'center';
    for (let i = i0; i <= i1; i++) {
      const c = f.commits[i];
      const x = sx(this.xDe(c, i));
      const y = sy(this.yDe(f, c));
      if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue;
      const cor = this.cor(CORES_DOS_RAMOS[f.ramos[c.ramo].cor]);
      const merge = c.pais.length > 1;
      const frente = i > atual;
      const raio = (merge ? 7 : 6) * z * (i === atual ? 0.4 + 0.6 * t : 1);
      if (i === atual) {
        ctx.strokeStyle = this.cor('--destaque');
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 6 * z;
        ctx.beginPath();
        ctx.arc(x, y, 16 * z, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.globalAlpha = frente ? FRENTE : 1;
      ctx.beginPath();
      ctx.arc(x, y, raio, 0, Math.PI * 2);
      ctx.fillStyle = merge ? fundo : cor;
      ctx.fill();
      ctx.strokeStyle = cor;
      ctx.lineWidth = 3 * z;
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (!this.porDia() && z >= 0.75 && (i < atual - 2 || i > atual + 2)) {
        ctx.fillStyle = this.cor('--texto-suave');
        ctx.globalAlpha = frente ? 0.7 * FRENTE : 0.7;
        ctx.fillText(c.curto.slice(0, 5), x, y + 22 * z);
        ctx.globalAlpha = 1;
      }
    }
    ctx.textAlign = 'left';

    // Cartões: o atual em destaque e os dois anteriores apagados (um anterior que cairia em cima de
    // outro cartão não aparece).
    const c = f.commits[atual];
    const ocupados = [this.cartao(ctx, familia, c, sx(this.xDe(c, atual)), sy(this.yDe(f, c)), W, H, true, 0, true)];
    const antigos: { c: CommitDoFilme; x: number; y: number; alfa: number }[] = [];
    for (const k of [1, 2]) {
      const j = atual - k;
      if (j < 0) continue;
      const a = f.commits[j];
      const x = sx(this.xDe(a, j));
      const y = sy(this.yDe(f, a));
      const r = this.cartao(ctx, familia, a, x, y, W, H, false, 0, true);
      if (ocupados.some((o) => r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h)) continue;
      ocupados.push(r);
      antigos.push({ c: a, x, y, alfa: 0.55 - (k - 1) * 0.15 });
    }
    for (const a of antigos.reverse()) this.cartao(ctx, familia, a.c, a.x, a.y, W, H, false, a.alfa);
    this.cartao(ctx, familia, c, sx(this.xDe(c, atual)), sy(this.yDe(f, c)), W, H, true, 0.5 + 0.5 * t);

    // Nomes das branches à esquerda.
    ctx.font = `11px ${familia}`;
    for (const [linha, r] of vivas) {
      const y = sy(TOPO + linha * ESPACO_LINHA);
      if (y < 8 || y > H - 8) continue;
      const nome = f.ramos[r].nome;
      const w = Math.min(220, ctx.measureText(nome).width + 34);
      ctx.fillStyle = this.cor('--fundo');
      ctx.strokeStyle = this.cor('--borda');
      ctx.lineWidth = 2;
      this.caixa(ctx, -4, y - 11, w, 22, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = this.cor(CORES_DOS_RAMOS[f.ramos[r].cor]);
      ctx.beginPath();
      ctx.arc(12, y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = this.cor('--texto');
      ctx.fillText(this.cortar(ctx, nome, w - 32), 24, y + 4);
    }
  }

  /** Por linha, a branch que está nela agora (ou, se nenhuma, a última que passou na janela). */
  private ramosNaTela(f: Filme, i0: number, i1: number, fim: number): Map<number, number> {
    const agora = this.atual();
    const m = new Map<number, number>();
    const nota = (k: number) => {
      const r = f.ramos[k];
      return r.inicio <= agora && r.fim >= agora ? Infinity : r.inicio;
    };
    f.ramos.forEach((r, k) => {
      if (r.primeiro > fim || r.inicio > i1 || r.fim < i0) return;
      const antes = m.get(r.linha);
      if (antes === undefined || nota(antes) < nota(k)) m.set(r.linha, k);
    });
    return m;
  }

  /** Desenha o cartão do commit (ou só mede, com `medir`) e devolve onde ele fica. */
  private cartao(ctx: CanvasRenderingContext2D, familia: string, c: CommitDoFilme, x: number, y: number, W: number, H: number, atual: boolean, alfa: number, medir = false): { x: number; y: number; w: number; h: number } {
    const largura = atual ? 300 : 190;
    const linhas: { texto: string; tipo: 'cab' | 'titulo' | 'corpo' | 'pe' }[] = [{ texto: `${c.curto} · ${c.autor} · ${atual ? dataLonga(c.data) : dataCurta(c.data)}`, tipo: 'cab' }];
    ctx.font = `bold 11px ${familia}`;
    linhas.push({ texto: this.cortar(ctx, c.assunto, largura - 22), tipo: 'titulo' });
    if (atual) {
      ctx.font = `11px ${familia}`;
      const corpo = c.mensagem.split('\n').slice(1).join(' ').trim();
      for (const l of this.quebrar(ctx, corpo, largura - 22).slice(0, 2)) linhas.push({ texto: l, tipo: 'corpo' });
      const a = this.arquivos();
      if (a.length && this.commitAtual() === c) {
        const mais = a.reduce((s, x) => s + x.mais, 0);
        const menos = a.reduce((s, x) => s + x.menos, 0);
        linhas.push({ texto: `${a.length} arquivo${a.length === 1 ? '' : 's'} · +${mais} −${menos}`, tipo: 'pe' });
      }
    }
    const altura = 16 + linhas.length * 16;
    let cx = atual ? x - largura + 50 : x - 40;
    cx = Math.max(8, Math.min(cx, W - largura - 8));
    let cy = atual ? y - altura - 26 : y + 22;
    if (cy < 6) cy = y + 26;
    if (cy + altura > H - 6) cy = y - altura - 22;
    const caixa = { x: cx, y: cy, w: largura, h: altura };
    if (medir) return caixa;
    ctx.globalAlpha = Math.max(0, alfa);
    ctx.fillStyle = this.cor('--painel');
    ctx.strokeStyle = atual ? this.cor('--destaque') : this.cor('--borda');
    ctx.lineWidth = 2;
    if (atual) {
      ctx.fillStyle = this.cor('--sombra');
      this.caixa(ctx, cx + 3, cy + 3, largura, altura, 10);
      ctx.fill();
      ctx.fillStyle = this.cor('--painel');
    }
    this.caixa(ctx, cx, cy, largura, altura, 10);
    ctx.fill();
    ctx.stroke();
    linhas.forEach((l, k) => {
      ctx.font = `${l.tipo === 'titulo' ? 'bold ' : ''}${l.tipo === 'cab' || l.tipo === 'pe' ? 10.5 : 11}px ${familia}`;
      ctx.fillStyle = l.tipo === 'cab' || l.tipo === 'pe' ? this.cor('--texto-suave') : this.cor('--texto');
      ctx.fillText(l.tipo === 'cab' ? this.cortar(ctx, l.texto, largura - 22) : l.texto, cx + 11, cy + 20 + k * 16);
    });
    ctx.globalAlpha = 1;
    return caixa;
  }

  private caixa(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  private cortar(ctx: CanvasRenderingContext2D, texto: string, largura: number): string {
    if (ctx.measureText(texto).width <= largura) return texto;
    let a = 0;
    let b = texto.length;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (ctx.measureText(texto.slice(0, m) + '…').width <= largura) a = m;
      else b = m - 1;
    }
    return texto.slice(0, a) + '…';
  }

  private quebrar(ctx: CanvasRenderingContext2D, texto: string, largura: number): string[] {
    const linhas: string[] = [];
    let linha = '';
    for (const p of texto.split(/\s+/).filter(Boolean)) {
      const teste = linha ? linha + ' ' + p : p;
      if (ctx.measureText(teste).width > largura && linha) {
        linhas.push(linha);
        linha = p;
        if (linhas.length >= 2) break;
      } else linha = teste;
    }
    if (linha && linhas.length < 2) linhas.push(linha);
    return linhas.map((l) => this.cortar(ctx, l, largura));
  }

  // ---------- comandos ----------

  protected alternarTocar(): void {
    if (!this.tocando() && this.atual() >= this.total() - 1) this.irPara(0);
    this.livre = false;
    this.tocando.update((t) => !t);
  }

  protected alternarTrava(): void {
    this.alcance = this.atual();
    this.travada.update((v) => !v);
  }

  protected mudarVelocidade(d: number): void {
    this.velocidade.update((v) => Math.max(0, Math.min(VELOCIDADES.length - 1, v + d)));
  }

  private irPara(i: number): void {
    const n = this.total();
    if (!n) return;
    this.pos = Math.max(0, Math.min(n - 1, i));
    this.atual.set(Math.floor(this.pos));
    this.chegada = performance.now() - 400;
    this.livre = false;
  }

  private passo(d: number): void {
    this.tocando.set(false);
    this.irPara(this.atual() + d);
  }

  private pularDia(d: number): void {
    const f = this.s.filme();
    if (!f) return;
    this.tocando.set(false);
    const dia = f.commits[this.atual()].dia;
    let i = this.atual();
    if (d > 0) while (i < f.commits.length - 1 && f.commits[i].dia === dia) i++;
    else {
      while (i > 0 && f.commits[i].dia === dia) i--;
      const anterior = f.commits[i].dia;
      while (i > 0 && f.commits[i - 1].dia === anterior) i--;
    }
    this.irPara(i);
  }

  protected irParaData(e: MouseEvent): void {
    const f = this.faixaDeDatas();
    const cs = this.s.filme()?.commits;
    if (!f || !cs) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const alvo = f.min + ((e.clientX - r.left) / r.width) * (f.max - f.min);
    const i = cs.findIndex((c) => c.data >= alvo);
    this.tocando.set(false);
    this.irPara(i < 0 ? cs.length - 1 : i);
    this.raiz().nativeElement.focus();
  }

  protected diff(): void {
    const a = this.arquivos()[this.arquivoSel()];
    if (a) void this.s.diff(this.atual(), a);
  }

  protected rolar(e: WheelEvent): void {
    e.preventDefault();
    const r = this.canvas().nativeElement.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const antes = this.cam.zoom;
    const z = Math.max(0.35, Math.min(2, antes * Math.exp(-e.deltaY * 0.0015)));
    // O ponto embaixo do mouse fica no lugar.
    this.cam.x += mx / antes - mx / z;
    this.cam.y += my / antes - my / z;
    this.cam.zoom = z;
  }

  protected agarrar(e: PointerEvent): void {
    const cv = this.canvas().nativeElement;
    cv.setPointerCapture(e.pointerId);
    let ux = e.clientX;
    let uy = e.clientY;
    let mexeu = false;
    const mover = (m: PointerEvent) => {
      const dx = m.clientX - ux;
      const dy = m.clientY - uy;
      if (!mexeu && Math.abs(dx) + Math.abs(dy) < 4) return;
      mexeu = true;
      this.livre = true;
      this.cam.x -= dx / this.cam.zoom;
      this.cam.y -= dy / this.cam.zoom;
      ux = m.clientX;
      uy = m.clientY;
    };
    const soltar = () => {
      cv.removeEventListener('pointermove', mover);
      cv.removeEventListener('pointerup', soltar);
    };
    cv.addEventListener('pointermove', mover);
    cv.addEventListener('pointerup', soltar);
  }

  /** Duplo clique num commit: vai para ele. */
  protected escolherNoPonto(e: MouseEvent): void {
    const f = this.s.filme();
    if (!f) return;
    const r = this.canvas().nativeElement.getBoundingClientRect();
    const x = (e.clientX - r.left) / this.cam.zoom + this.cam.x;
    const y = (e.clientY - r.top) / this.cam.zoom + this.cam.y;
    let melhor = -1;
    let dist = 24 * 24;
    for (let i = Math.max(0, this.indiceEm(f, x - 40) - 2); i <= this.atual() && i < f.commits.length; i++) {
      const c = f.commits[i];
      const cx = this.xDe(c, i);
      if (cx > x + 40) break;
      const d = (cx - x) ** 2 + (this.yDe(f, c) - y) ** 2;
      if (d < dist) {
        dist = d;
        melhor = i;
      }
    }
    if (melhor >= 0) {
      this.tocando.set(false);
      this.irPara(melhor);
    }
  }

  protected teclar(e: KeyboardEvent): void {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const k = e.key;
    const n = this.arquivos().length;
    if (k === 'Escape') this.s.fechar();
    else if (k === ' ') this.alternarTocar();
    else if (k === 'ArrowRight') this.passo(1);
    else if (k === 'ArrowLeft') this.passo(-1);
    else if (k === ']') this.pularDia(1);
    else if (k === '[') this.pularDia(-1);
    else if (k === '+' || k === '=') this.mudarVelocidade(1);
    else if (k === '-' || k === '_') this.mudarVelocidade(-1);
    else if (k === '0' || k === 'Home') {
      this.tocando.set(false);
      this.irPara(0);
    } else if (k === '$' || k === 'End') {
      this.tocando.set(false);
      this.irPara(this.total() - 1);
    } else if (k === 'e') this.porDia.update((v) => !v);
    else if (k === 's') this.suave.update((v) => !v);
    else if (k === 't') this.alternarTrava();
    else if (k === 'b') void this.s.trocarBranches();
    else if (k === 'Enter') this.s.verNoGit(this.atual());
    else if (k === 'd') this.diff();
    else if (k === 'j' && n) this.arquivoSel.set(Math.min(n - 1, this.arquivoSel() + 1));
    else if (k === 'k' && n) this.arquivoSel.set(Math.max(0, this.arquivoSel() - 1));
    else if (k === 'c') this.livre = false;
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
