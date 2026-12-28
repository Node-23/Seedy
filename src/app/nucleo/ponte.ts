/**
 * Ponte entre a interface e o núcleo em Rust.
 *
 * Dentro do app (npm run tauri dev) as chamadas vão para o Rust.
 * No navegador puro (npm start) não há núcleo: devolvemos dados de exemplo,
 * para dar pra trabalhar no visual sem compilar o Rust.
 */
import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { exemplo, RAIZ_EXEMPLO } from './exemplo';
import { FORMATO as FORMATO_DO_FILME } from '../filme/filme';
import type { OpcoesTexto } from '../busca/texto';

export const noApp = (): boolean => isTauri();

export interface Entrada {
  nome: string;
  caminho: string;
  pasta: boolean;
}

export interface ArquivoIndice {
  caminho: string;
  /** Relativo à raiz do projeto, sempre com "/". */
  relativo: string;
}

export interface Simbolo {
  nome: string;
  tipo: 'classe' | 'metodo';
  /** Tipos dos parâmetros do método, ex.: "Long, Long". */
  detalhe: string;
  /** Classe do método, ou pacote da classe. */
  conteiner: string;
  caminho: string;
  linha: number;
}

export interface Indice {
  arquivos: ArquivoIndice[];
  simbolos: Simbolo[];
}

export interface Ocorrencia {
  caminho: string;
  relativo: string;
  linha: number;
  texto: string;
}

export interface SaidaGit {
  codigo: number;
  saida: string;
  erro: string;
}

export type TipoServidor = 'wildfly' | 'tomcat';

/** Servidor de aplicação configurado para um projeto. */
export interface PerfilServidor {
  id: string;
  nome: string;
  tipo: TipoServidor;
  /** Pasta de instalação (JBOSS_HOME / CATALINA_HOME). */
  instalacao: string;
  /** JAVA_HOME do servidor (null = o do sistema). */
  jdk: string | null;
  portaHttp: number;
  portaDebug: number;
  opcoesJvm: string;
  variaveis: Record<string, string>;
  /** Caminho na URL ("/feira"; "/" = raiz). */
  contexto: string;
  /** Raiz do projeto e, relativas a ela, a pasta web e a das classes compiladas. */
  projeto: string;
  pastaWeb: string;
  pastaClasses: string;
}

/** Uma origem do deploy explodido (pasta inteira ou arquivo) e onde ela entra na aplicação. */
export interface FonteDeDeploy {
  origem: string;
  destino: string;
}

export interface InfoExecucao {
  versao: string;
  url: string;
  portaDebug: number | null;
  aplicacao: string;
  copiados: number;
  pid: number;
}

export type EventoServidor = { tipo: 'copiados'; arquivos: string[] } | { tipo: 'encerrado'; codigo: number | null };

export type AmbienteBanco = 'local' | 'homolog' | 'producao';
export type TipoBanco = 'postgres' | 'mysql' | 'oracle';

/** Conexão salva (a senha fica no cofre do sistema, não aqui). */
export interface PerfilBanco {
  id: string;
  nome: string;
  ambiente: AmbienteBanco;
  tipo: TipoBanco;
  host: string;
  porta: number;
  /** Banco (PostgreSQL/MySQL) ou serviço (Oracle). */
  banco: string;
  usuario: string;
  somenteLeitura: boolean;
  ssl: 'desligado' | 'exigir' | 'verificar';
  /** Destino do túnel SSH (Host do ~/.ssh/config ou usuario@servidor). */
  ssh: string | null;
  /** Porta do servidor SSH (vale com sshUsuario). */
  sshPorta: number;
  /** Com usuário: cliente SSH embutido (senha ou chave); sem: o ssh do sistema. */
  sshUsuario: string | null;
  /** Arquivo da chave privada; vazio = entra com a senha. */
  sshChave: string | null;
}

export interface InfoTunel {
  alvo: string;
  destino: string;
  portaLocal: number;
  identidade: string | null;
}

export interface InfoConexao {
  versao: string;
  tunel: InfoTunel | null;
}

export interface ColunaSql {
  nome: string;
  tipo: string;
}

export interface ResultadoSql {
  colunas: ColunaSql[];
  /** null = NULL. */
  linhas: (string | null)[][];
  cortado: boolean;
  afetadas: number | null;
  ms: number;
}

export interface SchemaBanco {
  nome: string;
  tabelas: string[];
  views: string[];
  funcoes: string[];
}

export interface ColunaDeTabela {
  tabela: string;
  coluna: string;
  tipo: string;
}

export interface EntradaDoHistoricoSql {
  sql: string;
  quando: number;
  ms: number;
  linhas: number | null;
  erro: string | null;
}

export interface UsuarioGithub {
  login: string;
  nome: string | null;
  avatar: string | null;
}

export interface RepositorioGithub {
  nome: string;
  dono: string;
  descricao: string | null;
  privado: boolean;
  url_clone: string;
  atualizado: string;
}

/** Uma cópia guardada pelo histórico local. */
export interface VersaoLocal {
  /** Relativo ao projeto, com "/". */
  caminho: string;
  /** Milissegundos desde 1970. */
  quando: number;
  motivo: string;
  hash: string;
  tamanho: number;
  mais: number;
  menos: number;
}

export interface Mudancas {
  criados: string[];
  removidos: string[];
  alterados: string[];
  /** .git/HEAD ou o índice mudou (outra branch, git add, commit). */
  git: boolean;
}

export interface Jdk {
  home: string;
  versao: string;
  maior: number;
}

/** Projeto web (Fase 6): Node no PATH e os servidores de linguagem já instalados. */
export interface EstadoWeb {
  node: string | null;
  instalado: boolean;
}

export type TipoServidorWeb = 'ts' | 'angular' | 'eslint';

/** Container do Docker já inspecionado (Fase 8). */
/** Um `.env*` da raiz do projeto. */
export interface ArquivoEnv {
  nome: string;
  variaveis: number;
  /** `.env.example` e parecidos: modelo, não valores de verdade. */
  modelo: boolean;
}

export interface ContainerDocker {
  id: string;
  nome: string;
  imagem: string;
  estado: string;
  status: string;
  criado: string;
  iniciado: string;
  portas: { container: number; host: number | null; protocolo: string }[];
  redes: { nome: string; ip: string; apelidos: string[] }[];
  ambiente: string[];
  composeProjeto: string | null;
  composeServico: string | null;
  composePasta: string | null;
  dependeDe: string[];
}

/** Conexões TCP abertas de um container para outro (medidas agora). */
export interface TrafegoDocker {
  de: string;
  para: string;
  porta: number;
  conexoes: number;
}

/** Pedido da janela de novo projeto (Alt+Shift+N). */
export interface PedidoDeProjeto {
  modelo: 'spring' | 'maven' | 'war' | 'simples' | 'angular' | 'react';
  nome: string;
  pasta: string;
  grupo: string;
  pacote: string;
  java: number;
  build: 'maven' | 'gradle';
  empacotamento: 'jar' | 'war';
  springBoot: string | null;
  dependencias: string[];
  git: boolean;
}

export interface ProjetoCriado {
  pasta: string;
  principal: string | null;
  aviso: string | null;
}

/** O pedaço do start.spring.io que a janela usa. */
export interface MetadadosSpring {
  bootVersion: { default: string; values: { id: string; name: string }[] };
  javaVersion: { default: string; values: { id: string; name: string }[] };
  dependencies: { values: { name: string; values: { id: string; name: string; description?: string }[] }[] };
}

export interface EstadoJava {
  jdk: Jdk | null;
  jdtlsInstalado: boolean;
  versaoJdtls: string;
  javaMinimo: number;
}

export type ProgressoJdtls =
  | { fase: 'baixando'; baixado: number; total: number | null }
  | { fase: 'verificando' }
  | { fase: 'extraindo' }
  | { fase: 'pronto' };

export interface ArquivoTema {
  caminho: string;
  conteudo: string;
}

// ---------- Fase 9: entender o sistema (arquitetura, regras e caminho dos métodos) ----------

/** tela, front, entrada, job, servico, repositorio, entidade, excecao, tratador, teste, outro. */
export type PapelComponente = 'tela' | 'front' | 'entrada' | 'job' | 'servico' | 'repositorio' | 'entidade' | 'excecao' | 'tratador' | 'teste' | 'outro';

export interface ChamadaAnalise {
  alvo: string;
  metodo: string;
  linha: number;
}

export interface DesvioAnalise {
  linha: number;
  condicao: string | null;
  acao: string;
  excecao: string | null;
  mensagem: string | null;
  status: number | null;
}

/** Endpoint Spring lido do código: verbo, rota completa, parâmetros, corpo e acesso. */
export interface EndpointAnalise {
  verbo: string;
  rota: string;
  params?: { origem: 'body' | 'query' | 'path' | 'header' | 'cookie' | 'principal'; nome: string; tipo: string; obrigatorio: boolean; padrao: string | null }[];
  corpo?: { nome: string; tipo: string; restricoes: string[] }[];
  acesso?: string | null;
  consome?: string | null;
  retorno?: string | null;
  status?: number | null;
}

export interface MetodoAnalise {
  nome: string;
  linha: number;
  linhaFim: number;
  params: string[];
  anotacoes: string[];
  http: EndpointAnalise | null;
  agendado: string | null;
  chamadas: ChamadaAnalise[];
  desvios: DesvioAnalise[];
  httpSaida: { verbo: string; url: string; linha: number; alvo: ChamadaAnalise | null }[];
  gatilhos: { caminho: string; linha: number; evento: string; texto: string }[];
  usaExterno: boolean;
  /** Para que tela o método leva (router.navigate, forward do Struts). */
  navega: NavegacaoAnalise[];
}

export interface NavegacaoAnalise {
  rota: string;
  alvo: string | null;
  linha: number;
  texto: string;
}

export interface ComponenteAnalise {
  id: string;
  nome: string;
  caminho: string;
  relativo: string;
  linha: number;
  pacote: string;
  linguagem: 'java' | 'ts' | 'jsp';
  papel: PapelComponente;
  dominio: string;
  anotacoes: string[];
  usa: string[];
  estende: string | null;
  implementa: string[];
  rota: string | null;
  tabela: string | null;
  entidade: string | null;
  externo: string | null;
  seletor: string | null;
  template: string | null;
  metodos: MetodoAnalise[];
  /** Tela: links do template para outras telas (routerLink, href de JSP). */
  navega: NavegacaoAnalise[];
}

export interface LugarAnalise {
  caminho: string;
  relativo: string;
  linha: number;
  detalhe: string;
}

export type TipoRegra = 'excecao' | 'desvio' | 'validacao' | 'agendada' | 'permissao';

export interface RegraAnalise {
  chave: string;
  tipo: TipoRegra;
  componente: string;
  metodo: string | null;
  dominio: string;
  caminho: string;
  linha: number;
  linhaFim: number;
  condicao: string | null;
  mensagem: string | null;
  excecao: string | null;
  status: number | null;
  detalhe: string;
  apareceEm: LugarAnalise[];
  teste: LugarAnalise | null;
  /** Ids de todos os testes que citam a regra (mensagem, exceção ou validação). */
  testes: string[];
}

export type TipoDeTeste = 'unitario' | 'integracao' | 'api' | 'e2e';

/** Um teste do projeto, lido do código. */
export interface TesteInfo {
  id: string;
  classe: string;
  metodo: string;
  caminho: string;
  relativo: string;
  linha: number;
  tipo: TipoDeTeste;
  /** Confere um erro (exceção, 4xx, 5xx): é um cenário que dá errado. */
  esperaErro: boolean;
  componentes: string[];
  chamadas: string[];
  /** Caminhos de API citados no corpo ("POST /reservas" ou "/reservas"). */
  caminhos?: string[];
  linguagem: 'java' | 'ts';
}

/** O resultado de um teste num relatório JUnit XML (Maven/Gradle). */
export interface ResultadoTeste {
  classe: string;
  metodo: string;
  estado: 'ok' | 'falhou' | 'ignorado';
  segundos: number;
  mensagem: string | null;
  detalhe: string | null;
  integracao: boolean;
}

/** Linhas ou ramos: quantos rodaram de quantos. */
export interface Contagem {
  cobertas: number;
  total: number;
}

/** `[linha, estado, ramos que rodaram, ramos]`; estado 0 = não rodou, 1 = faltou ramo, 2 = coberta. */
export type MarcaDeCobertura = [number, 0 | 1 | 2, number, number];

export interface ArquivoCoberto {
  caminho: string;
  classe: string;
  pacote: string;
  linhas: Contagem;
  ramos: Contagem;
  marcas: MarcaDeCobertura[];
}

/** Cobertura de testes lida dos relatórios do JaCoCo. */
export interface RelatorioDeCobertura {
  geradoEm: number;
  linhas: Contagem;
  ramos: Contagem;
  arquivos: ArquivoCoberto[];
}

/** Uma JVM rodando (do `jcmd -l`). */
export interface JvmRodando {
  pid: number;
  nome: string;
  linha: string;
}

export interface FrameJvm {
  classe: string;
  metodo: string;
  arquivo: string | null;
  linha: number | null;
}

export interface LockJvm {
  tipo: 'lock' | 'park' | 'wait';
  endereco: string;
  classe: string;
}

export interface ThreadJvm {
  nome: string;
  estado: string;
  daemon: boolean;
  frames: FrameJvm[];
  espera: LockJvm | null;
  segura: LockJvm[];
}

export interface DumpDeThreads {
  threads: ThreadJvm[];
  deadlocks: string[][];
  texto: string;
}

export interface MemoriaJvm {
  usado: number;
  reservado: number;
  maximo: number;
  metaspace: number;
  classes: { nome: string; instancias: number; bytes: number }[];
}

export interface FramePerfil {
  classe: string;
  metodo: string;
  linha: number | null;
}

export interface MetodoQuente extends FramePerfil {
  proprio: number;
  total: number;
  /** Até 3 caminhos (o chamador mais perto primeiro). */
  quemChama: { frames: FramePerfil[]; amostras: number }[];
  chama: { frames: FramePerfil[]; amostras: number }[];
}

/** Perfil de CPU e alocação gravado com o JFR. */
export interface PerfilJvm {
  amostras: number;
  segundos: number;
  doProjeto: number;
  metodos: MetodoQuente[];
  alocacao: { nome: string; bytes: number }[];
  bytesAlocados: number;
  gcs: number;
  arquivo: string;
}

export interface OcorrenciaDuplicada {
  caminho: string;
  relativo: string;
  inicio: number;
  fim: number;
  /** As linhas com conteúdo do trecho (as que se comparam lado a lado). */
  linhas: number[];
}

/** Um trecho repetido e os lugares onde aparece. */
/** Um arquivo mudado num commit (histórico em filme). */
export interface ArquivoDoFilme {
  relativo: string;
  letra: string;
  mais: number;
  menos: number;
}

export interface GrupoDuplicado {
  linhas: number;
  ocorrencias: OcorrenciaDuplicada[];
  /** Só os nomes mudam de um lugar para outro. */
  quaseIguais: boolean;
}

export interface Duplicados {
  grupos: GrupoDuplicado[];
  arquivos: number;
  linhasRepetidas: number;
}

/** Uma release do Seedy mais nova que esta versão. */
export interface AtualizacaoInfo {
  versao: string;
  atual: string;
  notas: string;
  tamanho: number;
  arquivo: string;
  pagina: string;
  /** A release publica o SHA256SUMS.txt (sem ele não instala sozinho). */
  confere: boolean;
  /** Instalação automática possível neste Seedy (instalador no Windows, AppImage no Linux). */
  automatica: boolean;
}

export interface AnaliseArquitetura {
  tecnologias: string[];
  componentes: ComponenteAnalise[];
  regras: RegraAnalise[];
  testes: TesteInfo[];
  arquivos: number;
}

const arquivosSeedyIgnorados = new Set<string>();

/**
 * Só as conversas e a memória da IA (`.seedy/conversas/` e `.seedy/memoria.md`) ficam de fora do git:
 * na primeira gravação, o arquivo entra no .gitignore do repositório (se o projeto for um).
 * O resto de `.seedy/` (TODO, regras, bookmarks, seedy.json) continua para o time.
 */
async function ignorarArquivoSeedy(caminho: string): Promise<void> {
  const m = /^(.*?)[\\/]\.seedy[\\/](conversa\.json|memoria\.md|conversas)(?=$|[\\/])/.exec(caminho);
  if (!m || arquivosSeedyIgnorados.has(m[0])) return;
  arquivosSeedyIgnorados.add(m[0]);
  const raiz = m[1];
  const arquivoSeedy = m[2] === 'conversas' ? 'conversas/' : m[2];
  try {
    const repo = await ponte.git(raiz, ['rev-parse', '--is-inside-work-tree']);
    if (repo.codigo !== 0) return;
    const gitignore = `${raiz}${raiz.includes('\\') ? '\\' : '/'}.gitignore`;
    const atual = await ponte.lerArquivo(gitignore).catch(() => '');
    const entrada = `.seedy/${arquivoSeedy}`;
    const jaTem = atual.split(/\r?\n/).some((l) => {
      const t = l.trim().replace(/^\//, '');
      return t === '.seedy' || t === '.seedy/' || t === '.seedy/*' || t === entrada;
    });
    if (jaTem) return;
    const quebra = atual && !atual.endsWith('\n') ? '\n' : '';
    await invoke('gravar_arquivo', { caminho: gitignore, conteudo: `${atual}${quebra}${entrada}\n` });
  } catch {
    /* sem git ou sem permissão: o projeto segue sem o ajuste */
  }
}

export const ponte = {
  /** Abre um link (http, https, mailto) no navegador do sistema. */
  /** Pânico no núcleo (Rust), para virar uma falha do Seedy. */
  async aoFalhar(quando: (detalhe: string) => void): Promise<void> {
    if (noApp()) await listen<string>('seedy://falha', (e) => quando(e.payload));
  },

  /** Manda um relatório de falha do Seedy ao Sentry. */
  async enviarRelatorio(evento: object): Promise<void> {
    if (noApp()) return invoke<void>('relatorio_enviar', { evento });
    await new Promise((r) => setTimeout(r, 600));
    console.info('relatório (modo navegador, nada foi enviado)', evento);
  },

  /** O erro que derrubou o Seedy da última vez, se houve (só é entregue uma vez). */
  async falhaAnterior(): Promise<{ versao: string; quando: number; detalhe: string } | null> {
    return noApp() ? invoke('falha_anterior') : null;
  },

  /** Completar código: o modelo local (llama.cpp) ou a API. */
  completar: {
    async estado(): Promise<{ instalado: boolean; rodando: boolean; falta: number }> {
      return noApp() ? invoke('completar_estado') : { instalado: false, rodando: false, falta: 1_025_395_135 };
    },
    async baixar(aoAvancar: (p: { baixado: number; total: number }) => void): Promise<void> {
      if (noApp()) {
        const progresso = new Channel<{ baixado: number; total: number }>();
        progresso.onmessage = aoAvancar;
        return invoke<void>('completar_baixar', { progresso });
      }
      for (let i = 1; i <= 10; i++) {
        await new Promise((r) => setTimeout(r, 300));
        aoAvancar({ baixado: i, total: 10 });
      }
    },
    async ligar(): Promise<void> {
      if (noApp()) await invoke<void>('completar_ligar');
    },
    async desligar(): Promise<void> {
      if (noApp()) await invoke<void>('completar_desligar');
    },
    async remover(): Promise<void> {
      if (noApp()) await invoke<void>('completar_remover');
    },
    async pedir(prefixo: string, sufixo: string, variasLinhas: boolean, api: boolean): Promise<string> {
      if (noApp()) return invoke<string>('completar_pedir', { prefixo, sufixo, variasLinhas, api });
      // Modo navegador: uma sugestão de exemplo.
      await new Promise((r) => setTimeout(r, 200));
      return variasLinhas ? 'return feiraRepository.findById(id)\n            .orElseThrow();' : 'return feiraRepository.findById(id);';
    },
  },

  /** Criar, copiar e mostrar arquivos (o menu da árvore). */
  arquivos: {
    async criar(caminho: string, conteudo: string): Promise<void> {
      if (noApp()) return invoke<void>('criar_arquivo', { caminho, conteudo });
      console.info('criar (modo navegador, nada é gravado)', caminho, conteudo);
    },
    async criarPasta(caminho: string): Promise<void> {
      if (noApp()) return invoke<void>('criar_pasta', { caminho });
      console.info('criar pasta (modo navegador)', caminho);
    },
    async existe(caminho: string): Promise<boolean> {
      return noApp() ? invoke<boolean>('caminho_existe', { caminho }) : false;
    },
    async copiar(origem: string, destino: string): Promise<void> {
      if (noApp()) return invoke<void>('copiar_caminho', { origem, destino });
      console.info('copiar (modo navegador)', origem, destino);
    },
    async renomear(origem: string, destino: string): Promise<void> {
      if (noApp()) return invoke<void>('renomear_caminho', { origem, destino });
      console.info('renomear (modo navegador)', origem, destino);
    },
    async apagar(caminho: string): Promise<void> {
      if (noApp()) return invoke<void>('apagar_para_lixeira', { caminho });
      console.info('apagar (modo navegador)', caminho);
    },
    async mostrarNoExplorador(caminho: string): Promise<void> {
      if (noApp()) return invoke<void>('abrir_no_explorador', { caminho });
      console.info('explorador (modo navegador)', caminho);
    },
  },

  async abrirLink(url: string): Promise<void> {
    if (noApp()) return invoke<void>('abrir_link', { url });
    window.open(url, '_blank', 'noopener');
  },

  async pastaInicial(): Promise<string | null> {
    return noApp() ? invoke<string | null>('pasta_inicial') : RAIZ_EXEMPLO;
  },

  /** Abre outro Seedy nesta pasta. */
  async abrirOutraJanela(pasta: string): Promise<void> {
    if (noApp()) await invoke<void>('abrir_outra_janela', { pasta });
  },

  async lerPasta(caminho: string): Promise<Entrada[]> {
    return noApp() ? invoke<Entrada[]>('ler_pasta', { caminho }) : exemplo.lerPasta(caminho);
  },

  async lerArquivo(caminho: string): Promise<string> {
    return noApp() ? invoke<string>('ler_arquivo', { caminho }) : exemplo.lerArquivo(caminho);
  },

  async gravarArquivo(caminho: string, conteudo: string): Promise<void> {
    if (noApp()) {
      await invoke('gravar_arquivo', { caminho, conteudo });
      void ignorarArquivoSeedy(caminho);
    } else exemplo.gravarArquivo(caminho, conteudo);
  },

  /** Histórico local (mockup 47): cópias dos arquivos, fora do projeto. No navegador, dados de exemplo. */
  historico: {
    guardar: async (raiz: string, caminho: string, motivo: string, conteudo: string | null = null): Promise<void> => {
      if (noApp()) await invoke<void>('historico_guardar', { raiz, caminho, motivo, conteudo });
    },
    listar: async (raiz: string, caminho: string | null): Promise<VersaoLocal[]> =>
      noApp() ? invoke<VersaoLocal[]>('historico_listar', { raiz, caminho }) : [],
    ler: async (raiz: string, hash: string): Promise<string> => (noApp() ? invoke<string>('historico_ler', { raiz, hash }) : ''),
  },

  async branchAtual(raiz: string): Promise<string | null> {
    return noApp() ? invoke<string | null>('branch_atual', { raiz }) : 'develop';
  },

  /** Trechos de código repetidos no projeto (Java, Kotlin, TS e JS, sem os testes). */
  async duplicados(raiz: string): Promise<Duplicados> {
    return noApp() ? invoke<Duplicados>('duplicados_achar', { raiz }) : new Promise((ok) => setTimeout(() => ok(exemplo.duplicados()), 600));
  },

  /** Histórico em filme: o log e os arquivos de cada commit. */
  filme: {
    /** Os últimos `limite` commits no formato do filme, do mais antigo ao mais novo. */
    async log(raiz: string, todas: boolean, limite: number): Promise<string> {
      if (!noApp()) return new Promise((ok) => setTimeout(() => ok(exemplo.logDoFilme()), 300));
      const quais = todas ? ['--branches', '--remotes', '--tags', 'HEAD'] : ['HEAD'];
      const r = await ponte.git(raiz, ['log', ...quais, '--topo-order', '--reverse', `-n${limite}`, FORMATO_DO_FILME]);
      if (r.codigo !== 0) throw new Error((r.erro || r.saida).trim().split('\n')[0] || 'não consegui ler o histórico');
      return r.saida;
    },

    /** Arquivos que o commit mudou, contra o primeiro pai (o commit raiz, contra nada). */
    async arquivos(raiz: string, hash: string, pai: string | null): Promise<ArquivoDoFilme[]> {
      if (!noApp()) return exemplo.arquivosDoCommit(hash);
      const contra = pai ? ['diff', '-M', pai, hash] : ['show', '-M', '--format=', '--root', hash];
      const [num, st] = await Promise.all([ponte.git(raiz, [...contra, '--numstat']), ponte.git(raiz, [...contra, '--name-status'])]);
      const letras = new Map<string, string>();
      for (const l of st.saida.split(/\r?\n/).filter(Boolean)) {
        const partes = l.split('\t');
        letras.set(partes.at(-1)!, partes[0][0]);
      }
      return num.saida
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => {
          const [mais, menos, ...nome] = l.split('\t');
          const bruto = nome.join('\t');
          const relativo = bruto.includes('=>') ? bruto.replace(/\{([^}]*) => ([^}]*)\}/, '$2').replace(/^.* => /, '') : bruto;
          return { relativo, letra: letras.get(relativo) ?? 'M', mais: Number(mais) || 0, menos: Number(menos) || 0 };
        });
    },
  },

  /** Pasta das cópias (worktrees) dos agentes de IA deste projeto. */
  async agentesPasta(raiz: string): Promise<string> {
    return noApp() ? invoke<string>('agentes_pasta', { raiz }) : '/home/voce/.config/seedy/agentes/feirinha-verde-1a2b3c4d';
  },

  /** Roda `git <args>` na pasta (sem pasta: `clone`). No modo navegador não há git. */
  async git(pasta: string | null, args: string[], entrada?: string): Promise<SaidaGit> {
    if (!noApp()) return { codigo: 128, saida: '', erro: 'git só dentro do app' };
    return invoke<SaidaGit>('git', { pasta, args, entrada: entrada ?? null });
  },

  /** Conta do GitHub (a credencial fica no núcleo; aqui só chega o usuário). */
  github: {
    async conta(interativo: boolean): Promise<UsuarioGithub | null> {
      return noApp() ? invoke<UsuarioGithub | null>('github_conta', { interativo }) : null;
    },
    token: (token: string) => invoke<UsuarioGithub>('github_token', { token }),
    desconectar: () => invoke<void>('github_desconectar'),
    repositorios: () => invoke<RepositorioGithub[]>('github_repositorios'),
    /** Pedido à API REST do GitHub como a conta conectada (só /repos/... e /user...). */
    api: <T = unknown>(metodo: 'GET' | 'POST' | 'PATCH', caminho: string, corpo?: unknown) =>
      invoke<T>('github_api', { metodo, caminho, corpo: corpo ?? null }),
    /** Abre um endereço do github.com no navegador padrão. */
    abrirNoNavegador: (url: string) => invoke<void>('abrir_no_navegador', { url }),
  },

  /** Lista os arquivos do projeto e as declarações Java (classes e métodos). */
  async indexar(raiz: string): Promise<Indice> {
    return noApp() ? invoke<Indice>('busca_indexar', { raiz }) : exemplo.indexar();
  },

  /**
   * Busca no conteúdo dos arquivos. Sem opções: literal, smart case, todos os arquivos.
   * Rejeita com a mensagem de erro se a regex ou a máscara forem inválidas.
   */
  async buscarTexto(raiz: string, consulta: string, limite = 200, opcoes: OpcoesTexto = {}): Promise<Ocorrencia[]> {
    return noApp()
      ? invoke<Ocorrencia[]>('busca_texto', { raiz, consulta, limite, opcoes })
      : exemplo.buscarTexto(consulta, limite, opcoes);
  },

  async temaCarregar(): Promise<ArquivoTema | null> {
    return noApp() ? invoke<ArquivoTema>('tema_carregar') : null;
  },

  /** seedy.json global (configurações); fora do app não existe. */
  async configCarregar(): Promise<ArquivoTema | null> {
    return noApp() ? invoke<ArquivoTema>('config_carregar') : null;
  },

  async aoAlterarConfig(fn: (config: ArquivoTema) => void): Promise<UnlistenFn> {
    if (!noApp()) return () => {};
    return listen<ArquivoTema>('config-alterada', (e) => fn(e.payload));
  },

  async temaPadrao(): Promise<string | null> {
    return noApp() ? invoke<string>('tema_padrao') : null;
  },

  async fonteBytes(caminho: string): Promise<ArrayBuffer> {
    return invoke<ArrayBuffer>('fonte_bytes', { caminho });
  },

  /** A janela de carregamento (só dentro do app). */
  carregamento: {
    etapa: (texto: string, projeto: string | null, percentual: number) => invoke<void>('carregamento_etapa', { texto, projeto, percentual }),
    pronto: () => invoke<void>('carregamento_pronto'),
  },

  async pararDeObservar(): Promise<void> {
    if (noApp()) await invoke('projeto_parar_de_observar');
  },

  /** Passa a observar a pasta do projeto (para de observar o anterior). */
  async observarProjeto(raiz: string): Promise<void> {
    if (noApp()) await invoke('projeto_observar', { raiz });
  },

  /** Arquivos criados/removidos/alterados fora do editor, em lote. */
  async aoAlterarArquivos(fn: (m: Mudancas) => void): Promise<UnlistenFn> {
    if (!noApp()) return () => {};
    return listen<Mudancas>('arquivos-alterados', (e) => fn(e.payload));
  },

  async aoAlterarTema(fn: (tema: ArquivoTema) => void): Promise<UnlistenFn> {
    if (!noApp()) return () => {};
    return listen<ArquivoTema>('tema-alterado', (e) => fn(e.payload));
  },

  async escolherPasta(titulo = 'Abrir projeto'): Promise<string | null> {
    if (!noApp()) return RAIZ_EXEMPLO;
    const { open } = await import('@tauri-apps/plugin-dialog');
    const escolha = await open({ directory: true, multiple: false, title: titulo });
    return typeof escolha === 'string' ? escolha : null;
  },

  /** Pergunta onde salvar um arquivo (ex.: exportar CSV). null = cancelou. */
  async escolherOndeSalvar(titulo: string, nomeSugerido: string, extensao: string): Promise<string | null> {
    if (!noApp()) return `${RAIZ_EXEMPLO}/${nomeSugerido}`;
    const { save } = await import('@tauri-apps/plugin-dialog');
    return save({ title: titulo, defaultPath: nomeSugerido, filters: [{ name: extensao.toUpperCase(), extensions: [extensao] }] });
  },

  /** Java: JDK, instalação do jdtls e o canal LSP (só dentro do app). */
  java: {
    async estado(jdk: string | null): Promise<EstadoJava | null> {
      return noApp() ? invoke<EstadoJava>('java_estado', { jdk }) : null;
    },
    async jdks(): Promise<Jdk[]> {
      return noApp() ? invoke<Jdk[]>('java_jdks') : [];
    },
    /** O JDK para o Maven/Gradle do projeto (o menor instalado que atenda a versão que ele declara). */
    async jdkDoProjeto(raiz: string): Promise<{ home: string; versao: string; declarada: number } | null> {
      return noApp() ? invoke<{ home: string; versao: string; declarada: number } | null>('java_jdk_do_projeto', { raiz }) : null;
    },
    /** Plugin java-debug para o jdtls (baixado e conferido na primeira vez). */
    debugPlugin: () => invoke<string>('java_debug_plugin'),
    /** Lombok para o jdtls (agente da JVM; baixado e conferido na primeira vez). */
    lombok: () => invoke<string>('java_lombok'),
    async instalar(aoProgresso: (p: ProgressoJdtls) => void): Promise<void> {
      const canal = new Channel<ProgressoJdtls>();
      canal.onmessage = aoProgresso;
      await invoke('jdtls_instalar', { progresso: canal });
    },
    async iniciar(raiz: string, jdk: string | null, lombok: string | null, aoReceber: (mensagem: string) => void, aoEncerrar: () => void) {
      const mensagens = new Channel<string>();
      mensagens.onmessage = aoReceber;
      const fim = new Channel<null>();
      fim.onmessage = aoEncerrar;
      return invoke<{ id: number; pid: number; preferencias: string }>('lsp_iniciar', { raiz, mensagens, fim, jdk, lombok });
    },
    enviar: (id: number, mensagem: string) => invoke<void>('lsp_enviar', { id, mensagem }),
    parar: (id: number) => invoke<void>('lsp_parar', { id }),
  },

  /** IA (Claude): a chave fica no núcleo; aqui só vão o corpo do pedido e os eventos do stream. */
  /** Alguém escuta nesta porta? (sem conectar nela) */
  rede: {
    portaEmUso: async (porta: number): Promise<boolean> => (noApp() ? invoke<boolean>('porta_em_uso', { porta }) : false),
  },

  /** Atualização do próprio Seedy pela última release do GitHub. */
  atualizacao: {
    versao: () => invoke<string>('atualizacao_versao'),
    verificar: () => invoke<AtualizacaoInfo | null>('atualizacao_verificar'),
    instalar: (versao: string) => invoke<void>('atualizacao_instalar', { versao }),
    async aoProgresso(fn: (p: { lido: number; total: number }) => void): Promise<UnlistenFn> {
      if (!noApp()) return () => {};
      return listen<{ lido: number; total: number }>('atualizacao-progresso', (e) => fn(e.payload));
    },
  },

  /** Arquivos `.env` da raiz do projeto (fora do app não há). */
  env: {
    arquivos: async (raiz: string): Promise<ArquivoEnv[]> => (noApp() ? invoke<ArquivoEnv[]>('env_arquivos', { raiz }) : []),
    ler: async (raiz: string, arquivo: string): Promise<{ nome: string; valor: string }[]> => (noApp() ? invoke<{ nome: string; valor: string }[]>('env_ler', { raiz, arquivo }) : []),
  },

  /** Memória global da IA (`memoria.md` na pasta de configuração do Seedy); no navegador, o localStorage. */
  memoriaGlobal: {
    ler: async (): Promise<string> => {
      if (noApp()) return invoke<string>('memoria_global_ler');
      try {
        return localStorage.getItem('seedy.memoria.global') ?? '';
      } catch {
        return '';
      }
    },
    gravar: async (texto: string): Promise<void> => {
      if (noApp()) return invoke<void>('memoria_global_gravar', { texto });
      try {
        localStorage.setItem('seedy.memoria.global', texto);
      } catch {
        /* sem armazenamento */
      }
    },
    caminho: async (): Promise<string | null> => (noApp() ? invoke<string>('memoria_global_caminho') : null),
  },

  ia: {
    /** 'assinatura' = fala com o `claude` (Claude Code) instalado, com o login da conta; 'chave' = API. */
    modo: 'chave' as 'chave' | 'assinatura',
    /** Versão do Claude Code instalado (ou null). */
    claudeEstado: async (): Promise<string | null> => (noApp() ? invoke<string | null>('ia_claude_estado') : null),
    temChaveDaApi: async (): Promise<boolean> => (noApp() ? invoke<boolean>('ia_tem_chave') : true),
    /** Pode usar a IA agora? (chave da API ou Claude Code, conforme o modo) */
    temChave: async (): Promise<boolean> => (ponte.ia.modo === 'assinatura' ? (await ponte.ia.claudeEstado()) !== null : ponte.ia.temChaveDaApi()),
    definirChave: (chave: string) => invoke<void>('ia_definir_chave', { chave }),
    esquecerChave: () => invoke<void>('ia_esquecer_chave'),
    /** O uso da assinatura lido da conta (login do Claude Code): 5 horas e semana, com a porcentagem. */
    uso: async (): Promise<{ tipo: string; utilizacao: number | null; reiniciaEm: number | null; estado: string | null }[]> => (noApp() ? invoke('ia_uso') : []),
    /** Limites de uso da assinatura que o Claude Code informa (janela de 5 horas e semana). */
    async aoLimites(fn: (l: { tipo: string; utilizacao: number | null; reiniciaEm: number | null; estado: string | null }) => void): Promise<UnlistenFn> {
      if (!noApp()) return () => {};
      return listen<{ tipo: string; utilizacao: number | null; reiniciaEm: number | null; estado: string | null }>('ia-limites', (e) => fn(e.payload));
    },
    /** Manda o pedido à Messages API (com stream) e entrega o JSON de cada evento SSE. */
    async mensagem(corpo: unknown, aoEvento: (dados: string) => void, pedido?: number): Promise<void> {
      if (!noApp()) return exemplo.iaMensagem(corpo, aoEvento);
      const eventos = new Channel<string>();
      eventos.onmessage = aoEvento;
      await invoke<void>('ia_mensagem', { corpo, eventos, modo: ponte.ia.modo, pedido: pedido ?? null });
    },
    /** Interrompe o pedido feito com este número. */
    parar: async (pedido: number): Promise<void> => (noApp() ? invoke<void>('ia_parar', { pedido }) : undefined),
  },

  /** Servidores de aplicação (Fase 5): WildFly/JBoss e Tomcat. Só no app. */
  servidor: {
    perfis: async (): Promise<PerfilServidor[]> => (noApp() ? invoke<PerfilServidor[]>('servidor_perfis') : []),
    salvarPerfil: (perfil: PerfilServidor) => invoke<void>('servidor_salvar_perfil', { perfil }),
    apagarPerfil: (id: string) => invoke<void>('servidor_apagar_perfil', { id }),
    inspecionar: (instalacao: string) => invoke<{ tipo: TipoServidor; versao: string }>('servidor_inspecionar', { instalacao }),
    async iniciar(
      id: string,
      fontes: FonteDeDeploy[],
      debug: boolean,
      aoLer: (linhas: string[]) => void,
      aoEvento: (e: EventoServidor) => void,
      ambiente: Record<string, string> | null = null,
    ): Promise<InfoExecucao> {
      const saida = new Channel<string[]>();
      saida.onmessage = aoLer;
      const eventos = new Channel<EventoServidor>();
      eventos.onmessage = aoEvento;
      return invoke<InfoExecucao>('servidor_iniciar', { id, fontes, debug, saida, eventos, ambiente: ambiente && Object.keys(ambiente).length ? ambiente : null });
    },
    parar: (id: string) => invoke<void>('servidor_parar', { id }),
    redeploy: (id: string, fontes: FonteDeDeploy[]) => invoke<number>('servidor_redeploy', { id, fontes }),
    emExecucao: async (): Promise<{ id: string; url: string; portaDebug: number | null }[]> =>
      noApp() ? invoke<{ id: string; url: string; portaDebug: number | null }[]>('servidor_em_execucao') : [],
    abrirUrl: (url: string) => invoke<void>('servidor_abrir_url', { url }),
    /** Requisição à aplicação local (só http://localhost). */
    http: (metodo: string, url: string, corpo: string | null, tipo: string | null, cabecalhos: [string, string][] | null = null) =>
      invoke<{ status: number; tipo: string | null; corpo: string; ms: number; cabecalhos: [string, string][] }>('servidor_http', { metodo, url, corpo, tipo, cabecalhos }),
  },

  /** Servidor MCP do Seedy (o Claude Code opera a IDE): as ferramentas rodam na interface. */
  mcp: {
    info: async (): Promise<{ url: string | null; comando: string | null }> =>
      noApp() ? invoke('mcp_info') : { url: null, comando: null },
    definirFerramentas: async (ferramentas: unknown[]) => {
      if (noApp()) await invoke('mcp_definir_ferramentas', { ferramentas });
    },
    responder: (id: number, resultado: string | null, erro: string | null) => invoke<void>('mcp_responder', { id, resultado, erro }),
    async aoChamar(fn: (c: { id: number; nome: string; argumentos: Record<string, unknown> }) => void): Promise<UnlistenFn> {
      if (!noApp()) return () => {};
      return listen<{ id: number; nome: string; argumentos: Record<string, unknown> }>('mcp-chamada', (e) => fn(e.payload));
    },
  },

  /** Fase 6 — Web: servidores de linguagem (TS, Angular, ESLint), Prettier e js-debug. */
  web: {
    estado: async (): Promise<EstadoWeb> => (noApp() ? invoke<EstadoWeb>('web_estado') : { node: null, instalado: false }),
    async instalar(aoProgresso: (linha: string) => void): Promise<void> {
      const progresso = new Channel<string>();
      progresso.onmessage = aoProgresso;
      return invoke<void>('web_instalar', { progresso });
    },
    async lspIniciar(tipo: TipoServidorWeb, raiz: string, aoReceber: (mensagem: string) => void, aoEncerrar: () => void): Promise<number> {
      const mensagens = new Channel<string>();
      mensagens.onmessage = aoReceber;
      const fim = new Channel<null>();
      fim.onmessage = aoEncerrar;
      return invoke<number>('lsp_web_iniciar', { tipo, raiz, mensagens, fim });
    },
    formatar: (raiz: string, caminho: string, texto: string) => invoke<string>('web_formatar', { raiz, caminho, texto }),
    navegadores: async (): Promise<string[]> => (noApp() ? invoke<string[]>('web_navegadores') : ['edge']),
    jsdebug: (reiniciar = false) => invoke<number>('jsdebug_iniciar', { reiniciar }),
  },

  /** Fase 8 — Containers: o CLI do Docker (listar, tráfego entre containers, uso, ações). */
  /** `host`: null = o Docker desta máquina; `ssh://usuario@servidor[:porta]` = o de um servidor por SSH. */
  docker: {
    versao: (host: string | null = null) => invoke<string>('docker_versao', { host }),
    listar: async (host: string | null = null): Promise<ContainerDocker[]> => (noApp() ? invoke<ContainerDocker[]>('docker_listar', { host }) : []),
    trafego: async (host: string | null = null): Promise<TrafegoDocker[]> => (noApp() ? invoke<TrafegoDocker[]>('docker_trafego', { host }) : []),
    uso: async (host: string | null = null): Promise<{ nome: string; cpu: string; memoria: string }[]> => (noApp() ? invoke('docker_uso', { host }) : []),
    acao: (nome: string, acao: 'start' | 'stop' | 'restart', host: string | null = null) => invoke<void>('docker_acao', { host, nome, acao }),
  },

  /** Fase 9 — Entender o sistema: lê o código (Spring, Jakarta, Angular) e devolve componentes, chamadas e regras. */
  arquitetura: {
    analisar: async (raiz: string): Promise<AnaliseArquitetura> =>
      noApp() ? invoke<AnaliseArquitetura>('arquitetura_analisar', { raiz }) : exemplo.analiseArquitetura(),
  },

  /** Testes: o comando (Maven/Gradle) e o que os relatórios do último run mostram. */
  testes: {
    comando: async (raiz: string, tipo: string, filtro: string | null, cobertura = false): Promise<string[]> =>
      noApp() ? invoke<string[]>('testes_comando', { raiz, tipo, filtro, cobertura }) : ['mvn', 'test', '-B'],
    relatorios: async (raiz: string): Promise<ResultadoTeste[]> => (noApp() ? invoke<ResultadoTeste[]>('testes_relatorios', { raiz }) : exemplo.relatoriosDeTestes()),
  },

  /** Cobertura de testes (relatórios do JaCoCo). */
  cobertura: {
    ler: async (raiz: string): Promise<RelatorioDeCobertura | null> => (noApp() ? invoke<RelatorioDeCobertura | null>('cobertura_ler', { raiz }) : exemplo.cobertura()),
  },

  /** JVMs rodando: threads e memória pelo jcmd. */
  jvm: {
    listar: async (): Promise<JvmRodando[]> => (noApp() ? invoke<JvmRodando[]>('jvm_listar') : exemplo.jvms()),
    info: async (pid: number): Promise<{ java: number | null; segundos: number | null }> =>
      noApp() ? invoke<{ java: number | null; segundos: number | null }>('jvm_info', { pid }) : { java: 21, segundos: 47 * 60 },
    threads: async (pid: number): Promise<DumpDeThreads> => (noApp() ? invoke<DumpDeThreads>('jvm_threads', { pid }) : exemplo.threadsJvm()),
    memoria: async (pid: number): Promise<MemoriaJvm> => (noApp() ? invoke<MemoriaJvm>('jvm_memoria', { pid }) : exemplo.memoriaJvm()),
    gc: async (pid: number): Promise<void> => (noApp() ? invoke<void>('jvm_gc', { pid }) : undefined),
    perfil: async (pid: number, segundos: number, pacotes: string[]): Promise<PerfilJvm> =>
      noApp() ? invoke<PerfilJvm>('jvm_perfil', { pid, segundos, pacotes }) : new Promise((ok) => setTimeout(() => ok(exemplo.perfilJvm()), 1500)),
    salvarJfr: async (arquivo: string): Promise<string> => (noApp() ? invoke<string>('jvm_salvar_jfr', { arquivo }) : '~/Downloads/seedy.jfr'),
    heapDump: async (pid: number, nome: string): Promise<string> => (noApp() ? invoke<string>('jvm_heap_dump', { pid, nome }) : `~/Downloads/${nome}`),
  },

  /** Comandos do projeto (scripts do package.json, npm install) com a saída em lotes de linhas. */
  tarefa: {
    async iniciar(
      id: string,
      raiz: string,
      comando: string[],
      aoLer: (linhas: string[]) => void,
      aoTerminar: (codigo: number | null) => void,
      ambiente: Record<string, string> | null = null,
    ): Promise<number> {
      const saida = new Channel<string[]>();
      saida.onmessage = aoLer;
      const fim = new Channel<number | null>();
      fim.onmessage = aoTerminar;
      return invoke<number>('tarefa_iniciar', { id, raiz, comando, saida, fim, ambiente });
    },
    parar: (id: string) => invoke<void>('tarefa_parar', { id }),
  },

  /** Novo projeto (Alt+Shift+N): modelos Java, Spring Boot (start.spring.io) e Angular (ng new). */
  novoProjeto: {
    async criar(pedido: PedidoDeProjeto, aoProgresso: (texto: string) => void): Promise<ProjetoCriado> {
      if (!noApp()) return exemplo.criarProjeto(pedido, aoProgresso);
      const progresso = new Channel<string>();
      progresso.onmessage = aoProgresso;
      return invoke<ProjetoCriado>('projeto_criar', { pedido, progresso });
    },
    springMetadados: async (): Promise<MetadadosSpring> =>
      noApp() ? (JSON.parse(await invoke<string>('spring_metadados')) as MetadadosSpring) : exemplo.springMetadados(),
  },

  /** Debug (DAP) do java-debug: só o transporte; o protocolo fica em depurador.service.ts. */
  dap: {
    async conectar(porta: number, aoReceber: (mensagem: string) => void, aoEncerrar: () => void): Promise<number> {
      const mensagens = new Channel<string>();
      mensagens.onmessage = aoReceber;
      const fim = new Channel<null>();
      fim.onmessage = aoEncerrar;
      return invoke<number>('dap_conectar', { porta, mensagens, fim });
    },
    enviar: (id: number, mensagem: string) => invoke<void>('dap_enviar', { id, mensagem }),
    fechar: (id: number) => invoke<void>('dap_fechar', { id }),
  },

  /** Banco de dados (Fase 3): perfis, sessões, consultas. Fora do app, dados de exemplo. */
  banco: {
    perfis: async (): Promise<PerfilBanco[]> => (noApp() ? invoke<PerfilBanco[]>('banco_perfis') : exemplo.bancoPerfis()),
    salvarPerfil: (perfil: PerfilBanco, senha: string | null, senhaSsh: string | null) =>
      noApp() ? invoke<void>('banco_salvar_perfil', { perfil, senha, senhaSsh }) : Promise.resolve(exemplo.bancoSalvar(perfil)),
    apagarPerfil: (id: string) => (noApp() ? invoke<void>('banco_apagar_perfil', { id }) : Promise.resolve(exemplo.bancoApagar(id))),
    temSenha: async (id: string): Promise<boolean> => (noApp() ? invoke<boolean>('banco_tem_senha', { id }) : true),
    temSenhaSsh: async (id: string): Promise<boolean> => (noApp() ? invoke<boolean>('banco_tem_senha_ssh', { id }) : false),
    /** Erro "SEM_SENHA" = não há senha guardada: pergunte e chame de novo com ela. */
    conectar: (id: string, senha: string | null, lembrar: boolean) =>
      noApp() ? invoke<InfoConexao>('banco_conectar', { id, senha, lembrar }) : Promise.resolve(exemplo.bancoConectar(id)),
    desconectar: (id: string) => (noApp() ? invoke<void>('banco_desconectar', { id }) : Promise.resolve()),
    consultar: (id: string, sql: string, limite: number) =>
      noApp() ? invoke<ResultadoSql>('banco_consultar', { id, sql, limite }) : exemplo.bancoConsultar(sql),
    exportarCsv: (id: string, sql: string, caminho: string) =>
      noApp() ? invoke<number>('banco_exportar_csv', { id, sql, caminho }) : Promise.resolve(4),
    catalogo: (id: string) => (noApp() ? invoke<SchemaBanco[]>('banco_catalogo', { id }) : Promise.resolve(exemplo.bancoCatalogo())),
    colunas: (id: string, schema: string) =>
      noApp() ? invoke<ColunaDeTabela[]>('banco_colunas', { id, schema }) : Promise.resolve(exemplo.bancoColunas()),
    historico: (id: string) => (noApp() ? invoke<EntradaDoHistoricoSql[]>('banco_historico', { id }) : Promise.resolve([])),
    console: (id: string) => (noApp() ? invoke<string>('banco_console', { id }) : Promise.resolve(exemplo.bancoConsole(id))),
  },

  terminal: {
    async abrir(
      pasta: string | null,
      colunas: number,
      linhas: number,
      aoReceber: (texto: string) => void,
      aoEncerrar: () => void,
      comando: string[] | null = null,
      shell: string[] | null = null,
    ): Promise<number> {
      const saida = new Channel<string>();
      saida.onmessage = aoReceber;
      const fim = new Channel<null>();
      fim.onmessage = aoEncerrar;
      return invoke<number>('terminal_abrir', { pasta, colunas, linhas, saida, fim, comando, shell });
    },
    escrever: (id: number, dados: string) => invoke('terminal_escrever', { id, dados }),
    redimensionar: (id: number, colunas: number, linhas: number) =>
      invoke('terminal_redimensionar', { id, colunas, linhas }),
    fechar: (id: number) => invoke('terminal_fechar', { id }),
  },

  janela: {
    /** Na tela de início a janela fica do tamanho do cartão; fora dela volta ao que era. */
    async inicio(ativa: boolean) {
      if (noApp()) await invoke<void>('janela_inicio', { ativa });
    },
    async minimizar() {
      if (noApp()) (await import('@tauri-apps/api/window')).getCurrentWindow().minimize();
    },
    async maximizar() {
      if (noApp()) (await import('@tauri-apps/api/window')).getCurrentWindow().toggleMaximize();
    },
    async fechar() {
      if (noApp()) (await import('@tauri-apps/api/window')).getCurrentWindow().close();
    },
  },
};

/** Nome do arquivo ou pasta no fim de um caminho (aceita / e \). */
export function nomeBase(caminho: string): string {
  const partes = caminho.split(/[\\/]/).filter(Boolean);
  return partes[partes.length - 1] ?? caminho;
}
