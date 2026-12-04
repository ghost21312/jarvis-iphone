export type HudDestination = 'home' | 'settings' | 'tasks' | 'memory' | 'chat' | 'history' | 'mouse'

/** Only explicit, single navigation commands. Never infer destructive actions. */
export function hudDestination(input: string): HudDestination | null {
  const text = input.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[.,!?;:]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^jarvis\s+/, '').replace(/^(?:por favor|pode)\s+/, '')
    .replace(/\s+(?:ai|aqui|por favor|pra mim|para mim)$/, '').trim()
  if (/^(?:fecha|feche|fechar|esconde|esconda) (?:o |a |os |as )?(?:painel|paineis|aba|ajustes|configuracoes|tarefas|memoria|historico)$/.test(text)
    || /^(?:volta|volte|voltar) (?:para |pra |a )?(?:o |a )?(?:inicio|tela inicial|jarvis)$/.test(text)) return 'home'
  const command = text.match(/^(?:abre|abra|abrir|mostra|mostre|mostrar|exibe|exiba|exibir) (?:o |a |os |as |minhas |meus )?(?:(?:aba|painel|tela) (?:de |do |da |dos |das ))?(.+)$/)
  if (!command) return null
  const targets: Record<string, HudDestination> = { ajustes:'settings', configuracoes:'settings', tarefas:'tasks', atividades:'tasks', memoria:'memory', memorias:'memory', conversa:'chat', chat:'chat', transcricao:'chat', historico:'history', conversas:'history', 'mouse remoto':'mouse' }
  return targets[command[1]] ?? null
}
