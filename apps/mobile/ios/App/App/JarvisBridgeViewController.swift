import Capacitor
import CryptoKit
import Foundation
import UIKit

/// Ponte do app JARVIS.
///
/// A interface embutida no IPA sempre funciona sozinha. Por cima dela, o app
/// procura uma interface mais nova publicada pelo CI (branch `web` do
/// repositório do app): baixa em segundo plano, confere o SHA-256 de cada
/// arquivo e só usa na PRÓXIMA abertura. Se essa versão não confirmar que
/// abriu (`webReady`), o app volta sozinho para a embutida.
final class JarvisBridgeViewController: CAPBridgeViewController {
    static let webRoot = URL(string: "https://raw.githubusercontent.com/ghost21312/jarvis-iphone/web/")!
    static let activeKey = "jarvis.web.active"
    static let pendingKey = "jarvis.web.pending"
    static let loadedKey = "jarvis.web.loaded"
    static let rejectedKey = "jarvis.web.rejected"
    private let legacyVersionKey = "jarvis.frontend.active-version"
    private var refreshTask: Task<Void, Never>?
    private var lastRefresh = Date.distantPast
    private let downloads: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 20
        config.timeoutIntervalForResource = 120
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config)
    }()

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(JarvisNativePlugin())
        removeLegacyFrontendCache()
        view.backgroundColor = UIColor(red: 0.008, green: 0.024, blue: 0.039, alpha: 1)
        webView?.isOpaque = false
        webView?.backgroundColor = .clear
        webView?.scrollView.backgroundColor = .clear
        loadVerifiedWeb()
        NotificationCenter.default.addObserver(self, selector: #selector(appBecameActive), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    @objc private func appBecameActive() { refreshWebInBackground() }

    static var nativeApi: Int { Bundle.main.object(forInfoDictionaryKey: "JarvisNativeAPI") as? Int ?? 1 }
    static var embeddedBuild: Int { Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0") ?? 0 }

    private static var cacheRoot: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("JarvisWeb", isDirectory: true)
    }

    private func loadVerifiedWeb() {
        let defaults = UserDefaults.standard
        defaults.removeObject(forKey: Self.loadedKey)
        let active = defaults.string(forKey: Self.activeKey) ?? ""
        guard !active.isEmpty, (Int(active) ?? 0) > Self.embeddedBuild else { return }
        // A última abertura com esta versão não confirmou que funcionou:
        // descarta e fica com a interface embutida.
        if defaults.string(forKey: Self.pendingKey) == active {
            reject(active)
            return
        }
        let entry = Self.cacheRoot.appendingPathComponent(active, isDirectory: true).appendingPathComponent("index.html")
        guard FileManager.default.fileExists(atPath: entry.path) else { defaults.removeObject(forKey: Self.activeKey); return }
        defaults.set(active, forKey: Self.pendingKey)
        defaults.set(active, forKey: Self.loadedKey)
        setServerBasePath(path: entry.deletingLastPathComponent().path)
    }

    private func reject(_ version: String) {
        let defaults = UserDefaults.standard
        defaults.set(version, forKey: Self.rejectedKey)
        defaults.removeObject(forKey: Self.activeKey)
        defaults.removeObject(forKey: Self.pendingKey)
        try? FileManager.default.removeItem(at: Self.cacheRoot.appendingPathComponent(version, isDirectory: true))
    }

    private struct WebManifest: Decodable {
        struct Asset: Decodable { let path: String; let sha256: String; let bytes: Int }
        let webBuild: Int
        let minNativeApi: Int
        let files: [Asset]
    }

    private func refreshWebInBackground() {
        guard refreshTask == nil, Date().timeIntervalSince(lastRefresh) >= 600 else { return }
        lastRefresh = Date()
        refreshTask = Task(priority: .utility) { [weak self] in
            guard let self else { return }
            defer { self.refreshTask = nil }
            do {
                let (data, response) = try await self.downloads.data(from: Self.webRoot.appendingPathComponent("web.json"))
                guard (response as? HTTPURLResponse)?.statusCode == 200, data.count <= 64_000 else { return }
                let manifest = try JSONDecoder().decode(WebManifest.self, from: data)
                let defaults = UserDefaults.standard
                let current = max(Self.embeddedBuild, Int(defaults.string(forKey: Self.activeKey) ?? "") ?? 0)
                guard manifest.webBuild > current,
                      manifest.minNativeApi <= Self.nativeApi,
                      defaults.string(forKey: Self.rejectedKey) != String(manifest.webBuild),
                      !manifest.files.isEmpty, manifest.files.count <= 64,
                      manifest.files.reduce(0, { $0 + $1.bytes }) <= 60_000_000,
                      Set(manifest.files.map { $0.path }).count == manifest.files.count else { return }
                try await self.stage(manifest)
            } catch {
                // Sem rede ou arquivo ruim: segue com a versão atual.
            }
        }
    }

    private func stage(_ manifest: WebManifest) async throws {
        let manager = FileManager.default
        let root = Self.cacheRoot
        try manager.createDirectory(at: root, withIntermediateDirectories: true)
        let staging = root.appendingPathComponent(".staging-" + UUID().uuidString, isDirectory: true)
        try manager.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? manager.removeItem(at: staging) }
        let base = Self.webRoot.appendingPathComponent(String(manifest.webBuild), isDirectory: true)
        for asset in manifest.files {
            try Task.checkCancellation()
            guard asset.path.range(of: "^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*$", options: .regularExpression) != nil,
                  !asset.path.contains(".."),
                  asset.sha256.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
                  asset.bytes > 0, asset.bytes <= 30_000_000 else { throw CocoaError(.fileReadCorruptFile) }
            let (data, response) = try await downloads.data(from: base.appendingPathComponent(asset.path))
            guard (response as? HTTPURLResponse)?.statusCode == 200, data.count == asset.bytes,
                  SHA256.hash(data: data).hexDigest == asset.sha256 else { throw CocoaError(.fileReadCorruptFile) }
            let target = staging.appendingPathComponent(asset.path)
            try manager.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: target, options: .atomic)
        }
        guard manager.fileExists(atPath: staging.appendingPathComponent("index.html").path) else { throw CocoaError(.fileNoSuchFile) }
        let version = String(manifest.webBuild)
        let destination = root.appendingPathComponent(version, isDirectory: true)
        try? manager.removeItem(at: destination)
        try manager.moveItem(at: staging, to: destination)
        let loaded = UserDefaults.standard.string(forKey: Self.loadedKey) ?? ""
        UserDefaults.standard.set(version, forKey: Self.activeKey)
        UserDefaults.standard.removeObject(forKey: Self.pendingKey)
        // Mantém só a nova e a que está aberta agora.
        for cached in (try? manager.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? [] {
            let name = cached.lastPathComponent
            if name != version && name != loaded && !name.hasPrefix(".staging-") { try? manager.removeItem(at: cached) }
        }
    }

    /// O app antigo guardava interfaces baixadas do Core: apaga esse cache.
    private func removeLegacyFrontendCache() {
        UserDefaults.standard.removeObject(forKey: legacyVersionKey)
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.removeItem(at: base.appendingPathComponent("JarvisFrontend", isDirectory: true))
    }
}

private extension Digest where Self: Sequence, Element == UInt8 {
    var hexDigest: String { map { String(format: "%02x", $0) }.joined() }
}
