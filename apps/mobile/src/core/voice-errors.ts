/** Erros crus do navegador/SDK viram mensagens úteis. */
export function friendlyVoiceError(raw: string): string {
  if (!raw) return ''
  if (/failed to fetch|load failed|networkerror|network request failed/i.test(raw)) return 'Sem conexão com o Jarvis Core. Verifique a internet e toque em Religar.'
  if (/notallowed|permission|denied/i.test(raw)) return 'O microfone está bloqueado. Libere em Ajustes do iPhone › JARVIS › Microfone.'
  if (/cloudflare_free_tier_limit|503/i.test(raw)) return 'O Core atingiu o limite diário do plano gratuito. A voz volta após o reset.'
  if (/401|unauthori/i.test(raw)) return 'Sessão expirada. Pareie o iPhone novamente.'
  return raw
}
