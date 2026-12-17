import { inject, Injectable, Injector } from '@angular/core';
import { ConfigService } from '../config/config.service';
import { monaco } from '../editor/monaco';
import { JdtlsService } from '../java/jdtls.service';
import { TesteInfo } from '../nucleo/ponte';
import { Problema, ProblemasService } from '../problemas/problemas.service';
import { TestesService } from '../testes/testes.service';
import { FerramentasService } from './ferramentas.service';
import { RevisaoService } from './revisao.service';

export interface PassoDaConferencia {
  rotulo: string;
  detalhe: string;
  ok: boolean | null;
}

/** Como o projeto estava antes de a IA mexer: só o que ela quebrou volta para ela. */
export interface Marco {
  ultimaAlteracao: number;
  erros: Set<string>;
  falhas: Set<string>;
  /** O usuário não quis rodar os testes: não pergunta de novo nesta resposta. */
  semTestes: boolean;
}

/** Sem número de linha: a própria edição move os erros antigos de lugar. */
const chaveDoErro = (p: Problema) => `${p.uri.toLowerCase()}|${p.mensagem}`;

const simples = (classe: string) => classe.split('.').pop()!;

/** Os testes unitários de Java que cobrem os arquivos alterados. */
export function testesAfetados(testes: TesteInfo[], caminhos: string[]): TesteInfo[] {
  const classes = new Set(caminhos.filter((c) => c.endsWith('.java')).map((c) => c.split(/[\\/]/).pop()!.slice(0, -5)));
  return testes.filter(
    (t) =>
      t.linguagem === 'java' &&
      t.tipo === 'unitario' &&
      (classes.has(simples(t.classe)) ||
        t.componentes.some((c) => classes.has(simples(c))) ||
        [...classes].some((c) => [`${c}Test`, `${c}Tests`].includes(simples(t.classe)))),
  );
}

/**
 * Depois que a IA edita código, o Seedy confere sozinho: erros novos de compilação e os testes
 * unitários das classes alteradas. O que quebrou volta para ela corrigir (`ia.conferir` no seedy.json).
 * Rodar testes passa pela mesma autorização das ferramentas.
 */
@Injectable({ providedIn: 'root' })
export class ConferenciaService {
  private readonly config = inject(ConfigService);
  private readonly revisao = inject(RevisaoService);
  /** Testes, problemas e ferramentas dependem (direta ou indiretamente) da IA: pegos só na hora de usar. */
  private readonly injetor = inject(Injector);

  readonly ligada = () => this.config.atual().ia.conferir !== false;

  marcar(): Marco {
    const t = this.injetor.get(TestesService);
    return {
      ultimaAlteracao: this.revisao.alteracoes().at(-1)?.id ?? 0,
      erros: new Set(this.erros().map(chaveDoErro)),
      falhas: new Set(
        t
          .testes()
          .filter((x) => t.estadoDe(x) === 'falhou')
          .map((x) => x.id),
      ),
      semTestes: false,
    };
  }

  /** Confere o que mudou desde o marco (e o avança). Devolve o que a IA precisa corrigir; null = nada. */
  async conferir(marco: Marco, valido: () => boolean, aoPasso: (passos: PassoDaConferencia[]) => void): Promise<string | null> {
    const novas = this.revisao.alteracoes().filter((a) => a.id > marco.ultimaAlteracao);
    marco.ultimaAlteracao = novas.at(-1)?.id ?? marco.ultimaAlteracao;
    const caminhos = [...new Set(novas.filter((a) => a.estado === 'aceita' && a.origem !== 'disco').map((a) => a.caminho))];
    if (!this.ligada() || !caminhos.some((c) => /\.(java|tsx?|jsx?|html)$/i.test(c))) return null;

    const passos: PassoDaConferencia[] = [{ rotulo: 'compilação', detalhe: 'esperando a análise…', ok: null }];
    aoPasso([...passos]);
    const analisou = await this.esperarDiagnosticos(caminhos, valido);
    if (!valido()) return null;
    const erros = this.erros().filter((p) => !marco.erros.has(chaveDoErro(p)));
    if (erros.length) passos[0] = { ...passos[0], detalhe: `${erros.length} ${erros.length === 1 ? 'erro novo' : 'erros novos'}`, ok: false };
    else if (analisou) passos[0] = { ...passos[0], detalhe: 'nenhum erro novo', ok: true };
    else passos[0] = { ...passos[0], detalhe: 'não conferida: o jdtls não está pronto', ok: null };
    aoPasso([...passos]);
    if (erros.length) {
      const f = this.injetor.get(FerramentasService);
      const linhas = erros.slice(0, 40).map((p) => `${f.relativo(monaco.Uri.parse(p.uri).fsPath)}:${p.linha}: ${p.mensagem}`);
      return `A compilação tem erros que não existiam antes das suas edições:\n${linhas.join('\n')}${erros.length > 40 ? `\n(e mais ${erros.length - 40})` : ''}`;
    }
    return this.conferirTestes(marco, caminhos, valido, (detalhe, ok) => aoPasso([...passos, { rotulo: 'testes', detalhe, ok }]));
  }

  private async conferirTestes(marco: Marco, caminhos: string[], valido: () => boolean, passo: (detalhe: string, ok: boolean | null) => void): Promise<string | null> {
    const t = this.injetor.get(TestesService);
    const classes = [...new Set(testesAfetados(t.testes(), caminhos).map((x) => x.classe))];
    if (!classes.length || marco.semTestes || t.rodando()) return null;
    const alvo = classes.map(simples).join(', ');
    if (!(await this.injetor.get(FerramentasService).autorizar('CONFERIR O QUE A IA MUDOU', 'Rodar os testes afetados', alvo))) {
      marco.semTestes = true;
      if (valido()) passo('não rodaram (recusado)', null);
      return null;
    }
    if (!valido()) return null;
    passo(`rodando ${alvo}…`, null);
    await t.rodar('unitario', classes.join(','));
    const fim = Date.now() + 10 * 60_000;
    while (t.rodando() && valido() && Date.now() < fim) await new Promise((r) => setTimeout(r, 400));
    if (t.rodando()) {
      await t.parar();
      if (valido()) passo('passou de 10 minutos, cancelei', null);
      return null;
    }
    if (!valido()) return null;

    const alvos = t.testes().filter((x) => classes.includes(x.classe));
    const falhas = alvos.filter((x) => t.estadoDe(x) === 'falhou');
    const quebrados = falhas.filter((x) => !marco.falhas.has(x.id));
    const codigo = t.ultimaExecucao()?.codigo ?? '?';
    if (!falhas.length && codigo !== 0) {
      passo(`o comando falhou (código ${codigo})`, false);
      return `Os testes de ${alvo} não chegaram a rodar (código ${codigo}). Final da saída:\n${t.saida().slice(-40).join('\n')}`;
    }
    if (!quebrados.length) {
      passo(`${alvos.length - falhas.length} de ${alvos.length} passaram${falhas.length ? ` (${falhas.length} já falhavam antes)` : ''}`, true);
      return null;
    }
    passo(`${quebrados.length} de ${alvos.length} passaram a falhar`, false);
    const lista = quebrados.slice(0, 20).map((x) => `- ${x.classe}#${x.metodo} (${x.relativo}:${x.linha}): ${(t.resultadoDe(x)?.mensagem ?? 'sem mensagem').slice(0, 600)}`);
    return `Testes que passaram a falhar depois das suas edições:\n${lista.join('\n')}`;
  }

  private erros(): Problema[] {
    return this.injetor
      .get(ProblemasService)
      .todos()
      .filter((p) => p.erro);
  }

  /** Espera os analisadores reagirem à gravação: a lista precisa ficar 2 s sem mudar. Falso = o Java não foi analisado. */
  private async esperarDiagnosticos(caminhos: string[], valido: () => boolean): Promise<boolean> {
    const jdtls = this.injetor.get(JdtlsService);
    if (caminhos.some((c) => c.endsWith('.java')) && jdtls.estado().fase !== 'pronto') return false;
    const foto = () => `${jdtls.versaoDosDiagnosticos()}|${this.erros().map(chaveDoErro).join()}`;
    const inicio = Date.now();
    let anterior = foto();
    let parada = inicio;
    while (valido() && Date.now() - inicio < 30_000) {
      await new Promise((r) => setTimeout(r, 250));
      const agora = foto();
      if (agora !== anterior) {
        anterior = agora;
        parada = Date.now();
      } else if (Date.now() - inicio >= 4000 && Date.now() - parada >= 2000) break;
    }
    return true;
  }
}
