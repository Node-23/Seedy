import { EnvService } from '../execucao/env.service';
import { JdkProjetoService } from '../execucao/jdk-projeto.service';
import { computed, effect, inject, Injectable, Injector, isDevMode, signal, untracked } from '@angular/core';
import { DepuradorService } from '../servidor/depurador.service';
import { JdtlsService } from '../java/jdtls.service';
import { EditorService } from '../editor/editor.service';
import { EntenderService } from '../entender/entender.service';
import { IaService } from '../ia/ia.service';
import { LayoutService } from '../layout/layout.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { noApp, ponte, ResultadoTeste, TesteInfo, TipoDeTeste } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';
import { ScriptsService } from '../web/scripts.service';
import { chaveDoResultado, coberturaDaRegra, CoberturaDaRegra, EstadoDeTeste, estadoDoTeste, resumirCobertura } from './cobertura';

export type FiltroDeTipo = 'todos' | TipoDeTeste;
export type FiltroDeEstado = 'todos' | 'falhas' | 'ignorados';

export const NOMES_DO_TIPO: Record<TipoDeTeste, string> = { unitario: 'unitários', integracao: 'integração', api: 'API', e2e: 'e2e' };
export const SIGLA_DO_TIPO: Record<TipoDeTeste, string> = { unitario: 'U', integracao: 'I', api: 'API', e2e: 'E2E' };

export type LinhaDaArvore =
  | { tipo: 'modulo'; chave: string; nome: string; total: number }
  | { tipo: 'classe'; chave: string; nome: string; estado: EstadoDeTeste | 'parcial'; segundos: number; aberta: boolean; modulo: string }
  | { tipo: 'teste'; chave: string; teste: TesteInfo; estado: EstadoDeTeste; segundos: number };

/**
 * Tela de testes (Alt+Shift+T): lista os testes lidos do código (unitários, integração, API e e2e), roda
 * pelo Maven/Gradle e mostra o resultado dos relatórios. As regras de negócio usam a mesma
 * leitura para dizer o que está coberto, inclusive os cenários que dão errado.
 */
@Injectable({ providedIn: 'root' })
export class TestesService {
  private readonly layout = inject(LayoutService);
  private readonly projeto = inject(ProjetoService);
  private readonly editor = inject(EditorService);
  private readonly mensagens = inject(MensagensService);
  private readonly env = inject(EnvService);
  private readonly jdk = inject(JdkProjetoService);
  private readonly injetor = inject(Injector);
  private readonly entender = inject(EntenderService);
  private readonly scripts = inject(ScriptsService);
  private readonly ia = inject(IaService);

  readonly testes = computed<TesteInfo[]>(() => this.entender.analise()?.testes ?? []);
  readonly resultados = signal<ReadonlyMap<string, ResultadoTeste>>(new Map());
  /** Tipo que está rodando agora (null = nada). */
  readonly rodando = signal<FiltroDeTipo | null>(null);
  readonly saida = signal<string[]>([]);
  /** Lendo os relatórios JUnit do último run. */
  readonly lendoRelatorios = signal(false);
  /** A análise do projeto ainda está lendo o código (a lista de testes vem dela). */
  readonly lendoCodigo = computed(() => this.entender.analisando());
  readonly comandoAtual = signal('');
  /** Montando o comando: na primeira vez, sem Maven instalado, o Seedy baixa o Maven (alguns segundos). */
  readonly preparando = signal(false);
  readonly ultimaExecucao = signal<{ em: Date; segundos: number; codigo: number | null; cobertura: boolean } | null>(null);
  /** O run atual liga o JaCoCo (cobertura de código). */
  readonly comCobertura = signal(false);

  readonly filtroTipo = signal<FiltroDeTipo>('todos');
  readonly filtroEstado = signal<FiltroDeEstado>('todos');
  readonly selecionado = signal<string | null>(null);
  readonly fechadas = signal<ReadonlySet<string>>(new Set());

  // ---------- cobertura das regras (usada pela aba Regras) ----------

  readonly cobertura = computed<ReadonlyMap<string, CoberturaDaRegra>>(() => {
    const a = this.entender.analise();
    const r = this.resultados();
    return new Map((a?.regras ?? []).map((x) => [x.chave, coberturaDaRegra(a!, x, r)]));
  });
  readonly resumoDaCobertura = computed(() => resumirCobertura(this.cobertura()));

  // ---------- lista ----------

  estadoDe(t: TesteInfo): EstadoDeTeste {
    return estadoDoTeste(t, this.resultados());
  }

  resultadoDe(t: TesteInfo): ResultadoTeste | null {
    return this.resultados().get(t.linguagem === 'java' ? chaveDoResultado(t.classe, t.metodo) : t.id) ?? null;
  }

  readonly totais = computed(() => {
    const r = { todos: 0, unitario: 0, integracao: 0, api: 0, e2e: 0, ok: 0, falhou: 0, ignorado: 0, semResultado: 0, falhasPorTipo: { unitario: 0, integracao: 0, api: 0, e2e: 0 } as Record<TipoDeTeste, number> };
    for (const t of this.testes()) {
      const e = this.estadoDe(t);
      r.todos++;
      r[t.tipo]++;
      if (e === 'ok') r.ok++;
      else if (e === 'falhou') {
        r.falhou++;
        r.falhasPorTipo[t.tipo]++;
      } else if (e === 'ignorado') r.ignorado++;
      else r.semResultado++;
    }
    return r;
  });

  readonly visiveis = computed(() => {
    const tipo = this.filtroTipo();
    const estado = this.filtroEstado();
    return this.testes().filter((t) => {
      if (tipo !== 'todos' && t.tipo !== tipo) return false;
      const e = this.estadoDe(t);
      return estado === 'todos' || (estado === 'falhas' ? e === 'falhou' : e === 'ignorado');
    });
  });

  /** A árvore: módulo (back, front...) › classe › teste. */
  readonly linhas = computed<LinhaDaArvore[]>(() => {
    const fechadas = this.fechadas();
    const porModulo = new Map<string, Map<string, TesteInfo[]>>();
    for (const t of this.visiveis()) {
      const modulo = t.relativo.includes('/') ? t.relativo.split('/')[0] : '.';
      const classes = porModulo.get(modulo) ?? new Map<string, TesteInfo[]>();
      classes.set(t.classe, [...(classes.get(t.classe) ?? []), t]);
      porModulo.set(modulo, classes);
    }
    const saida: LinhaDaArvore[] = [];
    for (const [modulo, classes] of [...porModulo].sort((a, b) => a[0].localeCompare(b[0]))) {
      saida.push({ tipo: 'modulo', chave: `m:${modulo}`, nome: modulo, total: [...classes.values()].reduce((n, l) => n + l.length, 0) });
      for (const [classe, lista] of [...classes].sort((a, b) => a[0].localeCompare(b[0]))) {
        const estados = lista.map((t) => this.estadoDe(t));
        const estado: EstadoDeTeste | 'parcial' = estados.includes('falhou') ? 'falhou' : estados.every((e) => e === 'desconhecido') ? 'desconhecido' : estados.some((e) => e === 'ignorado' || e === 'desconhecido') ? 'parcial' : 'ok';
        const chave = `c:${modulo}/${classe}`;
        const aberta = !fechadas.has(chave);
        saida.push({ tipo: 'classe', chave, nome: classe, estado, segundos: lista.reduce((n, t) => n + (this.resultadoDe(t)?.segundos ?? 0), 0), aberta, modulo });
        if (aberta) for (const t of lista) saida.push({ tipo: 'teste', chave: t.id, teste: t, estado: this.estadoDe(t), segundos: this.resultadoDe(t)?.segundos ?? 0 });
      }
    }
    return saida;
  });

  readonly atual = computed(() => this.testes().find((t) => t.id === this.selecionado()) ?? null);
  readonly atualResultado = computed(() => {
    const t = this.atual();
    return t ? this.resultadoDe(t) : null;
  });
  /** As regras de negócio que um teste cobre. */
  regrasDoTeste(t: TesteInfo): { chave: string; rotulo: string }[] {
    const a = this.entender.analise();
    return [...this.cobertura()]
      .filter(([, c]) => c.testes.some((x) => x.id === t.id))
      .map(([chave]) => {
        const r = a?.regras.find((x) => x.chave === chave);
        return { chave, rotulo: r?.mensagem ?? r?.condicao ?? r?.detalhe ?? chave };
      })
      .slice(0, 6);
  }

  constructor() {
    effect(() => {
      this.projeto.raiz();
      untracked(() => {
        this.resultados.set(new Map());
        this.selecionado.set(null);
      });
    });
    if (isDevMode()) Object.assign(window, { seedyTestes: this });
  }

  // ---------- tela ----------

  async abrir(): Promise<void> {
    this.layout.tela.set('testes');
    if (!this.entender.analise()) await this.entender.analisar();
    await this.lerRelatorios();
    if (!this.selecionado()) this.selecionado.set(this.testes().find((t) => this.estadoDe(t) === 'falhou')?.id ?? this.testes()[0]?.id ?? null);
  }

  alternar(): void {
    if (this.layout.tela() === 'testes') this.fechar();
    else void this.abrir();
  }

  fechar(): void {
    this.layout.tela.set('editor');
    queueMicrotask(() => this.editor.focar());
  }

  alternarClasse(chave: string): void {
    const n = new Set(this.fechadas());
    if (n.has(chave)) n.delete(chave);
    else n.add(chave);
    this.fechadas.set(n);
  }

  // ---------- rodar ----------

  async lerRelatorios(): Promise<void> {
    const raiz = this.projeto.raiz();
    if (!raiz) return;
    this.lendoRelatorios.set(true);
    const lista = await ponte.testes.relatorios(raiz).catch(() => [] as ResultadoTeste[]).finally(() => this.lendoRelatorios.set(false));
    if (!lista.length && this.resultados().size) return; // um run que não gerou relatório não apaga o que já se sabia
    this.resultados.set(new Map(lista.map((r) => [chaveDoResultado(r.classe, r.metodo), r])));
  }

  /**
   * `tipo`: o que rodar; `filtro`: classe ou classe#método (Maven/Gradle). Os do front rodam pelos scripts.
   * `cobertura`: com o agente do JaCoCo, que deixa o jacoco.xml para a margem e o painel de cobertura.
   */
  async rodar(tipo: FiltroDeTipo, filtro: string | null = null, doFront = false, limpo = false, depurar: string | null = null, cobertura = false): Promise<void> {
    const raiz = this.projeto.raiz();
    if (!raiz || this.rodando()) return;
    if (doFront || tipo === 'e2e') return this.rodarFront(tipo);
    this.rodando.set(tipo);
    this.comCobertura.set(cobertura);
    this.saida.update((l) => (limpo ? [...l, '', '── de novo, com clean ──'] : []));
    const inicio = Date.now();
    const terminar = async (codigo: number | null) => {
      await this.lerRelatorios();
      this.ultimaExecucao.set({ em: new Date(), segundos: (Date.now() - inicio) / 1000, codigo, cobertura });
      this.rodando.set(null);
      // O editor (jdtls) compila em target/ sem o Lombok e outros processadores: o Maven acha as classes em dia
      // e roda as quebradas ("Unresolved compilation problem"). Uma vez só, refaz com clean.
      const quebradas = !limpo && [...this.resultados().values()].some((r) => r.mensagem?.includes('Unresolved compilation problem'));
      if (quebradas) {
        this.saida.update((l) => [...l, '', 'as classes que o editor compilou em target/ estavam quebradas: refazendo com clean…']);
        void this.rodar(tipo, filtro, doFront, true, null, cobertura);
      }
    };
    if (!noApp()) {
      this.comandoAtual.set(cobertura ? 'mvn jacoco:prepare-agent test jacoco:report -B' : 'mvn test -B');
      this.saida.set(['[INFO] Running br.com.feirinha.reserva.ReservaServiceTest', '[ERROR] naoReservaEmFeiraLotada  <<< FAILURE!', '[INFO] Tests run: 4, Failures: 2, Errors: 0, Skipped: 0']);
      await new Promise((r) => setTimeout(r, 600));
      await terminar(1);
      return;
    }
    try {
      const dotenv = await this.env.variaveis();
      if (dotenv === null) {
        this.rodando.set(null);
        return; // cancelou a escolha do .env
      }
      // Maven/Gradle rodam com o JDK que o projeto declara (o .env ainda pode mandar um JAVA_HOME próprio).
      const jdk = await this.jdk.ambiente();
      const env = { ...jdk.ambiente, ...dotenv };
      if (jdk.aviso) this.saida.update((l) => [...l, jdk.aviso!]);
      this.preparando.set(true);
      const base = await ponte.testes.comando(raiz, tipo, filtro, cobertura).finally(() => this.preparando.set(false));
      // `clean` logo depois do mvn/gradle: apaga o target/ antes de compilar.
      const ehMaven = /(^|[\\/])mvnw?(\.cmd|\.bat)?$/i.test(base[0] ?? '');
      const ehGradle = /(^|[\\/])gradlew?(\.cmd|\.bat)?$/i.test(base[0] ?? '');
      let comando = limpo && (ehMaven || ehGradle) ? [base[0], 'clean', ...base.slice(1)] : base;
      // Debug de um teste: o Maven (surefire) e o Gradle sobem a JVM do teste esperando o depurador numa porta.
      const porta = ehGradle ? 5005 : 5200 + Math.floor(Math.random() * 700);
      if (depurar) {
        if (!ehMaven && !ehGradle) throw new Error('depurar teste só com Maven ou Gradle');
        comando = ehMaven
          ? [...comando, `-Dmaven.surefire.debug=-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=*:${porta}`, '-DforkCount=1', '-DreuseForks=false']
          : [...comando, '--debug-jvm'];
      }
      this.comandoAtual.set(comando.join(' '));

      await ponte.tarefa.iniciar(
        'testes',
        raiz,
        comando,
        (linhas) => this.saida.update((l) => [...l, ...linhas].slice(-3000)),
        (codigo) => void terminar(codigo),
        Object.keys(env).length ? env : null,
      );
      if (depurar) void this.anexarQuandoEscutar(`teste ${depurar}`, porta);
    } catch (e) {
      this.mensagens.erro(String(e));
      this.rodando.set(null);
    }
  }

  /**
   * A JVM do teste só abre a porta do depurador depois de compilar. O Seedy espera ela escutar (sem conectar,
   * que gastaria a única conexão aceita), anexa o depurador e vai para a tela de debug.
   */
  private async anexarQuandoEscutar(nome: string, porta: number): Promise<void> {
    const fim = Date.now() + 300_000;
    while (Date.now() < fim && this.rodando()) {
      if (await ponte.rede.portaEmUso(porta)) {
        await new Promise((r) => setTimeout(r, 300));
        if (await this.injetor.get(DepuradorService).anexarAoTeste(nome, porta)) this.layout.tela.set('debug');
        return;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  async parar(): Promise<void> {
    if (this.rodando()) await ponte.tarefa.parar('testes').catch(() => undefined);
  }

  async rodarFalhas(): Promise<void> {
    const falhas = this.testes().filter((t) => t.linguagem === 'java' && this.estadoDe(t) === 'falhou');
    if (!falhas.length) return this.mensagens.alerta('nenhum teste falhou no último run');
    const classes = [...new Set(falhas.map((t) => t.classe))];
    await this.rodar('todos', classes.join(','));
  }

  async rodarTeste(t: TesteInfo): Promise<void> {
    if (t.linguagem === 'ts') return this.rodarFront(t.tipo);
    await this.rodar(t.tipo === 'unitario' ? 'unitario' : 'todos', `${t.classe}#${t.metodo}`);
  }

  /** `d`: roda só este teste com o depurador anexado (breakpoints do projeto valem). */
  async depurarTeste(t: TesteInfo): Promise<void> {
    if (t.linguagem !== 'java') return this.mensagens.alerta('depurar um teste só vale para os de Java (Maven e Gradle)');
    if (this.rodando()) return this.mensagens.alerta('já há testes rodando: espere ou pare (◼)');
    if (!this.injetor.get(JdtlsService).pronto()) return this.mensagens.alerta('o jdtls ainda está carregando o projeto');
    this.mensagens.mostrar(`depurando ${t.classe}#${t.metodo}: o Maven sobe só este teste e o depurador anexa quando ele esperar`);
    await this.rodar(t.tipo === 'unitario' ? 'unitario' : 'todos', `${t.classe}#${t.metodo}`, false, false, `${t.classe}#${t.metodo}`);
  }

  async rodarClasse(classe: string, tipo: TipoDeTeste = 'unitario'): Promise<void> {
    const t = this.testes().find((x) => x.classe === classe);
    if (t?.linguagem === 'ts') return this.rodarFront(t.tipo);
    await this.rodar(t?.tipo === 'unitario' || !t ? 'unitario' : 'todos', classe);
    void tipo;
  }

  /** Os do front rodam pelo painel de scripts do package.json (watch e e2e pedem terminal próprio). */
  private async rodarFront(tipo: FiltroDeTipo): Promise<void> {
    const nomes = this.scripts.scripts().map((s) => s.nome);
    const candidatos = tipo === 'e2e' ? ['e2e', 'test:e2e', 'cypress:run', 'playwright', 'e2e:ci'] : ['test', 'test:ci'];
    const nome = candidatos.find((c) => nomes.includes(c));
    if (!nome) {
      this.mensagens.alerta(tipo === 'e2e' ? 'não achei um script e2e no package.json' : 'não achei um script "test" no package.json');
      return;
    }
    this.layout.mostrar('scripts');
    await this.scripts.rodar(nome);
    this.mensagens.mostrar(`rodando "npm run ${nome}" no painel de scripts (Alt+Shift+J)`);
  }

  // ---------- ações do detalhe ----------

  abrirNoCodigo(t: TesteInfo | null = this.atual()): void {
    if (!t) return;
    this.fechar();
    void this.editor.abrir(t.caminho, t.linha);
  }

  async explicarFalha(t: TesteInfo | null = this.atual()): Promise<void> {
    const r = t ? this.resultadoDe(t) : null;
    if (!t || !r || r.estado !== 'falhou') return this.mensagens.alerta('escolha um teste que falhou');
    this.layout.tela.set('editor');
    this.layout.mostrar('ia');
    await this.ia.enviar(`O teste ${t.id} (${t.relativo}:${t.linha}) falhou.\n\nMensagem: ${r.mensagem ?? '(sem mensagem)'}\n\n${(r.detalhe ?? '').slice(0, 1800)}\n\nExplique a causa provável. Leia o teste e o código que ele exercita antes de responder; se a correção estiver no código, proponha a edição.`);
  }

  /** Um trecho do arquivo do teste ao redor da linha que falhou (a do stack trace que está no arquivo do teste). */
  async trechoDaFalha(t: TesteInfo): Promise<{ n: number; texto: string; falha: boolean }[]> {
    const r = this.resultadoDe(t);
    if (!r?.detalhe) return [];
    const arquivo = t.relativo.split('/').pop() ?? '';
    const m = new RegExp(`${arquivo.replace('.', '\\.')}:(\\d+)`).exec(r.detalhe);
    const linha = m ? Number(m[1]) : t.linha;
    const texto = await ponte.lerArquivo(t.caminho).catch(() => '');
    const linhas = texto.split(/\r?\n/);
    const de = Math.max(1, linha - 3);
    return linhas.slice(de - 1, linha + 1).map((l, i) => ({ n: de + i, texto: l, falha: de + i === linha }));
  }
}
