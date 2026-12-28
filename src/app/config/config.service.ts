import { computed, effect, inject, Injectable, isDevMode, signal, untracked } from '@angular/core';
import padrao from './config-padrao.json';
import { ponte } from '../nucleo/ponte';
import { MensagensService } from '../nucleo/mensagens.service';
import { ProjetoService } from '../nucleo/projeto.service';

export interface Config {
  editor: {
    /** null = detecta pelo arquivo. */
    tabulacao: number | null;
    espacos: boolean;
    quebraDeLinha: boolean;
    numerosRelativos: boolean;
    minimapa: boolean;
    formatarAoSalvar: boolean;
  };
  terminal: { shell: string | null; argumentos: string[] };
  /** id da ação do líder → tecla (ex.: { "todo": "T" }). */
  atalhos: {
    lider: Record<string, string>;
    /** Atalhos diretos: id da ação → acorde ("alt+9"); null desliga. */
    teclas?: Record<string, string | null>;
    /** Espaço (fora de campos de texto e no modo normal do Vim) abre o menu de atalhos. Desligado por padrão. */
    espacoAbreMenu?: boolean;
  };
  ia: {
    modelo: string;
    modo: 'chave' | 'assinatura';
    /** Sem confirmar edições e comandos da IA. */
    automatico?: boolean;
    /** false: não confere compilação e testes depois que a IA edita código. */
    conferir?: boolean;
    /** false: a IA não mostra um plano para aprovar em pedidos grandes (só com /plano). */
    plano?: boolean;
    /** Quantos agentes de IA (Alt+Shift+W) trabalham ao mesmo tempo; os outros esperam na fila. */
    agentes?: number;
    /** Completar enquanto digita. Ausente = ainda não perguntou. Só vale no seedy.json global. */
    completar?: 'desligado' | 'local' | 'api';
    /** false: só sugere quando pedido (Alt+\). */
    completarSozinho?: boolean;
    /** false: só o resto da linha. */
    completarLinhas?: boolean;
  };
  /** `abrirUltimoProjeto: true` pula a tela de início e reabre o último projeto. Só vale no seedy.json global. */
  inicio?: { abrirUltimoProjeto?: boolean };
  /** Atualização do Seedy: `verificar: false` desliga a procura (ao abrir e a cada 6 horas). */
  atualizacao?: { verificar?: boolean };
  /** Barra de ícones: ordem dos botões (arraste para reorganizar). */
  barra?: { ordem?: string[] };
  /** Docker de outros servidores por SSH (mockups 66 e 67). `atual`: nome do servidor em uso; ausente = local. Só vale no seedy.json global. */
  docker?: { servidores?: ServidorDocker[]; atual?: string | null };
  /** Disposições do layout (gravadas pelo próprio Seedy ao editar o layout). */
  layout?: unknown;
}

/** Um servidor com Docker, alcançado pelo ssh do sistema (chaves e ~/.ssh/config). */
export interface ServidorDocker {
  nome: string;
  /** `usuario@servidor` ou um Host do ~/.ssh/config. */
  destino: string;
  porta: number;
  ambiente: 'local' | 'homolog' | 'producao';
}

export const CONFIG_PADRAO = padrao as unknown as Config;

type Objeto = Record<string, unknown>;
const ehObjeto = (v: unknown): v is Objeto => !!v && typeof v === 'object' && !Array.isArray(v);

/** Junta `por cima` em `base`, campo a campo (objetos se misturam; o resto é trocado). */
export function mesclar<T>(base: T, porCima: unknown): T {
  if (!ehObjeto(base) || !ehObjeto(porCima)) return (porCima === undefined ? base : porCima) as T;
  const saida: Objeto = { ...base };
  for (const [k, v] of Object.entries(porCima)) saida[k] = k in saida ? mesclar(saida[k], v) : v;
  return saida as T;
}

/**
 * `seedy.json` (Ctrl+,): configurações em arquivo, na pasta de configuração do Seedy, ao lado do
 * tema.json. Um `.seedy/seedy.json` no projeto sobrepõe o global (o time pode combinar a
 * tabulação, por exemplo). Salvou o arquivo, vale na hora.
 */
@Injectable({ providedIn: 'root' })
export class ConfigService {
  private readonly mensagens = inject(MensagensService);
  private readonly projeto = inject(ProjetoService);

  /** O seedy.json global já foi lido (ou não existe). */
  readonly carregada = signal(false);
  /** Caminho do seedy.json global (só existe dentro do app). */
  readonly caminho = signal<string | null>(null);
  private readonly global = signal<unknown>({});
  private readonly doProjeto = signal<unknown>({});
  readonly atual = computed<Config>(() => mesclar(mesclar(CONFIG_PADRAO, this.global()), this.doProjeto()));

  /** A parte `ia` sem o que o projeto aberto sobrepõe. */
  readonly iaGlobal = computed<Config['ia']>(() => mesclar(CONFIG_PADRAO, this.global()).ia);
  /** Servidores do Docker (só no seedy.json global: o destino SSH é da máquina, não do projeto). */
  readonly dockerGlobal = computed<NonNullable<Config['docker']>>(() => mesclar(CONFIG_PADRAO, this.global()).docker ?? {});

  constructor() {
    effect(() => {
      this.projeto.raiz();
      untracked(() => void this.lerDoProjeto());
    });
    effect(() => {
      const m = this.projeto.mudancas();
      if (m && [...m.alterados, ...m.criados].some((c) => /[\\/]\.seedy[\\/]seedy\.json$/.test(c))) untracked(() => void this.lerDoProjeto());
    });
    effect(() => {
      ponte.ia.modo = this.atual().ia.modo === 'assinatura' ? 'assinatura' : 'chave';
    });
    if (isDevMode()) Object.assign(window, { seedyConfig: this });
  }

  async iniciar(): Promise<void> {
    const arquivo = await ponte.configCarregar().catch(() => null);
    if (arquivo) this.receber(arquivo.caminho, arquivo.conteudo, false);
    this.carregada.set(true);
    await ponte.aoAlterarConfig((a) => this.receber(a.caminho, a.conteudo, true));
  }

  private receber(caminho: string, conteudo: string, avisar: boolean): void {
    this.caminho.set(caminho);
    try {
      const novo = JSON.parse(conteudo);
      if (JSON.stringify(novo) === JSON.stringify(this.global())) return;
      this.global.set(novo);
      if (avisar) this.mensagens.mostrar('seedy.json aplicado');
    } catch (e) {
      this.mensagens.erro(`seedy.json inválido, mantive o anterior (${(e as Error).message})`);
    }
  }

  private async lerDoProjeto(): Promise<void> {
    const raiz = this.projeto.raiz();
    const texto = raiz ? await ponte.lerArquivo(`${raiz.replace(/[\\/]+$/, '')}${raiz.includes('\\') ? '\\' : '/'}.seedy${raiz.includes('\\') ? '\\' : '/'}seedy.json`).catch(() => null) : null;
    try {
      this.doProjeto.set(texto ? JSON.parse(texto) : {});
    } catch (e) {
      this.doProjeto.set({});
      this.mensagens.erro(`.seedy/seedy.json inválido (${(e as Error).message})`);
    }
  }

  /** Muda só alguns campos de `ia` no seedy.json global. */
  async gravarIa(parte: Partial<Config['ia']>): Promise<void> {
    const atual = ehObjeto(this.global()) ? (this.global() as Objeto) : {};
    await this.gravar({ ia: { ...(ehObjeto(atual['ia']) ? atual['ia'] : {}), ...parte } });
  }

  /**
   * Grava uma parte do seedy.json global (ex.: { layout: ... }), sem mexer no resto do
   * arquivo. Fora do app, só vale até fechar.
   */
  async gravar(parte: Objeto): Promise<void> {
    const novo = { ...(ehObjeto(this.global()) ? (this.global() as Objeto) : {}), ...parte };
    this.global.set(novo);
    const caminho = this.caminho();
    if (!caminho) return;
    await ponte.gravarArquivo(caminho, JSON.stringify(novo, null, 2) + '\n').catch((e) => this.mensagens.erro(String(e)));
  }
}
