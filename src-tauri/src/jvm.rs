//! JVM em execução: threads e memória pelo `jcmd` do JDK (Thread.print, GC.class_histogram,
//! GC.heap_info). Serve para o que o Seedy rodou (a `main`, o WildFly, o Tomcat), sem agente
//! nem flag na JVM. Aqui ficam rodar o jcmd e ler a saída; o resto é da interface.

use regex::Regex;
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// O `jcmd` do JDK mais novo instalado (ele conversa com JVMs mais velhas); senão, o do PATH.
fn jcmd() -> PathBuf {
    let nome = if cfg!(windows) { "jcmd.exe" } else { "jcmd" };
    let mut jdks = crate::java::todos_os_jdks();
    jdks.sort_by_key(|j| std::cmp::Reverse(j.maior));
    jdks.into_iter()
        .map(|j| Path::new(&j.home).join("bin").join(nome))
        .find(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from(nome))
}

/// Roda o jcmd com um prazo (uma JVM travada não pode prender o Seedy).
fn rodar(args: &[&str], prazo: Duration) -> Result<String, String> {
    let mut c = Command::new(jcmd());
    c.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut filho = c.spawn().map_err(|e| format!("não consegui rodar o jcmd (precisa de um JDK, não só JRE): {e}"))?;
    let mut saida = filho.stdout.take().ok_or("sem saída do jcmd")?;
    let leitor = std::thread::spawn(move || {
        let mut texto = String::new();
        let _ = saida.read_to_string(&mut texto);
        texto
    });
    let inicio = Instant::now();
    let status = loop {
        if let Some(s) = filho.try_wait().map_err(|e| e.to_string())? {
            break s;
        }
        if inicio.elapsed() > prazo {
            let _ = filho.kill();
            let _ = filho.wait();
            return Err(format!("o jcmd não respondeu em {} s", prazo.as_secs()));
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    let texto = leitor.join().unwrap_or_default();
    if !status.success() || texto.contains("AttachNotSupportedException") || texto.contains("Unable to open socket file") {
        let mut erro = String::new();
        if let Some(mut e) = filho.stderr.take() {
            let _ = e.read_to_string(&mut erro);
        }
        let motivo = [texto.trim(), erro.trim()].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
        return Err(format!("o jcmd não conseguiu falar com a JVM: {}", motivo.lines().last().unwrap_or("sem detalhe")));
    }
    Ok(texto)
}

// ---------- quais JVMs ----------

#[derive(Serialize, Debug, PartialEq)]
pub struct JvmRodando {
    pub pid: u32,
    /// "WildFly", "Tomcat", nome da classe main ou do jar.
    pub nome: String,
    /// A linha do jcmd -l (classe ou jar e argumentos).
    pub linha: String,
}

/// JVMs de ferramentas (o próprio jcmd, jdtls, Maven, Gradle) não interessam aqui.
const FERRAMENTAS: &[&str] = &[
    "sun.tools.jcmd",
    "org.eclipse.equinox.launcher",
    "org.codehaus.plexus.classworlds",
    "org.gradle.",
    "GradleWrapperMain",
    "KotlinCompileDaemon",
    "com.intellij.",
];

pub fn ler_lista(texto: &str) -> Vec<JvmRodando> {
    texto
        .lines()
        .filter_map(|l| {
            let (pid, resto) = l.trim().split_once(' ').unwrap_or((l.trim(), ""));
            let pid: u32 = pid.parse().ok()?;
            let resto = resto.trim();
            if resto.is_empty() || resto.contains("process information unavailable") || FERRAMENTAS.iter().any(|f| resto.contains(f)) {
                return None;
            }
            let principal = resto.split_whitespace().next().unwrap_or_default();
            let nome = if resto.contains("org.jboss.modules") || principal.ends_with("jboss-modules.jar") {
                "WildFly".to_string()
            } else if resto.contains("org.apache.catalina.startup.Bootstrap") {
                "Tomcat".to_string()
            } else if principal.ends_with("SourceLauncher") {
                // `java Arquivo.java`: o nome é o do arquivo.
                let arquivo = resto.split_whitespace().nth(1).unwrap_or(principal);
                arquivo.rsplit(['/', '\\']).next().unwrap_or(arquivo).to_string()
            } else if principal.contains("surefirebooter") || principal.contains("ForkedBooter") {
                "testes (surefire)".to_string()
            } else if principal.ends_with(".jar") {
                principal.rsplit(['/', '\\']).next().unwrap_or(principal).to_string()
            } else {
                principal.rsplit('.').next().unwrap_or(principal).to_string()
            };
            Some(JvmRodando { pid, nome, linha: resto.to_string() })
        })
        .collect()
}

#[tauri::command]
pub async fn jvm_listar() -> Result<Vec<JvmRodando>, String> {
    tauri::async_runtime::spawn_blocking(|| rodar(&["-l"], Duration::from_secs(15)).map(|t| ler_lista(&t))).await.map_err(|e| e.to_string())?
}

/// Versão do Java (maior) e há quanto tempo a JVM está de pé.
#[derive(Serialize, Debug, PartialEq)]
pub struct InfoJvm {
    pub java: Option<u32>,
    pub segundos: Option<u64>,
}

pub fn ler_info(versao: &str, uptime: &str) -> InfoJvm {
    static JDK: OnceLock<Regex> = OnceLock::new();
    let jdk = JDK.get_or_init(|| Regex::new(r"(?m)^JDK (\d+)|version (\d+)").unwrap());
    let java = jdk.captures(versao).and_then(|c| c.get(1).or(c.get(2))).and_then(|m| m.as_str().parse().ok());
    let segundos = uptime.lines().find_map(|l| l.trim().strip_suffix(" s")).and_then(|n| n.replace(',', ".").parse::<f64>().ok()).map(|n| n as u64);
    InfoJvm { java, segundos }
}

#[tauri::command]
pub async fn jvm_info(pid: u32) -> Result<InfoJvm, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = pid.to_string();
        let versao = rodar(&[&p, "VM.version"], Duration::from_secs(15))?;
        let uptime = rodar(&[&p, "VM.uptime"], Duration::from_secs(15)).unwrap_or_default();
        Ok(ler_info(&versao, &uptime))
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------- threads ----------

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Frame {
    pub classe: String,
    pub metodo: String,
    pub arquivo: Option<String>,
    pub linha: Option<u32>,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Lock {
    /// "lock" (synchronized), "park" (Lock/LockSupport) ou "wait" (Object.wait).
    pub tipo: &'static str,
    pub endereco: String,
    pub classe: String,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct ThreadJvm {
    pub nome: String,
    /// RUNNABLE, BLOCKED, WAITING, TIMED_WAITING... (vazio nas threads internas da VM).
    pub estado: String,
    pub daemon: bool,
    pub frames: Vec<Frame>,
    pub espera: Option<Lock>,
    pub segura: Vec<Lock>,
}

#[derive(Serialize, Debug)]
pub struct DumpDeThreads {
    pub threads: Vec<ThreadJvm>,
    /// Cada deadlock: os nomes das threads presas umas nas outras.
    pub deadlocks: Vec<Vec<String>>,
    /// A saída inteira, para copiar.
    pub texto: String,
}

fn lock_da_linha(linha: &str) -> Option<(bool, Lock)> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"^- (waiting to lock|parking to wait for|waiting on|waiting to re-lock in wait\(\)|locked)\s+<(0x[0-9a-f]+)> \(a ([^)]+)\)").unwrap());
    let c = re.captures(linha.trim())?;
    let tipo = match &c[1] {
        "parking to wait for" => "park",
        "waiting on" => "wait",
        _ => "lock",
    };
    Some((&c[1] == "locked", Lock { tipo, endereco: c[2].to_string(), classe: c[3].to_string() }))
}

fn frame_da_linha(linha: &str) -> Option<Frame> {
    let corpo = linha.trim().strip_prefix("at ")?;
    let (nome, onde) = corpo.split_once('(')?;
    let (classe, metodo) = nome.rsplit_once('.')?;
    let onde = onde.trim_end_matches(')');
    let onde = onde.rsplit('/').next().unwrap_or(onde);
    let (arquivo, linha) = match onde.rsplit_once(':') {
        Some((a, n)) => (Some(a.to_string()), n.parse().ok()),
        None if onde.ends_with(".java") || onde.ends_with(".kt") => (Some(onde.to_string()), None),
        None => (None, None),
    };
    Some(Frame { classe: classe.to_string(), metodo: metodo.to_string(), arquivo, linha })
}

pub fn ler_threads(texto: &str) -> DumpDeThreads {
    let mut threads: Vec<ThreadJvm> = Vec::new();
    let mut deadlocks = Vec::new();
    let mut no_deadlock: Option<Vec<String>> = None;
    let mut so_pilhas = false;
    for linha in texto.lines() {
        let l = linha.trim_end();
        if l.starts_with("Found one Java-level deadlock") {
            if let Some(d) = no_deadlock.take().filter(|d| !d.is_empty()) {
                deadlocks.push(d);
            }
            no_deadlock = Some(Vec::new());
            so_pilhas = false;
            continue;
        }
        if let Some(d) = no_deadlock.as_mut() {
            if l.starts_with("Java stack information") {
                so_pilhas = true;
            } else if l.starts_with("Found ") && l.contains("deadlock") {
                deadlocks.push(std::mem::take(d));
                no_deadlock = None;
            } else if !so_pilhas && l.starts_with('"') && l.ends_with("\":") {
                d.push(l[1..l.len() - 2].to_string());
            }
            continue;
        }
        // Cabeçalho de thread: "nome" #34 daemon prio=5 ... (as internas da VM não têm #).
        if l.starts_with('"') && (l.contains(" tid=") || l.contains(" prio=")) {
            let Some(fim) = l[1..].find('"') else { continue };
            let resto = &l[fim + 2..];
            threads.push(ThreadJvm { nome: l[1..fim + 1].to_string(), estado: String::new(), daemon: resto.split_whitespace().any(|p| p == "daemon"), frames: vec![], espera: None, segura: vec![] });
            continue;
        }
        let Some(t) = threads.last_mut() else { continue };
        let s = l.trim_start();
        if let Some(e) = s.strip_prefix("java.lang.Thread.State: ") {
            t.estado = e.split_whitespace().next().unwrap_or_default().to_string();
        } else if s.starts_with("at ") {
            t.frames.extend(frame_da_linha(s));
        } else if let Some((segura, lock)) = lock_da_linha(s) {
            if segura {
                t.segura.push(lock);
            } else if t.espera.is_none() {
                t.espera = Some(lock);
            }
        }
    }
    if let Some(d) = no_deadlock.filter(|d| !d.is_empty()) {
        deadlocks.push(d);
    }
    // Uma thread em Object.wait() aparece como "waiting on" e "locked" no mesmo objeto: ela não o segura.
    for t in &mut threads {
        if let Some(e) = &t.espera {
            if e.tipo == "wait" {
                let endereco = e.endereco.clone();
                t.segura.retain(|s| s.endereco != endereco);
            }
        }
    }
    DumpDeThreads { threads, deadlocks, texto: texto.to_string() }
}

#[tauri::command]
pub async fn jvm_threads(pid: u32) -> Result<DumpDeThreads, String> {
    tauri::async_runtime::spawn_blocking(move || rodar(&[&pid.to_string(), "Thread.print", "-l"], Duration::from_secs(30)).map(|t| ler_threads(&t)))
        .await
        .map_err(|e| e.to_string())?
}

// ---------- memória ----------

#[derive(Serialize, Debug, PartialEq)]
pub struct ClasseNoHeap {
    pub nome: String,
    pub instancias: u64,
    pub bytes: u64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Memoria {
    /// Heap em uso e reservado agora (bytes), depois do GC completo que o histograma faz.
    pub usado: u64,
    pub reservado: u64,
    /// -Xmx (0 se não deu para ler).
    pub maximo: u64,
    pub metaspace: u64,
    pub classes: Vec<ClasseNoHeap>,
}

/// `[B` → `byte[]`, `[Ljava.lang.String;` → `java.lang.String[]`.
fn nome_de_classe(bruto: &str) -> String {
    let dimensoes = bruto.chars().take_while(|c| *c == '[').count();
    if dimensoes == 0 {
        return bruto.to_string();
    }
    let base = &bruto[dimensoes..];
    let tipo = match base {
        "B" => "byte",
        "C" => "char",
        "I" => "int",
        "J" => "long",
        "S" => "short",
        "Z" => "boolean",
        "F" => "float",
        "D" => "double",
        _ => base.strip_prefix('L').and_then(|b| b.strip_suffix(';')).unwrap_or(base),
    };
    format!("{tipo}{}", "[]".repeat(dimensoes))
}

pub fn ler_histograma(texto: &str, limite: usize) -> Vec<ClasseNoHeap> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"^\s*\d+:\s+(\d+)\s+(\d+)\s+(\S+)").unwrap());
    texto
        .lines()
        .filter_map(|l| re.captures(l))
        .take(limite)
        .map(|c| ClasseNoHeap { nome: nome_de_classe(&c[3]), instancias: c[1].parse().unwrap_or(0), bytes: c[2].parse().unwrap_or(0) })
        .collect()
}

/// Soma das gerações do heap (G1 tem uma linha; Parallel e Serial, duas) e o metaspace, em bytes.
/// Até o JDK 21: `total 262144K, used 81234K`; no 25: `total reserved 262144K, committed 253952K, used 43667K`.
pub fn ler_heap(texto: &str) -> (u64, u64, u64) {
    static NUM: OnceLock<Regex> = OnceLock::new();
    let num = NUM.get_or_init(|| Regex::new(r"(total|committed|used)(?: reserved)? (\d+)K").unwrap());
    static META: OnceLock<Regex> = OnceLock::new();
    let meta = META.get_or_init(|| Regex::new(r"^\s*Metaspace\s+used (\d+)K").unwrap());
    let (mut usado, mut reservado, mut metaspace) = (0, 0, 0);
    for l in texto.lines() {
        if let Some(c) = meta.captures(l) {
            metaspace = c[1].parse::<u64>().unwrap_or(0) * 1024;
            continue;
        }
        if !l.contains(" total ") || l.trim_start().starts_with("class space") {
            continue;
        }
        let mut valores = std::collections::HashMap::new();
        for c in num.captures_iter(l) {
            valores.insert(c[1].to_string(), c[2].parse::<u64>().unwrap_or(0) * 1024);
        }
        usado += valores.get("used").copied().unwrap_or(0);
        reservado += valores.get("committed").or(valores.get("total")).copied().unwrap_or(0);
    }
    (usado, reservado, metaspace)
}

fn ler_maximo(flags: &str) -> u64 {
    flags.split_whitespace().find_map(|f| f.strip_prefix("-XX:MaxHeapSize=")).and_then(|v| v.parse().ok()).unwrap_or(0)
}

#[tauri::command]
pub async fn jvm_memoria(pid: u32) -> Result<Memoria, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = pid.to_string();
        // O histograma roda um GC completo antes de contar: o heap logo depois é o que está vivo.
        let histograma = rodar(&[&p, "GC.class_histogram"], Duration::from_secs(120))?;
        let mut heap = rodar(&[&p, "GC.heap_info"], Duration::from_secs(20)).unwrap_or_default();
        if !heap.contains("Metaspace") {
            // O JDK 25 tirou o metaspace do GC.heap_info.
            heap.push_str(&rodar(&[&p, "VM.metaspace"], Duration::from_secs(20)).unwrap_or_default());
        }
        let flags = rodar(&[&p, "VM.flags"], Duration::from_secs(20)).unwrap_or_default();
        let (usado, reservado, metaspace) = ler_heap(&heap);
        Ok(Memoria { usado, reservado, maximo: ler_maximo(&flags), metaspace, classes: ler_histograma(&histograma, 500) })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn jvm_gc(pid: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || rodar(&[&pid.to_string(), "GC.run"], Duration::from_secs(120)).map(|_| ())).await.map_err(|e| e.to_string())?
}

/// Grava um heap dump (.hprof) na pasta de downloads; `nome` é só o nome do arquivo.
#[tauri::command]
pub async fn jvm_heap_dump(pid: u32, nome: String) -> Result<String, String> {
    if nome.is_empty() || nome.contains(['/', '\\', ':']) || nome.contains("..") || !nome.ends_with(".hprof") {
        return Err("nome de arquivo inválido".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let pasta = dirs::download_dir().or_else(dirs::home_dir).ok_or("não achei a pasta de downloads")?;
        let destino = pasta.join(&nome);
        let caminho = destino.to_string_lossy().into_owned();
        rodar(&[&pid.to_string(), "GC.heap_dump", &caminho], Duration::from_secs(600))?;
        if !destino.is_file() {
            return Err("a JVM não gravou o heap dump".into());
        }
        Ok(caminho)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn lista_so_as_jvms_que_interessam() {
        let l = ler_lista(
            "18244 org.jboss.modules.Main -mp C:\\wildfly\\modules org.jboss.as.standalone\n\
             2300 org.apache.catalina.startup.Bootstrap start\n\
             999 jdk.jcmd/sun.tools.jcmd.JCmd -l\n\
             13424 C:\\Users\\x\\seedy\\jdtls\\plugins\\org.eclipse.equinox.launcher_1.7.0.jar -configuration x\n\
             5000 org.codehaus.plexus.classworlds.launcher.Launcher test\n\
             6000 br.com.feira.FeiraApplication\n\
             7000 /tmp/app/target/feira-1.0.jar --server.port=8080\n\
             7100 jdk.compiler/com.sun.tools.javac.launcher.SourceLauncher src/main/java/com/x/Trava.java\n\
             8000 -- process information unavailable\n",
        );
        let nomes: Vec<_> = l.iter().map(|j| (j.pid, j.nome.as_str())).collect();
        assert_eq!(nomes, vec![(18244, "WildFly"), (2300, "Tomcat"), (6000, "FeiraApplication"), (7000, "feira-1.0.jar"), (7100, "Trava.java")]);
    }

    const DUMP: &str = r#"18244:
2026-12-28 16:52:08
Full thread dump OpenJDK 64-Bit Server VM (21.0.5+11-LTS mixed mode, sharing):

"http-exec-3" #34 [9001] daemon prio=5 os_prio=0 cpu=12.00ms elapsed=60.0s tid=0x01 nid=9001 waiting for monitor entry  [0x02]
   java.lang.Thread.State: BLOCKED (on object monitor)
	at br.com.feira.ReservaService.reservar(ReservaService.java:42)
	- waiting to lock <0x00000007a1> (a br.com.feira.Banca)
	- locked <0x00000007b2> (a br.com.feira.Feira)
	at br.com.feira.ReservaController.criar(ReservaController.java:31)
	at java.lang.Thread.run(java.base@21.0.5/Thread.java:1583)

"http-exec-7" #38 [9005] daemon prio=5 os_prio=0 cpu=10.00ms elapsed=60.0s tid=0x03 nid=9005 waiting for monitor entry  [0x04]
   java.lang.Thread.State: BLOCKED (on object monitor)
	at br.com.feira.BancaService.liberar(BancaService.java:88)
	- waiting to lock <0x00000007b2> (a br.com.feira.Feira)
	- locked <0x00000007a1> (a br.com.feira.Banca)

"Timer-0" #20 [9010] prio=5 os_prio=0 cpu=0.10ms elapsed=60.0s tid=0x05 nid=9010 in Object.wait()  [0x06]
   java.lang.Thread.State: TIMED_WAITING (on object monitor)
	at java.lang.Object.wait0(java.base@21.0.5/Native Method)
	- waiting on <0x00000007c3> (a java.util.TaskQueue)
	at java.util.TimerThread.mainLoop(java.base@21.0.5/Timer.java:563)
	- locked <0x00000007c3> (a java.util.TaskQueue)

"VM Thread" os_prio=2 cpu=5.00ms elapsed=61.0s tid=0x07 nid=9100 runnable

JNI global refs: 20, weak refs: 0

Found one Java-level deadlock:
=============================
"http-exec-3":
  waiting to lock monitor 0x0a (object 0x00000007a1, a br.com.feira.Banca),
  which is held by "http-exec-7"

"http-exec-7":
  waiting to lock monitor 0x0b (object 0x00000007b2, a br.com.feira.Feira),
  which is held by "http-exec-3"

Java stack information for the threads listed above:
===================================================
"http-exec-3":
	at br.com.feira.ReservaService.reservar(ReservaService.java:42)

Found 1 deadlock.
"#;

    #[test]
    fn le_threads_locks_e_deadlock() {
        let d = ler_threads(DUMP);
        assert_eq!(d.threads.len(), 4, "a pilha repetida no fim do deadlock não vira thread nova");
        let t = &d.threads[0];
        assert_eq!((t.nome.as_str(), t.estado.as_str(), t.daemon), ("http-exec-3", "BLOCKED", true));
        assert_eq!(t.frames[0], Frame { classe: "br.com.feira.ReservaService".into(), metodo: "reservar".into(), arquivo: Some("ReservaService.java".into()), linha: Some(42) });
        assert_eq!(t.frames[2].arquivo.as_deref(), Some("Thread.java"));
        assert_eq!(t.espera, Some(Lock { tipo: "lock", endereco: "0x00000007a1".into(), classe: "br.com.feira.Banca".into() }));
        assert_eq!(t.segura.iter().map(|l| l.endereco.as_str()).collect::<Vec<_>>(), vec!["0x00000007b2"]);
        let timer = &d.threads[2];
        assert_eq!(timer.estado, "TIMED_WAITING");
        assert_eq!(timer.espera.as_ref().map(|l| l.tipo), Some("wait"));
        assert!(timer.segura.is_empty(), "em wait() o objeto não fica preso");
        assert_eq!(timer.frames[0].arquivo, None);
        assert_eq!(d.threads[3].estado, "");
        assert_eq!(d.deadlocks, vec![vec!["http-exec-3".to_string(), "http-exec-7".to_string()]]);
    }

    #[test]
    fn le_versao_e_tempo_de_pe() {
        let i = ler_info("18244:\nOpenJDK 64-Bit Server VM version 21.0.5+11-LTS\nJDK 21.0.5\n", "18244:\n2830,512 s\n");
        assert_eq!(i, InfoJvm { java: Some(21), segundos: Some(2830) });
        assert_eq!(ler_info("1:\nJava HotSpot(TM) 64-Bit Server VM version 17.0.2+8\n", "").java, Some(17));
    }

    #[test]
    fn le_histograma_e_heap() {
        let h = ler_histograma(
            "18244:\n num     #instances         #bytes  class name (module)\n-------------------------------------------------------\n   1:         84016      101084160  [B (java.base@21.0.5)\n   2:       1208114       40580000  java.lang.String (java.base@21.0.5)\n   3:            10            480  [Ljava.lang.Object; (java.base@21.0.5)\nTotal       1292140      141664640\n",
            10,
        );
        assert_eq!(h[0], ClasseNoHeap { nome: "byte[]".into(), instancias: 84016, bytes: 101084160 });
        assert_eq!(h[1].nome, "java.lang.String");
        assert_eq!(h[2].nome, "java.lang.Object[]");
        let g1 = " garbage-first heap   total 262144K, used 81234K [0x0, 0x1)\n  region size 2048K, 12 young (24576K), 2 survivors (4096K)\n Metaspace       used 145012K, committed 146000K, reserved 1179648K\n  class space    used 18000K, committed 19000K, reserved 1048576K\n";
        assert_eq!(ler_heap(g1), (81234 * 1024, 262144 * 1024, 145012 * 1024));
        let parallel = " PSYoungGen      total 1000K, used 100K [0x0)\n  eden space 800K, 12% used\n ParOldGen       total 2000K, used 500K [0x0)\n";
        assert_eq!(ler_heap(parallel), (600 * 1024, 3000 * 1024, 0));
        let jdk25 = "garbage-first heap   total reserved 262144K, committed 253952K, used 43667K [0x0, 0x1)\n region size 1024K\nMetaspace        used 10037K, committed 10176K, reserved 1114112K\n class space     used 1231K, committed 1280K, reserved 1048576K\n";
        assert_eq!(ler_heap(jdk25), (43667 * 1024, 253952 * 1024, 10037 * 1024));
        assert_eq!(ler_maximo("-XX:CICompilerCount=4 -XX:MaxHeapSize=2147483648 -XX:+UseG1GC"), 2147483648);
    }
}
