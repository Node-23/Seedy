/**
 * Os comandos que já vêm no Seedy (mockup 56). São o mesmo `.md` que o usuário escreve:
 * editar um deles copia o texto para `.seedy/comandos/` e a cópia passa a valer.
 */
export const COMANDOS_PRONTOS: Record<string, string> = {
  revisar: `---
descricao: o que mudou, antes do commit
somente-leitura: true
---
Revise o que mudou no projeto e ainda não foi commitado.

1. Veja os arquivos com git_estado e as mudanças com git_diff. Os arquivos novos (?) não aparecem no diff: leia-os.
2. Leia em volta do que mudou (quem chama, o que é chamado) antes de apontar um problema.
3. Procure, nesta ordem: erros de lógica e casos esquecidos (nulo, lista vazia, concorrência, transação), segurança (SQL montado com texto, falta de autorização, senha ou chave no código), quebra das regras de negócio e das instruções do projeto, e testes que faltam para o que mudou.

Responda com os problemas do mais grave para o mais leve, cada um com arquivo:linha, o que dá errado e em que situação, e a correção em uma frase. Aponte só o que você confirmou no código; sem elogios nem gosto pessoal. Se não houver nada, diga isso em uma linha. Não altere arquivos: o usuário escolhe o que corrigir.

$ARGUMENTS
`,
  testes: `---
descricao: testes unitários da classe aberta
argumento: classe
vazio: arquivo aberto
---
Crie ou complete os testes unitários de: $ARGUMENTS

1. Leia a classe e os testes que ela já tem. Leia também um ou dois testes do projeto para seguir o mesmo estilo: framework, mocks, nomes e pasta.
2. Se ela aplica regras de negócio, veja com regras_listar e regra_cenarios quais cenários estão sem teste.
3. Cubra o caminho feliz, cada erro que o código barra e os limites. Não repita um teste que já existe e não teste getters.
4. Confira o resultado verdadeiro de cada teste, não só que o método foi chamado.

Não mude a classe para o teste passar. Se um teste mostrar um defeito nela, pare e explique. Não acrescente dependência ao projeto sem perguntar.
`,
  endpoint: `---
descricao: cria do controller ao teste
argumento: o quê
---
Crie um endpoint para: $ARGUMENTS

1. Leia um controller parecido do projeto e o caminho dele até o banco, e siga o mesmo padrão: rota e verbo, DTOs, validação, tratamento de erros, segurança e camadas. Use o framework que o projeto já usa (Spring, JAX-RS, servlet...).
2. Reaproveite serviço, repositório e exceções que já existem antes de criar outros.
3. Se o pedido deixar em aberto uma regra de negócio que muda o resultado, pergunte antes de escrever.
4. Crie os testes no estilo dos que o projeto tem: o caminho feliz e cada erro.
5. Salve a requisição na janela de requisições HTTP com requisicoes_criar, com um corpo de exemplo que passe na validação.

No fim, diga a rota, os erros que ela devolve e o que o usuário ainda precisa fazer, se houver (migração, permissão, configuração).
`,
  explicar: `---
descricao: quem chama, banco e regras
argumento: classe
vazio: arquivo aberto
somente-leitura: true
---
Explique para quem vai dar manutenção: $ARGUMENTS

Leia o código e siga as chamadas nos dois sentidos antes de responder. Conte, nesta ordem e só o que se aplicar:

- para que serve, em uma ou duas frases, na linguagem do negócio;
- quem chama e o que dispara (tela, endpoint, job);
- o passo a passo do fluxo principal, com arquivo:linha;
- o que lê e grava no banco, e em que transação;
- as regras de negócio e o que acontece quando cada uma barra;
- o que surpreende ou é perigoso mexer.

Separe o que está no código do que é suposição sua. Não altere arquivos.
`,
};
