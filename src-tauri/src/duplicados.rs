//! Código duplicado (mockup 62): trechos de 6 linhas ou mais que se repetem no projeto, mesmo com
//! nomes de variáveis diferentes. Cada linha vira uma sequência de tokens em que os nomes em
//! minúscula (variáveis, métodos) e os textos entre aspas ficam iguais; tipos, palavras-chave e
//! números continuam como estão. Janelas de linhas iguais viram trechos, e os trechos com o mesmo
//! conteúdo, um grupo.

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;

use crate::busca::{percorrer, relativo};

/// Linhas com conteúdo (sem as de só `}` ou comentário) que um trecho precisa ter.
const MIN_LINHAS: usize = 6;
/// Tokens que um trecho precisa ter: corta os getters e os blocos de chaves.
const MIN_TOKENS: usize = 45;
/// Uma janela que aparece mais vezes que isso é boilerplate (gerado, mapeamento repetitivo).
const MAX_REPETICOES: usize = 40;
const MAX_TAMANHO: u64 = 400 * 1024;

const PALAVRAS: &[&str] = &[
    "abstract", "as", "async", "await", "boolean", "break", "byte", "case", "catch", "char", "class", "const", "continue", "default", "do",
    "double", "else", "enum", "export", "extends", "false", "final", "finally", "float", "for", "fun", "function", "if", "implements",
    "import", "in", "instanceof", "int", "interface", "is", "let", "long", "new", "null", "object", "override", "package", "private",
    "protected", "public", "return", "short", "static", "super", "switch", "synchronized", "this", "throw", "throws", "true", "try",
    "typeof", "val", "var", "void", "when", "while", "yield", "undefined", "readonly",
];

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Ocorrencia {
    pub caminho: String,
    pub relativo: String,
    pub inicio: u32,
    pub fim: u32,
    /// As linhas com conteúdo do trecho (as que se comparam lado a lado).
    pub linhas: Vec<u32>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GrupoDuplicado {
    /// Linhas com conteúdo do trecho.
    pub linhas: u32,
    pub ocorrencias: Vec<Ocorrencia>,
    /// O texto não é idêntico (só os nomes mudam).
    pub quase_iguais: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Duplicados {
    pub grupos: Vec<GrupoDuplicado>,
    pub arquivos: u32,
    pub linhas_repetidas: u32,
}

struct Linha {
    numero: u32,
    hash: u64,
    tokens: usize,
    texto: String,
}

struct Arquivo {
    caminho: String,
    relativo: String,
    linhas: Vec<Linha>,
}

fn e_codigo(rel: &str) -> bool {
    let nome = rel.rsplit('/').next().unwrap_or(rel);
    let ext = nome.rsplit_once('.').map_or("", |(_, e)| e);
    if !matches!(ext, "java" | "kt" | "ts" | "tsx" | "js" | "jsx") {
        return false;
    }
    let base = nome.split('.').next().unwrap_or(nome);
    let teste = rel.contains("/test/") || rel.starts_with("test/") || rel.contains("/__tests__/") || base.ends_with("Test") || base.ends_with("Tests") || base.ends_with("IT")
        || nome.contains(".spec.") || nome.contains(".test.");
    let gerado = nome.ends_with(".min.js") || nome.ends_with(".d.ts") || rel.contains("/generated/") || rel.contains("/vendor/") || rel.contains("/dist/");
    !teste && !gerado
}

/// Tokens de uma linha já sem comentários: nomes em minúscula viram `$`, textos viram `"`.
fn tokens(linha: &str) -> Vec<String> {
    let mut v = Vec::new();
    let cs: Vec<char> = linha.chars().collect();
    let mut i = 0;
    while i < cs.len() {
        let c = cs[i];
        if c.is_whitespace() {
            i += 1;
        } else if c == '"' || c == '\'' || c == '`' {
            let fim = c;
            i += 1;
            while i < cs.len() && cs[i] != fim {
                if cs[i] == '\\' {
                    i += 1;
                }
                i += 1;
            }
            i += 1;
            v.push("\"".into());
        } else if c.is_alphabetic() || c == '_' || c == '$' {
            let ini = i;
            while i < cs.len() && (cs[i].is_alphanumeric() || cs[i] == '_' || cs[i] == '$') {
                i += 1;
            }
            let p: String = cs[ini..i].iter().collect();
            let minuscula = p.chars().next().is_some_and(|c| c.is_lowercase() || c == '_');
            v.push(if minuscula && !PALAVRAS.contains(&p.as_str()) { "$".into() } else { p });
        } else if c.is_ascii_digit() {
            let ini = i;
            while i < cs.len() && (cs[i].is_alphanumeric() || cs[i] == '.' || cs[i] == '_') {
                i += 1;
            }
            v.push(cs[ini..i].iter().collect());
        } else {
            v.push(c.to_string());
            i += 1;
        }
    }
    v
}

/// As linhas com conteúdo, sem comentários, imports e linhas de só pontuação.
fn ler_linhas(texto: &str) -> Vec<Linha> {
    let mut saida = Vec::new();
    let mut em_bloco = false;
    for (n, bruta) in texto.lines().enumerate() {
        let mut l = String::new();
        let mut resto = bruta;
        loop {
            if em_bloco {
                match resto.find("*/") {
                    Some(p) => {
                        resto = &resto[p + 2..];
                        em_bloco = false;
                    }
                    None => break,
                }
            } else {
                let bloco = resto.find("/*");
                let linha = resto.find("//").filter(|p| !resto[..*p].ends_with(':')); // `http://` num texto
                match (bloco, linha) {
                    (Some(b), l2) if l2.is_none_or(|x| b < x) => {
                        l.push_str(&resto[..b]);
                        resto = &resto[b + 2..];
                        em_bloco = true;
                    }
                    (_, Some(x)) => {
                        l.push_str(&resto[..x]);
                        break;
                    }
                    _ => {
                        l.push_str(resto);
                        break;
                    }
                }
            }
        }
        let t = l.trim();
        if t.is_empty() || t.starts_with("import ") || t.starts_with("package ") || t.starts_with('@') && !t.contains('(') {
            continue;
        }
        let tk = tokens(t);
        if tk.iter().all(|x| x.len() == 1 && !x.chars().next().is_some_and(char::is_alphanumeric) && x != "$" && x != "\"") {
            continue; // `}`, `});`, `{`
        }
        let mut h = DefaultHasher::new();
        tk.hash(&mut h);
        saida.push(Linha { numero: n as u32 + 1, hash: h.finish(), tokens: tk.len(), texto: t.to_string() });
    }
    saida
}

fn hash_da_janela(linhas: &[Linha]) -> u64 {
    let mut h = DefaultHasher::new();
    for l in linhas {
        l.hash.hash(&mut h);
    }
    h.finish()
}

fn achar(arquivos: &[Arquivo]) -> Vec<GrupoDuplicado> {
    // Janela de MIN_LINHAS linhas → onde aparece.
    let mut janelas: HashMap<u64, Vec<(usize, usize)>> = HashMap::new();
    for (a, arq) in arquivos.iter().enumerate() {
        for i in 0..arq.linhas.len().saturating_sub(MIN_LINHAS - 1) {
            janelas.entry(hash_da_janela(&arq.linhas[i..i + MIN_LINHAS])).or_default().push((a, i));
        }
    }
    // Pares de trechos, estendidos até onde as linhas continuam iguais.
    let mut trechos: HashMap<u64, (usize, HashSet<(usize, usize)>)> = HashMap::new();
    let igual = |a: usize, i: usize, b: usize, j: usize| arquivos[a].linhas.get(i).zip(arquivos[b].linhas.get(j)).is_some_and(|(x, y)| x.hash == y.hash);
    for lugares in janelas.values().filter(|l| l.len() > 1 && l.len() <= MAX_REPETICOES) {
        for (x, &(a, i)) in lugares.iter().enumerate() {
            for &(b, j) in &lugares[x + 1..] {
                // Já coberto pelo par que começa uma linha antes.
                if i > 0 && j > 0 && igual(a, i - 1, b, j - 1) {
                    continue;
                }
                let mut n = MIN_LINHAS;
                while igual(a, i + n, b, j + n) && (a != b || i + n < j) {
                    n += 1;
                }
                // No mesmo arquivo, os dois trechos não podem se sobrepor.
                if a == b && i + n > j {
                    continue;
                }
                let faixa = &arquivos[a].linhas[i..i + n];
                if faixa.iter().map(|l| l.tokens).sum::<usize>() < MIN_TOKENS {
                    continue;
                }
                let e = trechos.entry(hash_da_janela(faixa)).or_insert((n, HashSet::new()));
                e.1.insert((a, i));
                e.1.insert((b, j));
            }
        }
    }
    let ocorrencia = |a: usize, i: usize, n: usize| {
        let ls = &arquivos[a].linhas[i..i + n];
        Ocorrencia {
            caminho: arquivos[a].caminho.clone(),
            relativo: arquivos[a].relativo.clone(),
            inicio: ls[0].numero,
            fim: ls[n - 1].numero,
            linhas: ls.iter().map(|l| l.numero).collect(),
        }
    };
    let mut grupos: Vec<(usize, Vec<(usize, usize)>)> = trechos.into_values().map(|(n, l)| {
        let mut v: Vec<_> = l.into_iter().collect();
        v.sort();
        (n, v)
    }).collect();
    grupos.sort_by(|x, y| y.0.cmp(&x.0).then_with(|| y.1.len().cmp(&x.1.len())).then_with(|| x.1.cmp(&y.1)));
    // Um trecho menor cujos lugares já estão todos dentro de um grupo maior não aparece de novo.
    let mut cobertos: Vec<(usize, usize, usize)> = Vec::new();
    let mut saida = Vec::new();
    for (n, lugares) in grupos {
        let dentro = |&(a, i): &(usize, usize)| cobertos.iter().any(|&(b, ini, fim)| a == b && i >= ini && i + n <= fim);
        if lugares.iter().all(dentro) {
            continue;
        }
        for &(a, i) in &lugares {
            cobertos.push((a, i, i + n));
        }
        let textos: HashSet<Vec<&str>> = lugares.iter().map(|&(a, i)| arquivos[a].linhas[i..i + n].iter().map(|l| l.texto.as_str()).collect()).collect();
        saida.push(GrupoDuplicado { linhas: n as u32, quase_iguais: textos.len() > 1, ocorrencias: lugares.iter().map(|&(a, i)| ocorrencia(a, i, n)).collect() });
    }
    saida.truncate(300);
    saida
}

fn procurar(raiz: &Path) -> Duplicados {
    let mut arquivos = Vec::new();
    for e in percorrer(raiz, None) {
        let rel = relativo(raiz, e.path());
        if !e_codigo(&rel) || e.metadata().map_or(true, |m| m.len() > MAX_TAMANHO) {
            continue;
        }
        let Ok(texto) = fs::read_to_string(e.path()) else { continue };
        arquivos.push(Arquivo { caminho: e.path().to_string_lossy().into_owned(), relativo: rel, linhas: ler_linhas(&texto) });
    }
    arquivos.sort_by(|a, b| a.relativo.cmp(&b.relativo));
    let grupos = achar(&arquivos);
    let linhas_repetidas = grupos.iter().map(|g| g.linhas * (g.ocorrencias.len() as u32 - 1)).sum();
    Duplicados { grupos, arquivos: arquivos.len() as u32, linhas_repetidas }
}

#[tauri::command]
pub async fn duplicados_achar(raiz: String) -> Result<Duplicados, String> {
    tauri::async_runtime::spawn_blocking(move || procurar(Path::new(&raiz))).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod testes {
    use super::*;

    fn arq(rel: &str, texto: &str) -> Arquivo {
        Arquivo { caminho: rel.into(), relativo: rel.into(), linhas: ler_linhas(texto) }
    }

    const A: &str = "package x;\nimport java.math.BigDecimal;\n\npublic class RelatorioService {\n    public BigDecimal totalDaFeira(long feiraId) {\n        BigDecimal total = BigDecimal.ZERO; // soma\n        for (Reserva r : reservas.daFeira(feiraId)) {\n            if (r.status() == Status.PAGA) {\n                BigDecimal taxa = r.valor().multiply(TAXA);\n                total = total.add(r.valor().subtract(taxa));\n            }\n        }\n        return total.setScale(2, RoundingMode.HALF_UP);\n    }\n}\n";
    const B: &str = "package y;\n\npublic class RepasseService {\n    /* calcula\n       o repasse */\n    public BigDecimal repasse(long feiranteId) {\n        BigDecimal soma = BigDecimal.ZERO;\n        for (Reserva r : reservas.doFeirante(feiranteId)) {\n            if (r.status() == Status.PAGA) {\n                BigDecimal taxa = r.valor().multiply(TAXA);\n                soma = soma.add(r.valor().subtract(taxa));\n            }\n        }\n        return soma.setScale(2, RoundingMode.HALF_UP);\n    }\n}\n";

    #[test]
    fn acha_o_mesmo_trecho_com_nomes_diferentes() {
        let grupos = achar(&[arq("a/RelatorioService.java", A), arq("b/RepasseService.java", B)]);
        assert_eq!(grupos.len(), 1, "{grupos:?}");
        let g = &grupos[0];
        assert!(g.quase_iguais);
        assert_eq!(g.ocorrencias.len(), 2);
        assert_eq!(g.linhas, 7);
        assert_eq!((g.ocorrencias[0].inicio, g.ocorrencias[0].fim), (5, 13));
        assert_eq!((g.ocorrencias[1].inicio, g.ocorrencias[1].fim), (6, 14));
        assert_eq!(g.ocorrencias[1].linhas.len(), 7, "as linhas de só `}}` não contam");
    }

    #[test]
    fn trecho_pequeno_ou_diferente_nao_conta() {
        let c = "class C {\n  int soma(int a, int b) {\n    return a + b;\n  }\n}\n";
        assert!(achar(&[arq("C.java", c), arq("D.java", c)]).is_empty());
        // Nomes de método também viram `$`; o que muda é a estrutura (o `if` virou `while`).
        let outro = B.replace("if (r.status() == Status.PAGA) {", "while (r != null) {");
        assert!(achar(&[arq("A.java", A), arq("B.java", &outro)]).is_empty());
    }

    #[test]
    fn tres_lugares_viram_um_grupo_so() {
        let grupos = achar(&[arq("A.java", A), arq("B.java", B), arq("C.java", &A.replace("RelatorioService", "Outro"))]);
        assert_eq!(grupos.len(), 1);
        assert_eq!(grupos[0].ocorrencias.len(), 3);
    }

    #[test]
    fn so_codigo_e_sem_testes() {
        assert!(e_codigo("src/main/java/x/A.java"));
        assert!(e_codigo("web/app/lista.component.ts"));
        assert!(!e_codigo("src/test/java/x/ATest.java"));
        assert!(!e_codigo("src/main/java/x/ATest.java"));
        assert!(!e_codigo("web/app/lista.component.spec.ts"));
        assert!(!e_codigo("pom.xml"));
        assert!(!e_codigo("web/types.d.ts"));
    }

    #[test]
    fn tokens_trocam_nomes_e_textos() {
        assert_eq!(tokens("total = total.add(\"x\", 2);"), vec!["$", "=", "$", ".", "$", "(", "\"", ",", "2", ")", ";"]);
        assert_eq!(tokens("return new Foo(this);"), vec!["return", "new", "Foo", "(", "this", ")", ";"]);
    }
}
