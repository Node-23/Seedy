import { computed, effect, inject, Injectable, isDevMode, signal, untracked } from '@angular/core';
import { ContainerDocker, PerfilBanco, ponte, TrafegoDocker } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { LayoutService } from '../layout/layout.service';
import { BancoService } from '../banco/banco.service';
import { TerminalService } from '../terminal/terminal.service';
import { EscolhaService } from '../escolha/escolha.service';
import { lerLinha, LinhaDeLog } from '../servidor/log';
import { ConfigService, ServidorDocker } from '../config/config.service';

export type TipoDeConexao = 'depends' | 'trafego' | 'config' | 'porta';

/** Uma seta do mapa (mockup 15). `de` = '@host' para porta publicada. */
export interface Conexao {
  de: string;
  para: string;
  tipo: TipoDeConexao;
  rotulo: string;
}

export interface GrupoDeContainers {
  titulo: string;
  containers: ContainerDocker[];
}

export const HOST = '@host';
const INTERVALO_MS = 5000;
const LIMITE_DE_LINHAS = 3000;
const SENHA = /(PASS|SECRET|TOKEN|KEY|CREDENTIAL)/i;

/**
 * Containers do Docker (Fase 8, mockups 15 e 16): lista, conexões para o mapa (rede,
 * depends_on, configuração, tráfego medido e portas no host), ações, logs ao vivo,
 * terminal dentro do container e "ligar ao banco" do Seedy.
 */
@Injectable({ providedIn: 'root' })
export class DockerService {
  private readonly projeto = inject(ProjetoService);
  private readonly mensagens = inject(MensagensService);
  private readonly layout = inject(LayoutService);
  private readonly banco = inject(BancoService);
  private readonly terminal = inject(TerminalService);
  private readonly escolha = inject(EscolhaService);
  private readonly config = inject(ConfigService);

  // ---------- servidor (mockups 66 e 67) ----------

  readonly servidores = computed<ServidorDocker[]>(() => this.config.dockerGlobal().servidores ?? []);
  /** Servidor em uso; null = o Docker desta máquina. */
  readonly servidor = computed<ServidorDocker | null>(() => {
    const nome = this.config.dockerGlobal().atual;
    return (nome && this.servidores().find((s) => s.nome === nome)) || null;
  });
  readonly remoto = computed(() => this.servidor() !== null);
  readonly producao = computed(() => this.servidor()?.ambiente === 'producao');
  /** O `-H` do CLI do Docker para o servidor em uso. */
  readonly host = computed(() => hostDocker(this.servidor()));
  /** A janela de escolher o servidor (tecla H) está aberta. */
  readonly escolhendo = signal(false);

  readonly versao = signal<string | null>(null);
  readonly erro = signal<string | null>(null);
  readonly containers = signal<ContainerDocker[]>([]);
  readonly trafego = signal<TrafegoDocker[]>([]);
  readonly trafegoEm = signal<number | null>(null);
  readonly uso = signal(new Map<string, { cpu: string; memoria: string }>());
  readonly selecionado = signal<string | null>(null);
  readonly logs = signal(new Map<string, LinhaDeLog[]>());
  readonly seguindo = signal<string | null>(null);
  readonly ocupado = signal<string | null>(null);
  /** Quantos rodam em cada servidor da última vez que o Seedy olhou (para a janela de escolher). */
  readonly rodandoEm = signal(new Map<string, number>());

  /** A tela ou o painel estão abertos: só então o Seedy consulta o Docker periodicamente. */
  readonly visivel = computed(() => this.layout.tela() === 'containers' || this.layout.disposicao().visiveis.containers);
  readonly rodando = computed(() => this.containers().filter((c) => c.estado === 'running'));

  /** Compose do projeto aberto (o que tem a pasta do projeto como working_dir). */
  readonly composeDoProjeto = computed(() => {
    if (this.remoto()) return null;
    const raiz = normal(this.projeto.raiz() ?? '');
    return this.containers().find((c) => c.composePasta && normal(c.composePasta) === raiz)?.composeProjeto ?? null;
  });

  /** Grupos da lista: o compose do projeto, os outros composes e os soltos. */
  readonly grupos = computed<GrupoDeContainers[]>(() => {
    const doProjeto = this.composeDoProjeto();
    const porProjeto = new Map<string, ContainerDocker[]>();
    const soltos: ContainerDocker[] = [];
    for (const c of this.containers()) {
      if (c.composeProjeto) porProjeto.set(c.composeProjeto, [...(porProjeto.get(c.composeProjeto) ?? []), c]);
      else soltos.push(c);
    }
    const ordem = [...porProjeto.keys()].sort((a, b) => Number(b === doProjeto) - Number(a === doProjeto) || a.localeCompare(b));
    const ordenar = (l: ContainerDocker[]) => l.slice().sort((a, b) => Number(b.estado === 'running') - Number(a.estado === 'running') || a.nome.localeCompare(b.nome));
    return [
      ...ordem.map((p) => ({ titulo: `COMPOSE · ${p.toUpperCase()}`, containers: ordenar(porProjeto.get(p)!) })),
      ...(soltos.length ? [{ titulo: 'SOLTOS', containers: ordenar(soltos) }] : []),
    ];
  });
  readonly ordenados = computed(() => this.grupos().flatMap((g) => g.containers));
  readonly atual = computed(() => this.containers().find((c) => c.nome === this.selecionado()) ?? this.ordenados()[0] ?? null);
  readonly redes = computed(() => [...new Set(this.containers().flatMap((c) => c.redes.map((r) => r.nome)))]);

  /** Todas as setas do mapa. */
  readonly conexoes = computed<Conexao[]>(() => {
    const lista = this.containers();
    const saida: Conexao[] = [];
    const tem = (de: string, para: string, tipo: TipoDeConexao) => saida.some((x) => x.de === de && x.para === para && x.tipo === tipo);
    // depends_on do compose
    for (const c of lista) {
      for (const servico of c.dependeDe) {
        const alvo = lista.find((o) => o.composeProjeto === c.composeProjeto && o.composeServico === servico);
        if (alvo) saida.push({ de: c.nome, para: alvo.nome, tipo: 'depends', rotulo: 'depends_on' });
      }
    }
    // tráfego medido agora
    for (const t of this.trafego()) {
      const atual = saida.find((x) => x.de === t.de && x.para === t.para && x.tipo === 'trafego');
      if (atual) atual.rotulo = `${Number(atual.rotulo.split(' ')[0]) + t.conexoes} conexões`;
      else saida.push({ de: t.de, para: t.para, tipo: 'trafego', rotulo: `${t.conexoes} ${t.conexoes === 1 ? 'conexão' : 'conexões'}` });
    }
    // pela configuração: variável de ambiente que aponta para o nome de outro container
    for (const c of lista) {
      for (const o of lista) {
        if (o === c || tem(c.nome, o.nome, 'depends')) continue;
        // Só entre containers da mesma rede (fora dela o nome nem resolveria).
        if (!c.redes.some((r) => o.redes.some((x) => x.nome === r.nome))) continue;
        const nomes = [o.nome, o.composeServico, ...o.redes.flatMap((r) => r.apelidos)].filter((n): n is string => !!n && n.length > 1 && !/^[0-9a-f]{12}$/.test(n));
        // O nome como host: o valor inteiro, "://db", "@db" ou "db:5432" (e não "/data/db").
        const comoHost = (valor: string, n: string) => {
          const e = escapar(n);
          return new RegExp(`^${e}$|(://|@)${e}(?=[:/?,;]|$)|(^|[\\s,;=])${e}:\\d+`, 'i').test(valor);
        };
        const variavel = c.ambiente.find((e) => {
          const valor = e.slice(e.indexOf('=') + 1);
          return nomes.some((n) => comoHost(valor, n));
        });
        if (variavel) saida.push({ de: c.nome, para: o.nome, tipo: 'config', rotulo: variavel.split('=')[0] });
      }
    }
    // portas publicadas no host
    for (const c of lista) {
      const portas = c.portas.filter((p) => p.host !== null);
      if (portas.length && c.estado === 'running') saida.push({ de: HOST, para: c.nome, tipo: 'porta', rotulo: portas.map((p) => `:${p.host}`).join(' ') });
    }
    return saida;
  });

  /** Perfil de banco do Seedy que usa a porta publicada do container (marca "◆ Homolog"). */
  readonly perfisPorContainer = computed(() => {
    const mapa = new Map<string, string>();
    for (const c of this.containers()) {
      for (const p of c.portas) {
        const destino = this.servidor()?.destino ?? null;
        const perfil = this.banco.perfis().find((b) => (b.ssh || null) === destino && /^(localhost|127\.0\.0\.1|::1)$/.test(b.host) && b.porta === p.host);
        if (perfil) mapa.set(c.nome, perfil.nome);
      }
    }
    return mapa;
  });

  private relogio: ReturnType<typeof setInterval> | null = null;

  constructor() {
    effect(() => {
      const visivel = this.visivel();
      untracked(() => {
        if (visivel) {
          void this.atualizar(true);
          this.relogio ??= setInterval(() => void this.atualizar(false), INTERVALO_MS);
        } else if (this.relogio) {
          clearInterval(this.relogio);
          this.relogio = null;
        }
      });
    });
    // Logs acompanham o container escolhido enquanto a tela/painel estão abertos.
    effect(() => {
      const c = this.atual();
      const visivel = this.visivel();
      untracked(() => {
        if (visivel && c && c.nome !== this.seguindo()) void this.seguirLogs(c.nome);
        if (!visivel && this.seguindo()) void this.pararLogs();
      });
    });
    // Trocou de servidor: limpa o que era do outro e lê o novo.
    let hostAnterior: string | null | undefined;
    effect(() => {
      const h = this.host();
      untracked(() => {
        if (hostAnterior === undefined) return void (hostAnterior = h);
        if (h === hostAnterior) return;
        hostAnterior = h;
        void this.pararLogs();
        this.containers.set([]);
        this.trafego.set([]);
        this.uso.set(new Map());
        this.logs.set(new Map());
        this.selecionado.set(null);
        this.versao.set(null);
        this.erro.set(null);
        if (this.visivel()) void this.atualizar(true);
      });
    });
    if (isDevMode()) Object.assign(window, { seedyDocker: this });
  }

  private lendo = false;

  async atualizar(completo: boolean): Promise<void> {
    // Por SSH uma leitura pode passar dos 5 s do relógio: não empilha outra por cima.
    if (this.lendo) return;
    this.lendo = true;
    const host = this.host();
    const valeAinda = () => host === this.host();
    try {
      if (completo || !this.versao()) {
        const v = await ponte.docker.versao(host);
        if (!valeAinda()) return;
        this.versao.set(v);
      }
      const [lista, trafego] = await Promise.all([ponte.docker.listar(host), ponte.docker.trafego(host).catch(() => this.trafego())]);
      if (!valeAinda()) return;
      this.containers.set(lista);
      this.trafego.set(trafego);
      this.trafegoEm.set(Date.now());
      this.erro.set(null);
      this.rodandoEm.update((m) => new Map(m).set(this.servidor()?.nome ?? '', lista.filter((c) => c.estado === 'running').length));
      if (completo || this.layout.tela() === 'containers') void ponte.docker.uso(host).then((u) => valeAinda() && this.uso.set(new Map(u.map((x) => [x.nome, x]))));
    } catch (e) {
      if (!valeAinda()) return;
      this.versao.set(null);
      this.erro.set(String(e));
    } finally {
      this.lendo = false;
    }
  }

  /** O começo de todo comando do Docker que vai para o terminal ou para uma tarefa. */
  comando(...args: string[]): string[] {
    const h = this.host();
    return h ? ['docker', '-H', h, ...args] : ['docker', ...args];
  }

  // ---------- servidores ----------

  /** Passa a usar outro servidor (null = local). */
  async usar(nome: string | null): Promise<void> {
    if (nome === (this.servidor()?.nome ?? null)) return;
    await this.config.gravar({ docker: { ...this.config.dockerGlobal(), atual: nome } });
    const s = this.servidor();
    this.mensagens.mostrar(s ? `Docker em ${s.nome} (ssh ${s.destino})` : 'Docker desta máquina');
  }

  /** Grava (cria ou troca) um servidor; `antes` é o nome que ele tinha, ao editar. */
  async salvarServidor(s: ServidorDocker, antes: string | null): Promise<string | null> {
    const nome = s.nome.trim();
    const destino = s.destino.trim();
    if (!nome) return 'dê um nome ao servidor';
    if (nome.toLowerCase() === 'local') return '"local" é o Docker desta máquina';
    if (!/^[^\s-][^\s]*$/.test(destino)) return 'destino SSH inválido (usuario@servidor ou um Host do ~/.ssh/config)';
    if (!(s.porta > 0 && s.porta < 65536)) return 'porta inválida';
    if (this.servidores().some((x) => x.nome === nome && x.nome !== antes)) return `já existe um servidor "${nome}"`;
    const lista = this.servidores().filter((x) => x.nome !== antes);
    lista.push({ ...s, nome, destino });
    const atual = this.config.dockerGlobal().atual;
    await this.config.gravar({ docker: { servidores: lista, atual: atual === antes && antes ? nome : (atual ?? null) } });
    return null;
  }

  async apagarServidor(nome: string): Promise<void> {
    const ok = await this.escolha.escolherUm(`APAGAR O SERVIDOR ${nome.toUpperCase()}?`, [
      { rotulo: 'Apagar', detalhe: 'só tira da lista do Seedy; nada muda no servidor', valor: true },
      { rotulo: 'Cancelar', valor: false },
    ]);
    if (!ok) return;
    const atual = this.config.dockerGlobal().atual;
    await this.config.gravar({ docker: { servidores: this.servidores().filter((x) => x.nome !== nome), atual: atual === nome ? null : (atual ?? null) } });
  }

  /** Confere se o Docker do servidor responde: versão, quantos containers e quanto demorou. */
  async testar(s: ServidorDocker | null): Promise<string> {
    const host = hostDocker(s);
    const inicio = performance.now();
    const versao = await ponte.docker.versao(host);
    const lista = await ponte.docker.listar(host);
    const ms = Math.round(performance.now() - inicio);
    return `Docker ${versao} respondeu em ${ms} ms · ${lista.length} container${lista.length === 1 ? '' : 's'}`;
  }

  /** Em produção, parar e reiniciar pedem confirmação com o nome do servidor. */
  private async confirmarEmProducao(nome: string, verbo: string): Promise<boolean> {
    const s = this.servidor();
    if (!s || s.ambiente !== 'producao') return true;
    // Cancelar vem primeiro: um ⏎ distraído não mexe em produção.
    const ok = await this.escolha.escolherUm(`${verbo.toUpperCase()} ${nome} EM PRODUÇÃO?`, [
      { rotulo: 'Cancelar', valor: false },
      { rotulo: `${verbo[0].toUpperCase()}${verbo.slice(1)} em ${s.nome}`, detalhe: `ssh ${s.destino} · produção`, valor: true },
    ]);
    return !!ok;
  }

  escolher(nome: string | undefined): void {
    if (nome) this.selecionado.set(nome);
  }

  // ---------- ações ----------

  async iniciarOuParar(nome = this.atual()?.nome): Promise<void> {
    const c = this.containers().find((x) => x.nome === nome);
    if (!c) return;
    if (c.estado === 'running' && !(await this.confirmarEmProducao(c.nome, 'parar'))) return;
    await this.acao(c.nome, c.estado === 'running' ? 'stop' : 'start');
  }

  async reiniciar(nome = this.atual()?.nome): Promise<void> {
    if (nome && (await this.confirmarEmProducao(nome, 'reiniciar'))) await this.acao(nome, 'restart');
  }

  private async acao(nome: string, acao: 'start' | 'stop' | 'restart'): Promise<void> {
    const verbo = { start: 'iniciando', stop: 'parando', restart: 'reiniciando' }[acao];
    this.ocupado.set(`${verbo} ${nome}`);
    try {
      await ponte.docker.acao(nome, acao, this.host());
      this.mensagens.mostrar(`${nome}: ${acao === 'stop' ? 'parado' : acao === 'start' ? 'iniciado' : 'reiniciado'}`);
    } catch (e) {
      this.mensagens.erro(`${nome}: ${e}`);
    } finally {
      this.ocupado.set(null);
      await this.atualizar(false);
    }
  }

  /** docker compose up -d / down na pasta do compose do projeto (ou do container escolhido). */
  async compose(acao: 'up' | 'down'): Promise<void> {
    if (this.remoto()) return void this.mensagens.alerta('compose up/down só no Docker desta máquina (o compose do servidor fica lá)');
    const pasta = this.atual()?.composePasta ?? this.projeto.raiz();
    if (!pasta) return;
    const id = `compose:${acao}`;
    this.ocupado.set(`compose ${acao}`);
    await ponte.tarefa
      .iniciar(id, pasta, acao === 'up' ? ['docker', 'compose', 'up', '-d'] : ['docker', 'compose', 'down'], (l) => this.registrar(`compose ${acao}`, l), (codigo) => {
        this.ocupado.set(null);
        if (codigo) this.mensagens.erro(`docker compose ${acao} falhou (código ${codigo}) — veja os logs`);
        else this.mensagens.mostrar(`docker compose ${acao} concluído`);
        void this.atualizar(false);
      })
      .catch((e) => {
        this.ocupado.set(null);
        this.mensagens.erro(String(e));
      });
  }

  /** compose down pede confirmação (remove os containers do compose). */
  async composeDown(): Promise<void> {
    if (this.remoto()) return void this.compose('down');
    const ok = await this.escolha.escolherUm('DOCKER COMPOSE DOWN?', [
      { rotulo: 'Derrubar', detalhe: 'para e remove os containers do compose (os volumes ficam)', valor: true },
      { rotulo: 'Cancelar', valor: false },
    ]);
    if (ok) await this.compose('down');
  }

  // ---------- logs ----------

  async seguirLogs(nome: string): Promise<void> {
    await this.pararLogs();
    const raiz = this.projeto.raiz() ?? '.';
    this.seguindo.set(nome);
    this.logs.update((m) => new Map(m).set(nome, []));
    await ponte.tarefa
      .iniciar(`logs:${nome}`, raiz, this.comando('logs', '-f', '--tail', '300', '--timestamps', nome), (l) => this.registrar(nome, l), () => {
        if (this.seguindo() === nome) this.seguindo.set(null);
      })
      .catch(() => this.seguindo.set(null));
  }

  async pararLogs(): Promise<void> {
    const atual = this.seguindo();
    if (!atual) return;
    this.seguindo.set(null);
    await ponte.tarefa.parar(`logs:${atual}`).catch(() => undefined);
  }

  private contador = 0;

  private registrar(nome: string, textos: string[]): void {
    this.logs.update((m) => {
      const antes = m.get(nome) ?? [];
      let anterior = antes[antes.length - 1] ?? null;
      const novas = textos.map((t) => {
        // "2026-11-21T14:02:11.123456789Z mensagem": a hora vira HH:MM:SS na frente.
        const ts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\.\d+Z\s?(.*)$/.exec(t);
        const l = lerLinha(ts ? ts[2] : t, ++this.contador, anterior);
        // O Docker manda em UTC; a tela mostra a hora local.
        if (ts && !l.hora) l.hora = new Date(`${ts[1]}Z`).toTimeString().slice(0, 8);
        anterior = l;
        return l;
      });
      return new Map(m).set(nome, [...antes, ...novas].slice(-LIMITE_DE_LINHAS));
    });
  }

  // ---------- terminal e banco ----------

  /** Shell dentro do container no terminal integrado (bash se tiver, senão sh). */
  abrirTerminal(nome = this.atual()?.nome): void {
    const c = this.containers().find((x) => x.nome === nome);
    if (!c) return;
    if (c.estado !== 'running') return void this.mensagens.alerta(`${c.nome} não está rodando`);
    const s = this.servidor();
    this.terminal.abrir(`🐳 ${c.nome}${s ? ` · ${s.nome}` : ''}`, this.comando('exec', '-it', c.nome, 'sh', '-c', 'command -v bash >/dev/null 2>&1 && exec bash || exec sh'));
    this.layout.tela.set('editor');
  }

  /** O perfil de banco que o container publica (PostgreSQL ou MySQL), ou o motivo de não dar. */
  perfilParaBanco(nome: string | undefined): { perfil: PerfilBanco; senha: string | undefined } | string {
    const c = this.containers().find((x) => x.nome === nome);
    if (!c) return `container "${nome}" não existe`;
    const tipo = /postgres|postgis|timescale/i.test(c.imagem) ? 'postgres' : /mysql|mariadb|percona/i.test(c.imagem) ? 'mysql' : null;
    if (!tipo) return `${c.nome} não parece um PostgreSQL nem um MySQL`;
    const padrao = tipo === 'postgres' ? 5432 : 3306;
    const porta = c.portas.find((p) => p.container === padrao && p.host)?.host ?? c.portas.find((p) => p.host)?.host;
    if (!porta) return `${c.nome} não publica a porta ${padrao} no host`;
    const env = (k: string) => c.ambiente.find((e) => e.startsWith(`${k}=`))?.slice(k.length + 1);
    const usuario = tipo === 'postgres' ? (env('POSTGRES_USER') ?? 'postgres') : (env('MYSQL_USER') ?? 'root');
    const senha = tipo === 'postgres' ? env('POSTGRES_PASSWORD') : usuario === 'root' ? env('MYSQL_ROOT_PASSWORD') : env('MYSQL_PASSWORD');
    const banco = tipo === 'postgres' ? (env('POSTGRES_DB') ?? usuario) : (env('MYSQL_DATABASE') ?? '');
    // No servidor: o banco é alcançado pelo túnel do ssh do sistema até a porta publicada lá.
    const s = this.servidor();
    return {
      senha,
      perfil: {
        id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        nome: s ? `${c.composeServico ?? c.nome} · ${s.nome}` : (c.composeServico ?? c.nome),
        ambiente: s?.ambiente ?? 'local',
        tipo,
        host: s ? '127.0.0.1' : 'localhost',
        porta,
        banco,
        usuario,
        somenteLeitura: false,
        ssl: 'desligado',
        ssh: s?.destino ?? null,
        sshPorta: s?.porta ?? 22,
        sshUsuario: null,
        sshChave: null,
      },
    };
  }

  /** Container de PostgreSQL/MySQL vira conexão no painel de banco (o editor abre preenchido). */
  ligarAoBanco(nome = this.atual()?.nome): void {
    const r = this.perfilParaBanco(nome);
    if (typeof r === 'string') return void this.mensagens.alerta(r);
    this.banco.editando.set({ novo: true, senha: r.senha, perfil: r.perfil });
    this.layout.tela.set('editor');
  }

  /** Variável de ambiente com cara de senha aparece mascarada. */
  ambienteVisivel(e: string): string {
    const i = e.indexOf('=');
    return i > 0 && SENHA.test(e.slice(0, i)) ? `${e.slice(0, i)}=••••` : e;
  }
}

/** `ssh://destino[:porta]` para o `docker -H`; null = local. */
export function hostDocker(s: ServidorDocker | null): string | null {
  if (!s) return null;
  return `ssh://${s.destino}${s.porta && s.porta !== 22 ? `:${s.porta}` : ''}`;
}

function normal(c: string): string {
  return c.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function escapar(t: string): string {
  return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
