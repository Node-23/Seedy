/**
 * Histórico em filme: lê o `git log` e monta as raias (uma linha por branch, reaproveitada quando
 * a branch anterior daquela linha já acabou). Funções puras, sem Angular.
 */

export const SEP = '\x1f';
export const FIM = '\x1e';

/** Formato pedido ao `git log` (lido por `lerLog`). */
export const FORMATO = `--format=${FIM}%H${SEP}%P${SEP}%an${SEP}%at${SEP}%D${SEP}%B`;

export interface CommitDoFilme {
  hash: string;
  curto: string;
  /** Índices dos pais na lista (só os que vieram no log). */
  pais: number[];
  autor: string;
  /** Milissegundos. */
  data: number;
  assunto: string;
  mensagem: string;
  /** Branches e tags que apontam para ele. */
  refs: string[];
  /** Índice do ramo (em `Filme.ramos`). */
  ramo: number;
  /** Grupo de dias seguidos (para o modo "por dia"). */
  dia: number;
  /** Posição dentro do dia. */
  noDia: number;
  /** X no modo "por dia": os commits do dia juntos, uma folga entre os dias. */
  xDia: number;
}

/** Espaço entre commits do mesmo dia e entre dias, no modo "por dia". */
export const PASSO_NO_DIA = 18;
export const FOLGA_ENTRE_DIAS = 56;

export interface RamoDoFilme {
  nome: string;
  /** Linha na tela (0 é a branch principal). */
  linha: number;
  /** Índice da cor (0 = principal). */
  cor: number;
  /** Primeiro e último índice que a linha ocupa (inclui o pai de onde saiu e o merge onde entrou). */
  inicio: number;
  fim: number;
  /** O primeiro commit que é dele mesmo (antes dele, a branch ainda não existe no filme). */
  primeiro: number;
}

export interface Filme {
  commits: CommitDoFilme[];
  ramos: RamoDoFilme[];
  linhas: number;
  dias: number;
}

interface Bruto {
  hash: string;
  pais: string[];
  autor: string;
  data: number;
  refs: string[];
  mensagem: string;
}

/** Lê a saída do `git log --reverse` com `FORMATO` (do mais antigo para o mais novo). */
export function lerLog(texto: string): Bruto[] {
  return texto
    .split(FIM)
    .map((b) => b.replace(/^\s+/, ''))
    .filter(Boolean)
    .map((b) => {
      const [hash, pais, autor, data, refs, ...msg] = b.split(SEP);
      return {
        hash: hash.trim(),
        pais: pais ? pais.trim().split(' ').filter(Boolean) : [],
        autor,
        data: Number(data) * 1000,
        refs: lerRefs(refs ?? ''),
        mensagem: msg.join(SEP).replace(/\s+$/, ''),
      };
    });
}

/** "HEAD -> main, origin/main, tag: v1" → ["main", "v1"] (o remoto some quando há a local). */
export function lerRefs(texto: string): string[] {
  const nomes: string[] = [];
  for (let r of texto.split(', ').map((x) => x.trim()).filter(Boolean)) {
    if (r.startsWith('HEAD -> ')) r = r.slice(8);
    if (r === 'HEAD' || r.endsWith('/HEAD')) continue;
    if (r.startsWith('tag: ')) {
      nomes.push(r);
      continue;
    }
    nomes.push(r);
  }
  // origin/x some se x também está (a mesma branch, local e remota).
  return nomes.filter((n) => !(n.includes('/') && !n.startsWith('tag: ') && nomes.includes(n.slice(n.indexOf('/') + 1))));
}

const PRINCIPAIS = ['main', 'master', 'trunk', 'origin/main', 'origin/master'];
const SEGUNDAS = ['develop', 'dev', 'development', 'origin/develop', 'origin/dev'];

/** O nome da branch que um merge trouxe, tirado da mensagem dele. */
export function nomeDoMerge(mensagem: string): string | null {
  const m =
    /Merge branch '([^']+)'/.exec(mensagem) ??
    /Merge remote-tracking branch '(?:[^'/]+\/)?([^']+)'/.exec(mensagem) ??
    /Merge pull request #\d+ from [^/\s]+\/(\S+)/.exec(mensagem) ??
    /Merge (?:branch )?(\S+) into /.exec(mensagem) ??
    /Junta o (agente-\d+)/.exec(mensagem);
  return m ? m[1] : null;
}

export function montar(brutos: Bruto[]): Filme {
  const indice = new Map(brutos.map((b, i) => [b.hash, i]));
  const pais = brutos.map((b) => b.pais.map((p) => indice.get(p)).filter((p): p is number => p !== undefined));
  const ramoDe = new Array<number>(brutos.length).fill(-1);
  const nomes: string[] = [];
  // Uma branch juntada várias vezes (a dev, por exemplo) vira pedaços: os de mesmo nome são um ramo só.
  const porNome = new Map<string, number>();
  const novoRamo = (nome: string) => {
    const r = porNome.get(nome);
    if (r !== undefined) return r;
    nomes.push(nome);
    porNome.set(nome, nomes.length - 1);
    return nomes.length - 1;
  };
  const andar = (de: number, ramo: number) => {
    for (let c: number | undefined = de; c !== undefined && ramoDe[c] < 0; c = pais[c][0]) ramoDe[c] = ramo;
  };

  // Pontas das branches: a principal primeiro, depois a develop, depois as mais novas.
  const pontas: { nome: string; i: number }[] = [];
  const vistas = new Set<string>();
  for (let i = brutos.length - 1; i >= 0; i--) {
    for (const r of brutos[i].refs) {
      if (r.startsWith('tag: ')) continue;
      const nome = r.replace(/^origin\//, '');
      if (vistas.has(nome)) continue;
      vistas.add(nome);
      pontas.push({ nome, i });
    }
  }
  const peso = (n: string) => (PRINCIPAIS.includes(n) ? 0 : SEGUNDAS.includes(n) ? 1 : 2);
  pontas.sort((a, b) => peso(a.nome) - peso(b.nome) || b.i - a.i);
  for (const p of pontas) if (ramoDe[p.i] < 0) andar(p.i, novoRamo(p.nome));

  // Branches já apagadas: o nome vem da mensagem do merge que as trouxe.
  const filhosDeMerge = new Map<number, number>();
  pais.forEach((ps, i) => ps.slice(1).forEach((p) => filhosDeMerge.set(p, i)));
  for (let i = brutos.length - 1; i >= 0; i--) {
    if (ramoDe[i] >= 0) continue;
    const filho = filhosDeMerge.get(i);
    const nome = (filho !== undefined && nomeDoMerge(brutos[filho].mensagem)) || brutos[i].hash.slice(0, 7);
    andar(i, novoRamo(nome));
  }

  // Quanto cada ramo ocupa: do pai de onde saiu até o merge onde entrou.
  const inicio = nomes.map(() => Infinity);
  const fim = nomes.map(() => -1);
  ramoDe.forEach((r, i) => {
    inicio[r] = Math.min(inicio[r], i);
    fim[r] = Math.max(fim[r], i);
  });
  const primeiro = [...inicio];
  pais.forEach((ps, i) =>
    ps.forEach((p) => {
      const r = ramoDe[i];
      if (ramoDe[p] !== r) inicio[r] = Math.min(inicio[r], p);
      if (ramoDe[p] !== r) fim[ramoDe[p]] = Math.max(fim[ramoDe[p]], i);
    }),
  );

  // Linhas: a principal (main/master, ou a do commit mais novo) fica na 0; as outras vão para a
  // primeira linha livre, com um commit de folga.
  const principal = nomes.length ? (pontas.length && peso(pontas[0].nome) === 0 ? ramoDe[pontas[0].i] : ramoDe[brutos.length - 1]) : 0;
  const ordem = nomes.map((_, r) => r).filter((r) => r !== principal);
  ordem.sort((a, b) => inicio[a] - inicio[b]);
  const linhaDe = nomes.map(() => 0);
  const livreDesde: number[] = [Infinity];
  for (const r of ordem) {
    let l = 1;
    while (l < livreDesde.length && livreDesde[l] >= inicio[r] - 1) l++;
    linhaDe[r] = l;
    livreDesde[l] = fim[r];
  }

  const ramos: RamoDoFilme[] = nomes.map((nome, r) => ({
    nome,
    linha: linhaDe[r],
    cor: r === principal ? 0 : 1 + (r % (CORES_DOS_RAMOS.length - 1)),
    inicio: inicio[r],
    fim: fim[r],
    primeiro: primeiro[r],
  }));

  // Dias: um grupo novo quando o dia do calendário muda (na ordem do log, para andar só para a frente).
  let dia = -1;
  let noDia = 0;
  let chaveAntes = '';
  let xDia = -FOLGA_ENTRE_DIAS;
  const commits = brutos.map((b, i): CommitDoFilme => {
    const d = new Date(b.data);
    const chave = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (chave !== chaveAntes) {
      dia++;
      noDia = 0;
      chaveAntes = chave;
      xDia += FOLGA_ENTRE_DIAS;
    } else {
      noDia++;
      xDia += PASSO_NO_DIA;
    }
    return {
      hash: b.hash,
      curto: b.hash.slice(0, 7),
      pais: pais[i],
      autor: b.autor,
      data: b.data,
      assunto: b.mensagem.split('\n')[0],
      mensagem: b.mensagem,
      refs: b.refs,
      ramo: ramoDe[i],
      dia,
      noDia,
      xDia,
    };
  });
  return { commits, ramos, linhas: Math.max(1, livreDesde.length), dias: dia + 1 };
}

/** Variáveis do tema usadas nas raias (a primeira é a da branch principal). */
export const CORES_DOS_RAMOS = ['--destaque', '--modificado', '--rosa', '--aviso', '--erro', '--sucesso'];

export interface ContagemDoRamo {
  ramo: number;
  commits: number;
  /** Merges em que ele foi trazido para outra branch. */
  deu: number;
  /** Merges que ele recebeu. */
  recebeu: number;
}

/** Commits, merges dados e recebidos de cada ramo, até o commit `ate` (inclusive). */
export function contar(f: Filme, ate: number): ContagemDoRamo[] {
  const c = f.ramos.map((_, ramo) => ({ ramo, commits: 0, deu: 0, recebeu: 0 }));
  for (let i = 0; i <= ate && i < f.commits.length; i++) {
    const x = f.commits[i];
    c[x.ramo].commits++;
    if (x.pais.length > 1) {
      c[x.ramo].recebeu++;
      for (const p of x.pais.slice(1)) if (f.commits[p].ramo !== x.ramo) c[f.commits[p].ramo].deu++;
    }
  }
  return c.filter((x) => x.commits).sort((a, b) => b.commits - a.commits);
}
