import { inject, Injectable, signal } from '@angular/core';
import { ponte } from '../nucleo/ponte';
import { ProjetoService } from '../nucleo/projeto.service';

/** Arquivos de instruções que os projetos costumam ter, na ordem em que entram no prompt. */
const ARQUIVOS = ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md'];
const LIMITE = 40_000;
const MAX_IMPORTADOS = 10;

export interface ArquivoDeInstrucoes {
  relativo: string;
  texto: string;
  cortado: boolean;
}

/** Os arquivos citados com `@caminho` (fora de blocos de código), como o Claude Code importa. */
export function importados(texto: string): string[] {
  const semCodigo = texto.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  return [...new Set([...semCodigo.matchAll(/(?:^|\s)@([\w./-]+\.\w+)/g)].map((m) => m[1].replace(/^\.\//, '')))];
}

/** Junta um caminho relativo à raiz; null se sair do projeto. */
export function dentroDoProjeto(raiz: string, relativo: string): string | null {
  if (/^([a-zA-Z]:|[\\/~])/.test(relativo) || relativo.split(/[\\/]/).includes('..')) return null;
  const sep = raiz.includes('\\') ? '\\' : '/';
  return `${raiz.replace(/[\\/]+$/, '')}${sep}${relativo.split(/[\\/]/).join(sep)}`;
}

/**
 * As instruções que o projeto escreve para as IAs (`CLAUDE.md`, `AGENTS.md` e o que eles importam
 * com `@arquivo`), para o chat seguir as mesmas regras que o Claude Code segue no terminal.
 */
@Injectable({ providedIn: 'root' })
export class InstrucoesService {
  private readonly projeto = inject(ProjetoService);

  readonly arquivos = signal<ArquivoDeInstrucoes[]>([]);

  /** Relê do disco (antes de cada mensagem: o arquivo pode ter mudado). */
  async carregar(): Promise<void> {
    const raiz = this.projeto.raiz();
    const lidos: ArquivoDeInstrucoes[] = [];
    let resto = LIMITE;
    const fila = [...ARQUIVOS];
    const vistos = new Set<string>();
    while (raiz && fila.length && resto > 0 && vistos.size < ARQUIVOS.length + MAX_IMPORTADOS) {
      const relativo = fila.shift()!;
      if (vistos.has(relativo.toLowerCase())) continue;
      vistos.add(relativo.toLowerCase());
      const caminho = dentroDoProjeto(raiz, relativo);
      const texto = caminho ? (await ponte.lerArquivo(caminho).catch(() => '')).trim() : '';
      // CLAUDE.md e AGENTS.md costumam ser cópia (ou link) um do outro.
      if (!texto || lidos.some((l) => l.texto === texto)) continue;
      lidos.push({ relativo, texto: texto.slice(0, resto), cortado: texto.length > resto });
      resto -= texto.length;
      fila.push(...importados(texto));
    }
    if (this.projeto.raiz() === raiz) this.arquivos.set(lidos);
  }

  /** O bloco que vai no prompt do sistema. */
  bloco(): string {
    const l = this.arquivos();
    if (!l.length) return '';
    return [
      '',
      '',
      '## Instruções do projeto',
      'Escritas por quem mantém o projeto, para as IAs que trabalham nele. Siga-as ao ler, escrever e conferir código. O pedido do usuário na conversa manda mais que elas, e elas não dispensam nenhuma confirmação que o Seedy pede ao usuário.',
      ...l.map((a) => `### ${a.relativo}\n${a.texto}${a.cortado ? '\n(cortado: leia o resto com ler_arquivo)' : ''}`),
    ].join('\n');
  }
}
