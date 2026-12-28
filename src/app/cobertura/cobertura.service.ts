import { computed, effect, inject, Injectable, isDevMode, signal, untracked } from '@angular/core';
import { EditorService } from '../editor/editor.service';
import { monaco } from '../editor/monaco';
import { LayoutService } from '../layout/layout.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { ArquivoCoberto, Contagem, ponte, RelatorioDeCobertura } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';
import { TestesService } from '../testes/testes.service';

/** Mesmo arquivo escrito com `\` ou `/`, e no Windows com outra caixa. */
export function chaveDoCaminho(caminho: string): string {
  const c = caminho.replace(/\\/g, '/');
  return /^[a-z]:\//i.test(c) ? c.toLowerCase() : c;
}

export function porcento(c: Contagem): number {
  return c.total ? Math.round((c.cobertas / c.total) * 100) : 100;
}

/**
 * Cobertura de código (mockup 57): roda os testes com o JaCoCo (sem mexer no pom.xml), pinta a margem
 * do editor (verde coberta, amarelo faltou ramo, vermelho não rodou) e lista as classes no painel
 * de cobertura, as menos cobertas primeiro. `␣ %` abre o painel.
 */
@Injectable({ providedIn: 'root' })
export class CoberturaService {
  private readonly projeto = inject(ProjetoService);
  private readonly testes = inject(TestesService);
  private readonly layout = inject(LayoutService);
  private readonly editor = inject(EditorService);
  private readonly mensagens = inject(MensagensService);

  readonly relatorio = signal<RelatorioDeCobertura | null>(null);
  /** Margem do editor ligada (`m` no painel). */
  readonly margem = signal(true);
  readonly lendo = signal(false);
  /** O run de testes em andamento é o da cobertura. */
  readonly rodando = computed(() => !!this.testes.rodando() && this.testes.comCobertura());

  private readonly porCaminho = computed(() => new Map((this.relatorio()?.arquivos ?? []).map((a) => [chaveDoCaminho(a.caminho), a])));
  /** As classes, da menos para a mais coberta. */
  readonly classes = computed<ArquivoCoberto[]>(() =>
    [...(this.relatorio()?.arquivos ?? [])].sort((a, b) => porcento(a.linhas) - porcento(b.linhas) || b.linhas.total - a.linhas.total || a.classe.localeCompare(b.classe)),
  );
  /** Para os editores repintarem a margem. */
  readonly versao = computed(() => [this.relatorio(), this.margem()]);

  constructor() {
    effect(() => {
      this.projeto.raiz();
      untracked(() => {
        this.relatorio.set(null);
        void this.carregar();
      });
    });
    // Terminou um run com cobertura: lê o jacoco.xml novo.
    effect(() => {
      const u = this.testes.ultimaExecucao();
      if (u?.cobertura) untracked(() => void this.carregar(true));
    });
    if (isDevMode()) Object.assign(window, { seedyCobertura: this });
  }

  async carregar(avisar = false): Promise<void> {
    const raiz = this.projeto.raiz();
    if (!raiz) return;
    this.lendo.set(true);
    const r = await ponte.cobertura.ler(raiz).catch(() => null).finally(() => this.lendo.set(false));
    if (raiz !== this.projeto.raiz()) return;
    this.relatorio.set(r);
    if (avisar) {
      if (r) this.mensagens.mostrar(`cobertura: ${porcento(r.linhas)}% das linhas, ${porcento(r.ramos)}% dos ramos`);
      else this.mensagens.alerta('o run terminou sem relatório do JaCoCo (veja a saída na tela de testes)');
    }
  }

  /** Roda os testes de unidade com o JaCoCo; o relatório chega sozinho quando terminar. */
  async rodar(): Promise<void> {
    if (this.testes.rodando()) return this.mensagens.alerta('já há testes rodando: espere ou pare (◼)');
    this.mensagens.mostrar('rodando os testes com cobertura (JaCoCo): a saída fica na tela de testes');
    await this.testes.rodar('unitario', null, false, false, null, true);
  }

  /** `␣ %`: mostra ou esconde o painel; sem relatório, já roda os testes com cobertura. */
  alternar(): void {
    const aberto = this.layout.disposicao().visiveis.cobertura;
    this.layout.alternar('cobertura');
    if (!aberto && !this.relatorio() && !this.lendo() && !this.testes.rodando()) void this.rodar();
  }

  alternarMargem(): void {
    this.margem.update((m) => !m);
  }

  do(caminho: string): ArquivoCoberto | null {
    return this.porCaminho().get(chaveDoCaminho(caminho)) ?? null;
  }

  abrir(a: ArquivoCoberto): void {
    const primeira = a.marcas.find((m) => m[1] === 0) ?? a.marcas.find((m) => m[1] === 1);
    if (this.layout.tela() !== 'editor') this.layout.tela.set('editor');
    void this.editor.abrir(a.caminho, primeira?.[0]);
  }

  /** Mantém a margem de cobertura de um editor (como os ▶ de rodar). */
  ligar(instancia: monaco.editor.IStandaloneCodeEditor): { atualizar(): void; dispose(): void } {
    const colecao = instancia.createDecorationsCollection();
    const atualizar = () => {
      const modelo = instancia.getModel();
      const arq = modelo && this.margem() && modelo.uri.scheme === 'file' ? this.do(modelo.uri.fsPath) : null;
      if (!arq || !modelo) return colecao.clear();
      const ultima = modelo.getLineCount();
      colecao.set(
        arq.marcas
          .filter((m) => m[0] >= 1 && m[0] <= ultima)
          .map(([linha, estado, rodaram, ramos]) => ({
            range: new monaco.Range(linha, 1, linha, 1),
            options: {
              isWholeLine: true,
              className: estado === 0 ? 'cob-linha nao' : estado === 1 ? 'cob-linha parte' : undefined,
              linesDecorationsClassName: `cob-faixa ${estado === 0 ? 'nao' : estado === 1 ? 'parte' : 'sim'}`,
              hoverMessage: estado === 1 ? { value: `◐ ${rodaram} de ${ramos} ramos rodaram nesta linha · ${porcento(arq.linhas)}% da classe` } : estado === 0 ? { value: 'nenhum teste passou por esta linha' } : undefined,
              stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
            },
          })),
      );
    };
    const ouvinte = instancia.onDidChangeModel(atualizar);
    return {
      atualizar,
      dispose: () => {
        ouvinte.dispose();
        colecao.clear();
      },
    };
  }
}
