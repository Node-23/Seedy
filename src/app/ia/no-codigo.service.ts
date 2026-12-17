import { inject, Injectable, signal } from '@angular/core';
import { ConfigService } from '../config/config.service';
import { EditorService } from '../editor/editor.service';
import { monaco } from '../editor/monaco';
import { diffDeLinhas } from '../git/diff';
import { LayoutService } from '../layout/layout.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { ponte } from '../nucleo/ponte';
import { AnexosService } from './anexos.service';
import { FerramentasService } from './ferramentas.service';
import { IaService } from './ia.service';
import { InstrucoesService } from './instrucoes.service';
import { MensagemDaApi, novoPedido, pedirComStream } from './stream';

const SISTEMA = `Você edita um trecho de código dentro do editor do Seedy. Recebe o arquivo com o trecho escolhido entre as marcas «INÍCIO» e «FIM» e o pedido do usuário.

Responda só neste formato, sem markdown e sem explicação:
<codigo>
o trecho inteiro já alterado, que substitui exatamente as linhas entre as marcas, com a mesma indentação
</codigo>

Mude o mínimo para atender ao pedido e siga o estilo do arquivo. Não repita linhas de fora do trecho nem as marcas. Se o pedido também exigir mudanças fora do trecho (um import, outro método, outro arquivo), acrescente depois <aviso>uma frase dizendo o que falta e onde</aviso>. Não use ferramentas.`;

/** Arquivo maior que isto vai só com as linhas em volta do trecho. */
const LIMITE_DO_ARQUIVO = 60_000;
const LINHAS_EM_VOLTA = 300;
const MARCA = /^[ \t]*«(?:INÍCIO|FIM)»[ \t]*\n?/gm;

/** O código e o aviso da resposta; null se ela não veio no formato. */
export function lerResposta(texto: string): { codigo: string; aviso: string } | null {
  const c = /<codigo>[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*<\/codigo>/.exec(texto);
  if (!c) return null;
  return { codigo: c[1].replace(/\r\n/g, '\n').replace(MARCA, ''), aviso: /<aviso>([\s\S]*?)<\/aviso>/.exec(texto)?.[1].trim() ?? '' };
}

const h = (tag: string, classe = '', texto = ''): HTMLElement => {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto) e.textContent = texto;
  return e;
};

interface Sessao {
  ed: monaco.editor.IStandaloneCodeEditor;
  modelo: monaco.editor.ITextModel;
  caminho: string;
  /** O trecho: acompanha o que se digita em volta. */
  trecho: monaco.editor.IEditorDecorationsCollection;
  verdes: monaco.editor.IEditorDecorationsCollection;
  vermelhas: string[];
  caixa: HTMLElement;
  zona: monaco.editor.IViewZone;
  idDaZona: string;
  fase: 'pedir' | 'pensando' | 'conferir';
  original: string;
  pedidos: string[];
  aviso: string;
  mensagens: MensagemDaApi[];
  /** Versão do modelo logo depois de a IA escrever: se não mudou, recusar é um desfazer. */
  versao: number;
  limpar: (() => void)[];
}

/**
 * Editar no próprio código (mockup 55, Alt+I): pede uma mudança na seleção (ou na linha) e mostra
 * o diff no lugar. ⏎ aceita (fica no editor, sem gravar), esc recusa, r ajusta, alt+a leva ao chat.
 */
@Injectable({ providedIn: 'root' })
export class NoCodigoService {
  private readonly editor = inject(EditorService);
  private readonly config = inject(ConfigService);
  private readonly mensagens = inject(MensagensService);
  private readonly ia = inject(IaService);
  private readonly instrucoes = inject(InstrucoesService);
  private readonly ferramentas = inject(FerramentasService);
  private readonly anexos = inject(AnexosService);
  private readonly layout = inject(LayoutService);

  readonly aberto = signal(false);
  private sessao: Sessao | null = null;
  private pedido = 0;
  private ultimo = '';

  abrir(): void {
    if (this.sessao) return void this.focar();
    const ed = this.editor.instancia;
    const modelo = ed?.getModel();
    const b = this.editor.bufferAtivo();
    if (!ed || !modelo || !b || this.layout.tela() !== 'editor') return void this.mensagens.alerta('abra um arquivo no editor para editar com a IA');
    if (b.somenteLeitura) return void this.mensagens.alerta(`"${b.nome}" é somente leitura`);
    const sel = ed.getSelection();
    const ini = sel?.startLineNumber ?? 1;
    // Seleção que termina no começo da linha seguinte (linha inteira) não inclui essa linha.
    const fim = sel && sel.endLineNumber > ini && sel.endColumn === 1 ? sel.endLineNumber - 1 : (sel?.endLineNumber ?? ini);
    // A seleção vira o trecho marcado: aceitar ou recusar devolve o vim no modo normal.
    this.editor.sairDoVisual.get(ed)?.();

    const caixa = h('div', 'no-codigo');
    caixa.addEventListener('keydown', (e) => this.teclar(e));
    caixa.addEventListener('mousedown', (e) => e.stopPropagation());
    const widget: monaco.editor.IOverlayWidget = { getId: () => 'seedy.no-codigo', getDomNode: () => caixa, getPosition: () => null };
    const zona: monaco.editor.IViewZone = { afterLineNumber: ini - 1, heightInPx: 86, domNode: h('div'), onDomNodeTop: (t) => (caixa.style.top = `${t + 6}px`) };
    let idDaZona = '';
    ed.addOverlayWidget(widget);
    ed.changeViewZones((z) => (idDaZona = z.addZone(zona)));
    const posicionar = () => {
      const l = ed.getLayoutInfo();
      caixa.style.left = `${l.contentLeft}px`;
      caixa.style.width = `${Math.min(760, l.contentWidth - l.verticalScrollbarWidth - 16)}px`;
    };
    posicionar();
    const altura = new ResizeObserver(() => {
      const px = caixa.offsetHeight + 16;
      if (!caixa.isConnected || px === zona.heightInPx) return;
      zona.heightInPx = px;
      ed.changeViewZones((z) => z.layoutZone(idDaZona));
    });
    altura.observe(caixa);
    const ouvintes = [
      ed.onDidLayoutChange(posicionar),
      ed.onDidChangeModel(() => this.saiuDaTela()),
      modelo.onWillDispose(() => this.fechar()),
    ];
    const s: Sessao = {
      ed, modelo, caminho: b.caminho, caixa, zona, idDaZona,
      trecho: ed.createDecorationsCollection([{ range: new monaco.Range(ini, 1, fim, modelo.getLineMaxColumn(fim)), options: { isWholeLine: true, className: 'no-codigo-trecho', stickiness: monaco.editor.TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges } }]),
      verdes: ed.createDecorationsCollection(),
      vermelhas: [], fase: 'pedir', original: '', pedidos: [], aviso: '', mensagens: [], versao: 0,
      limpar: [() => altura.disconnect(), () => ouvintes.forEach((o) => o.dispose()), () => ed.removeOverlayWidget(widget), () => ed.changeViewZones((z) => z.removeZone(idDaZona))],
    };
    this.sessao = s;
    this.aberto.set(true);
    this.desenharCampo('');
    ed.revealLineInCenterIfOutsideViewport(ini);
  }

  focar(): void {
    const c = this.sessao?.caixa;
    (c?.querySelector<HTMLElement>('input') ?? c)?.focus();
  }

  fechar(): void {
    const s = this.sessao;
    if (!s) return;
    this.interromper();
    this.sessao = null;
    this.aberto.set(false);
    this.limparDiff(s);
    s.trecho.clear();
    for (const f of s.limpar) f();
  }

  /** O foco está na caixa? (Alt+A ali leva o pedido ao chat em vez de abrir e fechar o painel.) */
  temFoco(): boolean {
    return !!this.sessao?.caixa.contains(document.activeElement);
  }

  levarAoChat(): void {
    const s = this.sessao;
    if (!s) return;
    const texto = s.caixa.querySelector('input')?.value.trim() || s.pedidos.join('. ');
    // Sem conferir, nada do que a IA escreveu fica no arquivo.
    this.desfazer(s);
    const r = s.trecho.getRange(0);
    const caminho = s.caminho;
    this.fechar();
    if (r) this.anexos.adicionar(this.anexos.doTrecho(caminho, r.startLineNumber, r.endLineNumber));
    if (texto) this.ia.rascunho.set(texto);
    this.layout.mostrar('ia');
  }

  // ---------- pedir ----------

  private desenharCampo(valor: string): void {
    const s = this.sessao;
    if (!s) return;
    s.fase = 'pedir';
    const campo = h('input') as HTMLInputElement;
    campo.placeholder = s.pedidos.length ? 'o que ajustar no que a IA escreveu?' : 'o que mudar neste trecho?';
    campo.value = valor;
    campo.spellcheck = false;
    campo.setAttribute('aria-label', 'Pedido para a IA');
    const enviar = h('button', 'ia-enviar', '→');
    enviar.setAttribute('aria-label', 'Pedir');
    enviar.addEventListener('click', () => void this.pedir(campo.value));
    const linha = h('div', 'no-codigo-linha');
    linha.append(h('span', 'destaque-texto', '✦'), campo, enviar);
    s.caixa.classList.add('pedindo');
    s.caixa.replaceChildren(linha, this.dicas([['⏎', 'pedir'], ['↑', 'último pedido'], ['alt+a', 'levar ao chat'], ['esc', s.pedidos.length ? 'voltar' : 'fechar']]));
    setTimeout(() => campo.focus());
  }

  private dicas(l: [string, string][]): HTMLElement {
    const d = h('div', 'no-codigo-dicas suave');
    for (const [tecla, texto] of l) {
      const item = h('span');
      item.append(h('kbd', '', tecla), ` ${texto}`);
      d.append(item);
    }
    return d;
  }

  private async pedir(texto: string): Promise<void> {
    const s = this.sessao;
    const pergunta = texto.trim();
    if (!s || !pergunta || s.fase === 'pensando') return;
    if (!(await this.ia.garantirChave()) || s !== this.sessao) return;
    const faixa = s.trecho.getRange(0);
    if (!faixa) return void this.fechar();
    this.ultimo = pergunta;
    const minha = (this.pedido = novoPedido());
    s.fase = 'pensando';
    s.caixa.classList.remove('pedindo');
    const linha = h('div', 'no-codigo-linha');
    linha.append(h('span', 'destaque-texto', '✦'), h('span', 'no-codigo-pedido', pergunta), h('span', 'destaque-texto', 'escrevendo…'));
    s.caixa.replaceChildren(linha, this.dicas([['esc', 'parar']]));
    s.caixa.tabIndex = -1;
    s.caixa.focus();
    const primeira = !s.mensagens.length;
    if (primeira) {
      await this.instrucoes.carregar();
      s.original = s.modelo.getValueInRange(this.linhas(s, faixa), monaco.editor.EndOfLinePreference.LF);
    }
    const mensagens: MensagemDaApi[] = [...s.mensagens, { role: 'user', content: [{ type: 'text', text: primeira ? `${this.arquivoMarcado(s, faixa)}\n\nPedido: ${pergunta}` : `Ajuste o trecho que você escreveu: ${pergunta}\nMande o trecho inteiro de novo, no mesmo formato.` }] }];
    try {
      const r = await pedirComStream(
        {
          model: this.config.atual().ia.modelo,
          max_tokens: 32000,
          thinking: { type: 'adaptive' },
          output_config: { effort: 'medium' },
          fallbacks: 'default',
          system: SISTEMA + this.instrucoes.bloco(),
          tools: [],
          messages: mensagens,
        },
        () => undefined,
        () => minha === this.pedido,
        minha,
      );
      if (minha !== this.pedido || s !== this.sessao) return;
      if (r.parada === 'refusal') throw new Error('a IA recusou este pedido');
      if (r.parada === 'max_tokens') throw new Error('o trecho é grande demais: selecione menos linhas ou use o chat (alt+a)');
      const resposta = lerResposta(r.conteudo.filter((b) => b.type === 'text').map((b) => String(b['text'])).join('\n'));
      if (!resposta) throw new Error('a IA não devolveu o código: tente de novo ou leve ao chat (alt+a)');
      if (s.modelo.isDisposed()) return void this.fechar();
      s.mensagens = [...mensagens, { role: 'assistant', content: r.conteudo }];
      s.pedidos.push(pergunta);
      this.aplicar(s, resposta.codigo);
      if (resposta.codigo === s.original) {
        this.desenharCampo('');
        return void this.mensagens.alerta(resposta.aviso || 'a IA não mudou nada neste trecho');
      }
      s.aviso = resposta.aviso;
      this.desenharConferencia(s);
    } catch (e) {
      if (minha !== this.pedido || s !== this.sessao) return;
      this.mensagens.erro(String((e as Error).message ?? e));
      this.desenharCampo(pergunta);
    }
  }

  private linhas(s: Sessao, r: monaco.Range): monaco.Range {
    return new monaco.Range(r.startLineNumber, 1, r.endLineNumber, s.modelo.getLineMaxColumn(r.endLineNumber));
  }

  /** O arquivo (ou as linhas em volta, se for enorme) com o trecho marcado, e os erros que ele tem. */
  private arquivoMarcado(s: Sessao, r: monaco.Range): string {
    const todas = s.modelo.getLinesContent();
    const grande = s.modelo.getValueLength() > LIMITE_DO_ARQUIVO;
    const de = grande ? Math.max(0, r.startLineNumber - 1 - LINHAS_EM_VOLTA) : 0;
    const ate = grande ? Math.min(todas.length, r.endLineNumber + LINHAS_EM_VOLTA) : todas.length;
    const erros = monaco.editor
      .getModelMarkers({ resource: s.modelo.uri })
      .filter((m) => m.severity === monaco.MarkerSeverity.Error && m.endLineNumber >= r.startLineNumber && m.startLineNumber <= r.endLineNumber)
      .slice(0, 10)
      .map((m) => `- linha ${m.startLineNumber}: ${m.message}`);
    return [
      `Arquivo: ${this.ferramentas.relativo(s.caminho)} (${s.modelo.getLanguageId()})${grande ? `, linhas ${de + 1} a ${ate}` : ''}`,
      [...todas.slice(de, r.startLineNumber - 1), '«INÍCIO»', ...todas.slice(r.startLineNumber - 1, r.endLineNumber), '«FIM»', ...todas.slice(r.endLineNumber, ate)].join('\n'),
      erros.length ? `Erros de compilação no trecho:\n${erros.join('\n')}` : '',
    ].filter(Boolean).join('\n\n');
  }

  // ---------- conferir ----------

  /** Escreve o trecho novo no editor e pinta: verde o que entrou, vermelho (entre as linhas) o que saiu. */
  private aplicar(s: Sessao, codigo: string): void {
    const atual = s.trecho.getRange(0)!;
    this.limparDiff(s);
    const ini = atual.startLineNumber;
    const novas = codigo.split('\n');
    s.modelo.pushStackElement();
    s.modelo.pushEditOperations([], [{ range: this.linhas(s, atual), text: codigo }], () => null);
    s.modelo.pushStackElement();
    s.versao = s.modelo.getAlternativeVersionId();
    // A seleção sai de cima do diff.
    s.ed.setPosition({ lineNumber: ini, column: 1 });
    const fim = ini + novas.length - 1;
    s.trecho.set([{ range: new monaco.Range(ini, 1, fim, s.modelo.getLineMaxColumn(fim)), options: { stickiness: monaco.editor.TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges } }]);
    const antigas = s.original.split('\n');
    const mudancas = diffDeLinhas(antigas, novas);
    s.verdes.set(
      mudancas
        .filter((m) => m.bFim > m.bInicio)
        .map((m) => ({ range: new monaco.Range(ini + m.bInicio, 1, ini + m.bFim - 1, 1), options: { isWholeLine: true, className: 'no-codigo-entra', linesDecorationsClassName: 'no-codigo-entra-sinal' } })),
    );
    const fonte = s.ed.getOption(monaco.editor.EditorOption.fontInfo);
    s.ed.changeViewZones((z) => {
      for (const m of mudancas.filter((x) => x.aFim > x.aInicio)) {
        const texto = antigas.slice(m.aInicio, m.aFim).join('\n');
        const no = h('div', 'no-codigo-sai', texto);
        no.style.fontFamily = fonte.fontFamily;
        no.style.fontSize = `${fonte.fontSize}px`;
        no.style.lineHeight = `${fonte.lineHeight}px`;
        no.style.letterSpacing = `${fonte.letterSpacing}px`;
        void monaco.editor.colorize(texto, s.modelo.getLanguageId(), { tabSize: s.modelo.getOptions().tabSize }).then((html) => (no.innerHTML = html));
        // Antes da primeira linha do trecho a caixa já ocupa o lugar: a remoção entra logo depois dela.
        s.vermelhas.push(z.addZone({ afterLineNumber: ini + m.bInicio - 1, afterColumn: 1, heightInLines: m.aFim - m.aInicio, domNode: no, ordinal: 10 }));
      }
    });
  }

  private limparDiff(s: Sessao): void {
    s.verdes.clear();
    const ids = s.vermelhas;
    s.vermelhas = [];
    if (ids.length) s.ed.changeViewZones((z) => ids.forEach((id) => z.removeZone(id)));
  }

  private desenharConferencia(s: Sessao): void {
    s.fase = 'conferir';
    s.caixa.classList.remove('pedindo');
    const m = diffDeLinhas(s.original.split('\n'), s.modelo.getValueInRange(this.linhas(s, s.trecho.getRange(0)!), monaco.editor.EndOfLinePreference.LF).split('\n'));
    const linha = h('div', 'no-codigo-linha');
    linha.append(
      h('span', 'destaque-texto', '✦'),
      h('span', 'no-codigo-pedido suave', s.pedidos.join(' · ')),
      h('span', 'git-mais', `+${m.reduce((n, x) => n + x.bFim - x.bInicio, 0)}`),
      h('span', 'git-menos', `−${m.reduce((n, x) => n + x.aFim - x.aInicio, 0)}`),
    );
    const acoes = h('div', 'no-codigo-acoes');
    const botao = (texto: string, tecla: string, fazer: () => void, classe = 'botao') => {
      const b = h('button', classe, `${texto} `);
      b.append(h('kbd', '', tecla));
      b.addEventListener('click', fazer);
      acoes.append(b);
    };
    botao('✓ aceitar', '⏎', () => this.aceitar(), 'botao destaque');
    botao('recusar', 'esc', () => this.recusar());
    botao('ajustar', 'r', () => this.desenharCampo(''));
    s.caixa.replaceChildren(linha, acoes);
    if (s.aviso) {
      const a = h('div', 'no-codigo-aviso');
      a.append(h('span', 'aviso-texto', `⚠ ${s.aviso} `), h('kbd', '', 'alt+a'), ' continua no chat');
      s.caixa.append(a);
    }
    s.caixa.tabIndex = -1;
    s.caixa.focus();
  }

  private aceitar(): void {
    const s = this.sessao;
    if (s?.fase !== 'conferir') return;
    this.fechar();
    this.mensagens.mostrar('mudança aceita: ctrl+s grava');
    s.ed.focus();
  }

  private recusar(): void {
    const s = this.sessao;
    if (!s) return;
    this.desfazer(s);
    this.fechar();
    s.ed.focus();
  }

  /** Devolve o trecho original; o que você mexeu fora dele fica. */
  private desfazer(s: Sessao): void {
    const r = s.trecho.getRange(0);
    if (!r || s.modelo.isDisposed() || !s.pedidos.length) return;
    this.limparDiff(s);
    if (s.pedidos.length === 1 && s.modelo.getAlternativeVersionId() === s.versao) void s.modelo.undo();
    else {
      s.modelo.pushStackElement();
      s.modelo.pushEditOperations([], [{ range: this.linhas(s, r), text: s.original }], () => null);
      s.modelo.pushStackElement();
    }
  }

  /** Trocou de arquivo com a mudança por conferir: ela não fica escondida num arquivo fora da tela. */
  private saiuDaTela(): void {
    const s = this.sessao;
    if (!s) return;
    if (s.pedidos.length && !s.modelo.isDisposed()) {
      // As decorações saem junto com o modelo da tela: o trecho é achado pelo texto que a IA escreveu.
      if (s.modelo.getAlternativeVersionId() === s.versao && s.pedidos.length === 1) void s.modelo.undo();
      else this.mensagens.alerta('a mudança da IA ficou no arquivo sem ser conferida (desfazer volta)');
    }
    this.fechar();
  }

  private interromper(): void {
    if (this.sessao?.fase === 'pensando') void ponte.ia.parar(this.pedido).catch(() => undefined);
    this.pedido = 0;
  }

  private teclar(e: KeyboardEvent): void {
    const s = this.sessao;
    if (!s || e.ctrlKey || e.metaKey || e.altKey) return;
    e.stopPropagation();
    const campo = s.caixa.querySelector('input');
    const botao = (e.target as HTMLElement).closest('button');
    if (e.key === 'Escape') {
      if (s.fase === 'pensando') {
        this.interromper();
        this.desenharCampo(this.ultimo);
      } else if (s.fase === 'conferir') this.recusar();
      else if (s.pedidos.length) this.desenharConferencia(s);
      else {
        this.fechar();
        s.ed.focus();
      }
    } else if (s.fase === 'pedir' && e.key === 'Enter' && !botao) void this.pedir(campo?.value ?? '');
    else if (s.fase === 'pedir' && e.key === 'ArrowUp' && campo && !campo.value && this.ultimo) campo.value = this.ultimo;
    else if (s.fase === 'conferir' && e.key === 'Enter' && !botao) this.aceitar();
    else if (s.fase === 'conferir' && e.key === 'r') this.desenharCampo('');
    else return;
    e.preventDefault();
  }
}
