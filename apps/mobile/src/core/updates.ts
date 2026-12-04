/**
 * Atualizações do app.
 *
 * - Interface (telas, textos, correções em TypeScript): chega sozinha. O lado
 *   nativo baixa a versão nova publicada pelo CI, confere cada arquivo e usa na
 *   próxima abertura (ver JarvisBridgeViewController.swift).
 * - Parte nativa (Swift: áudio, plugins): precisa de IPA novo. Aqui o app
 *   compara com o latest.json publicado pelo CI e mostra o aviso "Atualizar".
 */
export const UPDATE_ROOT = 'https://raw.githubusercontent.com/ghost21312/jarvis-iphone/web/'
export const DISMISS_KEY = 'jarvis.mobile.update-dismissed'

export type Latest = { version: string; build: number; nativeApi: number; ipaUrl: string; notes?: string }
export type Installed = { version: string; build: number; nativeApi: number; webBuild: string }

const plugin = () => (window as any).Capacitor?.Plugins?.JarvisNative

export async function installedApp(): Promise<Installed | null> {
  const native = plugin()
  if (!(window as any).Capacitor?.isNativePlatform?.() || !native) return null
  // IPA anterior ao atualizador não tem appInfo: conta como API nativa 1.
  if (!native.appInfo) return { version: __APP_VERSION__, build: Number(__APP_BUILD__) || 0, nativeApi: 1, webBuild: '' }
  const info = await native.appInfo()
  return { version: String(info.version || ''), build: Number(info.build) || 0, nativeApi: Number(info.nativeApi) || 1, webBuild: String(info.webBuild || '') }
}

export function parseLatest(raw: unknown): Latest | null {
  const value = raw as Partial<Latest> | null
  if (!value || typeof value !== 'object') return null
  const build = Number(value.build), nativeApi = Number(value.nativeApi)
  const ipaUrl = String(value.ipaUrl || '')
  if (!Number.isFinite(build) || !Number.isFinite(nativeApi) || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/download\//.test(ipaUrl)) return null
  return { version: String(value.version || ''), build, nativeApi, ipaUrl, notes: value.notes ? String(value.notes).slice(0, 300) : undefined }
}

/** Precisa de IPA novo quando a parte nativa publicada é mais nova que a instalada. */
export function needsIpa(installed: Installed, latest: Latest) {
  return latest.nativeApi > installed.nativeApi
}

export async function checkForUpdate(signal?: AbortSignal): Promise<{ installed: Installed; latest: Latest } | null> {
  const installed = await installedApp()
  if (!installed) return null
  const response = await fetch(UPDATE_ROOT + 'latest.json', { cache: 'no-store', signal })
  if (!response.ok) return null
  const latest = parseLatest(await response.json().catch(() => null))
  if (!latest || !needsIpa(installed, latest)) return null
  if (localStorage.getItem(DISMISS_KEY) === String(latest.build)) return null
  return { installed, latest }
}

/** Abre o Scarlet com o IPA. Se o Scarlet não abrir, o botão "Baixar" leva ao Safari. */
export const scarletLink = (ipaUrl: string) => 'scarlet://install=' + ipaUrl

export function confirmWebReady() {
  void plugin()?.webReady?.().catch(() => {})
}
