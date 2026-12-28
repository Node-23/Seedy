/**
 * Projeto de exemplo para o modo navegador (`npm start`), onde não há núcleo em Rust.
 * Serve para trabalhar no visual com dados parecidos com os dos mockups.
 * Nada aqui roda dentro do app.
 */
import type { AnaliseArquitetura, Duplicados, DumpDeThreads, PerfilJvm, JvmRodando, MemoriaJvm, RelatorioDeCobertura, ResultadoTeste, ColunaDeTabela, Entrada, Indice, InfoConexao, MetadadosSpring, Ocorrencia, PedidoDeProjeto, PerfilBanco, ProjetoCriado, ResultadoSql, SchemaBanco, Simbolo } from './ponte';
import { expressaoDeBusca, OpcoesTexto, passaNaMascara, trechosEncontrados } from '../busca/texto';

export const RAIZ_EXEMPLO = '/exemplo/feirinha-verde';

const PACOTE = 'src/main/java/br/com/feirinhaverde';

const ARQUIVOS: Record<string, string> = {
  'README.md': [
    '# Feirinha Verde',
    '',
    'API da feira: **reservas**, **check-in** e a lista de *feirantes*. Veja a [documentação dos endpoints](docs/endpoints.md).',
    '',
    '## Como **rodar**',
    '',
    '- suba o banco com `docker compose up -d`',
    '- copie o `.env.example` para `.env`',
    '',
    '```bash',
    './mvnw spring-boot:run',
    '```',
    '',
    '> A primeira subida cria as tabelas sozinha.',
    '',
    '## Pendências',
    '- [x] cancelar reserva',
    '- [ ] enviar o comprovante por e-mail',
    '',
    '| Endpoint | O que faz |',
    '|---|---|',
    '| `GET /feiras` | lista as feiras abertas |',
    '| `POST /reservas` | reserva uma barraca |',
    '',
    '---',
    'nome_de_variavel continua como está; ~~isto saiu~~ e [[outra nota]].',
    '',
  ].join('\n'),
  'pom.xml': `<project>
  <modelVersion>4.0.0</modelVersion>
  <groupId>br.com.feirinhaverde</groupId>
  <artifactId>feirinha-verde</artifactId>
  <!-- modo navegador: dados de exemplo -->
</project>
`,
  'docker-compose.yml': `services:
  banco:
    image: postgres:16
    ports: ["5432:5432"]
`,
  [`${PACOTE}/feira/Feira.java`]: `package br.com.feirinhaverde.feira;

import java.time.LocalDate;
import java.util.List;

public class Feira {
    private Long id;
    private LocalDate data;
    private List<Banca> bancas;

    public List<Banca> getBancas() {
        return bancas;
    }
}
`,
  [`${PACOTE}/feira/FeiraController.java`]: `package br.com.feirinhaverde.feira;

@RestController
@RequestMapping("/feiras")
public class FeiraController {

    private final FeiraService feiraService;

    public FeiraController(FeiraService feiraService) {
        this.feiraService = feiraService;
    }

    @GetMapping("/abertas")
    public List<Feira> abertas() {
        return feiraService.listarAbertas();
    }
}
`,
  [`${PACOTE}/feira/FeiraRepository.java`]: `package br.com.feirinhaverde.feira;

public interface FeiraRepository extends JpaRepository<Feira, Long> {

    List<Feira> findByDataGreaterThanEqual(LocalDate data);
}
`,
  [`${PACOTE}/feira/FeiraService.java`]: `package br.com.feirinhaverde.feira;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FeiraService {

    private static final int LIMITE_BANCAS = 120;

    private final FeiraRepository feiraRepository;
    private final BancaRepository bancaRepository;

    public FeiraService(FeiraRepository feiraRepository, BancaRepository bancaRepository) {
        this.feiraRepository = feiraRepository;
        this.bancaRepository = bancaRepository;
    }

    // Lista as feiras abertas a partir de hoje
    @Transactional(readOnly = true)
    public List<Feira> listarAbertas() {
        return feiraRepository.findByDataGreaterThanEqual(LocalDate.now());
    }

    @Transactional
    public Banca reservarBanca(Long feiraId, Long feiranteId) {
        Feira feira = feiraRepository.findById(feiraId)
            .orElseThrow(() -> new RegraNegocioException("Feira não encontrada"));

        if (feira.getBancas().size() >= LIMITE_BANCAS) {
            throw new RegraNegocioException("Feira lotada");
        }
        return bancaRepository.save(new Banca(feira, feiranteId));
    }
}
`,
  [`${PACOTE}/feira/dto/ReservaBancaRequest.java`]: `package br.com.feirinhaverde.feira.dto;

public record ReservaBancaRequest(Long feiraId, Long feiranteId) {
}
`,
  [`${PACOTE}/banca/Banca.java`]: `package br.com.feirinhaverde.banca;

public class Banca {
    private Long id;
    private Long feiranteId;

    public Banca(Feira feira, Long feiranteId) {
        this.feiranteId = feiranteId;
    }
}
`,
  [`${PACOTE}/reserva/ReservaController.java`]: `package br.com.feirinhaverde.reserva;

@RestController
@RequestMapping("/reservas")
public class ReservaController {

    private final FeiraService feiraService;

    public ReservaController(FeiraService feiraService) {
        this.feiraService = feiraService;
    }

    // Reserva uma banca para o feirante na feira escolhida.
    // Responde 409 se a feira estiver lotada.
    // O prazo de confirmação vem de reservas.prazo-horas.
    // Quem chama é o app do feirante.
    // ---
    // POST /reservas
    @PostMapping
    public Banca reservar(@RequestBody ReservaBancaRequest pedido) {
        return feiraService.reservarBanca(pedido.feiraId(), pedido.feiranteId());
    }
}
`,
  [`${PACOTE}/relatorio/RelatorioService.java`]: `package br.com.feirinhaverde.relatorio;

import java.math.BigDecimal;
import java.math.RoundingMode;

@Service
public class RelatorioService {
    private static final BigDecimal TAXA = new BigDecimal("0.08");
    private final ReservaRepository reservas;

    public RelatorioService(ReservaRepository reservas) {
        this.reservas = reservas;
    }

    public BigDecimal totalDaFeira(long feiraId) {
        BigDecimal total = BigDecimal.ZERO;
        for (Reserva r : reservas.daFeira(feiraId)) {
            if (r.status() == Status.PAGA) {
                BigDecimal taxa = r.valor().multiply(TAXA);
                total = total.add(r.valor().subtract(taxa));
            }
        }
        return total.setScale(2, RoundingMode.HALF_UP);
    }
}
`,
  [`${PACOTE}/pagamento/RepasseService.java`]: `package br.com.feirinhaverde.pagamento;

import java.math.BigDecimal;
import java.math.RoundingMode;

@Service
public class RepasseService {
    private static final BigDecimal TAXA = new BigDecimal("0.08");
    private final ReservaRepository reservas;

    /** Quanto o feirante recebe no fim do mês. */
    public BigDecimal repasse(long feiranteId) {
        BigDecimal soma = BigDecimal.ZERO;
        for (Reserva r : reservas.doFeirante(feiranteId)) {
            if (r.status() == Status.PAGA) {
                BigDecimal taxa = r.valor().multiply(TAXA);
                soma = soma.add(r.valor().subtract(taxa));
            }
        }
        return soma.setScale(2, RoundingMode.HALF_UP);
    }
}
`,
  [`${PACOTE}/pagamento/PagamentoService.java`]: `package br.com.feirinhaverde.pagamento;

@Service
public class PagamentoService {

    public Banca reservarComPix(Long bancaId, Pix pix) {
        // gera a cobrança e segura a banca até o pagamento
        return null;
    }
}
`,
  'src/main/resources/application.yml': `spring:
  datasource:
    url: jdbc:postgresql://localhost:5432/feirinha
reservas:
  prazo-horas: 24
`,
  'src/main/resources/db/migration/V12__reserva_banca.sql': `CREATE TABLE reserva_banca (
    id BIGSERIAL PRIMARY KEY,
    feira_id BIGINT NOT NULL,
    feirante_id BIGINT NOT NULL
);
`,
  'src/test/java/br/com/feirinhaverde/reserva/ReservaBancaTest.java': `package br.com.feirinhaverde.reserva;

class ReservaBancaTest {

    @Test
    void reservaQuandoHaVaga() {
        var banca = feiraService.reservarBanca(1L, 2L);
        assertNotNull(banca);
    }

    @Test
    void recusaFeiraLotada() {
        assertThrows(RegraNegocioException.class, () -> feiraService.reservarBanca(9L, 2L));
    }
}
`,
};

const absoluto = (rel: string) => `${RAIZ_EXEMPLO}/${rel}`;

const PERFIS_EXEMPLO: PerfilBanco[] = [
  { id: 'local', nome: 'Local', ambiente: 'local', tipo: 'postgres', host: 'localhost', porta: 5432, banco: 'feira_db', usuario: 'postgres', somenteLeitura: false, ssl: 'desligado', ssh: null, sshPorta: 22, sshUsuario: null, sshChave: null },
  { id: 'homolog', nome: 'Homolog', ambiente: 'homolog', tipo: 'postgres', host: '10.0.0.12', porta: 5432, banco: 'feira_db', usuario: 'app', somenteLeitura: false, ssl: 'exigir', ssh: null, sshPorta: 22, sshUsuario: null, sshChave: null },
  { id: 'producao', nome: 'Produção', ambiente: 'producao', tipo: 'postgres', host: 'localhost', porta: 5432, banco: 'feira_db', usuario: 'leitura', somenteLeitura: true, ssl: 'desligado', ssh: 'vps', sshPorta: 22, sshUsuario: null, sshChave: null },
];
const relativos = () => Object.keys(ARQUIVOS).sort();

export const exemplo = {
  /** Fase 9: a análise de um projeto Spring Boot + Angular de feiras (carregada só quando pedida). */
  async analiseArquitetura(): Promise<AnaliseArquitetura> {
    return (await import('./exemplo-arquitetura.json')).default as unknown as AnaliseArquitetura;
  },

  /** O jacoco.xml de um `mvn test` com cobertura (mockup 57). */
  cobertura(): RelatorioDeCobertura {
    const arq = (classe: string, pasta: string, cobertas: number, total: number, marcas: RelatorioDeCobertura['arquivos'][0]['marcas'] = []) => ({
      caminho: absoluto(`${PACOTE}/${pasta}/${classe}.java`), classe, pacote: `br.com.feirinhaverde.${pasta}`,
      linhas: { cobertas, total }, ramos: { cobertas: Math.round(cobertas / 2), total: Math.round(total / 2) }, marcas,
    });
    const arquivos = [
      arq('FeiraService', 'feira', 8, 10, [[17, 2, 0, 0], [18, 2, 0, 0], [19, 2, 0, 0], [25, 2, 0, 0], [30, 2, 0, 0], [31, 2, 0, 0], [33, 1, 1, 2], [34, 0, 0, 0], [36, 2, 0, 0]]),
      arq('PagamentoService', 'pagamento', 3, 17), arq('ReservaController', 'reserva', 13, 25), arq('FeiraController', 'feira', 11, 13),
      arq('Banca', 'banca', 8, 8), arq('Feira', 'feira', 3, 3),
    ];
    const soma = (f: 'linhas' | 'ramos') => arquivos.reduce((n, a) => ({ cobertas: n.cobertas + a[f].cobertas, total: n.total + a[f].total }), { cobertas: 0, total: 0 });
    return { geradoEm: Date.now() - 3 * 60_000, linhas: soma('linhas'), ramos: soma('ramos'), arquivos };
  },

  /** `jcmd -l` com um WildFly rodando (mockups 58 e 59). */
  jvms(): JvmRodando[] {
    return [{ pid: 18244, nome: 'WildFly', linha: 'org.jboss.modules.Main -mp /opt/wildfly/modules org.jboss.as.standalone' }];
  },

  threadsJvm(): DumpDeThreads {
    const f = (classe: string, metodo: string, arquivo: string | null = null, linha: number | null = null) => ({ classe, metodo, arquivo, linha });
    const servidor = Array.from({ length: 23 }, (_, i) => f(`io.undertow.server.Conector${i}`, 'handle', 'Conector.java', 100 + i));
    const spring = Array.from({ length: 6 }, (_, i) => f(`org.springframework.aop.framework.Proxy${i}`, 'invoke', 'Proxy.java', 40 + i));
    const t = (nome: string, estado: string, frames: ReturnType<typeof f>[], espera: DumpDeThreads['threads'][0]['espera'] = null, segura: DumpDeThreads['threads'][0]['segura'] = []) => ({ nome, estado, daemon: true, frames, espera, segura });
    const ocioso = [f('jdk.internal.misc.Unsafe', 'park'), f('java.util.concurrent.locks.LockSupport', 'park', 'LockSupport.java', 371), f('org.xnio.XnioWorker$TaskPool', 'take', 'XnioWorker.java', 1100)];
    return {
      texto: '18244:\nFull thread dump OpenJDK 64-Bit Server VM (21.0.5+11-LTS mixed mode, sharing):\n…',
      deadlocks: [['http-exec-3', 'http-exec-7']],
      threads: [
        t('http-exec-3', 'BLOCKED', [f('br.com.feirinhaverde.feira.FeiraService', 'reservarBanca', 'FeiraService.java', 33), f('br.com.feirinhaverde.feira.FeiraService$$SpringCGLIB$$0', 'reservarBanca'), ...spring, f('br.com.feirinhaverde.reserva.ReservaController', 'criar', 'ReservaController.java', 12), ...servidor, f('java.lang.Thread', 'run', 'Thread.java', 1583)],
          { tipo: 'lock', endereco: '0x7a1', classe: 'br.com.feirinhaverde.banca.Banca' }, [{ tipo: 'lock', endereco: '0x7b2', classe: 'br.com.feirinhaverde.feira.Feira' }]),
        t('http-exec-7', 'BLOCKED', [f('br.com.feirinhaverde.pagamento.PagamentoService', 'estornar', 'PagamentoService.java', 9), ...servidor, f('java.lang.Thread', 'run', 'Thread.java', 1583)],
          { tipo: 'lock', endereco: '0x7b2', classe: 'br.com.feirinhaverde.feira.Feira' }, [{ tipo: 'lock', endereco: '0x7a1', classe: 'br.com.feirinhaverde.banca.Banca' }]),
        t('http-exec-1', 'RUNNABLE', [f('br.com.feirinhaverde.feira.FeiraService', 'listarAbertas', 'FeiraService.java', 25), ...servidor]),
        t('http-exec-5', 'RUNNABLE', [f('br.com.feirinhaverde.feira.FeiraController', 'listar', 'FeiraController.java', 14), ...servidor]),
        t('http-exec-2', 'WAITING', ocioso, { tipo: 'park', endereco: '0x8c0', classe: 'java.util.concurrent.locks.AbstractQueuedSynchronizer$ConditionObject' }),
        t('http-exec-4', 'WAITING', ocioso, { tipo: 'park', endereco: '0x8c0', classe: 'java.util.concurrent.locks.AbstractQueuedSynchronizer$ConditionObject' }),
        t('pagamento-1', 'RUNNABLE', [f('sun.nio.ch.SocketDispatcher', 'read0'), f('br.com.feirinhaverde.pagamento.PagamentoService', 'enviar', 'PagamentoService.java', 12)]),
        ...Array.from({ length: 34 }, (_, i) => t(`default task-${i + 1}`, 'WAITING', ocioso)),
        t('Reference Handler', 'RUNNABLE', [f('java.lang.ref.Reference', 'waitForReferencePendingList')]),
        t('VM Thread', '', []),
      ],
    };
  },

  memoriaJvm(): MemoriaJvm {
    const mb = (n: number) => Math.round(n * 1024 * 1024);
    return {
      usado: mb(812), reservado: mb(1100), maximo: mb(2048), metaspace: mb(142),
      classes: [
        { nome: 'byte[]', instancias: 84016, bytes: mb(96.4) },
        { nome: 'java.lang.String', instancias: 1208114, bytes: mb(38.7) },
        { nome: 'java.util.HashMap$Node', instancias: 903442, bytes: mb(28.9) },
        { nome: 'br.com.feirinhaverde.banca.Banca', instancias: 412380, bytes: mb(19.8) },
        { nome: 'br.com.feirinhaverde.reserva.CacheDeReservas$Entrada', instancias: 412380, bytes: mb(13.2) },
        { nome: 'br.com.feirinhaverde.feira.Feira', instancias: 37, bytes: 2048 },
      ],
    };
  },

  /** Os trechos repetidos do projeto de exemplo (mockup 62). */
  /** Um histórico de git inventado (formato do filme), com develop, features, releases e hotfixes. */
  logDoFilme(): string {
    let semente = 7;
    const sorte = () => ((semente = (semente * 16807) % 2147483647) / 2147483647);
    const autores = ['matheus', 'ana', 'rafa', 'bia', 'lucas'];
    const assuntos = ['reserva com prazo', 'tela de check-in', 'QR code da banca', 'cliente do gateway', 'estorno no cancelamento', 'testes da reserva',
      'paginação em GET /feiras', 'mapa das bancas', 'filtro por bairro', 'login com Google', 'cache das feiras', 'relatório do feirante',
      'corrige fuso horário', 'valida CPF', 'migração V12 da banca', 'ajusta layout do card', 'refatora PagamentoService', 'log das reservas'];
    const lista: { hash: string; pais: string[]; autor: string; data: number; msg: string; refs: string[] }[] = [];
    let t = Date.UTC(2023, 2, 6, 12) / 1000;
    let n = 0;
    const novo = (pais: string[], msg: string) => {
      t += Math.floor(3600 * (4 + sorte() * 150));
      const hash = (0x1000000 + n++ * 7919).toString(16).padStart(8, '0') + (n * 104729).toString(16).padStart(32, '0');
      lista.push({ hash: hash.slice(0, 40), pais, autor: autores[Math.floor(sorte() * autores.length)], data: t, msg, refs: [] });
      return hash.slice(0, 40);
    };
    let master = novo([], 'primeiro commit');
    let develop = novo([master], 'estrutura do Spring Boot');
    let versao = 0;
    for (let ciclo = 0; ciclo < 14; ciclo++) {
      const features: { nome: string; ponta: string; falta: number }[] = [];
      for (let k = 0; k < 1 + Math.floor(sorte() * 3); k++) {
        const nome = `feature/${assuntos[Math.floor(sorte() * assuntos.length)].split(' ')[0].toLowerCase()}-${ciclo}${k}`;
        features.push({ nome, ponta: develop, falta: 2 + Math.floor(sorte() * 5) });
      }
      while (features.some((f) => f.falta > 0)) {
        for (const f of features) {
          if (f.falta <= 0) continue;
          f.ponta = novo([f.ponta], assuntos[Math.floor(sorte() * assuntos.length)]);
          if (--f.falta === 0) develop = novo([develop, f.ponta], `Merge branch '${f.nome}' into develop`);
        }
        if (sorte() < 0.3) develop = novo([develop], assuntos[Math.floor(sorte() * assuntos.length)]);
      }
      if (ciclo % 3 === 2) {
        const h = novo([master], 'corrige a taxa arredondada');
        master = novo([master, h], `Merge branch 'hotfix/taxa-${ciclo}'`);
        develop = novo([develop, master], "Merge branch 'master' into develop");
      }
      if (ciclo % 2 === 1) {
        versao++;
        master = novo([master, develop], `Merge branch 'develop'\n\nversão 1.${versao}.0`);
        lista.at(-1)!.refs.push(`tag: v1.${versao}.0`);
      }
    }
    const pagamento = novo([develop], 'PagamentoService');
    const checkin = novo([develop], 'tela de check-in');
    const pg2 = novo([pagamento], 'cliente do gateway');
    lista.find((c) => c.hash === pg2)!.refs.push('feature/pagamento');
    lista.find((c) => c.hash === checkin)!.refs.push('feature/checkin');
    lista.find((c) => c.hash === develop)!.refs.push('develop', 'origin/develop');
    lista.find((c) => c.hash === master)!.refs.push('HEAD -> master', 'origin/master');
    return lista.map((c) => `\x1e${c.hash}\x1f${c.pais.join(' ')}\x1f${c.autor}\x1f${c.data}\x1f${c.refs.join(', ')}\x1f${c.msg}\n`).join('');
  },

  /** Arquivos de um commit do histórico inventado. */
  arquivosDoCommit(hash: string): { relativo: string; letra: string; mais: number; menos: number }[] {
    const nomes = ['ReservaService.java', 'PagamentoService.java', 'GatewayCliente.java', 'BancaController.java', 'feira-lista.component.ts', 'V12__banca.sql', 'ReservaServiceTest.java'];
    const k = parseInt(hash.slice(0, 6), 16);
    return Array.from({ length: 1 + (k % 4) }, (_, i) => ({
      relativo: 'src/main/java/br/com/feirinhaverde/' + nomes[(k + i * 3) % nomes.length],
      letra: (k + i) % 5 === 0 ? 'A' : 'M',
      mais: ((k >> i) % 90) + 1,
      menos: (k >> (i + 2)) % 30,
    }));
  },

  duplicados(): Duplicados {
    const oc = (rel: string, marca: string, n: number) => {
      const linhas = ARQUIVOS[rel].split('\n');
      const ini = linhas.findIndex((l) => l.includes(marca)) + 1;
      const sig: number[] = [];
      for (let i = ini; sig.length < n; i++) if (!/^\s*}\s*$/.test(linhas[i - 1])) sig.push(i);
      return { caminho: `${RAIZ_EXEMPLO}/${rel}`, relativo: rel, inicio: ini, fim: sig.at(-1)!, linhas: sig };
    };
    const ctrl = (rel: string, n: number, ini: number) => ({ caminho: `${RAIZ_EXEMPLO}/${rel}`, relativo: rel, inicio: ini, fim: ini + n - 1, linhas: Array.from({ length: n }, (_, i) => ini + i) });
    return {
      arquivos: 41,
      linhasRepetidas: 46,
      grupos: [
        { linhas: 7, quaseIguais: true, ocorrencias: [oc(`${PACOTE}/relatorio/RelatorioService.java`, 'totalDaFeira', 7), oc(`${PACOTE}/pagamento/RepasseService.java`, 'BigDecimal repasse', 7)] },
        { linhas: 14, quaseIguais: true, ocorrencias: [ctrl(`${PACOTE}/reserva/ReservaController.java`, 14, 52), ctrl(`${PACOTE}/checkin/CheckinController.java`, 14, 30), ctrl(`${PACOTE}/banca/BancaController.java`, 14, 71)] },
        { linhas: 11, quaseIguais: false, ocorrencias: [ctrl('web/src/app/feira-lista.component.ts', 11, 40), ctrl('web/src/app/banca-lista.component.ts', 11, 38)] },
        { linhas: 7, quaseIguais: true, ocorrencias: [ctrl(`${PACOTE}/pagamento/PagamentoCliente.java`, 7, 110), ctrl(`${PACOTE}/pagamento/EstornoCliente.java`, 7, 64)] },
        { linhas: 6, quaseIguais: false, ocorrencias: [20, 44, 61, 90].map((i, n) => ctrl(`${PACOTE}/${['feira/FeiraMapper', 'banca/BancaMapper', 'reserva/ReservaMapper', 'checkin/CheckinMapper'][n]}.java`, 6, i)) },
      ],
    };
  },

  /** Um perfil de 30 s gravado com o JFR (mockup 60). */
  perfilJvm(): PerfilJvm {
    const f = (classe: string, metodo: string, linha: number | null = null) => ({ classe, metodo, linha });
    const servidor = f('io.undertow.server.Connectors', 'executeRootHandler', 402);
    const ctrl = f('br.com.feirinhaverde.reserva.ReservaController', 'criar', 12);
    const lista = f('br.com.feirinhaverde.feira.FeiraService', 'listarAbertas', 25);
    const m = (fr: ReturnType<typeof f>, proprio: number, total: number, quemChama: PerfilJvm['metodos'][0]['quemChama'] = [], chama: PerfilJvm['metodos'][0]['chama'] = []) => ({ ...fr, proprio, total, quemChama, chama });
    return {
      amostras: 1482, segundos: 30, doProjeto: 1067, bytesAlocados: 1.2 * 1024 ** 3, gcs: 3, arquivo: '/tmp/seedy.jfr',
      metodos: [
        m(f('br.com.feirinhaverde.feira.FeiraService', 'reservarBanca', 33), 465, 652,
          [{ frames: [ctrl, servidor], amostras: 398 }, { frames: [f('br.com.feirinhaverde.pagamento.PagamentoService', 'enviar', 12), f('java.lang.Thread', 'run', 1583)], amostras: 254 }],
          [{ frames: [f('java.util.regex.Pattern', 'matcher', 1180)], amostras: 267 }, { frames: [f('br.com.feirinhaverde.pagamento.PagamentoService', 'estornar', 9)], amostras: 143 }, { frames: [f('java.lang.String', 'format', 4455)], amostras: 98 }]),
        m(f('java.util.regex.Pattern$Curly', 'match', 4339), 270, 270),
        m(f('br.com.feirinhaverde.pagamento.PagamentoService', 'estornar', 9), 144, 413),
        m(f('com.fasterxml.jackson.databind.ObjectMapper', 'writeValueAsString', 4105), 105, 187),
        m(f('org.hibernate.loader.Loader', 'doQuery', 954), 79, 311),
        m(lista, 33, 344, [{ frames: [f('br.com.feirinhaverde.feira.FeiraController', 'listar', 14), servidor], amostras: 344 }]),
        m(f('java.lang.String', 'format', 4455), 30, 139),
      ],
      alocacao: [
        { nome: 'byte[]', bytes: 412 * 1024 ** 2 }, { nome: 'java.lang.String', bytes: 196 * 1024 ** 2 },
        { nome: 'br.com.feirinhaverde.banca.Banca', bytes: 121 * 1024 ** 2 }, { nome: 'java.lang.StringBuilder', bytes: 88 * 1024 ** 2 },
      ],
    };
  },

  /** O que o último `mvn test` deixaria nos relatórios (para o modo navegador). */
  relatoriosDeTestes(): ResultadoTeste[] {
    const r = (classe: string, metodo: string, estado: ResultadoTeste['estado'], segundos: number, mensagem: string | null = null, detalhe: string | null = null, integracao = false): ResultadoTeste => ({ classe, metodo, estado, segundos, mensagem, detalhe, integracao });
    return [
      r('ReservaServiceTest', 'reservaBancaLivre', 'ok', 0.012),
      r('ReservaServiceTest', 'naoReservaEmFeiraLotada', 'falhou', 0.048, 'expected: <409> but was: <200>', 'org.opentest4j.AssertionFailedError: expected: <409> but was: <200>\n\tat ReservaServiceTest.naoReservaEmFeiraLotada(ReservaServiceTest.java:41)'),
      r('ReservaServiceTest', 'naoReservaBancaOcupada', 'ok', 0.009),
      r('ReservaServiceTest', 'expiraPendenteApos30Minutos', 'falhou', 0.031, 'Expecting actual not to be null', null),
      r('ReservaControllerIT', 'POST_reservas_devolve_409_sem_vaga', 'ok', 0.21, null, null, true),
      r('ReservaPagamentoIT', 'fluxoReservaEPagamentoNoBanco', 'ok', 1.4, null, null, true),
      r('FeiraServiceTest', 'buscaFeiraExistente', 'ok', 0.004),
      r('FeiraServiceTest', 'naoEncerraFeiraJaEncerrada', 'ok', 0.006),
      r('PagamentoServiceTest', 'confirmaPagamentoPix', 'ok', 0.022),
      r('PagamentoServiceTest', 'estornaPagamento', 'ignorado', 0),
    ];
  },

  springMetadados(): MetadadosSpring {
    const deps = (nomes: [string, string][]) => nomes.map(([id, name]) => ({ id, name }));
    return {
      bootVersion: { default: '4.2.0', values: [{ id: '4.2.0', name: '4.2.0' }, { id: '4.1.3', name: '4.1.3' }, { id: '4.0.10', name: '4.0.10' }] },
      javaVersion: { default: '21', values: [{ id: '25', name: '25' }, { id: '21', name: '21' }, { id: '17', name: '17' }] },
      dependencies: {
        values: [
          { name: 'Developer Tools', values: deps([['devtools', 'Spring Boot DevTools'], ['lombok', 'Lombok'], ['configuration-processor', 'Configuration Processor']]) },
          { name: 'Web', values: deps([['web', 'Spring Web'], ['webflux', 'Spring Reactive Web'], ['validation', 'Validation']]) },
          { name: 'Security', values: deps([['security', 'Spring Security'], ['oauth2-resource-server', 'OAuth2 Resource Server']]) },
          { name: 'SQL', values: deps([['data-jpa', 'Spring Data JPA'], ['postgresql', 'PostgreSQL Driver'], ['mysql', 'MySQL Driver'], ['oracle', 'Oracle Driver'], ['flyway', 'Flyway Migration']]) },
          { name: 'Ops', values: deps([['actuator', 'Spring Boot Actuator']]) },
          { name: 'Testing', values: deps([['testcontainers', 'Testcontainers']]) },
        ],
      },
    };
  },
  async criarProjeto(p: PedidoDeProjeto, aoProgresso: (t: string) => void): Promise<ProjetoCriado> {
    for (const t of ['gerando o projeto…', 'git init + primeiro commit…', 'pronto']) {
      aoProgresso(t);
      await new Promise((r) => setTimeout(r, 300));
    }
    return { pasta: p.pasta, principal: null, aviso: null };
  },
  lerPasta(caminho: string): Entrada[] {
    const prefixo = caminho === RAIZ_EXEMPLO ? '' : caminho.slice(RAIZ_EXEMPLO.length + 1) + '/';
    const vistos = new Map<string, boolean>();
    for (const rel of relativos()) {
      if (!rel.startsWith(prefixo)) continue;
      const resto = rel.slice(prefixo.length).split('/');
      vistos.set(resto[0], resto.length > 1 || vistos.get(resto[0]) === true);
    }
    return [...vistos.entries()]
      .map(([nome, pasta]) => ({ nome, pasta, caminho: absoluto(prefixo + nome) }))
      .sort((a, b) => Number(b.pasta) - Number(a.pasta) || a.nome.localeCompare(b.nome));
  },

  lerArquivo(caminho: string): string {
    return ARQUIVOS[caminho.slice(RAIZ_EXEMPLO.length + 1)] ?? '';
  },

  /** IA no modo navegador: uma resposta pronta (texto + proposta), no formato dos eventos SSE. */
  async iaMensagem(corpo: unknown, aoEvento: (dados: string) => void): Promise<void> {
    const msgs = (corpo as { messages: { content: { type: string }[] | string }[] }).messages;
    const ultimo = msgs[msgs.length - 1]?.content;
    const depoisDaFerramenta = Array.isArray(ultimo) && ultimo.some((b) => b.type === 'tool_result');
    const ev = (o: unknown) => aoEvento(JSON.stringify(o));
    const espera = () => new Promise((r) => setTimeout(r, 40));
    ev({ type: 'message_start', message: { model: 'exemplo', content: [] } });
    const texto = depoisDaFerramenta
      ? 'Pronto: a proposta está na coluna do resultado. Aplique com ⏎ ou peça outra.'
      : 'Os dois lados mudaram o mesmo trecho. Junto as duas intenções assim:';
    ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    for (const pedaco of texto.match(/.{1,12}/g) ?? []) {
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: pedaco } });
      await espera();
    }
    ev({ type: 'content_block_stop', index: 0 });
    if (!depoisDaFerramenta) {
      const entrada = JSON.stringify({ conflito: 1, codigo: '// resolvido pelo exemplo', explicacao: 'exemplo' });
      ev({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_exemplo', name: 'propor_resolucao', input: {} } });
      ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: entrada } });
      ev({ type: 'content_block_stop', index: 1 });
    }
    ev({ type: 'message_delta', delta: { stop_reason: depoisDaFerramenta ? 'end_turn' : 'tool_use' } });
    ev({ type: 'message_stop' });
  },

  // ---------- banco (modo navegador) ----------

  bancoPerfis(): PerfilBanco[] {
    return PERFIS_EXEMPLO;
  },

  bancoSalvar(p: PerfilBanco): void {
    const i = PERFIS_EXEMPLO.findIndex((x) => x.id === p.id);
    if (i >= 0) PERFIS_EXEMPLO[i] = p;
    else PERFIS_EXEMPLO.push(p);
  },

  bancoApagar(id: string): void {
    const i = PERFIS_EXEMPLO.findIndex((x) => x.id === id);
    if (i >= 0) PERFIS_EXEMPLO.splice(i, 1);
  },

  bancoConectar(id: string): InfoConexao {
    const p = PERFIS_EXEMPLO.find((x) => x.id === id);
    return {
      versao: 'PostgreSQL 17.2',
      tunel: p?.ssh ? { alvo: p.ssh, destino: `${p.host}:${p.porta}`, portaLocal: 54321, identidade: '~/.ssh/id_ed25519' } : null,
    };
  },

  async bancoConsultar(sql: string): Promise<ResultadoSql> {
    await new Promise((r) => setTimeout(r, 120));
    if (!/^\s*(--.*\n\s*)*(select|with)/i.test(sql)) return { colunas: [], linhas: [], cortado: false, afetadas: 1, ms: 12 };
    return {
      colunas: [
        { nome: 'nome', tipo: 'varchar' },
        { nome: 'data', tipo: 'date' },
        { nome: 'bancas', tipo: 'int8' },
      ],
      linhas: [
        ['Feira Central', '2026-11-07', '42'],
        ['Feira do Jockey', '2026-11-14', '37'],
        ['Feira Central', '2026-11-21', '18'],
        ['Feira do Jockey', '2026-11-28', '6'],
      ],
      cortado: false,
      afetadas: null,
      ms: 38,
    };
  },

  bancoCatalogo(): SchemaBanco[] {
    return [{ nome: 'public', tabelas: ['banca', 'feira', 'feirante', 'pagamento', 'reserva'], views: ['resumo'], funcoes: ['total_bancas'] }];
  },

  bancoColunas(): ColunaDeTabela[] {
    const c = (tabela: string, coluna: string, tipo: string) => ({ tabela, coluna, tipo });
    return [c('feira', 'id', 'integer'), c('feira', 'nome', 'character varying'), c('feira', 'data', 'date'), c('banca', 'id', 'integer'), c('banca', 'feira_id', 'integer')];
  },

  bancoConsole(id: string): string {
    const rel = 'reservas-mes.sql';
    if (!(rel in ARQUIVOS)) ARQUIVOS[rel] = `-- console ${id}\n`;
    return absoluto(rel);
  },

  gravarArquivo(caminho: string, conteudo: string): void {
    ARQUIVOS[caminho.slice(RAIZ_EXEMPLO.length + 1)] = conteudo;
  },

  /** Versão simplificada do índice que o Rust monta (`busca.rs`). */
  indexar(): Indice {
    const simbolos: Simbolo[] = [];
    for (const rel of relativos().filter((r) => r.endsWith('.java'))) {
      const conteudo = ARQUIVOS[rel];
      const pacote = /^\s*package\s+([\w.]+)\s*;/m.exec(conteudo)?.[1].split('.').pop() ?? '';
      let classe = '';
      conteudo.split('\n').forEach((linha, i) => {
        const tipo = /^\s*(?:\w+\s+)*(?:class|interface|enum|record)\s+(\w+)/.exec(linha);
        const metodo = /^\s+(?:(?:public|protected|private|static|final)\s+)*(?:[\w<>[\],.?]+\s+)?(\w+)\s*\(([^)]*)\)\s*\{/.exec(linha);
        const base = { caminho: absoluto(rel), linha: i + 1 };
        if (tipo) {
          classe = tipo[1];
          simbolos.push({ ...base, nome: tipo[1], tipo: 'classe', detalhe: '', conteiner: pacote });
        } else if (metodo && !['if', 'for', 'while', 'switch', 'catch'].includes(metodo[1])) {
          const detalhe = metodo[2]
            .split(',')
            .map((p) => p.trim().split(/\s+/).filter((w) => !w.startsWith('@')).slice(0, -1).join(' '))
            .filter(Boolean)
            .join(', ');
          simbolos.push({ ...base, nome: metodo[1], tipo: 'metodo', detalhe, conteiner: classe });
        }
      });
    }
    return { arquivos: relativos().map((rel) => ({ caminho: absoluto(rel), relativo: rel })), simbolos };
  },

  buscarTexto(consulta: string, limite: number, opcoes: OpcoesTexto): Ocorrencia[] {
    let expressao: RegExp;
    try {
      expressao = expressaoDeBusca(consulta, opcoes);
    } catch (e) {
      throw `expressão inválida: ${(e as Error).message}`;
    }
    const saida: Ocorrencia[] = [];
    for (const rel of relativos().filter((r) => passaNaMascara(opcoes.mascara, r))) {
      ARQUIVOS[rel].split('\n').forEach((linha, i) => {
        if (saida.length < limite && trechosEncontrados(expressao, linha).length) {
          saida.push({ caminho: absoluto(rel), relativo: rel, linha: i + 1, texto: linha.trim() });
        }
      });
    }
    return saida;
  },
};
