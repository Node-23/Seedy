import { computed, inject, Injectable, signal } from '@angular/core';
import { EditorService } from '../editor/editor.service';
import { EscolhaService } from '../escolha/escolha.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { nomeBase, ponte } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';
import { COMANDOS_PRONTOS } from './comandos-prontos';

/** De onde vem: a ordem também diz quem vale quando o nome se repete. `chat` = do próprio Seedy. */
export type OrigemDoComando = 'chat' | 'projeto' | 'claude' | 'pessoal' | 'pronto';

export interface Comando {
  nome: string;
  origem: OrigemDoComando;
  descricao: string;
  /** O que escrever depois do nome ("classe", "o quê"). */
  argumento?: string;
  /** Sem argumento, usa o arquivo aberto no editor. */
  usaArquivoAberto?: boolean;
  /** Dá para usar sem argumento. */
  opcional?: boolean;
  /** Enquanto ele roda, a IA não altera nada. */
  somenteLeitura?: boolean;
  corpo: string;
  caminho?: string;
  /** Atalho que faz o mesmo. */
  atalho?: string;
}

const DO_CHAT: Comando[] = (
  [
    ['plano', 'mostra os passos antes de mexer', 'pedido', ''],
    ['voltar', 'volta para antes de um pedido', '', 'Alt+Z'],
    ['novo', 'começa outra conversa', '', 'ctrl+n'],
    ['conversas', 'as conversas do projeto', '', 'ctrl+h'],
    ['resumir', 'troca a conversa por um resumo', '', ''],
    ['conferir', 'liga e desliga a conferência', '', ''],
    ['instrucoes', 'CLAUDE.md e AGENTS.md lidos', '', ''],
    ['memoria', 'o que a IA guardou', '', ''],
    ['historico', 'as suas aprovações', '', ''],
    ['clear', 'apaga esta conversa', '', 'ctrl+l'],
  ] as const
).map(([nome, descricao, argumento, atalho]) => ({ nome, origem: 'chat', descricao, corpo: '', ...(argumento ? { argumento } : {}), ...(atalho ? { atalho } : {}) }));

/** Outros nomes que o chat já entende. */
const RESERVADOS = new Set([...DO_CHAT.map((c) => c.nome), 'nova', 'limpar']);

const semAcento = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const NOME_DE_COMANDO = /^[\p{L}\d][\p{L}\d_-]*(?::[\p{L}\d][\p{L}\d_-]*)?$/u;

/** O cabeçalho entre `---` (o nosso e o do Claude Code) e o texto do comando. */
export function lerComando(nome: string, origem: OrigemDoComando, texto: string, caminho?: string): Comando {
  const limpo = texto.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---[ \t]*\n([\s\S]*?)\n?---[ \t]*(?:\n|$)/.exec(limpo);
  const campos = new Map<string, string>();
  for (const l of m?.[1].split('\n') ?? []) {
    const c = /^([\p{L}-]+):[ \t]*(.*)$/u.exec(l);
    if (c) campos.set(semAcento(c[1]), c[2].trim().replace(/^(["'])(.*)\1$/, '$2'));
  }
  const corpo = (m ? limpo.slice(m[0].length) : limpo).trim();
  const dica = campos.get('argumento') ?? campos.get('argument-hint') ?? '';
  const primeira = corpo.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '').trim() ?? '';
  return {
    nome,
    origem,
    corpo,
    descricao: campos.get('descricao') || campos.get('description') || primeira.slice(0, 80),
    ...(dica ? { argumento: dica.replace(/^\[([^[\]]*)\]$/, '$1') } : {}),
    // O Claude Code só mostra a dica, não a exige; nos nossos, [colchetes] dizem que é opcional.
    ...(dica && (origem === 'claude' || dica.startsWith('[')) ? { opcional: true } : {}),
    ...(campos.has('vazio') ? { usaArquivoAberto: true } : {}),
    ...(/^(true|sim)$/i.test(campos.get('somente-leitura') ?? '') ? { somenteLeitura: true } : {}),
    ...(caminho ? { caminho } : {}),
  };
}

/** Troca `$ARGUMENTS` e `$1`...`$9`; se o texto não tem lugar para eles, vão no fim. */
export function preencher(corpo: string, args: string): string {
  const partes = [...args.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
  let usou = false;
  const texto = corpo.replace(/\$(ARGUMENTS\b|[1-9](?!\d))/g, (_, qual: string) => {
    usou = true;
    return qual === 'ARGUMENTS' ? args : (partes[Number(qual) - 1] ?? '');
  });
  return (usou || !args ? texto : `${texto}\n\n${args}`).trim();
}

/** Tira as linhas e trechos que o Claude Code rodaria no shell (!`comando`). */
export function semShell(corpo: string): { texto: string; tirou: boolean } {
  const texto = corpo.replace(/^```!\s*\n[\s\S]*?\n```[ \t]*$/gm, '(comando de shell não executado)').replace(/(^|\s)!`[^`\n]+`/g, '$1(comando de shell não executado)');
  return { texto, tirou: texto !== corpo };
}

export interface ComandoPronto {
  comando: Comando;
  texto: string;
}

/**
 * Comandos do chat da IA (mockup 56): pedidos prontos em `.md`, chamados com `/nome`. Do projeto em
 * `.seedy/comandos/` (vão para o git), pessoais na pasta de configuração, os do Claude Code
 * (`.claude/commands/`, só leitura) e os que já vêm no Seedy.
 */
@Injectable({ providedIn: 'root' })
export class ComandosService {
  private readonly projeto = inject(ProjetoService);
  private readonly editor = inject(EditorService);
  private readonly escolha = inject(EscolhaService);
  private readonly mensagens = inject(MensagensService);

  /** A lista do `/` está na tela: ctrl+e edita o comando em vez de abrir os arquivos recentes. */
  readonly listaAberta = signal(false);
  private readonly lidos = signal<Comando[]>([]);
  /** Um por nome, na ordem dos grupos da lista. */
  readonly todos = computed(() => {
    const vistos = new Set(RESERVADOS);
    const prontos = Object.entries(COMANDOS_PRONTOS).map(([nome, texto]) => lerComando(nome, 'pronto', texto));
    const l = [...this.lidos(), ...prontos].filter((c) => {
      const n = semAcento(c.nome);
      return !vistos.has(n) && !!vistos.add(n);
    });
    return [...l, ...DO_CHAT];
  });

  private juntar(base: string, ...partes: string[]): string {
    return [base.replace(/[\\/]+$/, ''), ...partes].join(base.includes('\\') ? '\\' : '/');
  }

  private async pasta(origem: 'projeto' | 'claude' | 'pessoal'): Promise<string | null> {
    if (origem === 'pessoal') {
      const memoria = await ponte.memoriaGlobal.caminho().catch(() => null);
      return memoria ? this.juntar(memoria.replace(/[\\/][^\\/]+$/, ''), 'comandos') : null;
    }
    const raiz = this.projeto.raiz();
    if (!raiz) return null;
    return origem === 'projeto' ? this.juntar(raiz, '.seedy', 'comandos') : this.juntar(raiz, '.claude', 'commands');
  }

  /** Relê do disco (ao abrir a lista e antes de usar um: o arquivo pode ter mudado). */
  async carregar(): Promise<void> {
    const raiz = this.projeto.raiz();
    const lidos: Comando[] = [];
    for (const origem of ['projeto', 'claude', 'pessoal'] as const) {
      const pasta = await this.pasta(origem);
      if (pasta) lidos.push(...(await this.daPasta(pasta, origem)));
    }
    if (this.projeto.raiz() === raiz) this.lidos.set(lidos);
  }

  private async daPasta(pasta: string, origem: OrigemDoComando, prefixo = ''): Promise<Comando[]> {
    const l: Comando[] = [];
    for (const e of await ponte.lerPasta(pasta).catch(() => [])) {
      // Subpasta vira prefixo, como no Claude Code: front/tela.md é /front:tela.
      if (e.pasta && !prefixo) l.push(...(await this.daPasta(e.caminho, origem, `${e.nome}:`)));
      const nome = prefixo + e.nome.replace(/\.md$/i, '');
      if (e.pasta || !/\.md$/i.test(e.nome) || !NOME_DE_COMANDO.test(nome)) continue;
      const texto = await ponte.lerArquivo(e.caminho).catch(() => null);
      if (texto !== null) l.push(lerComando(nome, origem, texto, e.caminho));
    }
    return l;
  }

  achar(nome: string): Comando | undefined {
    const n = semAcento(nome);
    return this.todos().find((c) => semAcento(c.nome) === n);
  }

  /** Os que combinam com o que foi digitado: primeiro os que começam assim. Mantém os grupos. */
  filtrar(texto: string): Comando[] {
    const n = semAcento(texto);
    const comecam = this.todos().filter((c) => semAcento(c.nome).startsWith(n));
    return comecam.length ? comecam : this.todos().filter((c) => semAcento(c.nome).includes(n));
  }

  /** O nome do arquivo aberto, para comandos que o usam quando não se escreve nada. */
  aberto(): string | null {
    const b = this.editor.bufferAtivo();
    return b && !b.somenteLeitura ? b.caminho : null;
  }

  private relativo(caminho: string): string {
    const raiz = this.projeto.raiz();
    return raiz && caminho.toLowerCase().startsWith(raiz.toLowerCase()) ? caminho.slice(raiz.length).replace(/^[\\/]+/, '').replace(/\\/g, '/') : caminho;
  }

  nomeDoAberto(): string {
    const a = this.aberto();
    return a ? nomeBase(a).replace(/\.java$/, '') : '';
  }

  /** O pedido inteiro de um `/nome args`; null se o texto não é um comando, `erro` se não dá para usar. */
  async resolver(digitado: string): Promise<ComandoPronto | { erro: string } | null> {
    const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(digitado.trim());
    if (!m || !NOME_DE_COMANDO.test(m[1])) return null;
    await this.carregar();
    const c = this.achar(m[1]);
    let args = (m[2] ?? '').trim();
    // "/api/x dá erro" ou "/algo com texto" pode ser só uma mensagem; "/algo" sozinho é engano.
    if (!c || c.origem === 'chat') return args || c ? null : { erro: `o comando /${m[1]} não existe: digite / para ver a lista` };
    if (!args && c.usaArquivoAberto) args = this.relativo(this.aberto() ?? '');
    if (!args && c.argumento && !c.opcional) return { erro: `diga ${c.usaArquivoAberto ? 'ou abra ' : ''}${c.argumento}: /${c.nome} …` };
    const { texto, tirou } = semShell(c.corpo);
    if (!texto) return { erro: `o comando /${c.nome} está vazio` };
    if (tirou) this.mensagens.alerta(`/${c.nome}: o trecho que rodaria no shell não foi executado`);
    const aviso = c.somenteLeitura ? '\n\n(Neste pedido as ferramentas que alteram algo estão bloqueadas: só leia e responda.)' : '';
    return { comando: c, texto: `O usuário usou o comando ${digitado.trim()}. O que ele pede:\n\n${preencher(texto, args)}${aviso}` };
  }

  /** Abre no editor. Um que vem pronto vira antes uma cópia do projeto; o do Claude Code abre só para leitura. */
  async editar(c: Comando): Promise<void> {
    if (c.origem === 'chat') return void this.mensagens.alerta(`/${c.nome} é do próprio Seedy`);
    if (c.origem === 'pronto') {
      const pasta = (await this.pasta('projeto')) ?? (await this.pasta('pessoal'));
      if (!pasta) return void this.mensagens.alerta('abra um projeto para editar este comando');
      const caminho = this.juntar(pasta, `${c.nome}.md`);
      await ponte.gravarArquivo(caminho, COMANDOS_PRONTOS[c.nome]);
      this.mensagens.mostrar(`/${c.nome} copiado: a cópia vale no lugar do original (apague-a para voltar)`);
      await this.carregar();
      await this.editor.abrir(caminho);
    } else if (c.origem === 'claude') {
      const jaAberto = this.editor.bufferDe(c.caminho!);
      await this.editor.abrir(c.caminho!, undefined, undefined, false);
      if (!jaAberto) this.editor.buffers.update((l) => l.map((b) => (b.caminho === c.caminho ? { ...b, somenteLeitura: true } : b)));
      await this.editor.abrir(c.caminho!);
    } else await this.editor.abrir(c.caminho!);
    this.editor.focar();
  }

  /** Cria um comando com o nome digitado e abre para escrever. */
  async criar(digitado: string): Promise<boolean> {
    const nome = digitado.trim();
    if (!nome || nome.includes(':') || !NOME_DE_COMANDO.test(nome)) {
      this.mensagens.alerta('escreva o nome do comando depois da barra (letras, números e -) e aperte ctrl+n');
      return false;
    }
    if (RESERVADOS.has(semAcento(nome))) {
      this.mensagens.alerta(`/${nome} já é do próprio Seedy: escolha outro nome`);
      return false;
    }
    const projeto = await this.pasta('projeto');
    const pessoal = await this.pasta('pessoal');
    const onde = [
      ...(projeto ? [{ rotulo: 'projeto', detalhe: '.seedy/comandos/ · vai para o Git', valor: projeto }] : []),
      ...(pessoal ? [{ rotulo: 'meus', detalhe: 'pasta do Seedy · todos os projetos', valor: pessoal }] : []),
    ];
    if (!onde.length) return false;
    const pasta = onde.length === 1 ? onde[0].valor : (await this.escolha.escolher(`ONDE FICA /${nome}`, onde))?.[0];
    if (!pasta) return false;
    const caminho = this.juntar(pasta, `${nome}.md`);
    if (await ponte.lerArquivo(caminho).then(() => true, () => false)) this.mensagens.mostrar(`/${nome} já existia ali`);
    else await ponte.gravarArquivo(caminho, '---\ndescricao: \nargumento: [o quê]\n---\n$ARGUMENTS\n');
    await this.carregar();
    await this.editor.abrir(caminho, 2, 12);
    this.editor.focar();
    return true;
  }

  /** Para a lixeira do sistema. */
  async apagar(c: Comando): Promise<void> {
    if (c.origem === 'claude') return void this.mensagens.alerta(`/${c.nome} é do Claude Code (.claude/commands/): apague o arquivo por lá`);
    if (!c.caminho) return void this.mensagens.alerta(`/${c.nome} vem com o Seedy e não dá para apagar`);
    try {
      await ponte.arquivos.apagar(c.caminho);
    } catch (e) {
      return void this.mensagens.erro(String(e));
    }
    if (this.editor.bufferDe(c.caminho)) this.editor.fechar(c.caminho, true);
    await this.carregar();
    this.mensagens.mostrar(`/${c.nome} foi para a lixeira${this.achar(c.nome) ? ': volta a valer o outro com esse nome' : ''}`);
  }
}
