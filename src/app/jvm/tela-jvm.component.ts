import { Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { LayoutService } from '../layout/layout.service';
import { MenuService } from '../menu/menu.service';
import { FrameJvm, FramePerfil, LockJvm, MetodoQuente, ThreadJvm } from '../nucleo/ponte';
import { JvmService } from './jvm.service';

type Grupo = 'bloqueadas' | 'rodando' | 'esperando' | 'vm';
const NOMES_DOS_GRUPOS: Record<Grupo, string> = { bloqueadas: 'BLOQUEADAS', rodando: 'RODANDO', esperando: 'ESPERANDO', vm: 'DA VM' };

type LinhaDaPilha = { tipo: 'frame'; frame: FrameJvm; projeto: boolean; daClasse: boolean } | { tipo: 'escondidos'; n: number; deQuem: string };
type FiltroDeClasses = 'cresceu' | 'maior' | 'projeto';

const MB = 1024 * 1024;

/** Nome curto de quem tem os frames escondidos, pelo pacote que mais aparece. */
function deQuem(frames: FrameJvm[]): string {
  const conta = new Map<string, number>();
  for (const f of frames) {
    const c = f.classe;
    const k = /^org\.springframework\./.test(c) ? 'do Spring'
      : /^(io\.undertow|org\.jboss|org\.wildfly|org\.apache\.(catalina|coyote|tomcat)|jakarta\.servlet|javax\.servlet|org\.xnio)\./.test(c) ? 'do servidor'
      : /^(java|javax|jdk|sun|com\.sun)\./.test(c) ? 'do Java'
      : /^(org\.hibernate|jakarta\.persistence|com\.zaxxer)\./.test(c) ? 'do Hibernate'
      : 'de bibliotecas';
    conta.set(k, (conta.get(k) ?? 0) + 1);
  }
  return [...conta.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'de bibliotecas';
}

/** `com.x.Feira$Item` → `Feira.java` (o arquivo provável, para mostrar). */
function classeArquivo(classe: string): string {
  const fora = classe.split('$')[0];
  return `${fora.slice(fora.lastIndexOf('.') + 1)}.java`;
}

function simples(classe: string): string {
  return classe.slice(classe.lastIndexOf('.') + 1);
}

function hhmmss(ms: number, segundos = true): string {
  return new Date(ms).toLocaleTimeString('pt-BR', segundos ? undefined : { hour: '2-digit', minute: '2-digit' });
}

function tamanho(bytes: number): string {
  if (bytes >= 1024 * MB) return `${(bytes / 1024 / MB).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`;
  if (bytes >= 0.1 * MB) return `${(bytes / MB).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Tela da JVM (mockups 58, 59 e 60), Alt+Shift+I: threads (deadlock, locks e pilha com o código do
 * projeto em destaque), memória (heap e classes que mais cresceram desde a foto anterior) e perfil
 * (CPU e alocação gravados com o JFR).
 */
@Component({
  selector: 'sd-tela-jvm',
  template: `
    <div class="jvm-tela" tabindex="0" #raiz (keydown)="teclar($event)">
      <div class="debug-faixa jvm-topo">
        <span class="rotulo">JVM</span>
        <label class="jvm-processo" title="JVM (n troca)">
          <span class="destaque-texto">▣</span>
          <select [value]="j.pid() ?? ''" (change)="escolher($event)">
            @for (x of j.jvms(); track x.pid) { <option [value]="x.pid">{{ x.nome }} · pid {{ x.pid }}</option> }
            @if (!j.jvms().length) { <option value="">nenhuma JVM rodando</option> }
          </select>
          @if (j.atual(); as a) { <b>{{ a.nome }}</b> <span class="suave">pid {{ a.pid }}@if (j.info()?.java; as v) { · Java {{ v }}}</span> } @else { <span class="suave">nenhuma JVM rodando</span> }
          <span class="suave">▾</span>
        </label>
        <span class="jvm-abas">
          <button [class.ligado]="j.aba() === 'threads'" (click)="j.trocarAba('threads')">threads <kbd>t</kbd></button>
          <button [class.ligado]="j.aba() === 'memoria'" (click)="j.trocarAba('memoria')">memória <kbd>m</kbd></button>
          <button [class.ligado]="j.aba() === 'perfil'" (click)="j.trocarAba('perfil')">perfil <kbd>p</kbd></button>
        </span>
        <span class="espaco"></span>
        @if (j.carregando(); as c) { <span class="aviso-texto jvm-quando">{{ c }}</span> }
        @else if (j.aba() === 'threads' && j.dumpEm()) { <span class="suave jvm-quando">foto das {{ hora(j.dumpEm()!) }}</span> }
        @else if (j.aba() === 'perfil' && j.perfil(); as p) { <span class="suave jvm-quando">gravado às {{ hm(p.em) }} · {{ p.segundos }} s · {{ p.amostras.toLocaleString('pt-BR') }} amostras</span> }
        @else if (j.aba() === 'memoria' && j.foto(); as f) { <span class="suave jvm-quando">@if (j.anterior(); as a) { fotos às {{ hm(a.em) }} e {{ hm(f.em) }} } @else { foto das {{ hm(f.em) }} }</span> }
        @if (j.aba() !== 'perfil') { <button class="botao" [disabled]="!j.pid() || !!j.carregando()" (click)="j.atualizar()">↻ atualizar <kbd>r</kbd></button> }
        @if (j.aba() === 'perfil') {
          <button class="botao" [disabled]="!j.pid() || !!j.carregando()" (click)="j.gravarPerfil()">● gravar {{ j.duracao() }} s <kbd>g</kbd></button>
          <button class="botao" [disabled]="!!j.carregando()" (click)="j.trocarDuracao()" title="duração da gravação">⏱ <kbd>d</kbd></button>
          <button class="botao" [disabled]="!j.perfil() || !!j.carregando()" (click)="j.salvarJfr()">salvar .jfr <kbd>s</kbd></button>
        } @else if (j.aba() === 'threads') {
          <button class="botao" [disabled]="!j.dump()" (click)="copiarDump()">copiar o dump <kbd>c</kbd></button>
        } @else {
          <button class="botao" [disabled]="!j.pid() || !!j.carregando()" (click)="j.rodarGc()">rodar o GC <kbd>g</kbd></button>
          <button class="botao" [disabled]="!j.pid() || !!j.carregando()" (click)="j.salvarHeap()">salvar .hprof <kbd>s</kbd></button>
        }
      </div>

      @if (j.erro(); as e) { <div class="jvm-alerta"><span class="erro-texto">✕</span><span>{{ e }}</span></div> }

      @if (!j.pid() && !j.carregando()) {
        <section class="painel jvm-vazio">
          <p>Nenhuma JVM rodando para olhar.</p>
          <p class="suave">Suba o servidor (WildFly ou Tomcat) ou rode a aplicação e aperte <kbd>r</kbd>. O Seedy usa o <b>jcmd</b> do JDK: nada muda na JVM.</p>
        </section>
      } @else if (j.aba() === 'perfil') {
        @if (j.gravandoAte()) {
          <div class="jvm-perfil-gravando"><span class="aviso-texto">● gravando</span><span class="jvm-heap-barra"><i class="cresceu" [style.width.%]="progresso()"></i></span><span class="suave">{{ restante() }}</span></div>
        }
        @if (j.perfil(); as p) {
          <section class="painel jvm-perfil-resumo">
            <span class="jvm-grande">{{ pct(p.doProjeto, p.amostras) }}%</span>
            <span class="suave jvm-corta">das amostras de CPU passam pelo código do projeto@if (maisQuente(); as m) { · <span class="texto">{{ pct(m.total, p.amostras) }}%</span> em <b class="texto">{{ simples(m.classe) }}.{{ m.metodo }}</b>}</span>
            <span class="espaco"></span>
            <span class="suave jvm-fixo">{{ tam(p.bytesAlocados) }} alocados em {{ p.segundos }} s · {{ p.gcs }} {{ p.gcs === 1 ? 'GC' : 'GCs' }}</span>
          </section>
          <div class="jvm-perfil-grade">
            <section class="painel jvm-cpu" aria-label="CPU">
              <div class="painel-faixa">
                <span class="jvm-titulo"><span class="rotulo">CPU</span><span class="suave">métodos mais quentes · o código do projeto em destaque</span></span>
                <span class="jvm-abas pequena">
                  <button [class.ligado]="!soDoProjeto()" (click)="soDoProjeto.set(false)">tudo</button>
                  <button [class.ligado]="soDoProjeto()" (click)="soDoProjeto.set(true)">só do projeto</button>
                </span>
              </div>
              <div class="jvm-cpu-cabeca rotulo"><span>MÉTODO</span><span></span><span>PRÓPRIO</span><span>TOTAL</span></div>
              <div class="jvm-tabela" #metodosEl>
                @for (m of metodos(); track m.classe + m.metodo; let n = $index) {
                  <div class="jvm-cpu-linha" [class.sel]="n === metodoSel()" (click)="metodoSel.set(n); focoEmQuemChama.set(false)" (dblclick)="j.abrirMetodo(m)">
                    <span class="jvm-nome-classe"><span>{{ pacoteDe(m.classe) }}</span><span [class.projeto]="j.metodoDoProjeto(m)">{{ simples(m.classe) }}.{{ m.metodo }}</span></span>
                    <span class="destaque-texto jvm-corta">@if (j.metodoDoProjeto(m)) {{{ arquivoDe(m) }}}</span>
                    <span><span class="jvm-cpu-barra"><i [class.lib]="!j.metodoDoProjeto(m)" [style.width.%]="(m.proprio / maxProprio()) * 100"></i></span>{{ pct(m.proprio, p.amostras, 1) }}%</span>
                    <span class="suave">{{ pct(m.total, p.amostras, 1) }}%</span>
                  </div>
                }
                @if (!metodos().length) { <div class="jvm-vazio suave">nenhuma amostra@if (soDoProjeto()) { do projeto (<kbd>x</kbd> mostra tudo)}</div> }
              </div>
              <div class="problemas-rodape suave">
                <span><span class="destaque-texto">j k</span> andar</span><span><span class="destaque-texto">⏎</span> abrir no código</span><span><span class="destaque-texto">tab</span> quem chama</span><span><span class="destaque-texto">x</span> filtro</span><span><span class="destaque-texto">a</span> perguntar à IA por que demora</span>
              </div>
            </section>
            <div class="jvm-perfil-lado">
              <section class="painel jvm-chamadas" aria-label="Quem chama">
                <div class="painel-faixa"><span class="jvm-titulo"><span class="rotulo">QUEM CHAMA</span>@if (metodo(); as m) {<span>{{ m.metodo }}</span>}</span><span class="suave jvm-corta">caminhos mais comuns</span></div>
                <div class="jvm-caminhos" [class.focada]="focoEmQuemChama()" #caminhosEl>
                  @for (l of linhasDosCaminhos(); track $index; let n = $index) {
                    @if (l.tipo === 'titulo') {
                      <div class="jvm-caminho-titulo"><span class="suave">{{ l.texto }}</span><span class="suave">{{ l.pct }}%</span></div>
                    } @else {
                      <div class="jvm-caminho" [class.projeto]="l.projeto" [class.sel]="focoEmQuemChama() && n === caminhoSel()" [style.padding-left.px]="14 + l.nivel * 14" (click)="caminhoSel.set(n); l.projeto && j.abrirMetodo(l.frame)">
                        <span class="suave">›</span><span>{{ simples(l.frame.classe) }}.{{ l.frame.metodo }}</span>@if (l.projeto && l.frame.linha) {<span class="destaque-texto">:{{ l.frame.linha }}</span>}
                      </div>
                    }
                  }
                  @if (metodo() && !linhasDosCaminhos().length) { <div class="jvm-caminho suave">é o começo da pilha</div> }
                </div>
                <div class="painel-faixa jvm-sub"><span class="rotulo">O QUE ELE CHAMA</span></div>
                <div class="jvm-caminhos">
                  @for (c of metodo()?.chama ?? []; track $index) {
                    <div class="jvm-caminho-titulo" [class.projeto]="j.metodoDoProjeto(c.frames[0])"><span>{{ simples(c.frames[0].classe) }}.{{ c.frames[0].metodo }}</span><span class="suave">{{ pct(c.amostras, p.amostras) }}%</span></div>
                  }
                  @if (metodo() && !metodo()!.chama.length) { <div class="jvm-caminho-titulo suave">nada: o tempo é dele mesmo</div> }
                </div>
              </section>
              <section class="painel jvm-alocacao" aria-label="Alocação">
                <div class="painel-faixa"><span class="jvm-titulo"><span class="rotulo">ALOCAÇÃO</span><span class="suave">quem mais criou objetos</span></span></div>
                <div class="jvm-tabela">
                  @for (c of p.alocacao.slice(0, 8); track c.nome) {
                    <div class="jvm-aloc-linha">
                      <span class="jvm-nome-classe"><span [class.projeto]="!c.nome.endsWith(']') && j.metodoDoProjeto({ classe: c.nome + '.x' })">{{ c.nome }}</span></span>
                      <span>{{ tam(c.bytes) }}</span><span class="suave">{{ pct(c.bytes, p.bytesAlocados) }}%</span>
                    </div>
                  }
                  @if (!p.alocacao.length) { <div class="jvm-vazio suave">sem amostras de alocação</div> }
                </div>
              </section>
            </div>
          </div>
        } @else if (!j.gravandoAte()) {
          <section class="painel jvm-vazio">
            <p>Grave um perfil para ver onde a JVM gasta CPU e quem mais cria objetos.</p>
            <p class="suave">Aperte <kbd>g</kbd> para gravar {{ j.duracao() }} s (<kbd>d</kbd> troca a duração) enquanto usa a aplicação. O Seedy liga o <b>Java Flight Recorder</b> pelo jcmd: o custo na JVM é pequeno e nada precisa ser reiniciado.</p>
          </section>
        }
      } @else if (j.aba() === 'threads') {
        @if (deadlock(); as d) {
          <div class="jvm-alerta">
            <span class="erro-texto jvm-fixo">⚠ deadlock</span>
            <span class="jvm-corta"><b>{{ d.nomes[0] }}</b>@for (n of d.nomes.slice(1); track n) { e <b>{{ n }}</b>} esperam um lock que está com a outra</span>
            <span class="espaco"></span>
            <span class="suave jvm-corta">{{ d.onde }}</span>
            <button class="botao" (click)="j.explicarDeadlock()">explicar com a IA <kbd>a</kbd></button>
          </div>
        }
        <div class="jvm-grade">
          <section class="painel jvm-threads" aria-label="Threads">
            <div class="painel-faixa">
              <span><span class="rotulo">THREADS</span> {{ j.dump()?.threads?.length ?? 0 }}</span>
              @if (filtrando()) { <input #filtro class="jvm-filtro" placeholder="nome ou classe" [value]="texto()" (input)="filtrar($event)" (keydown)="teclarFiltro($event)" /> }
              <span class="jvm-abas pequena">
                <button [class.ligado]="soProjeto()" (click)="soProjeto.set(true)">só as do projeto</button>
                <button [class.ligado]="!soProjeto()" (click)="soProjeto.set(false)">todas</button>
              </span>
            </div>
            <div class="jvm-lista" #lista>
              @for (g of grupos(); track g.grupo) {
                <div class="jvm-grupo">{{ g.nome }} · {{ g.threads.length }}</div>
                @for (t of g.threads; track t.nome) {
                  <div class="jvm-thread" [class.sel]="t === selecionada()" [attr.data-estado]="g.grupo" (click)="selecionar(t)">
                    <i class="jvm-ponto"></i><b>{{ t.nome }}</b><span class="suave jvm-onde">{{ ondeEsta(t) }}</span>
                    <span class="jvm-estado">{{ rotuloDoEstado(t, g.grupo) }}</span>
                  </div>
                }
              }
              @if (escondidas()) { <button class="jvm-mais suave" (click)="soProjeto.set(false)">… e {{ escondidas() }} do servidor e da VM (ver todas <kbd>x</kbd>)</button> }
              @if (j.dump() && !grupos().length) { <div class="jvm-mais suave">nenhuma thread com código do projeto @if (soProjeto()) { (<kbd>x</kbd> mostra todas)}</div> }
            </div>
            <div class="problemas-rodape suave">
              <span><span class="destaque-texto">j k</span> andar</span><span><span class="destaque-texto">tab</span> pilha</span><span><span class="destaque-texto">/</span> filtrar</span><span><span class="destaque-texto">x</span> todas</span>
            </div>
          </section>

          <section class="painel jvm-pilha" aria-label="Pilha">
            <div class="painel-faixa">
              <span class="jvm-titulo"><span class="rotulo">PILHA</span>@if (selecionada(); as t) {<b>{{ t.nome }}</b><span [attr.data-estado]="grupoDe(t)" class="jvm-estado">{{ t.estado || 'da VM' }}</span>}</span>
              <span class="suave jvm-corta">código do projeto em destaque</span>
            </div>
            @if (selecionada(); as t) {
              @if (t.espera || t.segura.length) {
                <div class="jvm-locks">
                  @if (t.espera; as e) {
                    <div>
                      <span class="erro-texto">espera</span> {{ verboDaEspera(e) }} <b>{{ nomeDoLock(e) }}</b>@if (donaDe(e); as dona) {, que está com <button class="jvm-link" (click)="selecionar(dona)">{{ dona.nome }}</button> <kbd>o</kbd> }
                    </div>
                  }
                  @for (s of t.segura; track s.endereco) {
                    <div class="suave">segura o lock de <b class="texto">{{ nomeDoLock(s) }}</b>@if (quemEspera(s); as q) {, que {{ q }} espera}</div>
                  }
                </div>
              }
              <div class="jvm-frames" #frames [class.focada]="focoNaPilha()">
                @for (l of linhasDaPilha(); track $index; let n = $index) {
                  @if (l.tipo === 'frame') {
                    <div class="jvm-frame" [class.projeto]="l.projeto" [class.da-classe]="l.daClasse && !l.projeto" [class.sel]="focoNaPilha() && n === frameSel()" (click)="frameSel.set(n); l.projeto && j.abrirFrame(l.frame)">
                      <span>{{ simples(l.frame.classe) }}.{{ l.frame.metodo }}</span>
                      @if (l.projeto) { <span class="destaque-texto">{{ l.frame.arquivo }}@if (l.frame.linha) {:{{ l.frame.linha }}}</span> }
                    </div>
                  } @else {
                    <div class="jvm-frame escondidos suave" [class.sel]="focoNaPilha() && n === frameSel()" (click)="frameSel.set(n); mostrarTudo.set(true)">… {{ l.n }} frames {{ l.deQuem }}</div>
                  }
                }
                @if (!t.frames.length) { <div class="jvm-frame suave">thread interna da VM, sem pilha Java</div> }
              </div>
            } @else {
              <div class="jvm-vazio suave">@if (j.dump()) { escolha uma thread } @else { lendo… }</div>
            }
            <div class="problemas-rodape suave">
              <span><span class="destaque-texto">⏎</span> abrir no código</span><span><span class="destaque-texto">a</span> mandar para a IA</span><span><span class="destaque-texto">f</span> {{ mostrarTudo() ? 'esconder' : 'mostrar' }} os frames escondidos</span>
            </div>
          </section>
        </div>
      } @else {
        <section class="painel jvm-heap" aria-label="Heap">
          <div class="painel-faixa"><span class="rotulo">HEAP</span><span class="suave">depois do último GC</span></div>
          @if (j.foto(); as f) {
            <div class="jvm-heap-corpo">
              <div class="jvm-heap-linha">
                <span class="jvm-grande">{{ mb(f.usado) }} MB</span>
                <span class="suave">em uso de {{ tam(f.maximo || f.reservado) }}{{ f.maximo ? ' (-Xmx)' : '' }}@if (j.anterior(); as a) { · eram {{ mb(a.usado) }} MB às {{ hm(a.em) }}}</span>
                <span class="espaco"></span>
                @if (variacao(); as v) {
                  @if (v.bytes > 0) { <span class="aviso-texto">▲ subiu {{ mb(v.bytes) }} MB em {{ v.min }} min, mesmo depois do GC</span> }
                  @else { <span class="sucesso-texto">▼ desceu {{ mb(-v.bytes) }} MB em {{ v.min }} min</span> }
                } @else { <span class="suave">tire outra foto (<kbd>f</kbd>) para comparar</span> }
              </div>
              <div class="jvm-heap-barra">
                <i class="antes" [style.width.%]="barra().antes"></i><i class="cresceu" [style.width.%]="barra().cresceu"></i>
              </div>
              <div class="suave jvm-legenda">
                @if (j.anterior(); as a) { <span><i class="antes"></i> às {{ hm(a.em) }}</span><span><i class="cresceu"></i> cresceu desde então</span> } @else { <span><i class="cresceu"></i> em uso</span> }
                <span>metaspace {{ mb(f.metaspace) }} MB</span>
              </div>
            </div>
          } @else { <div class="jvm-heap-corpo suave">contando…</div> }
        </section>

        <section class="painel jvm-classes" aria-label="Classes no heap">
          <div class="painel-faixa">
            <span class="jvm-titulo"><span class="rotulo">CLASSES</span><span class="suave">{{ tituloDasClasses() }} · as do projeto em destaque</span></span>
            <span class="jvm-abas pequena">
              <button [class.ligado]="filtroClasses() === 'cresceu'" [disabled]="!j.anterior()" (click)="filtroClasses.set('cresceu')">o que cresceu</button>
              <button [class.ligado]="filtroClasses() === 'maior'" (click)="filtroClasses.set('maior')">maior tamanho</button>
              <button [class.ligado]="filtroClasses() === 'projeto'" (click)="filtroClasses.set('projeto')">só do projeto</button>
            </span>
          </div>
          <div class="jvm-tabela-cabeca rotulo">
            <span>CLASSE</span><span>INSTÂNCIAS</span><span>TAMANHO</span><span>@if (j.anterior(); as a) { DESDE {{ hm(a.em) }} }</span>
          </div>
          <div class="jvm-tabela" #tabela>
            @for (c of classes(); track c.nome; let n = $index) {
              <div class="jvm-classe" [class.sel]="n === classeSel()" (click)="classeSel.set(n)" (dblclick)="j.abrirClasse(c.nome)">
                <span class="jvm-nome-classe"><span>{{ c.pacote }}</span><span [class.projeto]="c.projeto">{{ c.curto }}</span></span>
                <span>{{ c.instancias.toLocaleString('pt-BR') }}</span>
                <span>{{ tam(c.bytes) }}</span>
                <span [class.erro-texto]="c.delta !== null && c.delta >= 10000" [class.suave]="c.delta === null || c.delta < 10000">{{ c.delta === null ? '' : c.delta > 0 ? '+ ' + c.delta.toLocaleString('pt-BR') : c.delta.toLocaleString('pt-BR') }}</span>
              </div>
            }
          </div>
          <div class="problemas-rodape suave">
            <span><span class="destaque-texto">j k</span> andar</span><span><span class="destaque-texto">⏎</span> abrir a classe</span><span><span class="destaque-texto">a</span> perguntar à IA quem segura</span><span><span class="destaque-texto">f</span> nova foto para comparar</span><span><span class="destaque-texto">x</span> filtro</span>
          </div>
        </section>
      }
    </div>
  `,
})
export class TelaJvmComponent {
  protected readonly j = inject(JvmService);
  private readonly layout = inject(LayoutService);
  private readonly menus = inject(MenuService);
  private readonly raiz = viewChild.required<ElementRef<HTMLDivElement>>('raiz');
  private readonly filtro = viewChild<ElementRef<HTMLInputElement>>('filtro');
  private readonly lista = viewChild<ElementRef<HTMLDivElement>>('lista');
  private readonly framesEl = viewChild<ElementRef<HTMLDivElement>>('frames');
  private readonly tabela = viewChild<ElementRef<HTMLDivElement>>('tabela');
  private readonly metodosEl = viewChild<ElementRef<HTMLDivElement>>('metodosEl');
  private readonly caminhosEl = viewChild<ElementRef<HTMLDivElement>>('caminhosEl');

  protected readonly simples = simples;
  protected readonly tam = tamanho;
  protected readonly hora = (ms: number) => hhmmss(ms);
  protected readonly hm = (ms: number) => hhmmss(ms, false);
  protected readonly mb = (b: number) => Math.round(b / MB).toLocaleString('pt-BR');

  protected readonly soProjeto = signal(true);
  protected readonly filtrando = signal(false);
  protected readonly texto = signal('');
  private readonly nomeSel = signal<string | null>(null);
  protected readonly focoNaPilha = signal(false);
  protected readonly frameSel = signal(0);
  protected readonly mostrarTudo = signal(false);
  protected readonly filtroClasses = signal<FiltroDeClasses>('cresceu');
  protected readonly classeSel = signal(0);
  protected readonly soDoProjeto = signal(false);
  protected readonly metodoSel = signal(0);
  protected readonly focoEmQuemChama = signal(false);
  protected readonly caminhoSel = signal(0);
  private readonly agora = signal(Date.now());

  protected readonly pct = (n: number, de: number, casas = 0) => ((n / Math.max(1, de)) * 100).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
  protected readonly pacoteDe = (classe: string) => classe.slice(0, classe.lastIndexOf('.') + 1);
  protected readonly arquivoDe = (m: MetodoQuente) => `${classeArquivo(m.classe)}${m.linha ? `:${m.linha}` : ''}`;

  protected readonly metodos = computed(() => {
    const p = this.j.perfil();
    if (!p) return [];
    const lista = this.soDoProjeto() ? p.metodos.filter((m) => this.j.metodoDoProjeto(m)) : p.metodos;
    // Em tudo, o que pesa por si (tempo próprio) primeiro; só do projeto, o que soma mais com o que chama.
    const ordem = this.soDoProjeto() ? (m: MetodoQuente) => [m.total, m.proprio] : (m: MetodoQuente) => [m.proprio, m.total];
    return [...lista].sort((a, b) => ordem(b)[0] - ordem(a)[0] || ordem(b)[1] - ordem(a)[1]).slice(0, 100);
  });
  protected readonly metodo = computed(() => this.metodos()[this.metodoSel()] ?? null);
  protected readonly maxProprio = computed(() => Math.max(1, ...this.metodos().map((m) => m.proprio)));
  protected readonly maisQuente = computed(() => this.j.perfil()?.metodos.filter((m) => this.j.metodoDoProjeto(m)).sort((a, b) => b.total - a.total)[0] ?? null);

  protected readonly linhasDosCaminhos = computed(() => {
    const m = this.metodo();
    const p = this.j.perfil();
    if (!m || !p) return [];
    type L = { tipo: 'titulo'; texto: string; pct: string } | { tipo: 'frame'; frame: FramePerfil; projeto: boolean; nivel: number };
    const linhas: L[] = [];
    for (const c of m.quemChama) {
      // Do mais de fora para o método: começa pelo primeiro frame do projeto (o resto vira o título).
      const fora = [...c.frames].reverse();
      const i = fora.findIndex((f) => this.j.metodoDoProjeto(f));
      const visiveis = i < 0 ? fora.slice(-2) : fora.slice(i);
      const antes = fora.length - visiveis.length;
      linhas.push({ tipo: 'titulo', texto: antes ? `… ${antes} ${antes === 1 ? 'frame' : 'frames'} ${deQuem(fora.slice(0, antes).map((f) => ({ ...f, arquivo: null })))}` : 'chamado direto', pct: this.pct(c.amostras, p.amostras) });
      visiveis.forEach((f, n) => linhas.push({ tipo: 'frame', frame: f, projeto: this.j.metodoDoProjeto(f), nivel: n }));
    }
    return linhas;
  });

  protected readonly progresso = computed(() => {
    const fim = this.j.gravandoAte();
    if (!fim) return 0;
    const total = this.j.duracao() * 1000;
    return Math.min(100, Math.max(0, 100 - ((fim - this.agora()) / total) * 100));
  });
  protected readonly restante = computed(() => {
    const fim = this.j.gravandoAte();
    if (!fim) return '';
    const s = Math.ceil((fim - this.agora()) / 1000);
    return s > 0 ? `faltam ${s} s · use a aplicação enquanto isso` : 'lendo a gravação…';
  });

  /** Threads que têm código do projeto na pilha. */
  private readonly doProjeto = computed(() => new Set((this.j.dump()?.threads ?? []).filter((t) => t.frames.some((f) => this.j.doProjeto(f))).map((t) => t.nome)));
  private readonly emDeadlock = computed(() => new Set((this.j.dump()?.deadlocks ?? []).flat()));

  protected readonly deadlock = computed(() => {
    const d = this.j.dump();
    const nomes = d?.deadlocks[0];
    if (!d || !nomes) return null;
    const onde = nomes.map((n) => d.threads.find((t) => t.nome === n)).map((t) => (t ? this.j.frameDoProjeto(t) ?? t.frames[0] : null)).filter((f): f is FrameJvm => !!f).map((f) => `${f.arquivo ?? simples(f.classe)}${f.linha ? `:${f.linha}` : ''}`);
    return { nomes, onde: onde.join(' ⇄ ') };
  });

  protected readonly grupos = computed(() => {
    const termo = this.texto().trim().toLowerCase();
    const todas = (this.j.dump()?.threads ?? []).filter((t) => (!this.soProjeto() || this.doProjeto().has(t.nome)) && (!termo || t.nome.toLowerCase().includes(termo) || t.frames.some((f) => f.classe.toLowerCase().includes(termo))));
    const ordem: Grupo[] = ['bloqueadas', 'rodando', 'esperando', 'vm'];
    return ordem
      .map((grupo) => ({ grupo, nome: NOMES_DOS_GRUPOS[grupo], threads: todas.filter((t) => this.grupoDe(t) === grupo).sort((a, b) => Number(this.doProjeto().has(b.nome)) - Number(this.doProjeto().has(a.nome)) || a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true })) }))
      .filter((g) => g.threads.length);
  });
  private readonly visiveis = computed(() => this.grupos().flatMap((g) => g.threads));
  protected readonly escondidas = computed(() => (this.soProjeto() && !this.texto() ? (this.j.dump()?.threads.length ?? 0) - this.visiveis().length : 0));

  protected readonly selecionada = computed(() => {
    const v = this.visiveis();
    return v.find((t) => t.nome === this.nomeSel()) ?? v[0] ?? null;
  });

  protected readonly linhasDaPilha = computed<LinhaDaPilha[]>(() => {
    const t = this.selecionada();
    if (!t) return [];
    const linhas: LinhaDaPilha[] = [];
    let escondidos: FrameJvm[] = [];
    const soltar = () => {
      if (escondidos.length) linhas.push({ tipo: 'escondidos', n: escondidos.length, deQuem: deQuem(escondidos) });
      escondidos = [];
    };
    t.frames.forEach((f, i) => {
      const projeto = this.j.doProjeto(f);
      const daClasse = projeto || !!this.j.arquivoDaClasse(f.classe);
      if (this.mostrarTudo() || daClasse || i === 0 || i === t.frames.length - 1) {
        soltar();
        linhas.push({ tipo: 'frame', frame: f, projeto, daClasse });
      } else escondidos.push(f);
    });
    soltar();
    return linhas;
  });

  protected readonly variacao = computed(() => {
    const f = this.j.foto();
    const a = this.j.anterior();
    return f && a ? { bytes: f.usado - a.usado, min: Math.max(1, Math.round((f.em - a.em) / 60_000)) } : null;
  });

  protected readonly barra = computed(() => {
    const f = this.j.foto();
    if (!f) return { antes: 0, cresceu: 0 };
    const total = f.maximo || f.reservado || f.usado || 1;
    const a = this.j.anterior();
    const base = a ? Math.min(a.usado, f.usado) : 0;
    return { antes: (base / total) * 100, cresceu: ((f.usado - base) / total) * 100 };
  });

  protected readonly tituloDasClasses = computed(() => ({ cresceu: 'o que mais cresceu primeiro', maior: 'as maiores primeiro', projeto: 'só as do projeto' })[this.filtroDeVerdade()]);
  private readonly filtroDeVerdade = computed<FiltroDeClasses>(() => (this.filtroClasses() === 'cresceu' && !this.j.anterior() ? 'maior' : this.filtroClasses()));

  protected readonly classes = computed(() => {
    const f = this.j.foto();
    if (!f) return [];
    const antes = new Map((this.j.anterior()?.classes ?? []).map((c) => [c.nome, c.instancias]));
    const temAnterior = !!this.j.anterior();
    const linhas = f.classes.map((c) => {
      const ponto = c.nome.replace(/\[\]$/g, '').lastIndexOf('.');
      return {
        ...c,
        pacote: c.nome.slice(0, ponto + 1),
        curto: c.nome.slice(ponto + 1),
        projeto: !c.nome.endsWith(']') && !!this.j.arquivoDaClasse(c.nome),
        delta: temAnterior ? c.instancias - (antes.get(c.nome) ?? 0) : null,
      };
    });
    const filtro = this.filtroDeVerdade();
    const vis = filtro === 'projeto' ? linhas.filter((c) => c.projeto) : linhas;
    return [...vis].sort((a, b) => (filtro === 'cresceu' ? (b.delta ?? 0) - (a.delta ?? 0) : 0) || b.bytes - a.bytes).slice(0, 200);
  });

  constructor() {
    effect(() => {
      if (this.layout.tela() === 'jvm') untracked(() => queueMicrotask(() => this.raiz().nativeElement.focus()));
    });
    effect(() => {
      this.selecionada();
      untracked(() => this.frameSel.set(0));
    });
    effect(() => {
      this.j.perfil();
      this.soDoProjeto();
      untracked(() => this.metodoSel.set(0));
    });
    effect(() => {
      this.metodo();
      untracked(() => this.caminhoSel.set(0));
    });
    effect((limpar) => {
      if (!this.j.gravandoAte()) return;
      const id = setInterval(() => this.agora.set(Date.now()), 250);
      limpar(() => clearInterval(id));
    });
  }

  grupoDe(t: ThreadJvm): Grupo {
    if (this.emDeadlock().has(t.nome) || t.estado === 'BLOCKED') return 'bloqueadas';
    if (t.estado === 'RUNNABLE') return 'rodando';
    if (t.estado) return 'esperando';
    return 'vm';
  }

  protected rotuloDoEstado(t: ThreadJvm, g: Grupo): string {
    if (this.emDeadlock().has(t.nome)) return 'deadlock';
    return { bloqueadas: 'bloqueada', rodando: 'rodando', esperando: 'esperando', vm: 'VM' }[g];
  }

  protected ondeEsta(t: ThreadJvm): string {
    const f = this.j.frameDoProjeto(t);
    if (f) return `${simples(f.classe)}.${f.metodo}${f.linha ? `:${f.linha}` : ''}`;
    if (t.espera?.tipo === 'park' && t.frames.length) return `ocioso, ${simples(t.frames.find((x) => !/^(java|jdk|sun)\./.test(x.classe))?.classe ?? t.frames[0].classe)}`;
    const topo = t.frames[0];
    return topo ? `${simples(topo.classe)}.${topo.metodo}` : '';
  }

  protected nomeDoLock(l: LockJvm): string {
    return `${simples(l.classe)}@${l.endereco.replace(/^0x0*/, '').slice(-4) || '0'}`;
  }

  protected verboDaEspera(l: LockJvm): string {
    return l.tipo === 'park' ? 'parada em' : l.tipo === 'wait' ? 'em wait() no objeto' : 'o lock de';
  }

  protected donaDe(l: LockJvm): ThreadJvm | null {
    return this.j.dump()?.threads.find((t) => t.segura.some((s) => s.endereco === l.endereco)) ?? null;
  }

  protected quemEspera(l: LockJvm): string {
    return (this.j.dump()?.threads ?? []).filter((t) => t.espera?.endereco === l.endereco).map((t) => `a ${t.nome}`).join(', ');
  }

  protected selecionar(t: ThreadJvm): void {
    if (!this.visiveis().includes(t)) this.soProjeto.set(false);
    this.nomeSel.set(t.nome);
    this.rolar(this.lista(), '.jvm-thread.sel');
  }

  protected escolher(e: Event): void {
    const v = Number((e.target as HTMLSelectElement).value);
    if (v) void this.j.escolher(v);
    this.raiz().nativeElement.focus();
  }

  protected filtrar(e: Event): void {
    this.texto.set((e.target as HTMLInputElement).value);
  }

  protected teclarFiltro(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key === 'Escape') {
      this.texto.set('');
      this.filtrando.set(false);
    } else if (e.key === 'Enter') this.filtrando.set(false);
    else return;
    e.preventDefault();
    this.raiz().nativeElement.focus();
  }

  protected copiarDump(): void {
    const d = this.j.dump();
    if (d) void this.menus.copiar(d.texto, 'dump das threads copiado');
  }

  private rolar(el: ElementRef<HTMLElement> | undefined, seletor: string): void {
    setTimeout(() => el?.nativeElement.querySelector(seletor)?.scrollIntoView({ block: 'nearest' }));
  }

  protected teclar(e: KeyboardEvent): void {
    if (e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement).tagName === 'SELECT') return;
    const aba = this.j.aba();
    const k = e.key;
    if (k === 'Escape') {
      if (this.focoNaPilha()) this.focoNaPilha.set(false);
      else if (this.focoEmQuemChama()) this.focoEmQuemChama.set(false);
      else this.j.fechar();
    }
    else if (k === 't') void this.j.trocarAba('threads');
    else if (k === 'm') void this.j.trocarAba('memoria');
    else if (k === 'p') void this.j.trocarAba('perfil');
    else if (k === 'r') void (this.j.pid() ? this.j.atualizar() : this.j.listar());
    else if (k === 'n') void this.j.proxima();
    else if (aba === 'memoria') this.teclarMemoria(k);
    else if (aba === 'perfil') this.teclarPerfil(k);
    else this.teclarThreads(k);
    e.preventDefault();
    e.stopPropagation();
  }

  private teclarThreads(k: string): void {
    const t = this.selecionada();
    const mover = (d: number) => {
      if (this.focoNaPilha()) {
        this.frameSel.set(Math.max(0, Math.min(this.linhasDaPilha().length - 1, this.frameSel() + d)));
        return this.rolar(this.framesEl(), '.jvm-frame.sel');
      }
      const v = this.visiveis();
      const i = t ? v.indexOf(t) : -1;
      const prox = v[Math.max(0, Math.min(v.length - 1, i + d))];
      if (prox) this.selecionar(prox);
    };
    if (k === 'j' || k === 'ArrowDown') mover(1);
    else if (k === 'k' || k === 'ArrowUp') mover(-1);
    else if (k === 'Tab') this.focoNaPilha.update((f) => !f);
    else if (k === '/') {
      this.filtrando.set(true);
      setTimeout(() => this.filtro()?.nativeElement.focus());
    } else if (k === 'x') this.soProjeto.update((s) => !s);
    else if (k === 'f') this.mostrarTudo.update((m) => !m);
    else if (k === 'c') this.copiarDump();
    else if (k === 'o' && t?.espera) {
      const dona = this.donaDe(t.espera);
      if (dona) this.selecionar(dona);
    } else if (k === 'a') {
      if (this.deadlock() && t && this.emDeadlock().has(t.nome)) void this.j.explicarDeadlock();
      else if (t) void this.j.explicarThread(t);
    } else if (k === 'Enter' && t) {
      const l = this.focoNaPilha() ? this.linhasDaPilha()[this.frameSel()] : null;
      if (l?.tipo === 'escondidos') this.mostrarTudo.set(true);
      else {
        const f = l?.tipo === 'frame' ? l.frame : this.j.frameDoProjeto(t);
        if (f) this.j.abrirFrame(f);
      }
    }
  }

  private teclarPerfil(k: string): void {
    if (k === 'g') return void this.j.gravarPerfil();
    if (k === 'd') return this.j.trocarDuracao();
    if (k === 's') return void this.j.salvarJfr();
    if (k === 'x') return this.soDoProjeto.update((s) => !s);
    if (k === 'Tab') {
      this.focoEmQuemChama.update((f) => !f);
      const i = this.linhasDosCaminhos().findIndex((l) => l.tipo === 'frame');
      return this.caminhoSel.set(Math.max(0, i));
    }
    const m = this.metodo();
    if (this.focoEmQuemChama()) {
      const linhas = this.linhasDosCaminhos();
      const passo = (d: number) => {
        let i = this.caminhoSel() + d;
        while (linhas[i]?.tipo === 'titulo') i += d;
        if (linhas[i]) this.caminhoSel.set(i);
        this.rolar(this.caminhosEl(), '.jvm-caminho.sel');
      };
      if (k === 'j' || k === 'ArrowDown') passo(1);
      else if (k === 'k' || k === 'ArrowUp') passo(-1);
      else if (k === 'Enter') {
        const l = linhas[this.caminhoSel()];
        if (l?.tipo === 'frame') this.j.abrirMetodo(l.frame);
      } else if (k === 'a' && m) void this.j.explicarMetodoLento(m);
      return;
    }
    const lista = this.metodos();
    const mover = (d: number) => {
      this.metodoSel.set(Math.max(0, Math.min(lista.length - 1, this.metodoSel() + d)));
      this.rolar(this.metodosEl(), '.jvm-cpu-linha.sel');
    };
    if (k === 'j' || k === 'ArrowDown') mover(1);
    else if (k === 'k' || k === 'ArrowUp') mover(-1);
    else if (k === 'Enter' && m) this.j.abrirMetodo(m);
    else if (k === 'a' && m) void this.j.explicarMetodoLento(m);
  }

  private teclarMemoria(k: string): void {
    const lista = this.classes();
    const c = lista[this.classeSel()];
    const mover = (d: number) => {
      this.classeSel.set(Math.max(0, Math.min(lista.length - 1, this.classeSel() + d)));
      this.rolar(this.tabela(), '.jvm-classe.sel');
    };
    if (k === 'j' || k === 'ArrowDown') mover(1);
    else if (k === 'k' || k === 'ArrowUp') mover(-1);
    else if (k === 'f') void this.j.novaFoto();
    else if (k === 'g') void this.j.rodarGc();
    else if (k === 's') void this.j.salvarHeap();
    else if (k === 'x') {
      const ordem: FiltroDeClasses[] = this.j.anterior() ? ['cresceu', 'maior', 'projeto'] : ['maior', 'projeto'];
      this.filtroClasses.set(ordem[(ordem.indexOf(this.filtroDeVerdade()) + 1) % ordem.length]);
      this.classeSel.set(0);
    } else if (k === 'Enter' && c) this.j.abrirClasse(c.nome);
    else if (k === 'a' && c) void this.j.perguntarQuemSegura(c.nome, `${c.instancias.toLocaleString('pt-BR')} instâncias, ${tamanho(c.bytes)}${c.delta !== null ? `, ${c.delta >= 0 ? '+' : ''}${c.delta.toLocaleString('pt-BR')} desde a foto anterior` : ''}`);
  }
}
