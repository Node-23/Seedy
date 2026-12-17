import { computed, effect, inject, Injectable, isDevMode, signal, untracked } from '@angular/core';
import { nomeBase, ponte } from '../nucleo/ponte';
import { EditorService } from '../editor/editor.service';
import { ProjetoService } from '../nucleo/projeto.service';
import { EscolhaService } from '../escolha/escolha.service';
import { MensagensService } from '../nucleo/mensagens.service';
import { ServidorService } from '../servidor/servidor.service';
import { FERRAMENTAS, FerramentasService } from './ferramentas.service';
import { AnexosService } from './anexos.service';
import { AprovacoesService } from './aprovacoes.service';
import { MemoriaService } from './memoria.service';
import { RevisaoService } from './revisao.service';
import { ConfigService } from '../config/config.service';
import { ConferenciaService, Marco } from './conferencia.service';
import { InstrucoesService } from './instrucoes.service';
import { ComandosService } from './comandos.service';
import { ConversasService } from './conversas.service';
import { Plano, PlanoService } from './plano.service';
import { Ponto, PontosService } from './pontos.service';
import { BlocoDaApi, estimarTokens, MensagemDaApi, novoPedido, pedirComStream, resultadoDeFerramenta, semRaciocinio } from './stream';

export interface PassoDaIa {
  rotulo: string;
  detalhe: string;
  ok: boolean | null;
}

export type ItemDaIa =
  /** `ponto`: o pedido em `PontosService`. `comando`: o /nome usado. `resposta`: dita no meio do trabalho, não é um pedido que se reenvia. */
  | { tipo: 'usuario'; texto: string; anexos?: string[]; imagens?: string[]; ponto?: number; resposta?: true; comando?: string }
  | { tipo: 'texto'; texto: string }
  /** `resumo`: a conversa até aqui virou um resumo, e as mensagens de antes não dá mais para editar. */
  | { tipo: 'ferramentas'; passos: PassoDaIa[]; resumo?: true }
  | { tipo: 'proposta'; alteracao: number }
  | { tipo: 'plano'; plano: number }
  | { tipo: 'erro'; texto: string };

/** Freio de segurança, não limite de trabalho: uma tarefa grande passa fácil de 25 rodadas. */
const MAX_VOLTAS = 200;
/** Quantas vezes seguidas o que a conferência acusa volta para a IA corrigir. */
const MAX_CONFERENCIAS = 3;
/** A partir daqui (em tokens) a conversa vira um resumo. O Claude Code recebe tudo num texto só: folga maior. */
const CONTEXTO_CHEIO = { chave: 150_000, assinatura: 110_000 };
/** Começo das mensagens que o Seedy escreve na conversa no lugar do usuário. */
const DO_SEEDY = '[Seedy]';
const PEDIDO_DE_RESUMO = `${DO_SEEDY} A conversa está ficando grande e vai continuar só a partir de um resumo seu. Não chame ferramentas agora. Escreva o resumo em português, completo o bastante para seguir o trabalho sem reler nada:
- o que o usuário pediu, com as palavras dele nos pontos que importam, e o que ele corrigiu ou recusou;
- decisões tomadas e o porquê;
- arquivos lidos e alterados (caminhos) e o que cada alteração fez;
- fatos descobertos sobre o código, o ambiente e os dados (comandos, erros, linhas, nomes exatos);
- o que já foi conferido e o resultado;
- o que falta, começando pelo próximo passo.`;
/** Uma conversa com tudo o que vai para o disco. */
interface Foto {
  id: string;
  titulo: string;
  itens: ItemDaIa[];
  historico: MensagemDaApi[];
  pontos: Ponto[];
  plano: Plano | null;
  tokens: number;
}

const tituloDe = (texto: string) => {
  const linha = texto.trim().split('\n')[0];
  return linha.length > 70 ? `${linha.slice(0, 69)}…` : linha || 'conversa com imagem';
};
const LIMITE_DA_CONVERSA = 400_000;
const chaveAntigaDaConversa = (raiz: string) => `seedy.ia.conversa:${raiz}`;
/** Até a 0.5.15 havia uma conversa só por projeto, neste arquivo. */
const arquivoAntigoDaConversa = (raiz: string) => `${raiz.replace(/[\\/]+$/, '')}${raiz.includes('\\') ? '\\' : '/'}.seedy${raiz.includes('\\') ? '\\' : '/'}conversa.json`;

const SISTEMA = `Você é a IA do Seedy, a IDE do usuário para projetos Java web (Struts/JSP, JBoss/WildFly, Tomcat, bancos PostgreSQL/MySQL/Oracle). Você opera a IDE pelas ferramentas: abre e lê código, vê os erros do jdtls, configura, sobe e derruba o servidor de aplicação (servidor_criar, servidor_iniciar), roda comandos de build e de projeto com a aprovação do usuário (executar_comando), lê o log, faz requisições HTTP à aplicação local e consulta os bancos configurados (só leitura).

Quando você descobrir algo durável que não dá para ler do código (o comando que roda o sistema, uma convenção, uma armadilha, uma preferência do usuário que ele corrigiu), proponha guardar com memoria_salvar: ele sempre aprova antes. Nunca guarde senhas, chaves nem tokens. Consulte memoria_ler se precisar lembrar do que já foi guardado.

Quando o usuário relatar um erro, reproduza antes de corrigir sempre que der (servidor, requisição, log) e confirme a causa no código. Para mudar código use propor_edicao: o usuário vê o diff e aceita ou recusa; a ferramenta devolve a decisão. Não peça para o usuário colar arquivos: leia você mesmo.

Quando pedirem para rodar o sistema: leia o README e os arquivos de build, veja servidor_estado; sem servidor configurado, procure a instalação (cloud/, dev/, README) e use servidor_criar; compile com executar_comando se a pasta de classes não existir; suba com servidor_iniciar e confirme pelo log e por uma requisição. Não diga que falta ferramenta antes de tentar essas.

Responda em português do Brasil, curto e direto, citando arquivo:linha. Quando você edita código, o Seedy confere sozinho a compilação e os testes afetados e devolve o que quebrou numa mensagem que começa com [Seedy]: não repita essa conferência por conta própria. Diga o que descobriu e o que propõe; não repita o conteúdo das ferramentas.`;

const COM_PLANO = `

Em pedido grande (vários passos que dependem um do outro, ou mais de uns três arquivos para criar ou mudar), leia o que precisar e chame propor_plano antes da primeira edição; só execute depois da aprovação e marque cada passo com plano_passo. Pedido pequeno, pergunta ou correção pontual não leva plano.`;
const SEM_PLANO = '\n\nSó use propor_plano quando o usuário pedir um plano. Com um plano aprovado, marque cada passo com plano_passo.';
const PECA_O_PLANO = '\n\n(Antes de mudar qualquer coisa, mostre o plano com propor_plano.)';

/** Painel de IA do mockup 06 (Alt+A fora do merge): conversa que opera a IDE. */
@Injectable({ providedIn: 'root' })
export class IaService {
  private readonly config = inject(ConfigService);
  private readonly ferramentas = inject(FerramentasService);
  private readonly revisao = inject(RevisaoService);
  private readonly editor = inject(EditorService);
  private readonly projeto = inject(ProjetoService);
  private readonly escolha = inject(EscolhaService);
  private readonly mensagens = inject(MensagensService);
  private readonly servidor = inject(ServidorService);
  private readonly anexos = inject(AnexosService);
  private readonly aprovacoes = inject(AprovacoesService);
  private readonly memoria = inject(MemoriaService);
  private readonly instrucoes = inject(InstrucoesService);
  private readonly conferencia = inject(ConferenciaService);
  private readonly conversas = inject(ConversasService);
  private readonly comandos = inject(ComandosService);
  private readonly pontos = inject(PontosService);
  private readonly plano = inject(PlanoService);

  readonly itens = signal<ItemDaIa[]>([]);
  readonly pensando = signal(false);
  /** A conversa aberta; null = ainda sem nenhuma mensagem. */
  readonly conversa = signal<string | null>(null);
  readonly titulo = signal('');
  /** O que está escrito no campo da conversa (fica ao trocar de tela). */
  readonly rascunho = signal('');
  /** Índice (em `itens`) da mensagem sua que está sendo editada para reenviar. */
  readonly editando = signal<number | null>(null);
  /** Proposta esperando decisão nesta conversa (a statusline e o ⏎ do campo usam). */
  readonly pendente = computed(() => {
    const ids = new Set(this.itens().flatMap((i) => (i.tipo === 'proposta' ? [i.alteracao] : [])));
    return this.revisao.alteracoes().find((a) => ids.has(a.id) && a.estado === 'pendente') ?? null;
  });

  private historico: MensagemDaApi[] = [];
  private geracao = 0;
  /** O prompt do sistema desta conversa: só muda entre uma mensagem sua e outra, nunca no meio do trabalho. */
  private sistema = '';
  /** Última medida da API: tokens da conversa até a mensagem de número `mensagens`. */
  private medida: { tokens: number; mensagens: number } | null = null;
  /** Número do pedido em andamento, para o núcleo saber qual parar. */
  private pedido = 0;
  /** O que você escreveu enquanto a IA trabalhava: vai junto do próximo passo dela. */
  private fila: string[] = [];
  private planoNaProxima = false;
  /** O que já está no disco, para abrir uma conversa não contar como mudança nela. */
  private salvo: { texto: string; titulo: string; pontos: Ponto[] } | null = null;

  /** Projeto da conversa atual: cada projeto tem a sua conversa (guardada ao sair, retomada ao voltar). */
  private raizDaConversa: string | null | undefined;
  private temporizadorDeSalvar: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    effect(() => {
      const raiz = this.projeto.raiz();
      untracked(() => {
        const trocou = this.raizDaConversa !== undefined && this.raizDaConversa !== raiz;
        const anterior = this.raizDaConversa;
        this.raizDaConversa = raiz;
        if (anterior === undefined) {
          // Abriu o Seedy já com um projeto: retoma a conversa dele.
          if (raiz) void this.retomarConversa(raiz).then((ok) => ok && this.mensagens.mostrar(`conversa da IA retomada (${nomeBase(raiz)})`));
          return;
        }
        if (!trocou) return;
        clearTimeout(this.temporizadorDeSalvar);
        if (anterior && !this.pensando()) void this.guardarConversa(anterior, this.foto(), false);
        this.limparMemoria();
        if (raiz) void this.retomarConversa(raiz).then((ok) => ok && this.mensagens.mostrar(`conversa da IA retomada (${nomeBase(raiz)})`));
      });
    });
    // Guarda a conversa aos poucos (quando a IA termina de responder), para sobreviver a fechar o Seedy.
    effect(() => {
      this.itens();
      this.titulo();
      this.plano.plano();
      this.pontos.pontos();
      const pensando = this.pensando();
      untracked(() => {
        clearTimeout(this.temporizadorDeSalvar);
        const raiz = this.raizDaConversa;
        if (raiz && !pensando) this.temporizadorDeSalvar = setTimeout(() => void this.guardarConversa(raiz), 800);
      });
    });
    this.revisao.aoProporDaIa = (id) => this.registrarProposta(id);
    this.plano.noChat = () => this.pensando();
    this.plano.aoPropor = (plano) => this.adicionar({ tipo: 'plano', plano });
    if (isDevMode()) Object.assign(window, { seedyIa: this });
  }

  /** Começa a editar uma mensagem enviada: devolve o texto dela. A conversa só volta àquele ponto ao reenviar. */
  iniciarEdicao(indice: number): string | null {
    const item = this.itens()[indice];
    if (item?.tipo !== 'usuario' || item.resposta) return null;
    if (this.pensando()) {
      this.mensagens.alerta('espere a IA terminar (ou pare a resposta) para editar uma mensagem');
      return null;
    }
    if (this.resumidaDepoisDe(indice)) {
      this.mensagens.alerta('essa mensagem já entrou no resumo da conversa: mande outra, ou comece de novo com /clear');
      return null;
    }
    this.editando.set(indice);
    return item.texto;
  }

  private resumidaDepoisDe(indice: number): boolean {
    return this.itens().slice(indice).some((i) => i.tipo === 'ferramentas' && i.resumo);
  }

  cancelarEdicao(): void {
    this.editando.set(null);
  }

  /** Corta a conversa antes da mensagem editada (as mensagens de usuário depois dela decidem o ponto no histórico). */
  private cortarAntesDe(indice: number): void {
    const depois = this.itens().slice(indice + 1).filter((i) => i.tipo === 'usuario' && !i.resposta).length;
    const posicoes: number[] = [];
    this.historico.forEach((m, i) => {
      if (m.role === 'user' && m.content.some((b) => b.type === 'text') && !m.content.some((b) => b.type === 'tool_result') && !doSeedy(m)) posicoes.push(i);
    });
    const corte = posicoes[posicoes.length - 1 - depois];
    if (corte !== undefined) this.historico = this.historico.slice(0, corte);
    this.medida = null;
    this.itens.set(this.itens().slice(0, indice));
    this.pendentesDaEdicao();
  }

  private pendentesDaEdicao(): void {
    this.editando.set(null);
  }

  /** `/clear`: zera a conversa e manda para a lixeira a que estava guardada. */
  reiniciar(): void {
    const id = this.conversa();
    this.limparMemoria();
    const raiz = this.raizDaConversa;
    if (raiz && id) void this.conversas.apagar(raiz, id).catch(() => undefined);
  }

  private ocupada(): boolean {
    if (this.pensando()) this.mensagens.alerta('a IA ainda está trabalhando nesta conversa: espere ou pare com ctrl+.');
    return this.pensando();
  }

  /** Começa outra conversa; a de agora continua na lista. */
  async novaConversa(): Promise<boolean> {
    if (this.ocupada()) return false;
    const raiz = this.raizDaConversa;
    if (raiz) await this.guardarConversa(raiz);
    this.limparMemoria();
    if (raiz) await this.conversas.marcarAtual(raiz, null).catch(() => undefined);
    return true;
  }

  async abrirConversa(id: string): Promise<boolean> {
    if (id === this.conversa()) return true;
    const raiz = this.raizDaConversa;
    if (!raiz || this.ocupada()) return false;
    await this.guardarConversa(raiz);
    this.limparMemoria();
    if (await this.carregarConversa(raiz, id)) {
      await this.conversas.marcarAtual(raiz, id).catch(() => undefined);
      return true;
    }
    this.mensagens.erro('não consegui ler essa conversa');
    return false;
  }

  async renomearConversa(id: string, titulo: string): Promise<void> {
    if (id === this.conversa()) this.titulo.set(titulo);
    if (this.raizDaConversa) await this.conversas.renomear(this.raizDaConversa, id, titulo).catch((e) => this.mensagens.erro(String(e)));
  }

  async apagarConversa(id: string): Promise<boolean> {
    const atual = id === this.conversa();
    if (!this.raizDaConversa || (atual && this.ocupada())) return false;
    if (atual) this.limparMemoria();
    await this.conversas.apagar(this.raizDaConversa, id);
    return true;
  }

  /** Volta os arquivos (e, se quiser, a conversa) para antes de um pedido. */
  async voltarPara(ponto: number, comConversa: boolean): Promise<boolean> {
    if (this.ocupada()) return false;
    const pedido = this.pontos.pontos().find((p) => p.id === ponto);
    const indice = this.itens().findIndex((i) => i.tipo === 'usuario' && i.ponto === ponto);
    const cortar = comConversa && indice >= 0 && !this.resumidaDepoisDe(indice);
    if (!pedido || !(await this.pontos.voltar(ponto))) return false;
    if ((this.plano.plano()?.id ?? 0) > ponto) this.plano.plano.set(null);
    if (cortar) {
      const item = this.itens()[indice];
      this.cortarAntesDe(indice);
      if (item.tipo === 'usuario') this.rascunho.set(item.texto);
      return true;
    }
    if (comConversa) this.mensagens.alerta('o código voltou; a conversa fica como está, porque esse pedido já não está inteiro nela');
    this.adicionar({ tipo: 'ferramentas', passos: [{ rotulo: 'voltar', detalhe: `código de antes de "${pedido.texto.slice(0, 50)}"`, ok: true }] });
    this.historico.push({ role: 'user', content: [{ type: 'text', text: `${DO_SEEDY} O usuário devolveu os arquivos ao estado de antes do pedido "${pedido.texto.slice(0, 200)}" (e dos pedidos seguintes). Releia os arquivos antes de mudar algo.` }] });
    return true;
  }

  private limparMemoria(): void {
    this.editando.set(null);
    this.geracao++;
    clearTimeout(this.temporizadorDeSalvar);
    this.conversa.set(null);
    this.titulo.set('');
    this.salvo = null;
    this.fila = [];
    this.planoNaProxima = false;
    this.plano.descartar();
    this.plano.plano.set(null);
    this.pontos.trocar([]);
    if (this.pensando()) void ponte.ia.parar(this.pedido).catch(() => undefined);
    this.historico = [];
    this.medida = null;
    this.itens.set([]);
    this.pensando.set(false);
  }

  private foto(): Foto | null {
    const id = this.conversa();
    return id === null ? null : { id, titulo: this.titulo(), itens: this.itens(), historico: this.historico, pontos: this.pontos.pontos(), plano: this.plano.plano(), tokens: this.tamanhoDaConversa() };
  }

  /** Guarda a conversa em .seedy/conversas/ (sem as propostas, que dependem da revisão da sessão). */
  private async guardarConversa(raiz: string, foto = this.foto(), daTela = true): Promise<void> {
    if (!foto) return;
    const { historico, plano } = foto;
    const itens = foto.itens.filter((i) => i.tipo !== 'proposta');
    if (!itens.some((i) => i.tipo === 'usuario')) {
      // Voltou para antes da primeira mensagem: não sobra uma conversa vazia na lista.
      if (daTela) {
        this.salvo = null;
        await this.conversas.apagar(raiz, foto.id).catch(() => undefined);
        if (this.conversa() === foto.id && !this.pensando() && !this.itens().length) {
          this.conversa.set(null);
          this.titulo.set('');
        }
      }
      return;
    }
    // As imagens da conversa não vão para o disco (pesam megabytes): ficam só as miniaturas nos itens.
    let h: MensagemDaApi[] = historico.map((m) => (m.content.some((b) => b.type === 'image') ? { ...m, content: m.content.map((b) => (b.type === 'image' ? { type: 'text', text: '[imagem anexada, não guardada]' } : b)) } : m));
    // O começo mudou: o raciocínio guardado deixa de valer.
    if (historico.some((m) => m.content.some((b) => b.type === 'image'))) h = semRaciocinio(h);
    let texto = JSON.stringify({ itens, historico: h, plano });
    // Conversa grande demais: fica com o final.
    while (texto.length > LIMITE_DA_CONVERSA && h.length > 2) {
      h = semRaciocinio(h.slice(Math.ceil(h.length / 4)));
      while (h.length && !(h[0].role === 'user' && Array.isArray(h[0].content) && h[0].content.some((b) => b.type === 'text'))) h = h.slice(1);
      texto = JSON.stringify({ itens: itens.slice(-Math.max(10, Math.floor(itens.length / 2))), historico: h, plano });
    }
    const pontos = foto.pontos.filter((p) => p.arquivos.length);
    if (daTela && this.salvo?.texto === texto && this.salvo.titulo === foto.titulo && this.salvo.pontos === foto.pontos) return;
    if (daTela) this.salvo = { texto, titulo: foto.titulo, pontos: foto.pontos };
    const feitos = plano?.passos.filter((p) => p.estado === 'feito' || p.estado === 'pulado').length ?? 0;
    await this.conversas
      .guardar(
        raiz,
        {
          id: foto.id,
          titulo: foto.titulo,
          quando: Date.now(),
          alterados: new Set(pontos.flatMap((p) => p.arquivos.map((a) => a.caminho))).size,
          tokens: foto.tokens,
          resumida: itens.some((i) => i.tipo === 'ferramentas' && i.resumo),
          ...(plano?.estado === 'aprovado' ? { situacao: `plano parado no passo ${Math.min(feitos + 1, plano.passos.length)} de ${plano.passos.length}` } : {}),
        },
        texto,
        pontos,
        daTela,
      )
      .catch((e) => {
        this.salvo = null;
        console.warn(`conversa da IA não guardada: ${e}`);
      });
  }

  /** `/memoria editar` e `/memoria global`: abre o arquivo da memória no editor (criando-o, se não existe). */
  private async abrirMemoria(global: boolean): Promise<void> {
    const caminho = global ? await ponte.memoriaGlobal.caminho() : this.memoria.arquivoDoProjeto();
    if (!caminho) return void this.mensagens.alerta(global ? 'a memória global só existe no app' : 'abra um projeto para editar a memória dele');
    if (!(await ponte.lerArquivo(caminho).catch(() => ''))) await this.memoria.salvarVazio(global ? 'global' : 'projeto');
    await this.editor.abrir(caminho);
  }

  /** Volta a última conversa do projeto; true se havia uma. */
  private async retomarConversa(raiz: string): Promise<boolean> {
    const i = await this.conversas.carregar(raiz);
    if (raiz !== this.raizDaConversa || this.itens().length) return false;
    if (i.conversas.length) return i.atual !== null && this.carregarConversa(raiz, i.atual);
    return this.importarConversaAntiga(raiz);
  }

  private async carregarConversa(raiz: string, id: string): Promise<boolean> {
    const { conversa, pontos } = await this.conversas.ler(raiz, id);
    if (raiz !== this.raizDaConversa || this.itens().length) return false;
    try {
      const c = JSON.parse(conversa) as { itens?: ItemDaIa[]; historico?: MensagemDaApi[]; plano?: Plano | null };
      if (!Array.isArray(c.itens) || !Array.isArray(c.historico)) return false;
      const lista = pontos.trim() ? (JSON.parse(pontos) as Ponto[]) : [];
      this.conversa.set(id);
      this.titulo.set(this.conversas.lista().find((x) => x.id === id)?.titulo ?? 'conversa');
      this.historico = c.historico;
      this.medida = null;
      this.plano.plano.set(c.plano ?? null);
      this.pontos.trocar(lista);
      this.salvo = { texto: conversa, titulo: this.titulo(), pontos: lista };
      this.itens.set(c.itens);
      return true;
    } catch {
      return false;
    }
  }

  /** A conversa única das versões até a 0.5.15 (no projeto ou, antes ainda, no navegador) vira a primeira da lista. */
  private async importarConversaAntiga(raiz: string): Promise<boolean> {
    let bruto = await ponte.lerArquivo(arquivoAntigoDaConversa(raiz)).catch(() => '');
    const doArquivo = !!bruto.trim();
    if (!bruto.trim()) {
      try {
        bruto = localStorage.getItem(chaveAntigaDaConversa(raiz)) ?? '';
        if (bruto) localStorage.removeItem(chaveAntigaDaConversa(raiz));
      } catch {
        bruto = '';
      }
    }
    if (!bruto.trim() || raiz !== this.raizDaConversa || this.itens().length) return false;
    try {
      const c = JSON.parse(bruto) as { itens?: ItemDaIa[]; historico?: MensagemDaApi[] };
      if (!Array.isArray(c.itens) || !c.itens.length || !Array.isArray(c.historico)) return false;
      const primeira = c.itens.find((i) => i.tipo === 'usuario');
      this.conversa.set(Date.now().toString(36));
      this.titulo.set(primeira?.tipo === 'usuario' ? tituloDe(primeira.texto) : 'conversa anterior');
      this.historico = c.historico;
      this.itens.set(c.itens);
      await this.guardarConversa(raiz);
      if (doArquivo && this.salvo) await ponte.gravarArquivo(arquivoAntigoDaConversa(raiz), '').catch(() => undefined);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Comandos do chat (`/clear` e `/limpar` zeram a conversa mesmo no meio de uma resposta;
   * `/novo` começa outra). Devolve true se o texto era um comando (e então não vai para a IA).
   */
  comando(texto: string): boolean {
    const c = texto.trim().toLowerCase();
    if (c === '/memoria' || c === '/memória') {
      this.adicionar({ tipo: 'texto', texto: this.memoria.texto() });
      return true;
    }
    if (c === '/memoria editar' || c === '/memória editar' || c === '/memoria global' || c === '/memória global') {
      void this.abrirMemoria(c.endsWith('global'));
      return true;
    }
    if (c === '/historico' || c === '/histórico') {
      this.adicionar({ tipo: 'texto', texto: this.aprovacoes.texto() });
      return true;
    }
    if (c === '/instrucoes' || c === '/instruções') {
      void this.mostrarInstrucoes();
      return true;
    }
    if (c === '/conferir') {
      const ligar = !this.conferencia.ligada();
      void this.config
        .gravarIa({ conferir: ligar })
        .then(() => this.mensagens.mostrar(ligar ? 'a IA confere compilação e testes depois de editar' : 'conferência desligada: a IA não confere mais sozinha'));
      return true;
    }
    if (c === '/voltar') {
      this.pontos.abrirJanela();
      return true;
    }
    if (c === '/conversas') {
      this.conversas.janela.set(true);
      return true;
    }
    if (c === '/novo' || c === '/nova') {
      void this.novaConversa();
      return true;
    }
    if (c === '/plano on' || c === '/plano off') {
      const ligar = c.endsWith('on');
      void this.config.gravarIa({ plano: ligar }).then(() => this.mensagens.mostrar(ligar ? 'a IA mostra um plano em pedidos grandes' : 'plano desligado: só com /plano'));
      return true;
    }
    if (c === '/plano' || c.startsWith('/plano ')) {
      const pedido = texto.trim().slice('/plano'.length).trim();
      if (this.pensando()) this.mensagens.alerta('espere a IA terminar para pedir um plano');
      else {
        this.planoNaProxima = true;
        if (pedido) void this.enviar(pedido);
        else this.mensagens.mostrar('escreva o pedido: a IA mostra o plano antes de mexer');
      }
      return true;
    }
    if (c === '/resumir') {
      void this.resumirAgora();
      return true;
    }
    if (c !== '/clear' && c !== '/limpar') return false;
    this.reiniciar();
    this.mensagens.mostrar('conversa zerada');
    return true;
  }

  async enviar(texto: string): Promise<void> {
    const imagens = this.anexos.imagens();
    const pergunta = texto.trim() || (imagens.length ? 'o que você vê nesta imagem?' : '');
    if (!pergunta || this.pensando()) return;
    const pronto = await this.comandos.resolver(pergunta);
    if (this.pensando()) return;
    if (pronto && 'erro' in pronto) {
      this.rascunho.set(texto);
      return void this.mensagens.alerta(pronto.erro);
    }
    if (!(await this.garantirChave())) return;
    const editada = this.editando();
    if (editada !== null) this.cortarAntesDe(editada);
    await this.atualizarSistema();
    const contexto = this.contexto();
    const anexos = this.anexos.lista();
    const completa = `${this.anexos.texto()}${pronto?.texto ?? pergunta}${this.planoNaProxima ? PECA_O_PLANO : ''}`;
    this.planoNaProxima = false;
    if (this.plano.plano() && this.plano.plano()!.estado !== 'aprovado') this.plano.plano.set(null);
    if (this.conversa() === null) {
      this.conversa.set(Date.now().toString(36));
      this.titulo.set(tituloDe(pergunta));
    }
    const ponto = this.pontos.comecar(pergunta);
    this.historico.push({
      role: 'user',
      content: [
        ...imagens.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.tipo, data: i.dados } })),
        { type: 'text', text: contexto ? `${contexto}\n\n${completa}` : completa },
      ],
    });
    this.adicionar({
      tipo: 'usuario',
      texto: texto.trim(),
      ponto,
      ...(pronto ? { comando: `/${pronto.comando.nome}` } : {}),
      ...(anexos.length ? { anexos: anexos.map((a) => a.rotulo) } : {}),
      ...(imagens.length ? { imagens: imagens.map((i) => i.miniatura) } : {}),
    });
    this.anexos.lista.set([]);
    this.anexos.imagens.set([]);
    const trava = pronto?.comando.somenteLeitura ? { comando: pronto.comando.nome } : null;
    this.ferramentas.somenteLeitura = trava;
    try {
      await this.rodar();
    } finally {
      // Outro pedido pode ter começado depois de você parar este.
      if (this.ferramentas.somenteLeitura === trava) this.ferramentas.somenteLeitura = null;
    }
  }

  /** O que você escreve com a IA trabalhando: responde ao plano que ela mostrou ou entra no próximo passo dela. */
  mandarNoMeio(texto: string, passos?: Plano['passos']): void {
    const t = texto.trim();
    if (!t || !this.pensando()) return;
    this.adicionar({ tipo: 'usuario', texto: t, resposta: true });
    if (this.plano.esperando()) this.plano.pedirMudanca(t, passos);
    else this.fila.push(t);
  }

  private tirarDaFila(): string | null {
    const l = this.fila.splice(0);
    return l.length ? `${DO_SEEDY} Mensagem do usuário enquanto você trabalhava:\n${l.join('\n')}` : null;
  }

  private entregarFila(): boolean {
    const texto = this.tirarDaFila();
    if (texto) this.historico.push({ role: 'user', content: [{ type: 'text', text: texto }] });
    return !!texto;
  }

  /** Não deu para entregar: o texto volta ao campo, para você não escrever de novo. */
  private devolverFila(): void {
    const l = this.fila.splice(0);
    if (!l.length) return;
    this.rascunho.update((r) => [...l, r].filter(Boolean).join(' '));
    this.mensagens.mostrar('a sua última mensagem não chegou à IA: voltou para o campo');
  }

  /** Situação da IDE agora (vai junto de cada mensagem, curto). */
  private contexto(): string {
    const partes: string[] = [];
    const raiz = this.projeto.raiz();
    if (raiz) partes.push(`Projeto: ${nomeBase(raiz)} (${raiz})`);
    const b = this.editor.bufferAtivo();
    if (b && raiz) {
      const rel = b.caminho.replace(/\\/g, '/').replace(raiz.replace(/\\/g, '/') + '/', '');
      partes.push(`Arquivo ativo: ${rel}, linha ${this.editor.cursor().linha}${this.editor.sujo(b) ? ' (com edições não salvas)' : ''}`);
    }
    const e = this.servidor.execucaoAtual();
    if (e && e.fase !== 'parado') partes.push(`Servidor: ${this.servidor.perfilAtual()?.nome} ${e.fase} em ${e.info?.url ?? '?'} (${e.erros} erros no log)`);
    return partes.length ? `(${partes.join(' · ')})` : '';
  }

  /** Relê instruções e memória. Se o prompt mudou, o raciocínio das respostas antigas não vale mais. */
  private async atualizarSistema(): Promise<void> {
    await this.instrucoes.carregar();
    const sistema = SISTEMA + (this.config.atual().ia.plano === false ? SEM_PLANO : COM_PLANO) + this.instrucoes.bloco() + this.memoria.bloco();
    if (sistema === this.sistema) return;
    this.historico = semRaciocinio(this.historico);
    this.sistema = sistema;
    this.medida = null;
  }

  private async mostrarInstrucoes(): Promise<void> {
    await this.instrucoes.carregar();
    const lista = this.instrucoes.arquivos().map((a) => `- \`${a.relativo}\`${a.cortado ? ' (grande demais, entra cortado)' : ''}`);
    this.adicionar({ tipo: 'texto', texto: lista.length ? `**Instruções do projeto** que eu sigo:\n${lista.join('\n')}` : 'Este projeto não tem `CLAUDE.md` nem `AGENTS.md`.' });
  }

  /** Interrompe a resposta; a conversa fica pronta para a próxima mensagem. */
  parar(): void {
    if (!this.pensando()) return;
    this.geracao++;
    void ponte.ia.parar(this.pedido).catch(() => undefined);
    const p = this.pendente();
    if (p) void this.revisao.recusar(p.id, 'o usuário interrompeu a resposta');
    this.plano.descartar('o usuário interrompeu a resposta');
    this.pontos.terminar();
    this.devolverFila();
    // Toda chamada de ferramenta precisa de um resultado no histórico, mesmo a que não terminou.
    const ultima = this.historico.at(-1);
    const abertas = ultima?.role === 'assistant' ? ultima.content.filter((b) => b.type === 'tool_use') : [];
    if (abertas.length) this.historico.push({ role: 'user', content: abertas.map((c) => resultadoDeFerramenta(c, 'interrompido pelo usuário', true)) });
    this.adicionar({ tipo: 'erro', texto: 'resposta interrompida.' });
    this.pensando.set(false);
  }

  private tamanhoDaConversa(): number {
    const m = this.medida;
    return m ? m.tokens + estimarTokens(this.historico.slice(m.mensagens)) : estimarTokens(this.historico) + Math.ceil(this.sistema.length / 3.5);
  }

  private pedir(aoTexto: (i: number, t: string) => void, minha: number): ReturnType<typeof pedirComStream> {
    this.pedido = novoPedido();
    return pedirComStream(this.corpo(), aoTexto, () => minha === this.geracao, this.pedido);
  }

  /** Troca a conversa por um resumo escrito pela própria IA. Com erro, a conversa fica como estava (e devolve false). */
  private async resumir(minha: number, noMeio: boolean): Promise<boolean> {
    const antes = this.tamanhoDaConversa();
    const rotulo = 'resumo';
    const item: ItemDaIa = { tipo: 'ferramentas', passos: [{ rotulo, detalhe: `${Math.round(antes / 1000)} mil tokens`, ok: null }] };
    this.adicionar(item);
    const original = this.historico;
    this.historico = [...original, { role: 'user', content: [{ type: 'text', text: PEDIDO_DE_RESUMO }] }];
    try {
      const r = await this.pedir(() => undefined, minha);
      if (minha !== this.geracao) return false;
      const resumo = r.conteudo
        .filter((b) => b.type === 'text')
        .map((b) => String(b['text']))
        .join('\n')
        .trim();
      if (r.parada !== 'end_turn' || resumo.length < 100) throw new Error('a IA não escreveu o resumo');
      const texto = `${DO_SEEDY} Resumo da conversa até aqui, escrito por você:\n\n${resumo}${this.plano.texto() ? `\n\n${this.plano.texto()}` : ''}${noMeio ? '\n\nContinue o trabalho a partir do próximo passo, sem repetir o que já foi feito.' : ''}`;
      this.historico = [{ role: 'user', content: [{ type: 'text', text: texto }] }];
      this.medida = null;
      const depois = Math.max(1, Math.round(this.tamanhoDaConversa() / 1000));
      this.substituir(item, { tipo: 'ferramentas', passos: [{ rotulo, detalhe: `de ${Math.round(antes / 1000)} para ${depois} mil tokens`, ok: true }], resumo: true });
      return true;
    } catch (e) {
      if (minha !== this.geracao) return false;
      this.historico = original;
      this.substituir(item, { tipo: 'ferramentas', passos: [{ rotulo, detalhe: String((e as Error).message ?? e), ok: false }] });
      return false;
    } finally {
      // Interrompida no meio: o pedido de resumo não fica na conversa.
      if (minha !== this.geracao && this.historico.at(-1)?.content[0]?.['text'] === PEDIDO_DE_RESUMO) this.historico = original;
    }
  }

  /** `/resumir`: resume agora, sem esperar a conversa encher. */
  private async resumirAgora(): Promise<void> {
    if (this.pensando() || this.historico.length < 2) return void this.mensagens.alerta('ainda não há conversa para resumir');
    if (!(await this.garantirChave())) return;
    const minha = ++this.geracao;
    this.pensando.set(true);
    await this.atualizarSistema();
    if (minha === this.geracao) await this.resumir(minha, false);
    if (minha === this.geracao) this.pensando.set(false);
  }

  /** Confere o que a IA mudou; true = achou problema e a IA precisa continuar. */
  private async conferir(marco: Marco, minha: number, vez: number): Promise<boolean> {
    let item: ItemDaIa | null = null;
    const relato = await this.conferencia.conferir(
      marco,
      () => minha === this.geracao,
      (passos) => {
        if (minha !== this.geracao) return;
        const novo: ItemDaIa = { tipo: 'ferramentas', passos };
        if (item) this.substituir(item, novo);
        else this.adicionar(novo);
        item = novo;
      },
    );
    if (minha !== this.geracao || !relato) return false;
    const acabou = vez >= MAX_CONFERENCIAS;
    const pedido = acabou
      ? 'Você já tentou corrigir o número máximo de vezes: espere o usuário decidir.'
      : 'Corrija a causa no código. Não apague nem enfraqueça testes para passar; se o teste é que está errado, explique e pergunte.';
    this.historico.push({ role: 'user', content: [{ type: 'text', text: `${DO_SEEDY} Conferência automática depois das suas edições.\n${relato}\n\n${pedido}` }] });
    if (acabou) this.adicionar({ tipo: 'erro', texto: `a conferência ainda acusa problemas depois de ${MAX_CONFERENCIAS} correções; parei para você decidir.` });
    return !acabou;
  }

  private async rodar(): Promise<void> {
    const minha = ++this.geracao;
    this.pensando.set(true);
    const marco = this.conferencia.marcar();
    let conferencias = 0;
    let podeResumir = true;
    try {
      for (let volta = 0; volta < MAX_VOLTAS; volta++) {
        if (podeResumir && this.historico.length > 1 && this.tamanhoDaConversa() > CONTEXTO_CHEIO[ponte.ia.modo]) {
          // A pergunta que acabou de chegar fica inteira, depois do resumo.
          const pergunta = volta === 0 ? this.historico.pop() : undefined;
          podeResumir = await this.resumir(minha, !pergunta);
          if (pergunta) this.historico.push(pergunta);
          if (minha !== this.geracao) return;
        }
        const itensDeTexto = new Map<number, ItemDaIa>();
        const r = await this.pedir(
          (i, t) => {
            const antigo = itensDeTexto.get(i);
            const novo: ItemDaIa = { tipo: 'texto', texto: t };
            if (antigo) this.substituir(antigo, novo);
            else this.adicionar(novo);
            itensDeTexto.set(i, novo);
          },
          minha,
        );
        if (minha !== this.geracao) return;
        this.historico.push({ role: 'assistant', content: r.conteudo });
        if (r.tokens !== null) this.medida = { tokens: r.tokens, mensagens: this.historico.length };
        if (r.parada === 'refusal') return this.adicionar({ tipo: 'erro', texto: 'a IA recusou este pedido.' });
        const chamadas = r.conteudo.filter((b) => b.type === 'tool_use');
        if (r.parada === 'max_tokens') {
          this.adicionar({ tipo: 'erro', texto: 'a resposta passou do limite de tamanho e foi cortada.' });
          if (chamadas.length) this.historico.push({ role: 'user', content: chamadas.map((c) => resultadoDeFerramenta(c, 'cortado pelo limite de tamanho', true)) });
          return;
        }
        if (r.parada !== 'tool_use' || !chamadas.length) {
          if (this.entregarFila()) continue;
          if (await this.conferir(marco, minha, conferencias++)) continue;
          // O que você escreveu durante a conferência ainda conta.
          if (minha === this.geracao && this.entregarFila()) continue;
          return;
        }

        const passos: PassoDaIa[] = chamadas.map((c) => ({ rotulo: this.ferramentas.rotulo(String(c['name'])), detalhe: detalheDe(c), ok: null }));
        let item: ItemDaIa = { tipo: 'ferramentas', passos: [...passos] };
        this.adicionar(item);
        const resultados: BlocoDaApi[] = [];
        for (let i = 0; i < chamadas.length; i++) {
          const c = chamadas[i];
          let resultado: BlocoDaApi;
          const invalido = r.invalidos.get(String(c['id']));
          if (invalido !== undefined) resultado = resultadoDeFerramenta(c, JSON.stringify({ INVALID_JSON: invalido }), true);
          else {
            try {
              const saida = await this.ferramentas.executar(String(c['name']), (c['input'] ?? {}) as Record<string, unknown>, 'ia');
              resultado = resultadoDeFerramenta(c, saida);
              passos[i] = { ...passos[i], detalhe: passos[i].detalhe || resumo(saida) };
            } catch (e) {
              resultado = resultadoDeFerramenta(c, (e as Error).message ?? String(e), true);
            }
          }
          if (minha !== this.geracao) return;
          passos[i] = { ...passos[i], ok: !resultado['is_error'] };
          const novo: ItemDaIa = { tipo: 'ferramentas', passos: [...passos] };
          this.substituir(item, novo);
          item = novo;
          resultados.push(resultado);
        }
        if (minha !== this.geracao) return;
        const noMeio = this.tirarDaFila();
        this.historico.push({ role: 'user', content: noMeio ? [...resultados, { type: 'text', text: noMeio }] : resultados });
      }
      this.adicionar({ tipo: 'erro', texto: `parei depois de ${MAX_VOLTAS} rodadas de ferramentas; mande "continue" para seguir.` });
    } catch (e) {
      if (minha !== this.geracao) return;
      this.adicionar({ tipo: 'erro', texto: String(e) });
      // A pergunta sem resposta sai; o trabalho já feito (resultados de ferramentas, resumo) fica para continuar dali.
      const ultima = this.historico.at(-1);
      if (ultima?.role === 'user' && !ultima.content.some((b) => b.type === 'tool_result') && !doSeedy(ultima)) this.historico.pop();
    } finally {
      if (minha === this.geracao) {
        this.pontos.terminar();
        this.devolverFila();
        this.pensando.set(false);
      }
    }
  }

  /** O cartão da proposta entra na conversa assim que a revisão a registra. */
  registrarProposta(id: number): void {
    this.adicionar({ tipo: 'proposta', alteracao: id });
  }

  private corpo(): unknown {
    return {
      model: this.config.atual().ia.modelo,
      max_tokens: 64000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
      fallbacks: 'default',
      cache_control: { type: 'ephemeral' },
      system: this.sistema,
      tools: FERRAMENTAS.map((f) => ({ name: f.name, description: f.description, input_schema: f.input_schema, eager_input_streaming: true })),
      messages: this.historico,
    };
  }

  async garantirChave(): Promise<boolean> {
    if (await ponte.ia.temChave()) return true;
    const chave = await this.escolha.perguntar('CHAVE DA API DA ANTHROPIC', {
      placeholder: 'sk-ant-…',
      senha: true,
      dica: 'fica no arquivo ia.chave da pasta de configuração do Seedy (ou use ANTHROPIC_API_KEY)',
    });
    if (!chave) return false;
    try {
      await ponte.ia.definirChave(chave);
      return true;
    } catch (e) {
      this.mensagens.erro(String(e));
      return false;
    }
  }

  private adicionar(item: ItemDaIa): void {
    this.itens.update((l) => [...l, item]);
  }

  private substituir(antigo: ItemDaIa, novo: ItemDaIa): void {
    this.itens.update((l) => l.map((i) => (i === antigo ? novo : i)));
  }
}

/** Mensagem escrita pelo Seedy (resumo, conferência), e não pelo usuário. */
function doSeedy(m: MensagemDaApi): boolean {
  return m.role === 'user' && m.content.some((b) => b.type === 'text' && String(b['text']).startsWith(DO_SEEDY));
}

function detalheDe(c: BlocoDaApi): string {
  const e = (c['input'] ?? {}) as Record<string, unknown>;
  if (Array.isArray(e['passos'])) return `${e['passos'].length} passos`;
  if (c['name'] === 'plano_passo') return `${e['numero']} · ${e['estado']}`;
  const v = e['caminho'] ?? e['sql'] ?? e['texto'] ?? e['conexao'] ?? (e['debug'] ? 'debug' : '');
  return typeof v === 'string' ? (v.split(/[\\/]/).pop() ?? v).slice(0, 60) : '';
}

function resumo(saida: string): string {
  return saida.split('\n')[0].slice(0, 60);
}
