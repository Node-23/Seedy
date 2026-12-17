import { Component, DestroyRef, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { anexoDeTexto, ItemDeMenu, MenuService } from './menu.service';
import { AnexosService } from '../ia/anexos.service';
import { monaco } from '../editor/monaco';

/** O que conta como uma "linha" de uma lista, árvore, grade ou log. */
const LINHA = '[role=option],[role=treeitem],[role=tab],li,tr,.log-linha,.kv-linha,.git-diff-linha,.aba,pre,p';
const MARCADA = '.selecionado,.sel,.selecionada,[aria-selected=true]';

/**
 * Desenha o menu do botão direito e cuida do que nenhuma tela tratou: campos de texto
 * (recortar, copiar, colar) e o resto (copiar e mandar para a IA), para o menu do
 * navegador nunca aparecer. A tecla de menu do teclado abre o da linha selecionada.
 * Teclado: ↑↓ ou j k andam, ⏎ escolhe, a letra do item vai direto, esc fecha.
 */
@Component({
  selector: 'sd-menu',
  template: `
    @if (s.menu(); as m) {
      <div #caixa class="menu-gutter menu-contexto" role="menu" tabindex="-1" [style.left.px]="m.x" [style.top.px]="m.y"
           (keydown)="teclar($event)" (focusout)="aoPerderFoco($event)" (contextmenu)="$event.preventDefault()">
        @if (m.titulo) { <div class="menu-gutter-titulo suave">{{ m.titulo }}</div> }
        @for (item of m.itens; track $index; let i = $index) {
          @if (item.separar) { <div class="menu-regra-separador"></div> }
          <button class="menu-gutter-item" role="menuitem" [class.sel]="i === sel()" [class.erro-texto]="item.perigo" [disabled]="item.desligado"
                  (mouseenter)="sel.set(i)" (mousedown)="$event.preventDefault()" (click)="s.escolher(item)">
            <span class="menu-arvore-marca" [class.destaque-texto]="item.marca === '✦'">{{ item.marca }}</span>
            <span>{{ item.rotulo }}</span>
            <span class="espaco"></span>
            @if (item.tecla) { <kbd>{{ item.tecla }}</kbd> }
          </button>
        }
      </div>
    }
  `,
})
export class MenuComponent {
  protected readonly s = inject(MenuService);
  private readonly caixa = viewChild<ElementRef<HTMLElement>>('caixa');
  protected readonly sel = signal(0);

  constructor() {
    // Os editores (arquivo, diff, merge, histórico) têm o menu do Monaco: o item entra nele.
    const anexos = inject(AnexosService);
    const acao = monaco.editor.addEditorAction({
      id: 'seedy.mandarParaIa',
      label: '✦ Mandar para a IA',
      contextMenuGroupId: '9_ia',
      run: (ed) => void anexos.adicionar(anexos.doEditor(ed)),
    });
    inject(DestroyRef).onDestroy(() => acao.dispose());
    window.addEventListener('contextmenu', (e) => this.peloTeclado(e), true);
    window.addEventListener('contextmenu', (e) => this.padrao(e));
    effect(() => {
      const m = this.s.menu();
      if (!m) return;
      untracked(() => {
        this.sel.set(Math.max(0, m.itens.findIndex((i) => !i.desligado)));
        setTimeout(() => {
          const el = this.caixa()?.nativeElement;
          if (!el) return;
          // Não sai da janela (o menu abre no ponteiro).
          const r = el.getBoundingClientRect();
          el.style.left = `${Math.max(8, Math.min(m.x, window.innerWidth - r.width - 8))}px`;
          el.style.top = `${Math.max(8, Math.min(m.y, window.innerHeight - r.height - 8))}px`;
          el.focus();
        });
      });
    });
  }

  protected teclar(e: KeyboardEvent): void {
    const itens = this.s.menu()?.itens ?? [];
    const mover = (d: number) => {
      let i = this.sel();
      for (let n = 0; n < itens.length; n++) {
        i = (i + d + itens.length) % itens.length;
        if (!itens[i].desligado) return this.sel.set(i);
      }
    };
    const direto: ItemDeMenu | undefined = itens.find((i) => i.tecla === e.key && !i.desligado);
    const ia = itens.find((i) => i.marca === '✦');
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a' && ia) this.s.escolher(ia);
    else if (e.ctrlKey || e.altKey || e.metaKey) return;
    else if (e.key === 'Escape') this.s.fechar();
    else if (direto) this.s.escolher(direto);
    else if (e.key === 'j' || e.key === 'ArrowDown') mover(1);
    else if (e.key === 'k' || e.key === 'ArrowUp') mover(-1);
    else if (e.key === 'Enter' && itens[this.sel()]) this.s.escolher(itens[this.sel()]);
    else if (e.key === 'a' && ia) this.s.escolher(ia);
    else if (e.key === 'Tab') this.s.fechar();
    e.preventDefault();
    e.stopPropagation();
  }

  protected aoPerderFoco(e: FocusEvent): void {
    const el = this.caixa()?.nativeElement;
    if (el && !el.contains(e.relatedTarget as Node | null)) this.s.fechar(false);
  }

  /** Tecla de menu: o evento chega na lista inteira; repassa para a linha selecionada dela. */
  private peloTeclado(e: MouseEvent): void {
    if (e.button === 2 || !e.isTrusted) return;
    const alvo = e.target as HTMLElement;
    if (alvo.closest('input,textarea,.monaco-editor,.xterm')) return;
    const linha = alvo.matches(MARCADA) ? null : alvo.querySelector<HTMLElement>(MARCADA);
    if (!linha) return;
    e.preventDefault();
    e.stopPropagation();
    const r = linha.getBoundingClientRect();
    linha.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 24, clientY: r.bottom - 2 }));
  }

  /** Ninguém tratou o clique: o menu padrão do Seedy no lugar do menu do navegador. */
  private padrao(e: MouseEvent): void {
    if (e.defaultPrevented) return;
    e.preventDefault();
    const alvo = e.target as HTMLElement;
    const campo = alvo.closest<HTMLElement>('input,textarea,[contenteditable]:not([contenteditable=false])');
    if (campo && !(campo instanceof HTMLInputElement && ['checkbox', 'radio', 'button', 'range', 'file', 'color'].includes(campo.type))) {
      return this.doCampo(e, campo);
    }
    const painel = alvo.closest<HTMLElement>('section,[role=dialog],.painel');
    const nome = painel?.querySelector<HTMLElement>('.painel-faixa .rotulo,.rotulo')?.textContent?.trim() || 'tela';
    const selecao = window.getSelection()?.toString().trim() ?? '';
    const linha = alvo.closest<HTMLElement>(LINHA)?.innerText.trim() ?? '';
    const tudo = painel?.innerText.trim() ?? '';
    const ia = selecao || linha || tudo;
    this.s.abrir(e, {
      titulo: nome.toUpperCase(),
      itens: [
        selecao && { rotulo: 'Copiar seleção', marca: '⧉', tecla: 'c', fazer: () => void this.s.copiar(selecao) },
        linha && { rotulo: 'Copiar linha', marca: '≡', tecla: 'l', fazer: () => void this.s.copiar(linha) },
        tudo && { rotulo: 'Copiar tudo do painel', marca: '▤', tecla: 't', fazer: () => void this.s.copiar(tudo) },
      ],
      ia: ia ? () => anexoDeTexto(`${nome.toLowerCase()}: ${ia.split('\n')[0].slice(0, 40)}`, `da tela "${nome}":\n${ia}`) : undefined,
    });
  }

  private doCampo(e: MouseEvent, campo: HTMLElement): void {
    const texto = campo instanceof HTMLInputElement || campo instanceof HTMLTextAreaElement ? campo : null;
    const senha = texto instanceof HTMLInputElement && texto.type === 'password';
    const inicio = texto?.selectionStart ?? null;
    const fim = texto?.selectionEnd ?? null;
    const faixa = !texto && window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0).cloneRange() : null;
    const selecao = texto ? texto.value.slice(inicio ?? 0, fim ?? 0) : (faixa?.toString() ?? '');
    const valor = texto ? texto.value : campo.innerText;
    const soLeitura = !!texto && (texto.readOnly || texto.disabled);
    const nome = campo.getAttribute('aria-label') || campo.getAttribute('placeholder') || 'campo';
    /** Devolve o foco e a seleção antes de mexer no texto. */
    const voltar = () => {
      campo.focus();
      if (texto && inicio !== null && fim !== null) texto.setSelectionRange(inicio, fim);
      else if (faixa) {
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(faixa);
      }
    };
    const inserir = async () => {
      try {
        const t = await navigator.clipboard.readText();
        voltar();
        document.execCommand('insertText', false, t);
      } catch {
        voltar();
      }
    };
    campo.focus();
    const ia = selecao.trim() || valor.trim();
    this.s.abrir(e, {
      itens: [
        { rotulo: 'Recortar', marca: '✂', tecla: 'r', desligado: senha || soLeitura || !selecao, fazer: () => (voltar(), void document.execCommand('cut')) },
        { rotulo: 'Copiar', marca: '⧉', tecla: 'c', desligado: senha || !selecao, fazer: () => (voltar(), void document.execCommand('copy')) },
        { rotulo: 'Colar', marca: '▣', tecla: 'v', desligado: soLeitura, fazer: () => void inserir() },
        { rotulo: 'Selecionar tudo', marca: '▦', tecla: 's', fazer: () => (campo.focus(), texto ? texto.select() : void document.execCommand('selectAll')) },
      ],
      ia: !senha && ia ? () => anexoDeTexto(`${nome}: ${ia.split('\n')[0].slice(0, 30)}`, `do campo "${nome}":\n${ia}`) : undefined,
    });
  }
}
