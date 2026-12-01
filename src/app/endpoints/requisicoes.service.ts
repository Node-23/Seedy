import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { EditorService } from '../editor/editor.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { ponte } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';
import { alvoDe, ArquivoHttp, escreverHttp, idDe, lerHttp, primeiraLinha, Requisicao } from './arquivo-http';
import { EndpointInfo, EndpointsService, RespostaDaChamada } from './endpoints.service';

export type LinhaDeRequisicao =
  | { tipo: 'pasta'; chave: string; pasta: string; total: number; aberta: boolean }
  | { tipo: 'requisicao'; chave: string; r: Requisicao };

export interface Resultado {
  resposta?: RespostaDaChamada;
  erro?: string;
}

/** O que a requisição nova traz escrito. */
export const MODELO_NOVO = 'GET {{BASE}}/';

/**
 * As requisições salvas do projeto (mockups 49 e 50), em `.seedy/requisicoes.http`. Toda mudança
 * relê o arquivo antes de gravar, para não passar por cima do que foi editado por fora.
 */
@Injectable({ providedIn: 'root' })
export class RequisicoesService {
  private readonly projeto = inject(ProjetoService);
  private readonly editor = inject(EditorService);
  private readonly mensagens = inject(MensagensService);
  private readonly endpoints = inject(EndpointsService);

  readonly itens = signal<Requisicao[]>([]);
  readonly modo = signal<'salvas' | 'codigo'>('salvas');
  readonly selecionada = signal<string | null>(null);
  readonly busca = signal('');
  readonly fechadas = signal<ReadonlySet<string>>(new Set());
  readonly resultados = signal<ReadonlyMap<string, Resultado>>(new Map());
  readonly chamando = signal<string | null>(null);

  readonly atual = computed(() => this.itens().find((r) => r.id === this.selecionada()) ?? null);

  readonly pastas = computed(() => [...new Set(this.itens().map((r) => r.pasta))]);

  readonly linhas = computed<LinhaDeRequisicao[]>(() => {
    const busca = this.busca().trim().toLowerCase();
    const fechadas = this.fechadas();
    const saida: LinhaDeRequisicao[] = [];
    const achadas = this.itens().filter((r) => !busca || `${r.pasta} ${r.nome} ${alvoDe(r.texto)}`.toLowerCase().includes(busca));
    // Sem pasta primeiro; depois as pastas na ordem em que aparecem no arquivo.
    for (const pasta of [...new Set(achadas.map((r) => r.pasta))].sort((a, b) => Number(!!a) - Number(!!b))) {
      const dela = achadas.filter((r) => r.pasta === pasta);
      const aberta = !pasta || !!busca || !fechadas.has(pasta);
      if (pasta) saida.push({ tipo: 'pasta', chave: `pasta:${pasta}`, pasta, total: dela.length, aberta });
      if (aberta) for (const r of dela) saida.push({ tipo: 'requisicao', chave: r.id, r });
    }
    return saida;
  });

  private fila: Promise<unknown> = Promise.resolve();

  constructor() {
    effect(() => {
      this.projeto.raiz();
      untracked(() => {
        this.resultados.set(new Map());
        this.selecionada.set(null);
        void this.carregar();
      });
    });
    effect(() => {
      const m = this.projeto.mudancas();
      if (m && [...m.alterados, ...m.criados, ...m.removidos].some((c) => /[\\/]\.seedy[\\/]requisicoes\.http$/.test(c))) untracked(() => void this.carregar());
    });
  }

  // ---------- arquivo ----------

  arquivo(): string | null {
    const raiz = this.projeto.raiz();
    if (!raiz) return null;
    const sep = raiz.includes('\\') ? '\\' : '/';
    return `${raiz.replace(/[\\/]+$/, '')}${sep}.seedy${sep}requisicoes.http`;
  }

  private async ler(caminho: string): Promise<ArquivoHttp> {
    return lerHttp(await ponte.lerArquivo(caminho).catch(() => ''));
  }

  async carregar(): Promise<void> {
    const caminho = this.arquivo();
    const { itens } = caminho ? await this.ler(caminho) : { itens: [] as Requisicao[] };
    this.itens.set(itens);
    if (!itens.some((r) => r.id === this.selecionada())) this.selecionada.set(itens[0]?.id ?? null);
  }

  /** Aplica a mudança sobre o que está no disco e grava. Uma de cada vez. */
  private mudar(fn: (itens: Requisicao[]) => Requisicao[]): Promise<boolean> {
    const feito = this.fila.then(async () => {
      const caminho = this.arquivo();
      if (!caminho) return false;
      if (this.editor.buffers().some((b) => b.caminho === caminho && this.editor.sujo(b))) {
        this.mensagens.alerta('o requisicoes.http está aberto no editor sem salvar: salve (ctrl+s) e tente de novo');
        return false;
      }
      const atual = await this.ler(caminho);
      const itens = fn(atual.itens);
      try {
        await ponte.gravarArquivo(caminho, escreverHttp({ preambulo: atual.preambulo, itens }));
      } catch (e) {
        this.mensagens.erro(String(e));
        return false;
      }
      this.itens.set(lerHttp(escreverHttp({ preambulo: atual.preambulo, itens })).itens);
      return true;
    });
    this.fila = feito.catch(() => false);
    return feito;
  }

  async abrirArquivo(): Promise<void> {
    const caminho = this.arquivo();
    if (!caminho) return;
    if ((await ponte.lerArquivo(caminho).catch(() => null)) === null) await this.mudar((i) => i);
    this.endpoints.fechar();
    await this.editor.abrir(caminho);
  }

  // ---------- mudanças ----------

  /** Um nome que ainda não existe na pasta. */
  private nomeLivre(itens: Requisicao[], pasta: string, nome: string, menos?: string): string {
    const usados = new Set(itens.filter((r) => r.id !== menos).map((r) => r.id));
    let livre = nome;
    for (let n = 2; usados.has(idDe(pasta, livre)); n++) livre = `${nome} (${n})`;
    return livre;
  }

  /** Cria no fim da pasta e devolve o id. */
  async criar(pasta: string, nome: string, texto = MODELO_NOVO): Promise<string | null> {
    let id: string | null = null;
    const ok = await this.mudar((itens) => {
      const livre = this.nomeLivre(itens, pasta, nome);
      id = idDe(pasta, livre);
      const depois = itens.map((r) => r.pasta).lastIndexOf(pasta);
      const novo = { id, pasta, nome: livre, texto };
      return depois < 0 ? [...itens, novo] : [...itens.slice(0, depois + 1), novo, ...itens.slice(depois + 1)];
    });
    if (!ok || !id) return null;
    this.abrirPasta(pasta);
    this.busca.set('');
    this.selecionada.set(id);
    return id;
  }

  /** Várias de uma vez (a IA): quem chama o mesmo verbo e caminho de uma já salva fica de fora. */
  async criarVarias(novas: { pasta: string; nome: string; texto: string }[]): Promise<{ criadas: number; puladas: number }> {
    let criadas = 0;
    const ok = await this.mudar((itens) => {
      const saida = [...itens];
      const alvos = new Set(itens.map((r) => alvoDe(r.texto)).filter(Boolean));
      for (const n of novas) {
        const alvo = alvoDe(n.texto);
        if (alvo && alvos.has(alvo)) continue;
        alvos.add(alvo);
        const nome = this.nomeLivre(saida, n.pasta, n.nome);
        saida.push({ id: idDe(n.pasta, nome), pasta: n.pasta, nome, texto: n.texto });
        criadas++;
      }
      return saida;
    });
    if (!ok) throw new Error('não consegui gravar o .seedy/requisicoes.http');
    if (!this.atual()) this.selecionada.set(this.itens()[0]?.id ?? null);
    return { criadas, puladas: novas.length - criadas };
  }

  /** O pedido de um endpoint do código, com {{BASE}} no lugar do endereço. */
  doEndpoint(e: EndpointInfo): { pasta: string; nome: string; texto: string } {
    const texto = this.endpoints.montarPedido(e).replace(this.endpoints.base(), '{{BASE}}');
    return { pasta: e.controller.nome.replace(/(Rest)?Controller$/, '') || e.controller.nome, nome: e.metodo.nome, texto };
  }

  async alterarTexto(id: string, texto: string): Promise<boolean> {
    if (this.itens().find((r) => r.id === id)?.texto === texto.replace(/\s+$/, '')) return true;
    return this.mudar((itens) => itens.map((r) => (r.id === id ? { ...r, texto } : r)));
  }

  async renomear(id: string, pasta: string, nome: string): Promise<void> {
    let novo = id;
    const ok = await this.mudar((itens) =>
      itens.map((r) => {
        if (r.id !== id) return r;
        const livre = this.nomeLivre(itens, pasta, nome, id);
        novo = idDe(pasta, livre);
        return { ...r, id: novo, pasta, nome: livre };
      }),
    );
    if (!ok) return;
    this.mudarResultado(id, novo);
    this.abrirPasta(pasta);
    this.selecionada.set(novo);
  }

  async renomearPasta(pasta: string, nova: string): Promise<void> {
    const escolhida = this.atual();
    const ok = await this.mudar((itens) => itens.map((r) => (r.pasta === pasta ? { ...r, pasta: nova, id: idDe(nova, r.nome) } : r)));
    if (!ok) return;
    this.abrirPasta(nova);
    if (escolhida?.pasta === pasta) this.selecionada.set(idDe(nova, escolhida.nome));
  }

  async duplicar(id: string): Promise<void> {
    const r = this.itens().find((x) => x.id === id);
    if (r) await this.criar(r.pasta, `${r.nome} (cópia)`, r.texto);
  }

  async apagar(ids: string[]): Promise<void> {
    const antes = this.itens();
    const posicao = antes.findIndex((r) => ids.includes(r.id));
    if (!(await this.mudar((itens) => itens.filter((r) => !ids.includes(r.id))))) return;
    if (this.selecionada() && ids.includes(this.selecionada()!)) {
      const resto = this.itens();
      this.selecionada.set(resto[Math.min(Math.max(0, posicao), resto.length - 1)]?.id ?? null);
    }
  }

  alternarPasta(pasta: string): void {
    const n = new Set(this.fechadas());
    if (n.has(pasta)) n.delete(pasta);
    else n.add(pasta);
    this.fechadas.set(n);
  }

  private abrirPasta(pasta: string): void {
    if (this.fechadas().has(pasta)) this.alternarPasta(pasta);
  }

  // ---------- enviar ----------

  /** O endpoint do código que esta requisição chama, se houver. */
  endpointDe(texto: string): EndpointInfo | null {
    const [metodo, caminho] = alvoDe(texto).split(' ');
    return (
      this.endpoints.todos().find((e) => {
        if (e.verbo !== metodo) return false;
        const modelo = this.endpoints.urlRelativa(e).replace(/\/+$/, '').split('/').map((t) => (/^\{.*\}$/.test(t) ? '[^/]+' : t.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'))).join('/');
        return new RegExp(`^${modelo || '/'}$`).test(caminho ?? '');
      }) ?? null
    );
  }

  /** Envia a requisição salva: a resposta fica na tela e no item da lista. */
  async enviar(id: string): Promise<Resultado> {
    const r = this.itens().find((x) => x.id === id);
    if (!r) return { erro: 'essa requisição não existe mais' };
    if (this.chamando()) return { erro: 'já há uma chamada em andamento' };
    this.chamando.set(id);
    let resultado: Resultado;
    try {
      resultado = { resposta: await this.endpoints.executar(r.texto, !!this.endpointDe(r.texto)?.http.acesso) };
    } catch (e) {
      resultado = { erro: e instanceof Error ? e.message : String(e) };
    } finally {
      this.chamando.set(null);
    }
    this.resultados.update((m) => new Map(m).set(id, resultado));
    return resultado;
  }

  private mudarResultado(de: string, para: string): void {
    const m = new Map(this.resultados());
    const r = m.get(de);
    if (!r || de === para) return;
    m.delete(de);
    this.resultados.set(m.set(para, r));
  }

  verboDe(r: Requisicao): string {
    return primeiraLinha(r.texto)?.metodo ?? '?';
  }

  async copiarCurl(id: string): Promise<void> {
    const r = this.itens().find((x) => x.id === id);
    if (!r) return;
    try {
      await navigator.clipboard.writeText(this.endpoints.curl(r.texto));
      this.mensagens.mostrar('curl copiado');
    } catch (e) {
      this.mensagens.erro(e instanceof Error ? e.message : 'não consegui copiar');
    }
  }
}
