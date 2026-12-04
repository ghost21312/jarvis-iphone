# JARVIS no iPhone — instalação por sideload

O app novo (`apps/mobile`) é um IPA **sem assinatura**. Quem assina é o seu
instalador, o mesmo processo do app de academia: Scarlet, Sideloadly ou AltStore.

## 1. Baixar o IPA

- Pelo Safari do iPhone, abra a Release **`ipa-latest`** do repositório
  (GitHub → Releases → *JARVIS iPhone – build N*) e baixe `JARVIS.ipa`.
- O workflow `JARVIS iPhone (IPA)` (`.github/workflows/jarvis-ios.yml`) gera e
  republica essa Release a cada push que muda `apps/mobile`. Também dá para
  rodar manualmente em Actions → *JARVIS iPhone (IPA)* → *Run workflow*.
- Sem Release? Baixe o artefato `JARVIS-iPhone-sem-assinatura` da execução.

## 2. Instalar

| Instalador | Como |
|---|---|
| **Scarlet** | Compartilhar `JARVIS.ipa` → *Scarlet* (ou importar pelo app) → Instalar. |
| **Sideloadly** (PC) | Arrastar o IPA, informar seu Apple ID, *Start*. Assinatura grátis dura 7 dias: reinstale antes de vencer. |
| **AltStore / SideStore** | *My Apps* → `+` → escolher o IPA. |

Se aparecer "Desenvolvedor não confiável": Ajustes → Geral → VPN e Gerenciamento
de Dispositivos → confiar no perfil.

## 3. Parear com o Core

1. No PC, na pasta do Jarvis: `npm run cloud:pair`.
2. Copie o código de 16 caracteres (pode colar a linha inteira `PAIRING_CODE=...`).
3. Abra o JARVIS no iPhone, cole o código e toque em **Conectar**.
4. Permita o microfone na primeira chamada.

A sessão fica salva no aparelho. *Ajustes → Desconectar este iPhone* revoga a
sessão no Core.

## Atualizações

- **Interface** (telas, textos, correções do app): chega sozinha. Ao abrir, o
  app baixa a versão nova publicada pelo CI na branch `web` do repositório do
  app, confere o SHA-256 de cada arquivo e passa a usá-la na **próxima vez que
  abrir**. Se a versão nova não abrir direito, o app volta sozinho para a anterior.
- **Parte nativa** (áudio, plugins em Swift): precisa de IPA novo. O app mostra
  o aviso **"Atualização disponível"** com o botão **Atualizar** (abre o
  Scarlet com o IPA novo) e um botão para baixar o IPA no Safari, caso o
  Scarlet não abra pelo link.
- Ao mudar Swift, suba `JarvisNativeAPI` no `Info.plist` **e**
  `jarvisNativeApi` no `package.json` (um teste confere que estão iguais).

## O que funciona e o que não funciona em sideload

- ✅ Chamada de voz (Gemini Live nativo), conversa por texto, dispositivos
  (PC ligado/conectado), tarefas, memória, avisos.
- ❌ **Passkey / verificação forte de dono**: assinatura de sideload não leva
  *Associated Domains*. Ações que exigem prova forte de dono (ex.: mouse remoto)
  continuam bloqueadas pelo Core.
- ❌ **Notificações push (APNs)** e NFC: exigem conta paga da Apple.
- Reinstalar o IPA por cima mantém os dados e o pareamento.

## Desenvolvimento

```bash
cd apps/mobile
npm ci
npm test                # regras de presença, navegação, stream, erros
npm run build           # typecheck + vite
npm run mock-core       # Core simulado em http://127.0.0.1:8788 (use --pc-offline)
npm run screenshots     # capturas de tela contra o Core simulado
npx cap sync ios        # copia dist/ para o projeto Xcode (precisa de Mac para compilar)
```
