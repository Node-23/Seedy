<p align="center">
  <img src="docs/design/marca/icone-1024.png" alt="Seedy logo" width="96">
</p>

<h1 align="center">Seedy</h1>

<p align="center">
  <b>A keyboard-driven IDE for Java, Angular and React.</b><br>
  Lightweight, with a look you control, for Windows and Linux.
</p>

<p align="center">
  <a href="https://github.com/Node-23/Seedy/releases/latest"><b>Download the latest version</b></a> ·
  <a href="docs/GUIA.md">Full guide (in Portuguese)</a> ·
  <a href="ROADMAP.md">Roadmap (in Portuguese)</a>
</p>

![Seedy editor with the file tree, a Java service and the AI panel](docs/prints/editor.png)

> The interface, the guide and the roadmap are in Brazilian Portuguese.

## Why Seedy

Seedy brings what you use every day on a Java web project (code, Git, database, application server,
containers, tests) into a single window, designed so you rarely need the mouse. Shortcuts follow
IntelliJ, the editor has a Vim mode, and there is no plugin system: every feature ships ready and
integrated.

Built with **Tauri 2 (Rust)**, **Angular** and **Monaco**.

## See it in action

One short video per feature, each under half a minute, narrated in Portuguese. Open an item to watch.

<details>
<summary><b>01</b> · Editor and Vim</summary>

https://github.com/user-attachments/assets/8ac45484-4ad7-4060-a20d-20e3cfb7ebc0

</details>

<details>
<summary><b>02</b> · The three searches</summary>

https://github.com/user-attachments/assets/77224974-f930-4676-b384-dd27410b7476

</details>

<details>
<summary><b>03</b> · Git</summary>

https://github.com/user-attachments/assets/67347a9c-bd1e-48b5-9bd1-362d9d884ade

</details>

<details>
<summary><b>04</b> · History as a film</summary>

https://github.com/user-attachments/assets/df59d219-94dc-4e7e-8549-fe654d8b5103

</details>

<details>
<summary><b>05</b> · Database</summary>

https://github.com/user-attachments/assets/9ea8cd58-2b45-41f3-a78a-456930847b80

</details>

<details>
<summary><b>06</b> · Application servers</summary>

https://github.com/user-attachments/assets/01bebac6-9fa6-4ffc-81d3-5c64e5c63b7c

</details>

<details>
<summary><b>07</b> · Debugger</summary>

https://github.com/user-attachments/assets/6cfed816-7696-465c-bf53-926b9221eca3

</details>

<details>
<summary><b>08</b> · Tests and coverage</summary>

https://github.com/user-attachments/assets/45e5a76e-798f-4b7b-bb10-4eba116dabfb

</details>

<details>
<summary><b>09</b> · JVM view</summary>

https://github.com/user-attachments/assets/5a8d0c0f-7525-4cb6-8986-35ad818fd882

</details>

<details>
<summary><b>10</b> · Understand the system</summary>

https://github.com/user-attachments/assets/4626a267-2281-48b1-bcf4-7f361dcc4a85

</details>

<details>
<summary><b>11</b> · Duplicated code</summary>

https://github.com/user-attachments/assets/39f103c9-39bb-46cc-b7fa-380976bb5b4a

</details>

<details>
<summary><b>12</b> · Containers</summary>

https://github.com/user-attachments/assets/70a83e1e-ca76-42ec-81be-6fc2e759c752

</details>

<details>
<summary><b>13</b> · HTTP requests</summary>

https://github.com/user-attachments/assets/c9c5dbb4-6ba1-4a03-bb55-630952d5c9da

</details>

<details>
<summary><b>14</b> · AI in the IDE</summary>

https://github.com/user-attachments/assets/c782a946-3d56-47fb-aa95-48d4a871940f

</details>

<details>
<summary><b>15</b> · Code completion</summary>

https://github.com/user-attachments/assets/6628644d-99e6-452c-ba5c-bd22b1048d31

</details>

<details>
<summary><b>16</b> · Terminal sessions</summary>

https://github.com/user-attachments/assets/65af19b0-cd7d-475f-bc2f-120df40da727

</details>

<details>
<summary><b>17</b> · Keyboard first</summary>

https://github.com/user-attachments/assets/1a9d507c-9a0a-4f85-bf89-4e2caa557e7b

</details>

## What it does

### Code

Monaco editor with **Vim mode**, split editor and Java intelligence through jdtls: errors as you type,
completion with automatic imports, go to definition, usages, rename and code generation. Angular,
React and TypeScript have a language server and Prettier. Syntax highlighting is discreet, in the
Alabaster style.

Three searches, as in IntelliJ: file (`Ctrl+P`), project (`Ctrl+Shift+F`) and replace
(`Ctrl+Shift+R`).

![File search with a code preview](docs/prints/busca.png)

### Database

PostgreSQL, MySQL and Oracle, with SSH tunnel, SQL console, autocomplete and passwords kept in the
system keyring. Production connections are highlighted.

![SQL console with the result in a grid](docs/prints/banco.png)

### Understand the system

The project architecture in blocks, the **business rules** found in the code (and which ones have a
test) and the path of a method, from the screen to the table. For Spring Boot, Java EE/Jakarta,
Struts and Angular.

![Architecture map by domain](docs/prints/arquitetura.png)

### Tests

Run everything, only what failed, or the class under the cursor; debug a single test and see which
rules each one covers. Run with coverage (JaCoCo, without touching `pom.xml` or `build.gradle`) to see
covered, partial and untested lines in the editor margin and the least covered classes first.

A JVM screen shows the threads of the running server or app (deadlocks, who holds which lock, the
stack with your code highlighted) and its memory (heap and the classes that keep growing between two
snapshots), through the JDK's `jcmd`. Its profile tab records 10 to 60 s of Java Flight Recorder
and shows the hottest methods (your code highlighted), who calls them and who allocates the most.

A duplicate-code screen finds blocks of 6+ lines repeated across Java, Kotlin, TS and JS (even with
renamed variables), side by side with what differs, and asks the AI to extract the common code.
The history film replays the project's commits as an animation, branch by branch, with merges,
a timeline and the files of each commit (by commit or grouped by day).

![Tests screen with a detailed failure](docs/prints/testes.png)

### And also

- **Git**: log with graph, commit with diff, 3-column merge, shelf, blame, and a GitHub account to
  clone, open pull requests and issues.
- **Servers**: JBoss/WildFly and Tomcat, with deploy, hot swap, log and debugging.
- **Debugger** for Java and the web, with conditional breakpoints, variables and console.
- **Containers**: the project's containers, the map of who talks to whom, logs and terminal, on
  this machine or on a server (VPS) over SSH, using your own SSH keys.
- **HTTP requests**: saved requests in `.seedy/requisicoes.http` (the `.http` format), sent to your
  local application, plus the Spring endpoints read from the code. The AI can create and send them for
  you.
- **Completion as you type (optional)**: ghost-text suggestions, from a model running on your computer
  (free, the code never leaves it) or through the Anthropic API. Seedy asks on first launch.
- **AI (optional)**: Claude inside the IDE, or Claude Code connected to it. Code changes arrive as a
  diff for you to accept or reject. Several AI agents can work at once, each in its own git worktree
  and branch; you review each diff and merge or discard it (API key mode).
- **Integrated terminal** with named sessions in groups (`␣ !`), saved in `.seedy/terminais.json` and
  restored with their previous output and a command to run on open (e.g. `claude --continue`); per-project TODO and bookmarks, `.env` variables, new project
  (Spring Boot, Java, Angular, React) and automatic updates.

### Keyboard first

Every action has a shortcut, and the menu (`Ctrl+Shift+Space`) lists them all. Shortcuts can be
changed.

![Shortcut menu](docs/prints/atalhos.png)

| Shortcut | Action |
|---|---|
| `Ctrl+P` | search file |
| `Ctrl+Shift+F` | search in project |
| `Alt+1` / `Alt+F12` | files / terminal |
| `Alt+9` / `Ctrl+K` | Git / commit |
| `Alt+Shift+D` | database |
| `Alt+Shift+T` | tests |
| `Alt+Shift+W` | parallel AI agents |
| `Alt+Shift+X` | duplicate code |
| `Alt+Shift+9` | history film |
| `Alt+A` | AI panel |
| `Alt+↑` / `Alt+↓` | add a cursor above / below |
| `Alt+click` | add or remove a cursor (`Esc` goes back to one) |
| `Alt+Shift+↑` / `Alt+Shift+↓` | move the line |
| `Alt+Shift+arrows` | move the open popup (or drag it by its title bar) |
| `Alt+Shift+O` | switch project (open and recent ones) |
| right click or `Menu` key | context menu of the item, always with "send to the AI" |
| `Alt+Shift+E` | HTTP requests (saved in `.seedy/requisicoes.http`) |
| `Ctrl+,` | settings |

The theme (colors, fonts and shapes) is a JSON file you edit and see change instantly.

## Install

Download from [**Releases**](https://github.com/Node-23/Seedy/releases/latest):

| System | File | Updates itself |
|---|---|---|
| Windows 10/11 | `Seedy_x.y.z_x64-setup.exe` (recommended) | yes |
| Windows, no install | `Seedy_x.y.z_x64_portable.exe` | no |
| Linux | `.AppImage` (recommended) | yes |
| Linux (packages) | `.deb` or `.rpm` | no |

The Windows installer is not signed, so SmartScreen may warn you. Every release ships a
`SHA256SUMS.txt` so you can verify your download.

### What else you need

- **Git**, for the Git screens.
- **JDK 25 or newer**, for Java intelligence ([Adoptium](https://adoptium.net)). It is only used to
  run jdtls: your project keeps compiling with its own version.
- **Node.js**, for Angular and React projects.
- **Docker**, for the containers screen; **Oracle Instant Client**, only for Oracle connections.

The first time you open a Java project, Seedy downloads jdtls by itself, along with Lombok, so Lombok projects show no false errors.

## Privacy

Seedy has no telemetry. It uses the network to check for updates on GitHub, to download the tools it
needs and for whatever you ask of it (GitHub, databases, AI). With the AI, what you send in the chat
and what it reads from the project goes to Anthropic. Local completion sends nothing; completion
through the API sends the snippet around the cursor (never from files such as `.env` and keys).

If Seedy itself crashes, you can send the report for analysis: it only leaves when you press the
button, you can see the text first, and passwords and your user name are masked.

## Build from source

Needs Node.js 20+, stable Rust and the [Tauri](https://tauri.app/start/prerequisites/) libraries.

```bash
npm install
npm run dev          # opens in development mode
npm run empacotar    # builds the installers
```

Details and tests are in the [guide](docs/GUIA.md#compilar-e-testar).

## Project status

Personal project under active development. Bug reports and suggestions are welcome in the
[issues](https://github.com/Node-23/Seedy/issues).

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md): free use, study and modification for **non-commercial**
purposes. Commercial use is not allowed.

Copyright (c) 2026 Matheus Vinicius Linhares.
