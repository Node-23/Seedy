//! Cobertura de testes: lê os relatórios XML do JaCoCo que o Maven e o Gradle deixam no
//! projeto (o Seedy roda os testes com o agente do JaCoCo sem mexer no pom.xml nem no
//! build.gradle). Aqui só se lê o que ficou; quem roda é a interface, como nos testes.

use regex::Regex;
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::UNIX_EPOCH;

/// Versão fixa do plugin do JaCoCo (Maven Central) usada para rodar os testes com cobertura.
pub const JACOCO_VERSAO: &str = "0.8.16";

#[derive(Serialize, Clone, Copy, Default, Debug, PartialEq)]
pub struct Contagem {
    pub cobertas: u32,
    pub total: u32,
}

impl Contagem {
    fn somar(&mut self, outra: Contagem) {
        self.cobertas += outra.cobertas;
        self.total += outra.total;
    }
}

/// Uma linha com código: `[número, estado, ramos que rodaram, ramos]`, estado 0 = não rodou,
/// 1 = rodou mas faltou ramo, 2 = coberta.
pub type Marca = [u32; 4];

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ArquivoCoberto {
    pub caminho: String,
    pub classe: String,
    pub pacote: String,
    pub linhas: Contagem,
    pub ramos: Contagem,
    pub marcas: Vec<Marca>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Relatorio {
    /// Quando o relatório mais novo foi gravado (ms desde 1970).
    pub gerado_em: u64,
    pub linhas: Contagem,
    pub ramos: Contagem,
    pub arquivos: Vec<ArquivoCoberto>,
}

fn atributo<'a>(texto: &'a str, nome: &str) -> Option<&'a str> {
    let inicio = texto.find(&format!("{nome}=\""))? + nome.len() + 2;
    let fim = texto[inicio..].find('"')? + inicio;
    Some(&texto[inicio..fim])
}

fn numero(texto: &str, nome: &str) -> u32 {
    atributo(texto, nome).and_then(|v| v.parse().ok()).unwrap_or(0)
}

/// Pastas onde o código de um módulo costuma ficar.
const RAIZES: &[&str] = &["src/main/java", "src/main/kotlin", "src/main/groovy", "src/main/scala", "src"];

fn achar_fonte(modulo: &Path, pacote: &str, nome: &str) -> Option<PathBuf> {
    RAIZES.iter().find_map(|r| {
        let mut p = modulo.to_path_buf();
        p.extend(r.split('/'));
        p.extend(pacote.split('/').filter(|s| !s.is_empty()));
        p.push(nome);
        p.is_file().then_some(p)
    })
}

/// Um `jacoco.xml`. `achar` devolve o caminho do fonte (pacote com `/`, nome do arquivo).
pub fn ler_jacoco(xml: &str, achar: impl Fn(&str, &str) -> Option<PathBuf>) -> Vec<ArquivoCoberto> {
    static TAG: OnceLock<Regex> = OnceLock::new();
    let re = TAG.get_or_init(|| Regex::new(r"<(/?)(package|sourcefile|class|line|counter)\b([^>]*?)/?>").unwrap());
    let mut saida = Vec::new();
    let mut pacote = String::new();
    let mut atual: Option<ArquivoCoberto> = None;
    let mut em_classe = false;
    for c in re.captures_iter(xml) {
        let fecha = !c[1].is_empty();
        let corpo = c.get(3).map_or("", |m| m.as_str());
        match (&c[2], fecha) {
            ("package", false) => pacote = atributo(corpo, "name").unwrap_or_default().to_string(),
            ("class", false) => em_classe = !c[0].ends_with("/>"),
            ("class", true) => em_classe = false,
            ("sourcefile", false) => {
                let nome = atributo(corpo, "name").unwrap_or_default();
                atual = achar(&pacote, nome).map(|caminho| ArquivoCoberto {
                    caminho: caminho.to_string_lossy().into_owned(),
                    classe: nome.rsplit_once('.').map_or(nome, |(a, _)| a).to_string(),
                    pacote: pacote.replace('/', "."),
                    linhas: Contagem::default(),
                    ramos: Contagem::default(),
                    marcas: Vec::new(),
                });
            }
            ("sourcefile", true) => saida.extend(atual.take()),
            ("line", false) => {
                if let Some(a) = atual.as_mut() {
                    let (mi, ci, mb, cb) = (numero(corpo, "mi"), numero(corpo, "ci"), numero(corpo, "mb"), numero(corpo, "cb"));
                    let estado = if ci == 0 { 0 } else if mb > 0 { 1 } else { 2 };
                    if mi + ci > 0 {
                        a.marcas.push([numero(corpo, "nr"), estado, cb, cb + mb]);
                    }
                }
            }
            ("counter", false) if !em_classe => {
                if let Some(a) = atual.as_mut() {
                    let n = Contagem { cobertas: numero(corpo, "covered"), total: numero(corpo, "covered") + numero(corpo, "missed") };
                    match atributo(corpo, "type") {
                        Some("LINE") => a.linhas = n,
                        Some("BRANCH") => a.ramos = n,
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    saida
}

/// Os relatórios de um módulo, do Maven (por módulo antes do agregado) e do Gradle.
fn relatorios_do_modulo(modulo: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = ["target/site/jacoco/jacoco.xml", "target/site/jacoco-aggregate/jacoco.xml"]
        .iter()
        .map(|r| r.split('/').fold(modulo.to_path_buf(), |p, s| p.join(s)))
        .filter(|p| p.is_file())
        .collect();
    let gradle = modulo.join("build").join("reports").join("jacoco");
    if let Ok(pastas) = fs::read_dir(&gradle) {
        for p in pastas.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_dir()) {
            if let Ok(arqs) = fs::read_dir(&p) {
                v.extend(arqs.filter_map(Result::ok).map(|e| e.path()).filter(|a| a.extension().is_some_and(|e| e == "xml")));
            }
        }
    }
    v
}

fn ler(raiz: &Path) -> Option<Relatorio> {
    let mut arquivos = Vec::new();
    let mut vistos = HashSet::new();
    let mut gerado_em = 0;
    for modulo in crate::testes::lista_de_modulos(raiz) {
        for rel in relatorios_do_modulo(&modulo) {
            let Ok(xml) = fs::read_to_string(&rel) else { continue };
            let quando = fs::metadata(&rel).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
            gerado_em = gerado_em.max(quando);
            // O agregado fica na pasta do pai, mas os fontes estão nos módulos.
            let achar = |pacote: &str, nome: &str| {
                achar_fonte(&modulo, pacote, nome).or_else(|| crate::testes::lista_de_modulos(raiz).iter().find_map(|m| achar_fonte(m, pacote, nome)))
            };
            for a in ler_jacoco(&xml, achar) {
                if vistos.insert(a.caminho.clone()) {
                    arquivos.push(a);
                }
            }
        }
    }
    if arquivos.is_empty() {
        return None;
    }
    let (mut linhas, mut ramos) = (Contagem::default(), Contagem::default());
    for a in &arquivos {
        linhas.somar(a.linhas);
        ramos.somar(a.ramos);
    }
    Some(Relatorio { gerado_em, linhas, ramos, arquivos })
}

/// A cobertura do último run (None: nenhum relatório do JaCoCo no projeto).
#[tauri::command]
pub async fn cobertura_ler(raiz: String) -> Result<Option<Relatorio>, String> {
    tauri::async_runtime::spawn_blocking(move || ler(Path::new(&raiz))).await.map_err(|e| e.to_string())
}

/// Script de inicialização do Gradle que liga o JaCoCo em todo projeto Java, com o XML ligado.
pub fn script_gradle() -> Result<PathBuf, String> {
    const SCRIPT: &str = "// Gerado pelo Seedy: liga o JaCoCo (com relatório XML) para rodar os testes com cobertura.
allprojects {
    plugins.withId('java') {
        apply plugin: 'jacoco'
        tasks.named('jacocoTestReport') { reports { xml.required = true } }
    }
}
";
    let caminho = crate::tema::pasta_config().join("cobertura.gradle");
    if fs::read_to_string(&caminho).ok().as_deref() != Some(SCRIPT) {
        fs::create_dir_all(caminho.parent().ok_or("pasta de configuração inválida")?).map_err(|e| e.to_string())?;
        fs::write(&caminho, SCRIPT).map_err(|e| e.to_string())?;
    }
    Ok(caminho)
}

#[cfg(test)]
mod testes {
    use super::*;

    const XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><!DOCTYPE report PUBLIC "-//JACOCO//DTD Report 1.1//EN" "report.dtd"><report name="feira"><sessioninfo id="x" start="1" dump="2"/><package name="com/mana/fair/service"><class name="com/mana/fair/service/FairService" sourcefilename="FairService.java"><method name="abertas" desc="()V" line="7"><counter type="LINE" missed="0" covered="2"/></method><counter type="LINE" missed="3" covered="9"/></class><sourcefile name="FairService.java"><line nr="7" mi="0" ci="3" mb="0" cb="0"/><line nr="13" mi="0" ci="6" mb="1" cb="3"/><line nr="19" mi="4" ci="0" mb="0" cb="0"/><counter type="INSTRUCTION" missed="4" covered="9"/><counter type="BRANCH" missed="1" covered="3"/><counter type="LINE" missed="1" covered="2"/></sourcefile><sourcefile name="Gerado.java"><line nr="1" mi="1" ci="0" mb="0" cb="0"/></sourcefile></package></report>"#;

    #[test]
    fn le_linhas_ramos_e_totais_por_arquivo() {
        let r = ler_jacoco(XML, |pacote, nome| (nome == "FairService.java").then(|| PathBuf::from(format!("{pacote}/{nome}"))));
        assert_eq!(r.len(), 1, "o fonte que não existe no projeto fica de fora");
        let a = &r[0];
        assert_eq!((a.classe.as_str(), a.pacote.as_str()), ("FairService", "com.mana.fair.service"));
        assert_eq!(a.marcas, vec![[7, 2, 0, 0], [13, 1, 3, 4], [19, 0, 0, 0]]);
        // Os contadores da classe (dentro de <class>) não sobrescrevem os do arquivo.
        assert_eq!(a.linhas, Contagem { cobertas: 2, total: 3 });
        assert_eq!(a.ramos, Contagem { cobertas: 3, total: 4 });
    }

    #[test]
    fn acha_o_fonte_nas_pastas_do_modulo() {
        let tmp = std::env::temp_dir().join(format!("seedy-cobertura-{}", std::process::id()));
        let pasta = tmp.join("src").join("main").join("java").join("com").join("x");
        fs::create_dir_all(&pasta).unwrap();
        fs::write(pasta.join("A.java"), "class A {}").unwrap();
        assert_eq!(achar_fonte(&tmp, "com/x", "A.java"), Some(pasta.join("A.java")));
        assert_eq!(achar_fonte(&tmp, "com/x", "B.java"), None);
        let _ = fs::remove_dir_all(&tmp);
    }
}
