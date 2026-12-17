import { inject, Injectable, signal } from '@angular/core';
import { Anexo, AnexosService } from '../ia/anexos.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { ProjetoService } from '../nucleo/projeto.service';

export interface ItemDeMenu {
  rotulo: string;
  /** Letra (ou atalho) mostrada à direita; uma letra só também escolhe o item com o menu aberto. */
  tecla?: string;
  marca?: string;
  fazer: () => void;
  desligado?: boolean;
  perigo?: boolean;
  /** Linha acima do item. */
  separar?: boolean;
}

export interface OpcoesDoMenu {
  titulo?: string;
  /** Os `false` somem: facilita escrever `condicao && item`. */
  itens?: (ItemDeMenu | false | null | undefined | '')[];
  /** O que "Mandar para a IA" anexa à conversa; sempre o último item. */
  ia?: () => Anexo | null;
}

export interface MenuAberto {
  x: number;
  y: number;
  titulo: string;
  itens: ItemDeMenu[];
}

const LIMITE_DO_TEXTO = 6000;

/** Um texto qualquer da tela como anexo da IA. */
export function anexoDeTexto(rotulo: string, texto: string, icone = '≡'): Anexo | null {
  const t = texto.trim();
  if (!t) return null;
  const corpo = t.length > LIMITE_DO_TEXTO ? `${t.slice(0, LIMITE_DO_TEXTO)}\n[... cortado]` : t;
  let h = 0;
  for (let i = 0; i < corpo.length; i++) h = (h * 31 + corpo.charCodeAt(i)) | 0;
  return { id: `texto:${rotulo}:${h}`, rotulo, icone, texto: corpo };
}

/** O menu do botão direito do sistema inteiro: cada lugar diz os seus itens. */
@Injectable({ providedIn: 'root' })
export class MenuService {
  private readonly anexos = inject(AnexosService);
  private readonly mensagens = inject(MensagensService);
  private readonly projeto = inject(ProjetoService);

  readonly menu = signal<MenuAberto | null>(null);
  /** Quem tinha o foco quando o menu abriu: volta para ele ao fechar. */
  private voltarPara: HTMLElement | null = null;

  abrir(e: MouseEvent, o: OpcoesDoMenu): void {
    e.preventDefault();
    e.stopPropagation();
    const itens = (o.itens ?? []).filter((i): i is ItemDeMenu => !!i);
    // Sem projeto (tela de início) não há conversa para receber o item.
    if (o.ia && this.projeto.raiz()) itens.push(this.itemIa(o.ia, itens.length > 0));
    if (!itens.length) return;
    this.voltarPara = document.activeElement as HTMLElement | null;
    this.menu.set({ x: e.clientX, y: e.clientY, titulo: o.titulo ?? '', itens });
  }

  itemIa(anexo: () => Anexo | null, separar = true): ItemDeMenu {
    return { rotulo: 'Mandar para a IA', marca: '✦', tecla: '⌃⇧A', separar, fazer: () => void this.anexos.adicionar(anexo()) };
  }

  /** `devolverFoco` é falso quando o usuário clicou fora: o foco fica onde ele clicou. */
  fechar(devolverFoco = true): void {
    if (!this.menu()) return;
    this.menu.set(null);
    if (devolverFoco) this.voltarPara?.focus();
    this.voltarPara = null;
  }

  escolher(item: ItemDeMenu): void {
    if (item.desligado) return;
    // O foco volta antes: a ação pode depender dele (colar, copiar a seleção) ou mudá-lo.
    this.fechar();
    item.fazer();
  }

  async copiar(texto: string, aviso = 'copiado'): Promise<void> {
    try {
      await navigator.clipboard.writeText(texto);
      this.mensagens.mostrar(aviso);
    } catch {
      this.mensagens.erro('não consegui copiar');
    }
  }
}
