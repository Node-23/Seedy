import { computed, inject, Injectable, isDevMode, signal } from '@angular/core';
import { EditorService } from '../editor/editor.service';
import { IaService } from '../ia/ia.service';
import { LayoutService } from '../layout/layout.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { Duplicados, GrupoDuplicado, OcorrenciaDuplicada, ponte } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';

/**
 * Código duplicado (mockup 62), Alt+Shift+X ou `␣ =`: trechos de 6 linhas ou mais repetidos no projeto,
 * mesmo com nomes diferentes, lado a lado com o que muda marcado; a IA extrai um método comum.
 */
@Injectable({ providedIn: 'root' })
export class DuplicadoService {
  private readonly projeto = inject(ProjetoService);
  private readonly layout = inject(LayoutService);
  private readonly editor = inject(EditorService);
  private readonly ia = inject(IaService);
  private readonly mensagens = inject(MensagensService);

  readonly resultado = signal<(Duplicados & { raiz: string }) | null>(null);
  readonly procurando = signal(false);
  readonly erro = signal<string | null>(null);

  readonly grupos = computed(() => {
    const r = this.resultado();
    return r && r.raiz === this.projeto.raiz() ? r.grupos : [];
  });
  readonly lugares = computed(() => this.grupos().reduce((s, g) => s + g.ocorrencias.length, 0));

  constructor() {
    if (isDevMode()) Object.assign(window, { seedyDuplicado: this });
  }

  async alternar(): Promise<void> {
    if (this.layout.tela() === 'duplicado') return this.fechar();
    this.layout.tela.set('duplicado');
    if (!this.grupos().length && !this.procurando()) await this.procurar();
  }

  fechar(): void {
    this.layout.tela.set('editor');
    queueMicrotask(() => this.editor.focar());
  }

  async procurar(): Promise<void> {
    const raiz = this.projeto.raiz();
    if (!raiz || this.procurando()) return;
    this.procurando.set(true);
    this.erro.set(null);
    try {
      const r = await ponte.duplicados(raiz);
      if (raiz === this.projeto.raiz()) this.resultado.set({ ...r, raiz });
    } catch (e) {
      this.erro.set(String(e));
    } finally {
      this.procurando.set(false);
    }
  }

  abrir(o: OcorrenciaDuplicada): void {
    this.layout.tela.set('editor');
    void this.editor.abrir(o.caminho, o.inicio);
  }

  async extrairComIa(g: GrupoDuplicado): Promise<void> {
    const lugares = g.ocorrencias.map((o) => `- ${o.relativo}, linhas ${o.inicio} a ${o.fim}`).join('\n');
    this.layout.mostrar('ia');
    await this.ia.enviar(
      `Este trecho de ${g.linhas} linhas se repete em ${g.ocorrencias.length} lugares${g.quaseIguais ? ' (só os nomes mudam)' : ''}:\n${lugares}\n\nLeia os trechos e extraia o código comum para um método (ou classe) só, no lugar que fizer mais sentido no projeto, e troque as repetições pela chamada. Mantenha o comportamento de cada lugar; se as diferenças não permitirem juntar sem gambiarra, explique em vez de mudar.`,
    );
  }
}
