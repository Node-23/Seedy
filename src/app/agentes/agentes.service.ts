import { computed, effect, inject, Injectable, isDevMode, signal, untracked } from '@angular/core';
import { ConfigService } from '../config/config.service';
import { EditorService } from '../editor/editor.service';
import { EscolhaService } from '../escolha/escolha.service';
import { EnvService } from '../execucao/env.service';
import { JdkProjetoService } from '../execucao/jdk-projeto.service';
import { motivoSensivel } from '../ia/comandos-sensiveis';
import { IaService } from '../ia/ia.service';
import { InstrucoesService } from '../ia/instrucoes.service';
import { BlocoDaApi, MensagemDaApi, novoPedido, pedirComStream, resultadoDeFerramenta } from '../ia/stream';
import { LayoutService } from '../layout/layout.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { ponte } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';

export type EstadoDoAgente = 'na-fila' | 'pensando' | 'esperando' | 'pronto' | 'parado' | 'erro' | 'juntado';

export type ItemDoAgente =
  | { tipo: 'usuario'; texto: string }
  | { tipo: 'texto'; texto: string }
  | { tipo: 'passo'; rotulo: string; detalhe: string; ok: boolean | null }
  | { tipo: 'erro'; texto: string };

export interface MudancaDoAgente {
  caminho: string;
  /** A, M, D ou R (do `git diff --name-status`). */
  estado: string;
  mais: number;
  menos: number;
}

export interface Agente {
  id: number;
  titulo: string;
  /** A cópia do projeto (git worktree) onde o agente trabalha. */
  pasta: string;
  branch: string;
  /** A branch do usuário quando o agente nasceu (para onde ele volta ao juntar). */
  base: string;
  baseCommit: string;
  /** O commit do trabalho do agente, quando ele foi juntado (a cópia já não existe; o diff sai daqui). */
  commitFinal?: string;
  estado: EstadoDoAgente;
  itens: ItemDoAgente[];
  historico: MensagemDaApi[];
  mudancas: MudancaDoAgente[];
  criadoEm: number;
  atualizadoEm: number;
  /** Comando sensível esperando a aprovação do usuário. */
  pedido: { comando: string; motivo: string } | null;
}

const MAX_VOLTAS = 150;
const LIMITE_PADRAO = 3;
const LIMITE_DE_SAIDA = 30_000;

const SISTEMA = `Você é um agente de programação do Seedy, a IDE do usuário. Você trabalha sozinho numa cópia isolada do projeto (um git worktree numa branch só sua), enquanto o usuário segue trabalhando na pasta dele. Nada do que você faz aqui chega ao projeto do usuário até ele revisar o diff e juntar.

- Edite os arquivos direto com editar_arquivo: não há aprovação a cada edição.
- Rode build e testes com executar_comando para conferir o que fez (a pasta atual do comando é a raiz da sua cópia). Comandos sensíveis (apagar em massa, publicar, git push…) esperam o usuário aprovar.
- Não faça commit, merge nem troque de branch: o Seedy faz o commit quando o usuário juntar.
- Leia o código antes de mudar. Siga as instruções do projeto (CLAUDE.md, AGENTS.md) se existirem.
- Quando terminar, responda em português com um resumo curto: o que mudou (arquivos) e como você conferiu (comandos e resultado). Se ficou algo por fazer ou alguma dúvida, diga.`;

const FERRAMENTAS = [
  {
    name: 'ler_arquivo',
    description: 'Lê um arquivo da sua cópia do projeto, com as linhas numeradas. Use inicio/fim para arquivos grandes.',
    input_schema: { type: 'object', properties: { caminho: { type: 'string', description: 'Relativo à raiz, com "/"' }, inicio: { type: 'integer' }, fim: { type: 'integer' } }, required: ['caminho'] },
  },
  {
    name: 'listar_pasta',
    description: 'Lista o que há numa pasta da sua cópia do projeto (pastas terminam em "/").',
    input_schema: { type: 'object', properties: { caminho: { type: 'string', description: 'Relativo à raiz; "" ou "." para a raiz' } }, required: ['caminho'] },
  },
  {
    name: 'buscar_no_projeto',
    description: 'Busca um texto (ou regex) nos arquivos da sua cópia e devolve arquivo:linha: trecho.',
    input_schema: { type: 'object', properties: { texto: { type: 'string' }, mascara: { type: 'string', description: 'Ex.: *.java, !*Test.java' }, regex: { type: 'boolean' } }, required: ['texto'] },
  },
  {
    name: 'editar_arquivo',
    description:
      'Muda um arquivo da sua cópia, gravando direto. Mande `trecho_antigo` + `trecho_novo` (troca exata, o trecho antigo precisa aparecer uma vez só) ou `conteudo` (o arquivo inteiro; é assim que se cria um arquivo novo).',
    input_schema: {
      type: 'object',
      properties: { caminho: { type: 'string' }, trecho_antigo: { type: 'string' }, trecho_novo: { type: 'string' }, conteudo: { type: 'string' } },
      required: ['caminho'],
    },
  },
  {
    name: 'executar_comando',
    description: 'Roda um comando de shell na raiz da sua cópia (build, testes, scripts) e devolve a saída e o código de saída. Não use para subir servidores que não terminam.',
    input_schema: { type: 'object', properties: { comando: { type: 'string' }, segundos: { type: 'number', description: 'Quanto esperar (padrão 300, máximo 900)' } }, required: ['comando'] },
  },
];

const ROTULOS: Record<string, string> = { ler_arquivo: 'leu', listar_pasta: 'listou', buscar_no_projeto: 'buscou', editar_arquivo: 'editou', executar_comando: 'rodou' };

function cortar(texto: string): string {
  return texto.length > LIMITE_DE_SAIDA ? `${texto.slice(0, LIMITE_DE_SAIDA / 2)}\n… (cortado) …\n${texto.slice(-LIMITE_DE_SAIDA / 2)}` : texto;
}

function tituloDe(texto: string): string {
  const linha = texto.trim().split('\n')[0];
  return linha.length > 80 ? `${linha.slice(0, 79)}…` : linha;
}

/**
 * Agentes de IA em paralelo (mockup 61), Alt+Shift+W ou `␣ &`: cada agente recebe um pedido e trabalha
 * sozinho numa cópia do projeto (git worktree na branch `seedy/agente-N`), editando e rodando comandos
 * sem atrapalhar o usuário. No fim, o usuário vê o diff e junta na branch dele ou descarta.
 */
@Injectable({ providedIn: 'root' })
export class AgentesService {
  private readonly projeto = inject(ProjetoService);
  private readonly layout = inject(LayoutService);
  private readonly config = inject(ConfigService);
  private readonly editor = inject(EditorService);
  private readonly escolha = inject(EscolhaService);
  private readonly mensagens = inject(MensagensService);
  private readonly ia = inject(IaService);
  private readonly instrucoes = inject(InstrucoesService);
  private readonly env = inject(EnvService);
  private readonly jdk = inject(JdkProjetoService);

  readonly agentes = signal<Agente[]>([]);
  readonly selecionado = signal<number | null>(null);
  readonly pasta = signal<string | null>(null);

  readonly limite = computed(() => Math.max(1, Math.min(10, this.config.atual().ia.agentes ?? LIMITE_PADRAO)));
  readonly atual = computed(() => this.agentes().find((a) => a.id === this.selecionado()) ?? this.agentes()[0] ?? null);
  readonly contagem = computed(() => {
    const c = { pensando: 0, esperando: 0, pronto: 0, fila: 0 };
    for (const a of this.agentes()) {
      if (a.estado === 'pensando') c.pensando++;
      else if (a.estado === 'esperando') c.esperando++;
      else if (a.estado === 'pronto') c.pronto++;
      else if (a.estado === 'na-fila') c.fila++;
    }
    return c;
  });
  /** O primeiro agente que espera o usuário aprovar um comando. */
  readonly pedindo = computed(() => this.agentes().find((a) => a.estado === 'esperando' && a.pedido) ?? null);

  /** Cada laço tem sua geração: parar um agente invalida o que ainda chegar do laço antigo. */
  private readonly geracoes = new Map<number, number>();
  private readonly pedidos = new Map<number, number>();
  private readonly aprovacoes = new Map<number, (sim: boolean) => void>();
  /** Mensagens mandadas enquanto o agente trabalha: entram junto com os próximos resultados. */
  private readonly filas = new Map<number, string[]>();
  private salvarDepois: ReturnType<typeof setTimeout> | null = null;
  private raizCarregada: string | null = null;

  constructor() {
    if (isDevMode()) Object.assign(window, { seedyAgentes: this });
    effect(() => {
      const raiz = this.projeto.raiz();
      untracked(() => void this.carregar(raiz));
    });
  }

  // ---------- tela ----------

  abrirTela(): void {
    this.layout.tela.set('agentes');
  }

  alternar(): void {
    if (this.layout.tela() === 'agentes') this.fechar();
    else this.abrirTela();
  }

  fechar(): void {
    this.layout.tela.set('editor');
    queueMicrotask(() => this.editor.focar());
  }

  doId(id: number): Agente | null {
    return this.agentes().find((a) => a.id === id) ?? null;
  }

  // ---------- disco ----------

  private async carregar(raiz: string | null): Promise<void> {
    this.raizCarregada = raiz;
    this.agentes.set([]);
    this.pasta.set(null);
    if (!raiz) return;
    try {
      const pasta = await ponte.agentesPasta(raiz);
      if (this.raizCarregada !== raiz) return;
      this.pasta.set(pasta);
      const texto = await ponte.lerArquivo(this.arquivo(pasta)).catch(() => null);
      if (!texto || this.raizCarregada !== raiz) return;
      const lista = (JSON.parse(texto) as Agente[]).map((a) => ({
        ...a,
        // O Seedy fechou no meio do trabalho: o agente fica parado, pronto para continuar.
        estado: a.estado === 'pensando' || a.estado === 'esperando' || a.estado === 'na-fila' ? ('parado' as const) : a.estado,
        pedido: null,
      }));
      this.agentes.set(lista);
    } catch (e) {
      console.warn('agentes: não consegui ler a lista', e);
    }
  }

  private arquivo(pasta: string): string {
    return `${pasta}${pasta.includes('\\') ? '\\' : '/'}agentes.json`;
  }

  private salvar(): void {
    if (this.salvarDepois) clearTimeout(this.salvarDepois);
    this.salvarDepois = setTimeout(() => {
      const pasta = this.pasta();
      if (pasta) void ponte.gravarArquivo(this.arquivo(pasta), JSON.stringify(this.agentes())).catch((e) => console.warn('agentes: não consegui gravar', e));
    }, 400);
  }

  private mudar(id: number, fn: (a: Agente) => Partial<Agente>): void {
    this.agentes.update((l) => l.map((a) => (a.id === id ? { ...a, ...fn(a), atualizadoEm: Date.now() } : a)));
    this.salvar();
  }

  private adicionar(id: number, item: ItemDoAgente): void {
    this.mudar(id, (a) => ({ itens: [...a.itens, item] }));
  }

  /** Troca o último item igual a `antigo` (o texto que ainda chega, o passo que terminou). */
  private substituir(id: number, antigo: ItemDoAgente, novo: ItemDoAgente): void {
    this.mudar(id, (a) => ({ itens: a.itens.map((i) => (i === antigo ? novo : i)) }));
  }

  // ---------- criar, mandar, parar ----------

  /** Pede o pedido e cria um agente novo (n). */
  async novo(): Promise<void> {
    const texto = await this.escolha.perguntar('NOVO AGENTE', {
      placeholder: 'o que este agente deve fazer…',
      dica: 'ele trabalha numa cópia do projeto (git worktree) a partir do último commit; nada muda aqui até você juntar',
    });
    if (texto) await this.criar(texto);
  }

  async criar(pedido: string): Promise<Agente | null> {
    const raiz = this.projeto.raiz();
    const pasta = this.pasta();
    if (!raiz || !pasta) return this.falhar('abra um projeto antes');
    if (!(await this.ia.garantirChave())) return null;
    if (ponte.ia.modo !== 'chave') return this.falhar('os agentes usam a chave da API (troque o modo da IA nas configurações)');
    const topo = await ponte.git(raiz, ['rev-parse', '--show-toplevel']);
    if (topo.codigo !== 0) return this.falhar('os agentes precisam de um repositório git (cada um trabalha numa branch própria)');
    const commit = await ponte.git(raiz, ['rev-parse', 'HEAD']);
    if (commit.codigo !== 0) return this.falhar('o repositório ainda não tem commits');
    const base = (await ponte.branchAtual(raiz)) ?? 'HEAD';
    const sep = pasta.includes('\\') ? '\\' : '/';
    let id = Math.max(0, ...this.agentes().map((a) => a.id)) + 1;
    // Uma branch antiga com o mesmo número (de um agente que sumiu da lista) não pode ser reaproveitada.
    while ((await ponte.git(raiz, ['rev-parse', '--verify', '--quiet', `refs/heads/seedy/agente-${id}`])).codigo === 0) id++;
    const branch = `seedy/agente-${id}`;
    const dir = `${pasta}${sep}${id}`;
    const r = await ponte.git(raiz, ['worktree', 'add', '-b', branch, dir, commit.saida.trim()]);
    if (r.codigo !== 0) return this.falhar(`não consegui criar a cópia: ${(r.erro || r.saida).trim()}`);
    const agente: Agente = {
      id,
      titulo: tituloDe(pedido),
      pasta: dir,
      branch,
      base,
      baseCommit: commit.saida.trim(),
      estado: 'na-fila',
      itens: [{ tipo: 'usuario', texto: pedido }],
      historico: [{ role: 'user', content: [{ type: 'text', text: pedido }] }],
      mudancas: [],
      criadoEm: Date.now(),
      atualizadoEm: Date.now(),
      pedido: null,
    };
    this.agentes.update((l) => [agente, ...l]);
    this.selecionado.set(id);
    this.salvar();
    this.agendar();
    return agente;
  }

  /** Mais um pedido para o agente (continua a conversa). */
  mandar(id: number, texto: string): void {
    const a = this.doId(id);
    if (!a || !texto.trim() || a.estado === 'juntado') return;
    this.adicionar(id, { tipo: 'usuario', texto });
    if (a.estado === 'pensando' || a.estado === 'esperando') {
      this.filas.set(id, [...(this.filas.get(id) ?? []), texto]);
      return;
    }
    this.mudar(id, (x) => ({ historico: [...x.historico, { role: 'user', content: [{ type: 'text', text: texto }] }], estado: 'na-fila' }));
    this.agendar();
  }

  parar(id: number): void {
    const a = this.doId(id);
    if (!a || (a.estado !== 'pensando' && a.estado !== 'esperando' && a.estado !== 'na-fila')) return;
    this.geracoes.set(id, (this.geracoes.get(id) ?? 0) + 1);
    const pedido = this.pedidos.get(id);
    if (pedido) void ponte.ia.parar(pedido).catch(() => undefined);
    this.aprovacoes.get(id)?.(false);
    this.aprovacoes.delete(id);
    this.filas.delete(id);
    this.mudar(id, (x) => {
      // Toda chamada de ferramenta precisa de um resultado, mesmo a que não terminou.
      const ultima = x.historico.at(-1);
      const abertas = ultima?.role === 'assistant' ? ultima.content.filter((b) => b.type === 'tool_use') : [];
      const historico = abertas.length ? [...x.historico, { role: 'user' as const, content: abertas.map((c) => resultadoDeFerramenta(c, 'interrompido pelo usuário', true)) }] : x.historico;
      return { historico, estado: 'parado', pedido: null, itens: [...x.itens, { tipo: 'erro', texto: 'parado pelo usuário.' }] };
    });
    this.agendar();
  }

  /** `s`: para o agente escolhido, ou todos se ele não está trabalhando. */
  pararTodos(): void {
    for (const a of this.agentes()) this.parar(a.id);
  }

  /** Resposta ao comando sensível que o agente pediu (y / N). */
  responder(id: number, sim: boolean): void {
    const r = this.aprovacoes.get(id);
    if (!r) return;
    this.aprovacoes.delete(id);
    r(sim);
  }

  /** Começa os agentes da fila até o limite de agentes ao mesmo tempo. */
  private agendar(): void {
    const ativos = () => this.agentes().filter((a) => a.estado === 'pensando' || a.estado === 'esperando').length;
    for (const a of [...this.agentes()].reverse()) {
      if (ativos() >= this.limite()) break;
      if (a.estado === 'na-fila') void this.rodar(a.id);
    }
  }

  private falhar(texto: string): null {
    this.mensagens.alerta(texto);
    return null;
  }

  // ---------- o laço ----------

  private corpo(a: Agente): unknown {
    return {
      model: this.config.atual().ia.modelo,
      max_tokens: 64000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
      fallbacks: 'default',
      cache_control: { type: 'ephemeral' },
      system: `${SISTEMA}\n\nProjeto: ${this.projeto.nome()}. Sua branch: ${a.branch} (saiu de ${a.base}).${this.instrucoes.bloco()}`,
      tools: FERRAMENTAS.map((f) => ({ ...f, eager_input_streaming: true })),
      messages: a.historico,
    };
  }

  private async rodar(id: number): Promise<void> {
    const minha = (this.geracoes.get(id) ?? 0) + 1;
    this.geracoes.set(id, minha);
    const vale = () => this.geracoes.get(id) === minha;
    this.mudar(id, () => ({ estado: 'pensando' }));
    await this.instrucoes.carregar().catch(() => undefined);
    try {
      for (let volta = 0; volta < MAX_VOLTAS; volta++) {
        const a = this.doId(id);
        if (!a || !vale()) return;
        const textos = new Map<number, ItemDoAgente>();
        const pedido = novoPedido();
        this.pedidos.set(id, pedido);
        const r = await pedirComStream(
          this.corpo(a),
          (i, t) => {
            if (!vale()) return;
            const antigo = textos.get(i);
            const novo: ItemDoAgente = { tipo: 'texto', texto: t };
            if (antigo) this.substituir(id, antigo, novo);
            else this.adicionar(id, novo);
            textos.set(i, novo);
          },
          vale,
          pedido,
        );
        if (!vale()) return;
        this.mudar(id, (x) => ({ historico: [...x.historico, { role: 'assistant', content: r.conteudo }] }));
        if (r.parada === 'refusal') return this.terminar(id, 'erro', 'a IA recusou este pedido.');
        const chamadas = r.conteudo.filter((b) => b.type === 'tool_use');
        if (r.parada === 'max_tokens') {
          if (chamadas.length) this.mudar(id, (x) => ({ historico: [...x.historico, { role: 'user', content: chamadas.map((c) => resultadoDeFerramenta(c, 'cortado pelo limite de tamanho', true)) }] }));
          return this.terminar(id, 'erro', 'a resposta passou do limite de tamanho e foi cortada.');
        }
        if (r.parada !== 'tool_use' || !chamadas.length) {
          const fila = this.filas.get(id);
          if (fila?.length) {
            this.filas.delete(id);
            this.mudar(id, (x) => ({ historico: [...x.historico, { role: 'user', content: [{ type: 'text', text: fila.join('\n\n') }] }] }));
            continue;
          }
          return this.terminar(id, 'pronto');
        }
        const resultados: BlocoDaApi[] = [];
        for (const c of chamadas) {
          const entrada = (c['input'] ?? {}) as Record<string, unknown>;
          const passo: ItemDoAgente = { tipo: 'passo', rotulo: ROTULOS[String(c['name'])] ?? String(c['name']), detalhe: detalheDe(String(c['name']), entrada), ok: null };
          this.adicionar(id, passo);
          let resultado: BlocoDaApi;
          const invalido = r.invalidos.get(String(c['id']));
          let detalhe = passo.detalhe;
          if (invalido !== undefined) resultado = resultadoDeFerramenta(c, JSON.stringify({ INVALID_JSON: invalido }), true);
          else {
            try {
              const saida = await this.executar(id, String(c['name']), entrada, vale);
              resultado = resultadoDeFerramenta(c, saida.texto);
              if (saida.detalhe) detalhe = saida.detalhe;
            } catch (e) {
              resultado = resultadoDeFerramenta(c, (e as Error).message ?? String(e), true);
            }
          }
          if (!vale()) return;
          this.substituir(id, passo, { ...passo, detalhe, ok: !resultado['is_error'] });
          resultados.push(resultado);
        }
        if (chamadas.some((c) => c['name'] === 'editar_arquivo' || c['name'] === 'executar_comando')) await this.lerMudancas(id);
        if (!vale()) return;
        const fila = this.filas.get(id);
        this.filas.delete(id);
        const conteudo: BlocoDaApi[] = fila?.length ? [...resultados, { type: 'text', text: fila.join('\n\n') }] : resultados;
        this.mudar(id, (x) => ({ historico: [...x.historico, { role: 'user', content: conteudo }] }));
      }
      this.terminar(id, 'parado', `parei depois de ${MAX_VOLTAS} rodadas de ferramentas; mande "continue" para seguir.`);
    } catch (e) {
      if (!vale()) return;
      // A pergunta sem resposta sai; o trabalho já feito fica para continuar dali.
      this.mudar(id, (x) => {
        const ultima = x.historico.at(-1);
        const tira = ultima?.role === 'user' && !ultima.content.some((b) => b.type === 'tool_result');
        return { historico: tira ? x.historico.slice(0, -1) : x.historico };
      });
      this.terminar(id, 'erro', String((e as Error).message ?? e));
    }
  }

  private terminar(id: number, estado: EstadoDoAgente, texto?: string): void {
    this.pedidos.delete(id);
    if (texto) this.adicionar(id, { tipo: 'erro', texto });
    this.mudar(id, () => ({ estado, pedido: null }));
    void this.lerMudancas(id);
    if (estado === 'pronto') this.mensagens.mostrar(`agente-${id} terminou: ${this.doId(id)?.titulo ?? ''}`);
    this.agendar();
  }

  // ---------- ferramentas (na cópia do agente) ----------

  private caminho(a: Agente, bruto: unknown): string {
    const rel = String(bruto ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (/^([a-zA-Z]:|\/)/.test(rel)) throw new Error('use caminhos relativos à raiz da sua cópia');
    const partes: string[] = [];
    for (const p of rel.split('/')) {
      if (p === '..') {
        if (!partes.length) throw new Error(`fora da sua cópia do projeto: ${rel}`);
        partes.pop();
      } else if (p && p !== '.') partes.push(p);
    }
    const sep = a.pasta.includes('\\') ? '\\' : '/';
    return partes.length ? `${a.pasta}${sep}${partes.join(sep)}` : a.pasta;
  }

  private async executar(id: number, nome: string, e: Record<string, unknown>, vale: () => boolean): Promise<{ texto: string; detalhe?: string }> {
    const a = this.doId(id);
    if (!a) throw new Error('agente sumiu');
    switch (nome) {
      case 'ler_arquivo': {
        const conteudo = await ponte.lerArquivo(this.caminho(a, e['caminho'])).catch(() => {
          throw new Error(`arquivo não encontrado: ${e['caminho']}`);
        });
        const linhas = conteudo.split(/\r?\n/);
        const ini = Math.max(1, Number(e['inicio']) || 1);
        const fim = Math.min(linhas.length, Number(e['fim']) || linhas.length);
        const largura = String(fim).length;
        const corpo = linhas.slice(ini - 1, fim).map((l, i) => `${String(ini + i).padStart(largura)}  ${l}`).join('\n');
        return { texto: cortar(`${e['caminho']} (${linhas.length} linhas)\n${corpo}`) };
      }
      case 'listar_pasta': {
        const itens = await ponte.lerPasta(this.caminho(a, e['caminho']));
        return { texto: itens.map((i) => (i.pasta ? `${i.nome}/` : i.nome)).join('\n') || '(vazia)' };
      }
      case 'buscar_no_projeto': {
        const r = await ponte.buscarTexto(a.pasta, String(e['texto'] ?? ''), 100, { mascara: e['mascara'] ? String(e['mascara']) : undefined, regex: e['regex'] === true });
        return { texto: r.length ? r.map((o) => `${o.relativo}:${o.linha}: ${o.texto.trim()}`).join('\n') : 'nada encontrado' };
      }
      case 'editar_arquivo':
        return this.editar(a, e);
      case 'executar_comando':
        return this.comando(id, a, String(e['comando'] ?? ''), Number(e['segundos']) || 300, vale);
      default:
        throw new Error(`ferramenta desconhecida: ${nome}`);
    }
  }

  private async editar(a: Agente, e: Record<string, unknown>): Promise<{ texto: string; detalhe?: string }> {
    const caminho = this.caminho(a, e['caminho']);
    const atual = await ponte.lerArquivo(caminho).catch(() => null);
    let novo: string;
    if (typeof e['conteudo'] === 'string') novo = e['conteudo'];
    else {
      if (typeof e['trecho_antigo'] !== 'string') throw new Error('mande `trecho_antigo` + `trecho_novo` ou `conteudo`');
      if (atual === null) throw new Error(`arquivo não encontrado: ${e['caminho']} (para criar, mande \`conteudo\`)`);
      const antigo = e['trecho_antigo'];
      // O arquivo pode estar em CRLF e o trecho vir em LF.
      const crlf = atual.includes('\r\n') && !antigo.includes('\r\n');
      const alvo = crlf ? antigo.replace(/\n/g, '\r\n') : antigo;
      const vezes = alvo ? atual.split(alvo).length - 1 : 0;
      if (vezes === 0) throw new Error('trecho_antigo não encontrado (leia o arquivo de novo e copie exatamente)');
      if (vezes > 1) throw new Error(`trecho_antigo aparece ${vezes} vezes: inclua mais contexto para ser único`);
      const trocar = String(e['trecho_novo'] ?? '');
      novo = atual.replace(alvo, () => (crlf ? trocar.replace(/\n/g, '\r\n') : trocar));
    }
    await ponte.gravarArquivo(caminho, novo);
    const antes = atual === null ? 0 : atual.split('\n').length;
    const depois = novo.split('\n').length;
    const delta = depois - antes;
    return { texto: atual === null ? `criado: ${e['caminho']}` : `gravado: ${e['caminho']}`, detalhe: `${e['caminho']}${atual === null ? ' (novo)' : delta ? ` (${delta > 0 ? '+' : ''}${delta} linhas)` : ''}` };
  }

  private async comando(id: number, a: Agente, comando: string, segundos: number, vale: () => boolean): Promise<{ texto: string; detalhe?: string }> {
    if (!comando.trim()) throw new Error('comando vazio');
    const motivo = motivoSensivel(comando);
    if (motivo) {
      this.mudar(id, () => ({ estado: 'esperando', pedido: { comando, motivo } }));
      const sim = await new Promise<boolean>((r) => this.aprovacoes.set(id, r));
      if (!vale()) throw new Error('interrompido');
      this.mudar(id, () => ({ estado: 'pensando', pedido: null }));
      if (!sim) return { texto: 'o usuário recusou o comando sensível; não rodou', detalhe: `${comando} (recusado)` };
    }
    const espera = Math.max(5, Math.min(900, segundos)) * 1000;
    const tarefa = `agente-${id}-${Date.now()}`;
    const windows = /win/i.test(navigator.platform);
    const argv = windows ? ['cmd.exe', '/C', comando] : ['sh', '-c', comando];
    let saida: string[] = [];
    let codigo: number | null | undefined;
    const dotenv = (await this.env.variaveis().catch(() => null)) ?? {};
    const jdk = await this.jdk.ambiente();
    const env = { ...jdk.ambiente, ...dotenv };
    await ponte.tarefa.iniciar(tarefa, a.pasta, argv, (l) => (saida = [...saida, ...l].slice(-1500)), (c) => (codigo = c), Object.keys(env).length ? env : null);
    const fim = Date.now() + espera;
    while (codigo === undefined && Date.now() < fim && vale()) await new Promise((r) => setTimeout(r, 300));
    if (codigo === undefined) {
      await ponte.tarefa.parar(tarefa).catch(() => undefined);
      if (!vale()) throw new Error('interrompido');
      return { texto: `passou de ${espera / 1000} s e o comando foi encerrado. Saída até agora:\n${cortar(saida.join('\n'))}`, detalhe: `${comando} · passou do tempo` };
    }
    const resumo = resumoDoComando(saida);
    return { texto: `saiu com código ${codigo}.\n${cortar(saida.join('\n'))}`, detalhe: `${comando}${codigo === 0 ? '' : ` · código ${codigo}`}${resumo ? ` · ${resumo}` : ''}` };
  }

  // ---------- mudanças, juntar, descartar ----------

  /** Os arquivos que o agente mudou, comparados ao commit de onde ele saiu. */
  async lerMudancas(id: number): Promise<void> {
    const a = this.doId(id);
    if (!a || a.estado === 'juntado') return;
    await ponte.git(a.pasta, ['add', '-A']);
    const num = await ponte.git(a.pasta, ['diff', '--cached', '--numstat', '-M', a.baseCommit]);
    const est = await ponte.git(a.pasta, ['diff', '--cached', '--name-status', '-M', a.baseCommit]);
    if (num.codigo !== 0) return;
    const estados = new Map<string, string>();
    for (const l of est.saida.split('\n').filter(Boolean)) {
      const partes = l.split('\t');
      estados.set(partes.at(-1)!, partes[0][0]);
    }
    const mudancas = num.saida
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [mais, menos, ...resto] = l.split('\t');
        // Renomeado: `a/{x => y}` ou `x => y`.
        const caminho = resto.join('\t').replace(/\{[^}]* => ([^}]*)\}/, '$1').replace(/^.* => /, '');
        return { caminho, estado: estados.get(caminho) ?? 'M', mais: Number(mais) || 0, menos: Number(menos) || 0 };
      });
    this.mudar(id, () => ({ mudancas }));
  }

  async diff(id: number, caminho: string): Promise<string> {
    const a = this.doId(id);
    const raiz = this.projeto.raiz();
    if (!a) return '';
    if (a.estado === 'juntado') {
      if (!a.commitFinal || !raiz) return '';
      return (await ponte.git(raiz, ['diff', '-M', a.baseCommit, a.commitFinal, '--', caminho])).saida;
    }
    const r = await ponte.git(a.pasta, ['diff', '--cached', '-M', a.baseCommit, '--', caminho]);
    return r.saida;
  }

  /** Commita o trabalho do agente na branch dele e junta na branch atual do projeto (m). */
  async juntar(id: number): Promise<void> {
    const a = this.doId(id);
    const raiz = this.projeto.raiz();
    if (!a || !raiz || a.estado === 'juntado') return;
    if (a.estado === 'pensando' || a.estado === 'esperando') return void this.mensagens.alerta(`agente-${id} ainda está trabalhando: pare (s) ou espere terminar`);
    await this.lerMudancas(id);
    const atual = this.doId(id)!;
    if (!atual.mudancas.length) return void this.mensagens.alerta(`agente-${id} não mudou nenhum arquivo`);
    const branchAtual = (await ponte.branchAtual(raiz)) ?? 'HEAD';
    const commit = await ponte.git(a.pasta, ['commit', '-m', `${a.titulo}\n\nFeito pelo agente-${id} do Seedy.`]);
    if (commit.codigo !== 0 && !/nothing to commit/i.test(commit.saida + commit.erro)) {
      return void this.mensagens.erro(`não consegui fazer o commit do agente: ${(commit.erro || commit.saida).trim()}`);
    }
    const final = (await ponte.git(a.pasta, ['rev-parse', 'HEAD'])).saida.trim();
    const merge = await ponte.git(raiz, ['merge', '--no-ff', '-m', `Junta o agente-${id}: ${a.titulo}`, a.branch]);
    if (merge.codigo !== 0) {
      const conflito = /CONFLICT|conflito/i.test(merge.saida + merge.erro);
      if (conflito) await ponte.git(raiz, ['merge', '--abort']);
      return void this.mensagens.erro(
        conflito
          ? `o trabalho do agente-${id} conflita com ${branchAtual}; nada foi juntado. Junte à mão com git merge ${a.branch}`
          : `não deu para juntar: ${(merge.erro || merge.saida).trim().split('\n').slice(-3).join(' ')}`,
      );
    }
    // Juntado antes de apagar a cópia: a tela para de ler o diff de lá.
    this.mudar(id, () => ({ estado: 'juntado', commitFinal: final || undefined }));
    await this.removerCopia(raiz, a, false);
    this.adicionar(id, { tipo: 'passo', rotulo: 'juntado', detalhe: `em ${branchAtual}`, ok: true });
    this.mensagens.mostrar(`agente-${id} juntado em ${branchAtual}`);
  }

  /** Apaga a cópia e a branch do agente, com o que ele fez (x). */
  async descartar(id: number): Promise<void> {
    const a = this.doId(id);
    const raiz = this.projeto.raiz();
    if (!a || !raiz) return;
    if (a.estado !== 'juntado' && a.mudancas.length) {
      const ok = await this.escolha.escolherUm(`DESCARTAR O AGENTE-${id}?`, [
        { rotulo: 'Descartar', detalhe: `apaga a cópia e a branch ${a.branch} com ${a.mudancas.length} arquivo(s) mudado(s)`, valor: true },
        { rotulo: 'Manter', valor: false },
      ]);
      if (!ok) return;
    }
    this.parar(id);
    if (a.estado !== 'juntado') await this.removerCopia(raiz, a, true);
    this.agentes.update((l) => l.filter((x) => x.id !== id));
    if (this.selecionado() === id) this.selecionado.set(this.agentes()[0]?.id ?? null);
    this.salvar();
  }

  private async removerCopia(raiz: string, a: Agente, forcar: boolean): Promise<void> {
    await ponte.git(raiz, ['worktree', 'remove', '--force', a.pasta]);
    await ponte.git(raiz, ['worktree', 'prune']);
    await ponte.git(raiz, ['branch', forcar ? '-D' : '-d', a.branch]);
  }

  /** Abre a cópia do agente noutra janela do Seedy (o). */
  async abrirPasta(id: number): Promise<void> {
    const a = this.doId(id);
    if (a && a.estado !== 'juntado') await ponte.abrirOutraJanela(a.pasta);
  }
}

function detalheDe(nome: string, e: Record<string, unknown>): string {
  const v = e['caminho'] ?? e['comando'] ?? e['texto'] ?? '';
  return String(v).slice(0, 90);
}

/** "Tests run: 7, Failures: 0" e parecidos, para o passo dizer como foi. */
function resumoDoComando(saida: string[]): string {
  for (let i = saida.length - 1; i >= Math.max(0, saida.length - 200); i--) {
    const l = saida[i];
    const m = /Tests run: (\d+), Failures: (\d+), Errors: (\d+)/.exec(l);
    if (m) {
      const total = Number(m[1]);
      const falhas = Number(m[2]) + Number(m[3]);
      return `${total - falhas} de ${total} passaram`;
    }
    if (/BUILD (SUCCESS|FAILURE)|BUILD SUCCESSFUL|BUILD FAILED/.test(l)) return l.replace(/^\[\w+\]\s*/, '').trim();
  }
  return '';
}
