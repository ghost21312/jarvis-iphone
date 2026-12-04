/**
 * Navegação por voz/texto: só comandos EXPLÍCITOS de abrir uma tela do app.
 * Qualquer outra frase segue para o Core (ex.: "abre o Spotify" é ação no PC).
 */
export type Tab = 'home' | 'chat' | 'devices' | 'more'
export type Page = 'tasks' | 'memory' | 'notifications' | 'settings'
export type Destination = { tab: Tab; page?: Page }

const SCREENS: [RegExp, Destination][] = [
  [/^(dispositivos|aparelhos|status do pc|tela de dispositivos)$/, { tab: 'devices' }],
  [/^(tarefas|minhas tarefas|lista de tarefas)$/, { tab: 'more', page: 'tasks' }],
  [/^(memorias|memoria|minhas memorias)$/, { tab: 'more', page: 'memory' }],
  [/^(notificacoes|avisos|alertas)$/, { tab: 'more', page: 'notifications' }],
  [/^(ajustes|configuracoes|configuracao)$/, { tab: 'more', page: 'settings' }],
  [/^(painel|status|resumo)$/, { tab: 'home' }],
  [/^(inicio|tela inicial|conversa|chat|historico)$/, { tab: 'chat' }],
]

const strip = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[.,!?;:]/g, ' ').replace(/\s+/g, ' ').trim()

export function appDestination(text: string): Destination | null {
  const clean = strip(text).replace(/^(jarvis|ei jarvis|ok jarvis)\s+/, '')
  const match = /^(?:me\s+)?(?:abre|abra|abrir|mostra|mostre|mostrar|vai para|ir para|volta para|voltar para)\s+(?:(?:a|o|as|os|minha|minhas)\s+)?(?:(?:tela|aba|pagina|painel)\s+)?(?:(?:de|do|da|das|dos)\s+)?(.+)$/.exec(clean)
  if (!match) return null
  const target = match[1].replace(/\s+(ai|aqui|pra mim|para mim|por favor)$/g, '').trim()
  for (const [pattern, destination] of SCREENS) if (pattern.test(target)) return destination
  return null
}
