import { computed, Injectable, signal } from '@angular/core';

export interface PassoDoPlano {
  titulo: string;
  arquivos: string[];
  estado: 'espera' | 'fazendo' | 'feito' | 'pulado';
}

export interface Plano {
  id: number;
  passos: PassoDoPlano[];
  estado: 'esperando' | 'aprovado' | 'descartado' | 'concluido';
}

/**
 * Plano antes de executar (mockup 53): em pedidos grandes a IA mostra os passos, você ajusta e
 * aprova, e ela marca cada um conforme termina.
 */
@Injectable({ providedIn: 'root' })
export class PlanoService {
  readonly plano = signal<Plano | null>(null);
  readonly esperando = computed(() => this.plano()?.estado === 'esperando');
  readonly andamento = computed(() => {
    const p = this.plano();
    if (!p || (p.estado !== 'aprovado' && p.estado !== 'concluido')) return null;
    const feitos = p.passos.filter((x) => x.estado === 'feito' || x.estado === 'pulado').length;
    const i = p.passos.findIndex((x) => x.estado === 'fazendo');
    const atual = i >= 0 ? i : Math.min(feitos, p.passos.length - 1);
    return { feitos, total: p.passos.length, numero: atual + 1, titulo: p.passos[atual].titulo, porcento: Math.round((feitos / p.passos.length) * 100), concluido: p.estado === 'concluido' };
  });

  /** O chat está trabalhando? Fora dele (Claude Code no terminal) ninguém mostraria o plano. */
  noChat: () => boolean = () => false;
  aoPropor: ((id: number) => void) | null = null;

  private responder: ((texto: string) => void) | null = null;

  propor(passos: { titulo: string; arquivos: string[] }[]): Promise<string> {
    if (!this.noChat()) throw new Error('o plano só aparece no chat da IA do Seedy: mostre os passos na sua resposta');
    const validos = passos.filter((p) => p.titulo.trim()).map((p) => ({ titulo: p.titulo.trim(), arquivos: p.arquivos, estado: 'espera' as const }));
    if (!validos.length) throw new Error('mande ao menos um passo com titulo');
    this.responder?.('substituído por outro plano');
    const id = Date.now();
    this.plano.set({ id, passos: validos, estado: 'esperando' });
    this.aoPropor?.(id);
    return new Promise((r) => (this.responder = r));
  }

  aprovar(passos: PassoDoPlano[]): void {
    const p = this.plano();
    if (p?.estado !== 'esperando' || !passos.length) return;
    this.plano.set({ ...p, estado: 'aprovado', passos: passos.map((x, i) => ({ ...x, estado: i ? 'espera' : 'fazendo' })) });
    this.resolver(`aprovado. Execute este plano (o usuário pode ter mudado passos):\n${this.lista()}\nMarque cada passo com plano_passo assim que terminar, antes de começar o seguinte.`);
  }

  /** O usuário quer outro plano: a IA recebe o pedido e propõe de novo. */
  pedirMudanca(texto: string, passos?: PassoDoPlano[]): void {
    const p = this.plano();
    if (p?.estado !== 'esperando') return;
    this.plano.set({ ...p, passos: passos?.length ? passos : p.passos, estado: 'descartado' });
    this.resolver(`não aprovado ainda. O usuário respondeu ao plano: ${texto}\nOs passos como ele deixou:\n${this.lista()}\nResponda a ele e, se for o caso, proponha o plano de novo com propor_plano. Não execute nada antes da aprovação.`);
  }

  descartar(motivo = 'o usuário descartou o plano'): void {
    const p = this.plano();
    if (p?.estado !== 'esperando') return;
    this.plano.set({ ...p, estado: 'descartado' });
    this.resolver(`${motivo}. Não execute esses passos; pergunte em uma frase o que ele prefere.`);
  }

  marcar(numero: number, estado: PassoDoPlano['estado']): string {
    const p = this.plano();
    if (p?.estado !== 'aprovado' && p?.estado !== 'concluido') throw new Error('não há plano aprovado');
    if (!p.passos[numero - 1]) throw new Error(`o plano tem passos de 1 a ${p.passos.length}`);
    const passos = p.passos.map((x, i) => (i === numero - 1 ? { ...x, estado } : estado === 'fazendo' && x.estado === 'fazendo' ? { ...x, estado: 'espera' as const } : x));
    const proximo = passos.findIndex((x) => x.estado === 'espera');
    if (proximo >= 0 && !passos.some((x) => x.estado === 'fazendo')) passos[proximo] = { ...passos[proximo], estado: 'fazendo' };
    const acabou = passos.every((x) => x.estado === 'feito' || x.estado === 'pulado');
    this.plano.set({ ...p, passos, estado: acabou ? 'concluido' : 'aprovado' });
    return acabou ? 'plano concluído' : `agora o passo ${passos.findIndex((x) => x.estado === 'fazendo') + 1}`;
  }

  /** O plano em texto, para a IA não o perder quando a conversa vira resumo. */
  texto(): string {
    return this.plano()?.estado === 'aprovado' ? `Plano aprovado pelo usuário e em andamento:\n${this.lista()}` : '';
  }

  private lista(): string {
    const marca = { espera: ' ', fazendo: '>', feito: 'x', pulado: '-' };
    return (this.plano()?.passos ?? []).map((x, i) => `${i + 1}. [${marca[x.estado]}] ${x.titulo}${x.arquivos.length ? ` (${x.arquivos.join(', ')})` : ''}`).join('\n');
  }

  private resolver(texto: string): void {
    const r = this.responder;
    this.responder = null;
    r?.(texto);
  }
}
