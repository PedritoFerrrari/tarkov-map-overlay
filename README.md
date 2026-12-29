# Tarkov Map Overlay

Um overlay externo e *read-only* para **Escape from Tarkov**, desenvolvido com **Tauri**, **Rust** e **React/TypeScript**.

## O que é o projeto?

Este é um mapa overlay que roda de forma independente do processo do jogo. Ele é **seguro contra anti-cheat (BattlEye)** pois não realiza leitura de memória nem injeção de código. A localização do jogador é obtida através do monitoramento da pasta de screenshots do jogo, onde o Tarkov salva metadados de posição e rotação no nome do arquivo ao pressionar a tecla de screenshot (padrão `Print Screen`).

## Funcionalidades Atuais

- 🛰️ **Screenshot Watcher**: Monitora a pasta `Documentos/Escape from Tarkov/Screenshots` e atualiza a posição a cada print. Se a pasta ainda não existe, continua esperando por ela. Opcionalmente apaga cada print depois de ler a posição (desligado por padrão).
- 📐 **Conversão de Coordenadas**: Faz o parse de posição (X, Y, Z) e rotação (Yaw) a partir do nome do arquivo e projeta no SVG com a mesma calibração do tarkov.dev.
- 🏢 **Andares**: Pela altura (Y), mostra só o andar em que o jogador está, com o térreo esbatido por baixo.
- 🧭 **Mapa automático**: Lê o log do jogo (`Logs/.../application_000.log`) e troca para o mapa do raid quando ele carrega. A pasta é procurada nas instalações padrão (BSG launcher e Steam); se não for encontrada, dá para indicar no HUD.
- 🚪 **Extrações e transits**: Mostrados no mapa, com filtro por facção (todas, PMC, Scav, ocultas).
- ⏱️ **Idade da posição**: A seta esmaece com o tempo e mostra "há X" quando a posição tem mais de 15 s.
- 🪟 **Overlay Transparente**: Janela sem bordas e sempre no topo.
- 🖱️ **Click-Through (F9)**: Atalho global para alternar entre interagir com o mapa ou deixar os cliques passarem para o jogo. Quando está ligado, aparece um aviso no canto.
- 🗺️ **Integração Tarkov.dev**: Missões, mapas e extrações vêm da API JSON do `tarkov.dev` (`json.tarkov.dev`), com cache local para quando não houver rede.
- 💾 **Preferências salvas**: Mapa, zoom, opacidade, modo radar, posição da janela e opções do HUD ficam salvos entre aberturas.
- 🧪 **Mock**: O botão Mock do HUD simula um print num ponto do mapa selecionado, para testar sem abrir o jogo.

## Pré-requisitos

- [Node.js](https://nodejs.org/) (LTS recomendado)
- [Rust](https://www.rust-lang.org/tools/install)
- No Linux: Dependências do Tauri (webkit2gtk, libayatana-appindicator, etc).

## Como Rodar

### Desenvolvimento

1. Instale as dependências:
   ```bash
   npm install
   ```
2. Inicie o ambiente de desenvolvimento:
   ```bash
   npm run tauri dev
   ```

### Gerar Build (Windows .exe)

Para gerar o executável final otimizado:
```bash
npm run tauri build
```
O executável será gerado em `src-tauri/target/release/bundle/`.

### Testes

```bash
npm test                         # frontend (vitest): calibração, andares, API, SVG
cd src-tauri && cargo test       # Rust: nomes dos prints, log do jogo, cache da API
```

### Atualizar os dados dos mapas

Bounds, rotações e andares vêm do `maps.json` do tarkov.dev e ficam em `src/data/mapData.generated.ts`:

```bash
npm run update-maps                  # regenera o arquivo e avisa se algum SVG local estiver diferente do upstream
npm run update-maps -- --update-svgs # também baixa os SVGs novos para public/maps
```

## Atalhos

- **F9**: Alterna o modo "Click-through" (permite ou bloqueia a interação do mouse com o overlay).
- **H**: Abre/fecha o HUD.
- **Esc**: Fecha o HUD e a lista de missões.
