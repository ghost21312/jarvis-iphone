import Capacitor
import Foundation
import UIKit

/// Ponte do app JARVIS.
///
/// A interface é SEMPRE a que veio dentro do IPA (apps/mobile/dist): não há
/// download de interface pela rede. Uma versão nova chega como IPA novo pelo
/// Scarlet/Sideloadly. Assim o que roda no iPhone é exatamente o que foi testado.
final class JarvisBridgeViewController: CAPBridgeViewController {
    private let legacyVersionKey = "jarvis.frontend.active-version"

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(JarvisNativePlugin())
        removeLegacyFrontendCache()
        view.backgroundColor = UIColor(red: 0.008, green: 0.024, blue: 0.039, alpha: 1)
        webView?.isOpaque = false
        webView?.backgroundColor = .clear
        webView?.scrollView.backgroundColor = .clear
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    /// O app antigo guardava interfaces baixadas da nuvem. Apagar evita que um
    /// cache velho ocupe espaço ou seja confundido com a versão atual.
    private func removeLegacyFrontendCache() {
        UserDefaults.standard.removeObject(forKey: legacyVersionKey)
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.removeItem(at: base.appendingPathComponent("JarvisFrontend", isDirectory: true))
    }
}
