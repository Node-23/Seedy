import { computed, inject, Injectable, signal } from '@angular/core';
import { MensagensService } from '../nucleo/mensagens.service';
import { nomeBase } from '../nucleo/ponte';
import { RevisaoService } from './revisao.service';
import { trechos } from './trechos';

/** Um arquivo que a IA gravou num pedido. */
export interface ArquivoDoPonto {
  caminho: string;
  /** Como estava antes do pedido; null = não existia. */
  antes: string | null;
  /** Como a IA deixou. */
  depois: string;
}

/** Um pedido seu que mudou arquivos: dá para voltar para antes dele. */
export interface Ponto {
  id: number;
  texto: string;
  quando: number;
  arquivos: ArquivoDoPonto[];
}

/** O que acontece com um arquivo ao voltar. */
export interface ArquivoQueVolta extends ArquivoDoPonto {
  /** O arquivo mudou depois da IA (você, outro programa): isso sai junto. */
  mexido: boolean;
}

const igual = (a: string | null, b: string | null) => a === b || (a !== null && b !== null && a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n'));

/** O estado dos arquivos antes de `id`, juntando ele e os pedidos seguintes. */
export function arquivosDesde(pontos: Ponto[], id: number): ArquivoDoPonto[] {
  const mapa = new Map<string, ArquivoDoPonto>();
  for (const p of pontos.filter((x) => x.id >= id)) {
    for (const a of p.arquivos) {
      const primeiro = mapa.get(a.caminho);
      mapa.set(a.caminho, primeiro ? { ...primeiro, depois: a.depois } : a);
    }
  }
  return [...mapa.values()];
}

/**
 * Voltar para antes de um pedido (mockup 52, Alt+Z): cada mensagem sua guarda como estavam os
 * arquivos que a IA gravou por causa dela. Comandos, banco, commits e containers não voltam.
 */
@Injectable({ providedIn: 'root' })
export class PontosService {
  private readonly revisao = inject(RevisaoService);
  private readonly mensagens = inject(MensagensService);

  readonly pontos = signal<Ponto[]>([]);
  /** O que a janela mostra: só os pedidos que mudaram algo, do mais novo para o mais antigo. */
  readonly comMudancas = computed(() => this.pontos().filter((p) => p.arquivos.length).reverse());
  /** Pedido escolhido na janela; null = fechada. */
  readonly janela = signal<number | null>(null);

  private atual: number | null = null;
  private readonly contas = new WeakMap<ArquivoDoPonto, { mais: number; menos: number }>();

  constructor() {
    this.revisao.aoGravar = (caminho, antes, depois) => this.registrar(caminho, antes, depois);
  }

  abrirJanela(id?: number): void {
    const l = this.comMudancas();
    if (!l.length) return void this.mensagens.alerta('a IA ainda não mudou nenhum arquivo nesta conversa');
    this.janela.set(id ?? l[0].id);
  }

  comecar(texto: string): number {
    const id = Math.max(Date.now(), (this.pontos().at(-1)?.id ?? 0) + 1);
    this.pontos.update((l) => [...l, { id, texto, quando: Date.now(), arquivos: [] }]);
    this.atual = id;
    return id;
  }

  terminar(): void {
    this.atual = null;
  }

  trocar(pontos: Ponto[]): void {
    this.atual = null;
    this.janela.set(null);
    this.pontos.set(pontos);
  }

  private registrar(caminho: string, antes: string | null, depois: string): void {
    if (this.atual === null) return;
    this.pontos.update((l) =>
      l.map((p) => {
        if (p.id !== this.atual) return p;
        const anterior = p.arquivos.find((a) => a.caminho === caminho);
        const novo = { caminho, antes: anterior ? anterior.antes : antes, depois };
        return { ...p, arquivos: [...p.arquivos.filter((a) => a !== anterior), novo].filter((a) => !igual(a.antes, a.depois)) };
      }),
    );
  }

  conta(arquivos: ArquivoDoPonto[]): { mais: number; menos: number } {
    let mais = 0;
    let menos = 0;
    for (const a of arquivos) {
      let c = this.contas.get(a);
      if (!c) {
        const t = trechos(a.antes, a.depois, 0, 1);
        this.contas.set(a, (c = { mais: t.mais, menos: t.menos }));
      }
      mais += c.mais;
      menos += c.menos;
    }
    return { mais, menos };
  }

  async oQueVolta(id: number): Promise<ArquivoQueVolta[]> {
    return Promise.all(arquivosDesde(this.pontos(), id).map(async (a) => ({ ...a, mexido: !igual(await this.revisao.conteudoAtual(a.caminho), a.depois) })));
  }

  /** Devolve os arquivos ao estado de antes do pedido. Falso = algum não voltou (e os pedidos continuam na lista). */
  async voltar(id: number): Promise<boolean> {
    const falhas: string[] = [];
    const arquivos = arquivosDesde(this.pontos(), id);
    for (const a of arquivos) {
      await this.revisao.restaurar(a.caminho, a.antes).catch((e) => falhas.push(`${nomeBase(a.caminho)}: ${e}`));
    }
    if (falhas.length) {
      this.mensagens.erro(`não voltaram: ${falhas.join(' · ')}`);
      return false;
    }
    this.pontos.update((l) => l.filter((p) => p.id < id));
    this.mensagens.mostrar(`${arquivos.length} ${arquivos.length === 1 ? 'arquivo voltou' : 'arquivos voltaram'} para antes do pedido (as versões de agora ficam no histórico local)`);
    return true;
  }
}
