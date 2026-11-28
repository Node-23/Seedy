/**
 * Popups que se movem: arrastando a faixa de título (duplo clique volta ao lugar) ou com
 * alt+shift+setas. A posição vale enquanto o popup está aberto.
 *
 * Popup é o que tem role="dialog"/"alertdialog"; o diff, que ocupa a tela toda, fica parado.
 */
const POPUPS = ':is([role="dialog"], [role="alertdialog"]):not(.diff-tela)';
/** Onde se pega para arrastar: o topo do popup (ou o rodapé de dicas, na busca). */
const ALCAS = '.painel-faixa, .busca-dicas';
const PASSO = 40;

const deslocados = new WeakMap<HTMLElement, { x: number; y: number }>();

/** Leva o popup para (x, y) em relação ao lugar original, sem sair da janela. */
function mover(popup: HTMLElement, x: number, y: number): void {
  const atual = deslocados.get(popup) ?? { x: 0, y: 0 };
  const r = popup.getBoundingClientRect();
  const preso = (pedido: number, agora: number, inicio: number, tamanho: number, janela: number) => {
    const origem = inicio - agora;
    const min = -origem;
    const max = janela - tamanho - origem;
    return max < min ? agora : Math.round(Math.max(min, Math.min(max, pedido)));
  };
  const novo = {
    x: preso(x, atual.x, r.left, r.width, window.innerWidth),
    y: preso(y, atual.y, r.top, r.height, window.innerHeight),
  };
  deslocados.set(popup, novo);
  popup.style.translate = `${novo.x}px ${novo.y}px`;
}

function visiveis(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(POPUPS)).filter((p) => p.getClientRects().length > 0);
}

/** alt+shift+seta: move o popup em foco (ou o de cima). true = a tecla foi usada. */
export function moverPopupPeloTeclado(e: KeyboardEvent): boolean {
  if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || !e.key.startsWith('Arrow')) return false;
  const alvo = e.target as HTMLElement | null;
  // Com o foco num editor fora de popup, alt+shift+↑/↓ continua movendo a linha.
  const popup = alvo?.closest<HTMLElement>(POPUPS) ?? (alvo?.closest('.monaco-editor, .xterm') ? null : visiveis().at(-1));
  if (!popup) return false;
  const atual = deslocados.get(popup) ?? { x: 0, y: 0 };
  const dx = e.key === 'ArrowLeft' ? -PASSO : e.key === 'ArrowRight' ? PASSO : 0;
  const dy = e.key === 'ArrowUp' ? -PASSO : e.key === 'ArrowDown' ? PASSO : 0;
  mover(popup, atual.x + dx, atual.y + dy);
  return true;
}

let ligado = false;

/** Liga o arrastar com o mouse, uma vez, para os popups de agora e os que vierem. */
export function ligarPopupsMoveis(): void {
  if (ligado) return;
  ligado = true;

  const alcaDe = (alvo: EventTarget | null): HTMLElement | null => {
    const el = alvo as HTMLElement | null;
    const popup = el?.closest?.<HTMLElement>(POPUPS);
    if (!el || !popup || el.closest('input, textarea, select, button, a, [tabindex="0"], [role="tab"], .monaco-editor')) return null;
    const alca = el.closest(ALCAS) ?? (popup.firstElementChild?.contains(el) ? popup.firstElementChild : null);
    return alca && popup.contains(alca) ? popup : null;
  };

  document.addEventListener(
    'pointerdown',
    (e) => {
      const popup = e.button === 0 ? alcaDe(e.target) : null;
      if (!popup) return;
      e.preventDefault(); // o foco continua no popup e nada é selecionado
      const inicio = deslocados.get(popup) ?? { x: 0, y: 0 };
      const andar = (m: PointerEvent) => mover(popup, inicio.x + m.clientX - e.clientX, inicio.y + m.clientY - e.clientY);
      const soltar = () => {
        window.removeEventListener('pointermove', andar);
        window.removeEventListener('pointerup', soltar);
        window.removeEventListener('pointercancel', soltar);
        document.body.classList.remove('arrastando-popup');
      };
      document.body.classList.add('arrastando-popup');
      window.addEventListener('pointermove', andar);
      window.addEventListener('pointerup', soltar);
      window.addEventListener('pointercancel', soltar);
    },
    true,
  );

  document.addEventListener('dblclick', (e) => {
    const popup = alcaDe(e.target);
    if (!popup) return;
    deslocados.delete(popup);
    popup.style.translate = '';
  });
}
