# Tarkov Map Overlay

Um overlay externo e *read-only* para **Escape from Tarkov**, desenvolvido com **Tauri**, **Rust** e **React/TypeScript**.

## O que é o projeto?

Este é um mapa overlay que roda de forma independente do processo do jogo. Ele é **seguro contra anti-cheat (BattlEye)** pois não realiza leitura de memória nem injeção de código. A localização do jogador é obtida através do monitoramento da pasta de screenshots do jogo, onde o Tarkov salva metadados de posição e rotação no nome do arquivo ao pressionar a tecla de screenshot (padrão `Print Screen`).

## Funcionalidades Atuais

- 🛰️ **Screenshot Watcher**: Monitora automaticamente a pasta de screenshots do EFT para atualizar a posição em tempo real.
- 📐 **Conversão de Coordenadas**: Faz o parse automático de posição (X, Y, Z) e rotação (Yaw) a partir dos nomes dos arquivos.
- 🪟 **Overlay Transparente**: Janela sem bordas e sempre no topo.
- 🖱️ **Click-Through (F9)**: Atalho global para alternar entre interagir com o mapa ou permitir que cliques passem diretamente para o jogo.
- 🗺️ **Integração Tarkov.dev**: Consome a API GraphQL do `tarkov.dev` para listar objetivos de missões no mapa.
- 🧪 **Mock System**: Comando interno para gerar screenshots falsos e testar o sistema sem precisar abrir o jogo.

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

## Atalhos

- **F9**: Alterna o modo "Click-through" (permite ou bloqueia a interação do mouse com o overlay).
