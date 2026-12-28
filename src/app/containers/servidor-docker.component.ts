import { Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { DockerService } from './docker.service';
import { ServidorDocker } from '../config/config.service';
import { MensagensService } from '../nucleo/mensagens.service';

type Ambiente = ServidorDocker['ambiente'];
const VAZIO: ServidorDocker = { nome: '', destino: '', porta: 22, ambiente: 'producao' };

/**
 * Docker em qual servidor (mockup 67, tecla H na tela de containers): o local, os servidores
 * salvos (alcançados pelo ssh do sistema) e o cadastro de um novo, com "testar".
 */
@Component({
  selector: 'sd-servidor-docker',
  template: `
    @if (d.escolhendo()) {
      <div class="docker-servidor-veu" (click)="fechar()"></div>
      <div #janela class="busca docker-servidor" role="dialog" aria-label="Docker em qual servidor" tabindex="-1" (keydown)="teclar($event)">
        <div class="painel-faixa"><span class="rotulo">DOCKER EM</span><span class="suave">escolha o servidor</span><span class="espaco"></span><kbd>H</kbd></div>
        <div class="docker-servidor-lista" role="listbox" aria-label="Servidores">
          @for (o of opcoes(); track o.chave; let i = $index) {
            <div class="docker-servidor-op" role="option" [attr.data-ambiente]="o.servidor?.ambiente ?? 'local'" [class.selecionado]="i === indice()" [attr.aria-selected]="i === indice()"
                 (click)="indice.set(i)" (dblclick)="usar(i)">
              @if (o.novo) {
                <span class="destaque-texto">+</span><span class="destaque-texto">novo servidor</span><span class="docker-servidor-d"><kbd>n</kbd></span>
              } @else if (o.servidor; as s) {
                <span class="docker-servidor-marca">◆</span><b>{{ s.nome }}</b><span class="suave">ssh {{ s.destino }}{{ s.porta !== 22 ? ' -p ' + s.porta : '' }}@if (!s.destino.includes('@')) { <span class="docker-mini"> (Host do ~/.ssh/config)</span>}</span>
                <span class="docker-servidor-amb">{{ s.ambiente === 'producao' ? 'PRODUÇÃO' : s.ambiente === 'homolog' ? 'HOMOLOG' : 'LOCAL' }}</span>
                <span class="docker-servidor-d">{{ estado(s.nome) }}</span>
              } @else {
                <span class="git-mais">●</span><b>local</b><span class="suave">Docker desta máquina</span><span class="docker-servidor-d">{{ estado('') }}</span>
              }
            </div>
          }
        </div>

        @if (form(); as f) {
          <div class="docker-servidor-form" (keydown)="teclarForm($event)">
            <div class="rotulo">{{ editando() ? 'SERVIDOR · ' + editando()!.toUpperCase() : 'NOVO SERVIDOR' }}</div>
            <label class="docker-servidor-campo"><span class="k">nome</span>
              <input #primeiro type="text" spellcheck="false" [value]="f.nome" (input)="mudar('nome', valor($event))" placeholder="vps-feira" /></label>
            <label class="docker-servidor-campo"><span class="k">destino ssh</span>
              <input type="text" spellcheck="false" [value]="f.destino" (input)="mudar('destino', valor($event))" placeholder="usuario@servidor ou um Host do ~/.ssh/config" /></label>
            <div class="docker-servidor-campo">
              <label class="docker-servidor-campo"><span class="k">porta</span>
                <input class="curto" type="number" [value]="f.porta" (input)="mudar('porta', +valor($event) || 22)" /></label>
              <span class="k docker-servidor-k-amb">ambiente</span>
              <span class="docker-servidor-seg" role="radiogroup" aria-label="ambiente">
                @for (a of ambientes; track a.valor) {
                  <button type="button" role="radio" [attr.aria-checked]="f.ambiente === a.valor" [attr.data-ambiente]="a.valor" [class.ligado]="f.ambiente === a.valor" (click)="mudar('ambiente', a.valor)">{{ a.valor === 'producao' ? '◆ ' : '' }}{{ a.rotulo }}</button>
                }
              </span>
            </div>
            <div class="docker-servidor-campo docker-servidor-botoes">
              <button class="botao" (click)="testar()" [disabled]="testando()">⚡ testar <kbd>ctrl t</kbd></button>
              <span class="docker-servidor-teste" [class.git-mais]="teste()?.ok" [class.erro-texto]="teste() && !teste()!.ok" [class.suave]="testando()">{{ testando() ? 'conectando…' : teste()?.texto ?? '' }}</span>
              <button class="botao" (click)="form.set(null)">cancelar <kbd>esc</kbd></button>
              <button class="botao destaque" (click)="salvar()">salvar <kbd>ctrl ⏎</kbd></button>
            </div>
          </div>
        }

        <div class="suave docker-servidor-dica">
          Entra com as suas chaves SSH (ssh-agent e ~/.ssh/config), sem senha guardada. No servidor, o usuário precisa rodar o docker (grupo docker).<br />
          j k · <span class="destaque-texto">⏎</span> usar · <span class="destaque-texto">n</span> novo · <span class="destaque-texto">e</span> editar · <span class="destaque-texto">del</span> apagar · <span class="destaque-texto">esc</span> fecha
        </div>
      </div>
    }
  `,
})
export class ServidorDockerComponent {
  protected readonly d = inject(DockerService);
  private readonly mensagens = inject(MensagensService);
  private readonly janela = viewChild<ElementRef<HTMLElement>>('janela');
  private readonly primeiro = viewChild<ElementRef<HTMLInputElement>>('primeiro');

  protected readonly ambientes: { valor: Ambiente; rotulo: string }[] = [
    { valor: 'local', rotulo: 'local' },
    { valor: 'homolog', rotulo: 'homolog' },
    { valor: 'producao', rotulo: 'produção' },
  ];
  protected readonly indice = signal(0);
  protected readonly form = signal<ServidorDocker | null>(null);
  private readonly formAberto = computed(() => this.form() !== null);
  /** Nome do servidor que o formulário está editando (null = novo). */
  protected readonly editando = signal<string | null>(null);
  protected readonly testando = signal(false);
  protected readonly teste = signal<{ ok: boolean; texto: string } | null>(null);
  private focoAnterior: HTMLElement | null = null;

  protected readonly opcoes = computed(() => [
    { chave: '@local', servidor: null as ServidorDocker | null, novo: false },
    ...this.d.servidores().map((s) => ({ chave: s.nome, servidor: s as ServidorDocker | null, novo: false })),
    { chave: '@novo', servidor: null as ServidorDocker | null, novo: true },
  ]);

  constructor() {
    effect(() => {
      const aberto = this.d.escolhendo();
      untracked(() => {
        if (!aberto) return;
        this.focoAnterior = document.activeElement as HTMLElement | null;
        const atual = this.d.servidor()?.nome;
        this.indice.set(atual ? this.opcoes().findIndex((o) => o.servidor?.nome === atual) : 0);
        this.form.set(null);
        this.teste.set(null);
        queueMicrotask(() => this.janela()?.nativeElement.focus());
      });
    });
    // Formulário aberto: foco no nome; fechado: volta para a lista.
    effect(() => {
      const f = this.formAberto();
      untracked(() => queueMicrotask(() => (f ? this.primeiro()?.nativeElement.focus() : this.janela()?.nativeElement.focus())));
    });
  }

  protected estado(nome: string): string {
    const emUso = (this.d.servidor()?.nome ?? '') === nome;
    const n = this.d.rodandoEm().get(nome);
    if (emUso) return this.d.versao() ? `${this.d.rodando().length} rodando · em uso` : this.d.erro() ? 'sem resposta · em uso' : 'conectando… · em uso';
    return n === undefined ? 'não conectado' : `${n} rodando`;
  }

  protected valor(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  protected mudar<K extends keyof ServidorDocker>(k: K, v: ServidorDocker[K]): void {
    this.form.update((f) => (f ? { ...f, [k]: v } : f));
    this.teste.set(null);
  }

  protected fechar(): void {
    this.d.escolhendo.set(false);
    this.form.set(null);
    queueMicrotask(() => this.focoAnterior?.focus());
  }

  protected async usar(i = this.indice()): Promise<void> {
    const o = this.opcoes()[i];
    if (!o) return;
    if (o.novo) return this.novo();
    this.fechar();
    await this.d.usar(o.servidor?.nome ?? null);
  }

  private novo(): void {
    this.editando.set(null);
    this.form.set({ ...VAZIO });
    this.teste.set(null);
  }

  private editar(): void {
    const s = this.opcoes()[this.indice()]?.servidor;
    if (!s) return;
    this.editando.set(s.nome);
    this.form.set({ ...s });
    this.teste.set(null);
  }

  protected async testar(): Promise<void> {
    const f = this.form();
    if (!f || !f.destino.trim()) return void this.teste.set({ ok: false, texto: 'preencha o destino ssh' });
    this.testando.set(true);
    try {
      this.teste.set({ ok: true, texto: `✓ ${await this.d.testar({ ...f, destino: f.destino.trim() })}` });
    } catch (e) {
      this.teste.set({ ok: false, texto: `✗ ${e}` });
    } finally {
      this.testando.set(false);
    }
  }

  protected async salvar(): Promise<void> {
    const f = this.form();
    if (!f) return;
    const erro = await this.d.salvarServidor(f, this.editando());
    if (erro) return void this.teste.set({ ok: false, texto: erro });
    const nome = f.nome.trim();
    this.form.set(null);
    this.mensagens.mostrar(`servidor ${nome} salvo`);
    this.indice.set(Math.max(0, this.opcoes().findIndex((o) => o.servidor?.nome === nome)));
  }

  protected teclar(e: KeyboardEvent): void {
    if (this.form()) return; // o formulário cuida das próprias teclas
    const n = this.opcoes().length;
    switch (e.key) {
      case 'j':
      case 'ArrowDown':
        this.indice.update((i) => Math.min(n - 1, i + 1));
        break;
      case 'k':
      case 'ArrowUp':
        this.indice.update((i) => Math.max(0, i - 1));
        break;
      case 'Enter':
        void this.usar();
        break;
      case 'n':
        this.novo();
        break;
      case 'e':
        this.editar();
        break;
      case 'Delete': {
        const s = this.opcoes()[this.indice()]?.servidor;
        if (s) void this.d.apagarServidor(s.nome).then(() => this.indice.update((i) => Math.min(i, this.opcoes().length - 1)));
        break;
      }
      case 'Escape':
      case 'H':
        this.fechar();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  protected teclarForm(e: KeyboardEvent): void {
    if (e.key === 'Escape') this.form.set(null);
    else if (e.ctrlKey && e.key === 'Enter') void this.salvar();
    else if (e.ctrlKey && e.key.toLowerCase() === 't') void this.testar();
    else return e.stopPropagation(); // digitar no campo não vira atalho
    e.preventDefault();
    e.stopPropagation();
  }
}
