/** Recursos nativos opcionais: no navegador (desenvolvimento) tudo vira no-op. */
import { Capacitor } from '@capacitor/core'

export const isNativeApp = () => Capacitor.isNativePlatform()

export async function haptic(kind: 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error' = 'light') {
  if (!isNativeApp()) return
  try {
    const { Haptics, ImpactStyle, NotificationType } = await import('@capacitor/haptics')
    if (kind === 'success' || kind === 'warning' || kind === 'error') {
      await Haptics.notification({ type: kind === 'success' ? NotificationType.Success : kind === 'warning' ? NotificationType.Warning : NotificationType.Error })
    } else {
      await Haptics.impact({ style: kind === 'heavy' ? ImpactStyle.Heavy : kind === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light })
    }
  } catch { /* háptico é cosmético */ }
}

export async function keepAwake(on: boolean) {
  if (!isNativeApp()) return
  try {
    const { KeepAwake } = await import('@capacitor-community/keep-awake')
    if (on) await KeepAwake.keepAwake(); else await KeepAwake.allowSleep()
  } catch { /* opcional */ }
}

export async function setupStatusBar() {
  if (!isNativeApp()) return
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar')
    await StatusBar.setStyle({ style: Style.Dark })
    await StatusBar.setOverlaysWebView({ overlay: true })
  } catch { /* opcional */ }
}

/** Avisa quando o app volta para frente (ex.: para atualizar status do PC na hora). */
export async function onResume(callback: () => void): Promise<() => void> {
  const onVisible = () => { if (!document.hidden) callback() }
  document.addEventListener('visibilitychange', onVisible)
  let remove: (() => void) | null = null
  if (isNativeApp()) {
    try {
      const { App } = await import('@capacitor/app')
      const handle = await App.addListener('resume', callback)
      remove = () => { void handle.remove() }
    } catch { /* opcional */ }
  }
  return () => { document.removeEventListener('visibilitychange', onVisible); remove?.() }
}

/** Diagnóstico de rota de áudio do plugin nativo (fone, alto-falante, buffer). */
export async function voiceRoute(): Promise<string> {
  const native = (window as any).Capacitor?.Plugins?.JarvisNative
  if (!native?.voiceDiagnostics) return ''
  const diag = await native.voiceDiagnostics().catch(() => null)
  if (!diag) return ''
  const route = String(diag.route || '')
  const buffer = Number(diag.ioBufferDurationMs || 0)
  return [route, buffer ? `${buffer} ms` : ''].filter(Boolean).join(' · ')
}
