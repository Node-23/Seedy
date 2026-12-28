//! Agentes de IA em paralelo: cada um trabalha numa cópia do projeto (um `git worktree` numa branch
//! própria), fora da pasta do usuário. Aqui só fica onde essas cópias moram; o git roda pelo comando
//! `git` comum e o laço da IA fica na interface.

use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// `<config>/agentes/<nome do projeto>-<8 dígitos do caminho>`: projetos com o mesmo nome não se misturam.
fn pasta_do_projeto(base: &Path, raiz: &str) -> PathBuf {
    let normal = raiz.trim_end_matches(['/', '\\']).replace('\\', "/").to_lowercase();
    let hash = Sha256::digest(normal.as_bytes());
    let digitos: String = hash.iter().take(4).map(|b| format!("{b:02x}")).collect();
    let nome: String = Path::new(raiz.trim_end_matches(['/', '\\']))
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase().chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect())
        .unwrap_or_else(|| "projeto".into());
    base.join("agentes").join(format!("{nome}-{digitos}"))
}

/// A pasta das cópias e do `agentes.json` deste projeto (criada se faltar).
#[tauri::command]
pub fn agentes_pasta(raiz: String) -> Result<String, String> {
    let pasta = pasta_do_projeto(&crate::tema::pasta_config(), &raiz);
    std::fs::create_dir_all(&pasta).map_err(|e| format!("não consegui criar {}: {e}", pasta.display()))?;
    Ok(pasta.to_string_lossy().into_owned())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn a_pasta_tem_o_nome_do_projeto_e_nao_depende_da_barra() {
        let base = Path::new("cfg");
        let a = pasta_do_projeto(base, "C:\\Projetos\\Feira Verde\\");
        let b = pasta_do_projeto(base, "c:/projetos/feira verde");
        assert_eq!(a, b);
        let nome = a.file_name().unwrap().to_string_lossy().into_owned();
        assert!(nome.starts_with("feira-verde-"), "{nome}");
        assert_eq!(nome.len(), "feira-verde-".len() + 8);
        assert_ne!(a, pasta_do_projeto(base, "/outro/Feira Verde"));
    }
}
