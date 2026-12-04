import type { CapacitorConfig } from '@capacitor/cli'

/**
 * O IPA carrega somente a interface empacotada neste build (dist/).
 * Não existe atualização remota de interface: cada versão nova chega como IPA
 * pelo Scarlet/Sideloadly, então o que está instalado é exatamente o que foi testado.
 */
const config: CapacitorConfig = {
  appId: 'app.jarvis.iphone',
  appName: 'JARVIS',
  webDir: 'dist',
  server: {
    allowNavigation: ['jarvis-core.jarvis-cloud-core.workers.dev'],
    cleartext: false,
  },
  ios: {
    contentInset: 'never',
    allowsLinkPreview: false,
    preferredContentMode: 'mobile',
    scrollEnabled: false,
    backgroundColor: '#02060a',
  },
  plugins: {
    CapacitorHttp: { enabled: false },
    StatusBar: { style: 'DARK', overlaysWebView: true },
  },
}

export default config
