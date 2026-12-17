import { Injectable, signal } from '@angular/core';

/** Pedido de aba nova no terminal integrado rodando um comando (ex.: shell num container). */
export interface PedidoDeTerminal {
  titulo: string;
  comando: string[];
  n: number;
}

/** Outros módulos pedem abas ao terminal por aqui (o componente observa e abre). */
@Injectable({ providedIn: 'root' })
export class TerminalService {
  readonly pedido = signal<PedidoDeTerminal | null>(null);

  /** Quantas abas cada projeto tem (a janela de trocar de projeto mostra). */
  readonly porProjeto = signal<Record<string, number>>({});
  /** O projeto foi fechado: os shells dele fecham junto. */
  readonly fechado = signal<{ raiz: string; n: number } | null>(null);

  fecharDoProjeto(raiz: string): void {
    this.fechado.set({ raiz, n: (this.fechado()?.n ?? 0) + 1 });
  }

  abrir(titulo: string, comando: string[]): void {
    this.pedido.set({ titulo, comando, n: (this.pedido()?.n ?? 0) + 1 });
  }
}
