import { inject, Injectable, signal } from '@angular/core';
import { EditorService, SessaoDoEditor } from '../editor/editor.service';
import { EscolhaService } from '../escolha/escolha.service';
import { ExecucaoService } from '../execucao/execucao.service';
import { RecentesService } from '../inicio/recentes.service';
import { LayoutService } from '../layout/layout.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { nomeBase, ponte } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';
import { ServidorService } from '../servidor/servidor.service';
import { TerminalService } from '../terminal/terminal.service';
import { ScriptsService } from '../web/scripts.service';

export interface ProjetoAberto {
  caminho: string;
  sessao: SessaoDoEditor;
}

/**
 * Trocar de projeto sem fechar o Seedy (mockup 51). Os projetos por onde se passou ficam "abertos":
 * as abas são guardadas e os terminais continuam rodando, escondidos.
 */
@Injectable({ providedIn: 'root' })
export class ProjetosService {
  private readonly projeto = inject(ProjetoService);
  private readonly editor = inject(EditorService);
  private readonly layout = inject(LayoutService);
  private readonly escolha = inject(EscolhaService);
  private readonly execucao = inject(ExecucaoService);
  private readonly scripts = inject(ScriptsService);
  private readonly servidor = inject(ServidorService);
  private readonly terminais = inject(TerminalService);
  private readonly recentes = inject(RecentesService);
  private readonly mensagens = inject(MensagensService);

  /** Os projetos em segundo plano, o que se deixou por último primeiro. */
  readonly abertos = signal<ProjetoAberto[]>([]);
  readonly janela = signal(false);
  private focoAnterior: HTMLElement | null = null;

  constructor() {
    this.projeto.aoTrocar({ antes: (de) => this.antes(de), depois: (para) => this.depois(para) });
  }

  abrirJanela(): void {
    if (!this.janela()) this.focoAnterior = document.activeElement as HTMLElement | null;
    this.janela.set(true);
  }

  fecharJanela(): void {
    this.janela.set(false);
    const foco = this.focoAnterior;
    queueMicrotask(() => (foco?.isConnected ? foco.focus() : this.editor.focar()));
  }

  async trocar(caminho: string): Promise<void> {
    this.janela.set(false);
    await this.projeto.abrir(caminho);
    queueMicrotask(() => this.editor.focar());
  }

  async outraPasta(): Promise<void> {
    this.janela.set(false);
    await this.projeto.escolher();
  }

  async outraJanela(caminho: string): Promise<void> {
    this.fecharJanela();
    // Duas janelas no mesmo projeto gravariam uma por cima da outra.
    if (this.abertos().some((a) => a.caminho === caminho)) {
      return this.mensagens.alerta(`"${nomeBase(caminho)}" está aberto nesta janela: feche-o (del) antes`);
    }
    await ponte.abrirOutraJanela(caminho).catch((e) => this.mensagens.erro(String(e)));
  }

  /** O projeto da tela foi fechado (volta à tela de início). */
  sair(raiz: string): void {
    this.terminais.fecharDoProjeto(raiz);
  }

  /** Tira um projeto dos abertos; o que estiver sem salvar é salvo ou descartado antes. */
  async fecharAberto(caminho: string): Promise<void> {
    const aberto = this.abertos().find((a) => a.caminho === caminho);
    if (!aberto) return;
    const sujos = aberto.sessao.abas.filter((a) => a.alterado);
    if (sujos.length) {
      const resposta = await this.escolha.escolherUm(`${nomeBase(caminho).toUpperCase()} TEM ARQUIVOS NÃO SALVOS`, [
        { rotulo: 'salvar e fechar', detalhe: sujos.map((a) => nomeBase(a.caminho)).join(', '), valor: 'salvar' },
        { rotulo: 'descartar e fechar', valor: 'descartar' },
      ]);
      if (!resposta) return;
      if (resposta === 'salvar') {
        try {
          for (const a of sujos) await ponte.gravarArquivo(a.caminho, a.alterado!.conteudo);
        } catch (e) {
          return this.mensagens.erro(String(e));
        }
      }
    }
    this.abertos.update((l) => l.filter((a) => a.caminho !== caminho));
    this.terminais.fecharDoProjeto(caminho);
  }

  tirarDosRecentes(caminho: string): void {
    this.recentes.esquecer(caminho);
  }

  private async antes(de: string | null): Promise<boolean> {
    if (!de) return true;
    if (!(await this.pararAplicacao())) return false;
    this.layout.tela.set('editor');
    const sessao = await this.editor.guardarSessao();
    this.abertos.update((l) => [{ caminho: de, sessao }, ...l.filter((a) => a.caminho !== de)]);
    return true;
  }

  private async depois(para: string): Promise<void> {
    const aberto = this.abertos().find((a) => a.caminho === para);
    if (!aberto) return;
    this.abertos.update((l) => l.filter((a) => a !== aberto));
    await this.editor.restaurarSessao(aberto.sessao);
  }

  /** A aplicação (RUN/DEBUG, script, servidor) é do projeto que está saindo: parar antes. */
  private async pararAplicacao(): Promise<boolean> {
    const servidores = [...this.servidor.execucoes()].filter(([, e]) => e.fase !== 'parado').map(([id]) => id);
    const scripts = this.scripts.rodando().map((s) => s.nome);
    if (!this.execucao.rodando() && !servidores.length && !scripts.length) return true;
    const parar = await this.escolha.escolherUm('A APLICAÇÃO ESTÁ RODANDO', [
      { rotulo: 'parar e trocar de projeto', valor: true },
      { rotulo: 'ficar neste projeto', valor: false },
    ]);
    if (!parar) return false;
    if (this.execucao.rodando()) await this.execucao.parar();
    for (const nome of this.scripts.rodando().map((s) => s.nome)) await this.scripts.parar(nome);
    for (const id of servidores) await this.servidor.parar(id);
    return true;
  }
}
