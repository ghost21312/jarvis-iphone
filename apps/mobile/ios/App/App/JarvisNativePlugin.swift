import AVFoundation
import AuthenticationServices
import Capacitor
import CoreNFC
import Foundation
import LocalAuthentication
import UIKit

/** Narrow native boundary for the Cloud-owned UI. It never holds Core credentials or executes Jarvis tools. */
@objc(JarvisNativePlugin)
public final class JarvisNativePlugin: CAPPlugin, CAPBridgedPlugin, NFCNDEFReaderSessionDelegate, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    public let identifier = "JarvisNativePlugin"
    public let jsName = "JarvisNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configureVoiceSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopVoiceSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVoiceOutputActive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startNativeCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopNativeCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "playPcm", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearPcm", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startNativeLive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopNativeLive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendNativeLiveToolResponse", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "voiceDiagnostics", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authenticateOwner", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "performPasskey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scanNfc", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openDialer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "capabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "webReady", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "appInfo", returnType: CAPPluginReturnPromise)
    ]

    private var nfcSession: NFCNDEFReaderSession?
    private var nfcCall: CAPPluginCall?
    private var passkeyCall: CAPPluginCall?
    private var passkeyController: ASAuthorizationController?
    private var passkeyAnchor: UIWindow?
    private let audioEngine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let audioQueue = DispatchQueue(label: "com.jarvis.native.audio")
    private let bridgeQueue = DispatchQueue(label: "com.jarvis.native.bridge", qos: .userInitiated)
    private var inputInstalled = false
    private var playerAttached = false
    private var playerRate: Double = 0
    private var liveSocket: URLSessionWebSocketTask?
    private var nativeLiveActive = false
    private var liveCoreAuthorized = false
    private var liveGeneration = UUID()
    private var playerHasPendingAudio = false
    private var pendingBuffers = 0
    private var playbackGeneration = UUID()
    // Jitter buffer: segura o começo de cada trecho até juntar ~200 ms para
    // a rede não esvaziar o player entre pacotes (estalos/picotes).
    private var heldBuffers: [AVAudioPCMBuffer] = []
    private var heldSeconds = 0.0
    private var prerollScheduled = false
    private let prerollSeconds = 0.12
    private var pcmCarry = Data()
    private var audioSessionReady = false
    private var turnUnderruns = 0
    private var totalUnderruns = 0
    private var turnChunks = 0
    private var drainedMidTurn = false
    private var liveTurnOpen = false
    /// Full duplex rápido: áudio do modelo toca na hora, exceto depois de uma
    /// chamada de ferramenta no turno (aí só a resposta autorizada do Core).
    private var liveDirect = false
    private var liveToolPending = false
    private var speakerWindow = Data()
    private var guardedInputPreRoll = Data()
    private var localSpeechActive = false
    private var visualLevelFrames = 0
    private var localSpeechQuietMs = 0.0
    private var localSpeechAttackMs = 0.0
    private let outputGateLock = NSLock()
    private var outputGateUntil = Date.distantPast

    private func gateInput(for seconds: TimeInterval) {
        outputGateLock.lock()
        outputGateUntil = max(outputGateUntil, Date().addingTimeInterval(seconds))
        outputGateLock.unlock()
    }

    private var outputGateClosed: Bool {
        outputGateLock.lock()
        let closed = Date() < outputGateUntil
        outputGateLock.unlock()
        return closed
    }

    private func releaseInputGate() {
        outputGateLock.lock()
        outputGateUntil = Date.distantPast
        outputGateLock.unlock()
    }

    public override func load() {
        super.load()
        NotificationCenter.default.addObserver(self, selector: #selector(audioRouteChanged(_:)), name: AVAudioSession.routeChangeNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(audioInterrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    private func emit(_ event: String, _ data: [String: Any] = [:]) {
        DispatchQueue.main.async { [weak self] in self?.notifyListeners(event, data: data) }
    }

    @objc func performPasskey(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard self.passkeyCall == nil else { call.reject("passkey_busy"); return }
            guard #available(iOS 16.0, *), let options = call.getObject("options"),
                  let challengeText = options["challenge"] as? String,
                  let challenge = self.decodeBase64URL(challengeText),
                  let anchor = self.bridge?.viewController?.view.window else { call.reject("invalid_passkey_request"); return }
            // This plugin only handles credentials for the authoritative Core.
            let rpID = "jarvis-core.jarvis-cloud-core.workers.dev"
            let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: rpID)
            let request: ASAuthorizationRequest
            if call.getString("kind") == "register" {
                guard let rp = options["rp"] as? [String: Any], rp["id"] as? String == rpID,
                      let user = options["user"] as? [String: Any],
                      let id = user["id"] as? String, let userID = self.decodeBase64URL(id),
                      let name = user["name"] as? String else { call.reject("invalid_passkey_registration"); return }
                let registration = provider.createCredentialRegistrationRequest(challenge: challenge, name: name, userID: userID)
                registration.userVerificationPreference = .required
                registration.displayName = user["displayName"] as? String ?? name
                request = registration
            } else {
                guard options["rpId"] as? String == rpID else { call.reject("invalid_passkey_rp"); return }
                let assertion = provider.createCredentialAssertionRequest(challenge: challenge)
                assertion.userVerificationPreference = .required
                let ids = (options["allowCredentials"] as? [[String: Any]] ?? []).compactMap { credential -> ASAuthorizationPlatformPublicKeyCredentialDescriptor? in
                    guard let id = credential["id"] as? String, let data = self.decodeBase64URL(id) else { return nil }
                    return ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: data)
                }
                guard !ids.isEmpty else { call.reject("passkey_not_registered"); return }
                assertion.allowedCredentials = ids
                request = assertion
            }
            self.passkeyCall = call
            self.passkeyAnchor = anchor
            let controller = ASAuthorizationController(authorizationRequests: [request])
            self.passkeyController = controller
            controller.delegate = self
            controller.presentationContextProvider = self
            controller.performRequests()
        }
    }

    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        passkeyAnchor ?? UIWindow()
    }

    public func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        defer { passkeyCall = nil; passkeyController = nil; passkeyAnchor = nil }
        guard #available(iOS 16.0, *), let call = passkeyCall else { return }
        if let credential = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration,
           let attestation = credential.rawAttestationObject {
            let id = encodeBase64URL(credential.credentialID)
            call.resolve(["id": id, "rawId": id, "type": "public-key", "authenticatorAttachment": "platform", "clientExtensionResults": [:],
                          "response": ["clientDataJSON": encodeBase64URL(credential.rawClientDataJSON), "attestationObject": encodeBase64URL(attestation), "transports": ["internal"]]])
        } else if let credential = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion {
            let id = encodeBase64URL(credential.credentialID)
            call.resolve(["id": id, "rawId": id, "type": "public-key", "authenticatorAttachment": "platform", "clientExtensionResults": [:],
                          "response": ["clientDataJSON": encodeBase64URL(credential.rawClientDataJSON), "authenticatorData": encodeBase64URL(credential.rawAuthenticatorData),
                                       "signature": encodeBase64URL(credential.signature), "userHandle": encodeBase64URL(credential.userID)]])
        } else { call.reject("unsupported_passkey_credential") }
    }

    public func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        passkeyCall?.reject("passkey_authorization_failed", nil, error)
        passkeyCall = nil; passkeyController = nil; passkeyAnchor = nil
    }

    private func decodeBase64URL(_ value: String) -> Data? {
        let base64 = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        return Data(base64Encoded: base64 + String(repeating: "=", count: (4 - base64.count % 4) % 4))
    }

    private func encodeBase64URL(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    private func configureAudioSession() throws -> AVAudioSession {
        let audio = AVAudioSession.sharedInstance()
        // These are preferences only. iOS chooses the actual hardware values;
        // diagnostics exposes the values after activation for latency tests.
        try audio.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .allowBluetoothA2DP, .defaultToSpeaker])
        try audio.setPreferredSampleRate(48_000)
        // 20 ms: igual ao pacote do microfone e folga contra estalos.
        try audio.setPreferredIOBufferDuration(0.02)
        try audio.setActive(true)
        // iOS may preserve the receiver route after an interruption. A Jarvis
        // conversation is hands-free, so explicitly restore speaker in that case.
        if audio.currentRoute.outputs.contains(where: { $0.portType == .builtInReceiver }) {
            try audio.overrideOutputAudioPort(.speaker)
        }
        audioSessionReady = true
        return audio
    }

    /// Reconfigurar a sessão no meio da fala causa estalos: só configura se
    /// ainda não estiver pronta (início da chamada ou volta de interrupção).
    private func ensureAudioSession() throws -> AVAudioSession {
        try audioSessionReady ? AVAudioSession.sharedInstance() : configureAudioSession()
    }

    private func resetPlayback() {
        player.stop()
        playerHasPendingAudio = false
        pendingBuffers = 0
        heldBuffers.removeAll()
        heldSeconds = 0
        prerollScheduled = false
        pcmCarry.removeAll(keepingCapacity: true)
        drainedMidTurn = false
        playbackGeneration = UUID()
    }

    @objc func configureVoiceSession(_ call: CAPPluginCall) {
        audioQueue.async { [weak self] in
            guard let self else { return }
            do {
                let audio = try self.configureAudioSession()
                if !self.audioEngine.isRunning {
                    try self.audioEngine.inputNode.setVoiceProcessingEnabled(true)
                }
                let result: [String: Any] = [
                    "active": true,
                    "route": audio.currentRoute.outputs.first?.portType.rawValue ?? "unknown",
                    "sampleRate": audio.sampleRate,
                    "ioBufferDurationMs": Int((audio.ioBufferDuration * 1_000).rounded()),
                    "voiceProcessing": true,
                ]
                DispatchQueue.main.async { call.resolve(result) }
            } catch { DispatchQueue.main.async { call.reject("Não foi possível ativar o áudio de voz.", "AUDIO_SESSION_FAILED", error) } }
        }
    }

    @objc func stopVoiceSession(_ call: CAPPluginCall) {
        audioQueue.async { [weak self] in
            guard let self else { return }
            do {
                if self.inputInstalled {
                    self.audioEngine.inputNode.removeTap(onBus: 0)
                    self.inputInstalled = false
                }
                self.resetPlayback()
                self.audioEngine.stop()
                let audio = AVAudioSession.sharedInstance()
                try audio.setCategory(.playback, mode: .spokenAudio)
                self.audioSessionReady = false
                DispatchQueue.main.async { call.resolve(["active": false, "category": audio.category.rawValue]) }
            } catch {
                DispatchQueue.main.async { call.reject("Não foi possível encerrar o áudio de voz.", "AUDIO_SESSION_FAILED", error) }
            }
        }
    }

    @objc func setVoiceOutputActive(_ call: CAPPluginCall) {
        if call.getBool("active") == true { gateInput(for: 60) }
        else {
            outputGateLock.lock()
            outputGateUntil = Date().addingTimeInterval(0.3)
            outputGateLock.unlock()
        }
        call.resolve()
    }

    @objc func startNativeCapture(_ call: CAPPluginCall) {
        audioQueue.async { [weak self] in
            guard let self else { return }
            guard AVAudioSession.sharedInstance().recordPermission != .denied else { DispatchQueue.main.async { call.reject("Permissão de microfone negada.", "MICROPHONE_PERMISSION_DENIED") }; return }
            do {
                let result = try self.startCaptureIfNeeded()
                DispatchQueue.main.async { call.resolve(result) }
            }
            catch { DispatchQueue.main.async { call.reject("Não foi possível iniciar o microfone nativo.", "NATIVE_CAPTURE_FAILED", error) } }
        }
    }

    private func startCaptureIfNeeded() throws -> [String: Any] {
        let audio = try ensureAudioSession()
        if inputInstalled {
            return ["active": true, "sampleRate": 16_000, "chunkMs": 20,
                    "ioBufferDurationMs": Int((audio.ioBufferDuration * 1_000).rounded())]
        }
        let input = audioEngine.inputNode
        if !audioEngine.isRunning { try input.setVoiceProcessingEnabled(true) }
        let sourceFormat = input.outputFormat(forBus: 0)
        guard let targetFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: sourceFormat, to: targetFormat) else {
            throw NSError(domain: "JarvisAudio", code: 3, userInfo: [NSLocalizedDescriptionKey: "Formato de áudio não suportado."])
        }
        input.installTap(onBus: 0, bufferSize: 960, format: sourceFormat) { [weak self] buffer, _ in
            guard let self else { return }
            let capacity = AVAudioFrameCount(Double(buffer.frameLength) * targetFormat.sampleRate / sourceFormat.sampleRate + 32)
            guard let output = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: capacity) else { return }
            var conversionError: NSError?
            var supplied = false
            let status = converter.convert(to: output, error: &conversionError) { _, outStatus in
                guard !supplied else { outStatus.pointee = .noDataNow; return nil }
                supplied = true
                outStatus.pointee = .haveData
                return buffer
            }
            guard status != .error, conversionError == nil, output.frameLength > 0, let channel = output.int16ChannelData else { return }
            self.handleCapturedPcm(Data(bytes: channel[0], count: Int(output.frameLength) * MemoryLayout<Int16>.size))
        }
        inputInstalled = true
        if !audioEngine.isRunning { try audioEngine.start() }
        return ["active": true, "sampleRate": 16_000, "chunkMs": 20,
                "ioBufferDurationMs": Int((audio.ioBufferDuration * 1_000).rounded())]
    }

    @objc func stopNativeCapture(_ call: CAPPluginCall) {
        audioQueue.async { [weak self] in
            guard let self else { return }
            if self.inputInstalled { self.audioEngine.inputNode.removeTap(onBus: 0); self.inputInstalled = false }
            if !self.playerAttached { self.audioEngine.stop() }
            DispatchQueue.main.async { call.resolve(["active": false]) }
        }
    }

    // MARK: - Direct Gemini Live transport (next IPA)

    private func handleCapturedPcm(_ data: Data) {
        // VoiceProcessingIO cancels the speaker echo; capture stays open for barge-in.
        if nativeLiveActive {
            // VoiceProcessingIO keeps the capture path alive while JARVIS speaks.
            // During output we keep a short processed pre-roll locally instead of
            // forwarding speaker residuals to Gemini. Confirmed human speech can
            // therefore barge in without clipping the first phoneme.
            let guardedBefore = playerHasPendingAudio || outputGateClosed
            if guardedBefore {
                guardedInputPreRoll.append(data)
                let maxPreRollBytes = 6_400 // 200 ms of mono Int16 PCM at 16 kHz.
                if guardedInputPreRoll.count > maxPreRollBytes {
                    guardedInputPreRoll.removeFirst(guardedInputPreRoll.count - maxPreRollBytes)
                }
            } else if !guardedInputPreRoll.isEmpty {
                guardedInputPreRoll.removeAll(keepingCapacity: true)
            }
            let speechStarted = observeLocalSpeech(data)
            if (playerHasPendingAudio || outputGateClosed) && !localSpeechActive { return }
            let payload: Data
            if speechStarted && !guardedInputPreRoll.isEmpty {
                payload = guardedInputPreRoll
                guardedInputPreRoll.removeAll(keepingCapacity: true)
            } else {
                payload = data
            }
            bridgeQueue.async { [weak self] in
                guard let self else { return }
                self.sendLiveAudio(payload)
                self.speakerWindow.append(payload)
                if self.speakerWindow.count >= 96_000 {
                    self.emit("speakerAudio", ["data": self.speakerWindow.base64EncodedString()])
                    self.speakerWindow.removeAll(keepingCapacity: true)
                }
            }
            return
        }
        // The currently installed IPA uses this bridge path. Encoding and JS
        // delivery stay off the AVAudioEngine render callback.
        bridgeQueue.async { [weak self] in
            self?.emit("audioChunk", ["data": data.base64EncodedString()])
        }
    }

    private func observeLocalSpeech(_ data: Data) -> Bool {
        let measured = data.withUnsafeBytes { raw -> (Double, Int) in
            let samples = raw.bindMemory(to: Int16.self)
            var total = 0.0
            var count = 0
            for index in stride(from: 0, to: samples.count, by: 4) {
                let value = Double(samples[index]) / 32768.0
                total += value * value
                count += 1
            }
            return (total, count)
        }
        guard measured.1 > 0 else { return false }
        let rms = sqrt(measured.0 / Double(measured.1))
        let outputActive = playerHasPendingAudio || outputGateClosed
        visualLevelFrames += 1
        if visualLevelFrames >= 4 {
            visualLevelFrames = 0
            let level = outputActive ? 0 : min(1, max(0, rms - 0.008) * 12)
            bridgeQueue.async { [weak self] in self?.emit("nativeAudioLevel", ["level": level]) }
        }
        // VoiceProcessingIO should remove most loopback. Require a stronger and
        // sustained attack while output is active so residual speaker energy is
        // not mistaken for the owner interrupting JARVIS.
        let threshold = outputActive ? 0.028 : 0.012
        if rms > threshold {
            localSpeechQuietMs = 0
            if outputActive && !localSpeechActive {
                localSpeechAttackMs += 20
                if localSpeechAttackMs < 60 { return false }
            }
            localSpeechAttackMs = 0
            if !localSpeechActive {
                localSpeechActive = true
                audioQueue.async { [weak self] in self?.liveCoreAuthorized = false }
                if playerHasPendingAudio {
                    audioQueue.async { [weak self] in
                        guard let self else { return }
                        self.resetPlayback()
                        self.releaseInputGate()
                        self.emit("nativeBargeIn")
                    }
                } else {
                    releaseInputGate()
                }
                emit("nativeVad", ["event": "speechStart", "rms": rms, "duringOutput": outputActive])
                return true
            }
        } else {
            localSpeechAttackMs = 0
            if localSpeechActive {
                localSpeechQuietMs += 20
                if localSpeechQuietMs >= 700 {
                    localSpeechActive = false
                    localSpeechQuietMs = 0
                    emit("nativeVad", ["event": "speechEnd"])
                }
            }
        }
        return false
    }

    @objc func startNativeLive(_ call: CAPPluginCall) {
        guard let token = call.getString("token"), !token.isEmpty,
              let model = call.getString("model"), !model.isEmpty,
              let config = call.getObject("config") else {
            call.reject("Configuração Live inválida.", "NATIVE_LIVE_CONFIG_INVALID"); return
        }
        audioQueue.async { [weak self] in
            guard let self else { return }
            do {
                _ = try self.startCaptureIfNeeded()
                self.stopNativeLiveTransport(clearPlayback: false)
                self.nativeLiveActive = true
                self.liveCoreAuthorized = false
                self.liveDirect = call.getBool("direct") ?? false
                self.liveToolPending = false
                self.liveGeneration = UUID()
                let generation = self.liveGeneration
                let escaped = token.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? token
                guard let url = URL(string: "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=\(escaped)") else {
                    throw NSError(domain: "JarvisLive", code: 1, userInfo: [NSLocalizedDescriptionKey: "URL Gemini inválida."])
                }
                let socket = URLSession(configuration: .default).webSocketTask(with: url)
                self.liveSocket = socket
                socket.resume()
                self.emit("nativeLiveState", ["state": "connecting"])
                let setup: [String: Any] = ["setup": self.liveSetup(model: model, config: config)]
                try self.sendLiveJson(setup, socket: socket)
                self.receiveLiveMessage(socket: socket, generation: generation)
                DispatchQueue.main.async { call.resolve(["active": true, "transport": "native-direct-websocket", "chunkMs": 20]) }
            } catch {
                self.stopNativeLiveTransport(clearPlayback: true)
                DispatchQueue.main.async { call.reject("Não foi possível abrir a conexão Live nativa.", "NATIVE_LIVE_CONNECT_FAILED", error) }
            }
        }
    }

    private func liveSetup(model: String, config: [String: Any]) -> [String: Any] {
        var setup = config
        setup["model"] = model.hasPrefix("models/") ? model : "models/\(model)"
        // `transparent` is an SDK convenience flag, not part of the raw
        // WebSocket schema. Native transport sends only the documented handle.
        if let supplied = setup["sessionResumption"] as? [String: Any], let handle = supplied["handle"] as? String, !handle.isEmpty {
            setup["sessionResumption"] = ["handle": handle]
        } else {
            setup["sessionResumption"] = [:]
        }
        setup["contextWindowCompression"] = setup["contextWindowCompression"] ?? ["slidingWindow": [:]]
        // The raw BidiGenerateContentSetup schema nests these under
        // `generationConfig`; the JS SDK rewrites them on the way out, so
        // passing the config through untouched closes the socket with
        // 1007 "Unknown name \"responseModalities\" at 'setup'".
        var generationConfig = setup["generationConfig"] as? [String: Any] ?? [:]
        for key in ["responseModalities", "speechConfig", "thinkingConfig"] {
            if let value = setup.removeValue(forKey: key) { generationConfig[key] = value }
        }
        if !generationConfig.isEmpty { setup["generationConfig"] = generationConfig }
        return setup
    }

    private func sendLiveJson(_ object: [String: Any], socket: URLSessionWebSocketTask? = nil) throws {
        let target = socket ?? liveSocket
        guard let target else { throw NSError(domain: "JarvisLive", code: 2, userInfo: [NSLocalizedDescriptionKey: "Sessão Live não está conectada."]) }
        let data = try JSONSerialization.data(withJSONObject: object)
        guard let text = String(data: data, encoding: .utf8) else { throw NSError(domain: "JarvisLive", code: 3) }
        target.send(.string(text)) { [weak self] error in
            guard let error else { return }
            self?.emit("nativeLiveError", ["detail": error.localizedDescription])
        }
    }

    private func sendLiveAudio(_ data: Data) {
        guard nativeLiveActive, liveSocket != nil else { return }
        do {
            try sendLiveJson(["realtimeInput": ["audio": [
                "data": data.base64EncodedString(), "mimeType": "audio/pcm;rate=16000",
            ]]])
        } catch { emit("nativeLiveError", ["detail": error.localizedDescription]) }
    }

    private func receiveLiveMessage(socket: URLSessionWebSocketTask, generation: UUID) {
        socket.receive { [weak self] result in
            guard let self else { return }
            guard self.nativeLiveActive, self.liveSocket === socket, self.liveGeneration == generation else { return }
            switch result {
            case .failure(let error):
                self.emit("nativeLiveClosed", ["detail": error.localizedDescription,
                    "code": socket.closeCode.rawValue])
            case .success(let message):
                let text: String?
                switch message {
                case .string(let value): text = value
                case .data(let value): text = String(data: value, encoding: .utf8)
                @unknown default: text = nil
                }
                if let text, let data = text.data(using: .utf8),
                   let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    self.handleLiveServerMessage(object)
                }
                self.receiveLiveMessage(socket: socket, generation: generation)
            }
        }
    }

    private func handleLiveServerMessage(_ original: [String: Any]) {
        var message = original
        // Delayed captured PCM can still reach Live after local playback starts.
        // While native output is gated, a server interruption cannot be new speech.
        if var content = message["serverContent"] as? [String: Any],
           content["interrupted"] as? Bool == true {
            var guarded = false
            audioQueue.sync { guarded = self.playerHasPendingAudio || self.outputGateClosed }
            if guarded { content.removeValue(forKey: "interrupted"); message["serverContent"] = content }
        }
        if message["toolCall"] != nil {
            audioQueue.sync { self.liveToolPending = true }
        }
        if var content = message["serverContent"] as? [String: Any],
           var turn = content["modelTurn"] as? [String: Any],
           let parts = turn["parts"] as? [[String: Any]] {
            var played = false
            var stripped: [[String: Any]] = []
            for var part in parts {
                if let inline = part["inlineData"] as? [String: Any],
                   let encoded = inline["data"] as? String,
                   let raw = Data(base64Encoded: encoded) {
                    let mime = String(inline["mimeType"] as? String ?? "")
                    let rate = mime.range(of: "rate=(\\d+)", options: .regularExpression)
                        .flatMap { Int(mime[$0].dropFirst(5)) }.map(Double.init) ?? 24_000
                    // The model can send audio before its blocking tool
                    // completes. Only the Core's function response opens
                    // native playback for this turn. Retain inlineData when
                    // native scheduling fails so the WebView can still try the
                    // fallback instead of reporting a silent reply.
                    var scheduled = false
                    audioQueue.sync {
                        self.liveTurnOpen = true
                        guard self.liveCoreAuthorized || (self.liveDirect && !self.liveToolPending) else { return }
                        do {
                            try self.enqueuePcm(raw, rate: rate)
                            scheduled = true
                        } catch {
                            self.emit("nativeAudioError", ["detail": error.localizedDescription])
                        }
                    }
                    if scheduled {
                        played = true
                        part.removeValue(forKey: "inlineData")
                    }
                    // Áudio não autorizado continua indo ao WebView só como
                    // dado: o motor JS decide e devolve por playPcm (nativo).
                    // Nunca há WebAudio junto do AVAudioEngine.
                }
                if !part.isEmpty { stripped.append(part) }
            }
            turn["parts"] = stripped
            content["modelTurn"] = turn
            if played { content["nativeAudioPlayed"] = true }
            message["serverContent"] = content
        }
        if let content = message["serverContent"] as? [String: Any],
           content["turnComplete"] as? Bool == true || content["interrupted"] as? Bool == true {
            audioQueue.async { [weak self] in
                guard let self else { return }
                self.liveCoreAuthorized = false
                self.liveToolPending = false
                self.liveTurnOpen = false
                self.drainedMidTurn = false
                if !self.heldBuffers.isEmpty { self.flushHeld() } // resposta curta: toca já
                self.emit("nativePlaybackStats", ["underruns": self.turnUnderruns, "chunks": self.turnChunks, "totalUnderruns": self.totalUnderruns])
                self.turnUnderruns = 0
                self.turnChunks = 0
            }
        }
        if message["setupComplete"] != nil { emit("nativeLiveState", ["state": "connected"]) }
        emit("liveMessage", ["message": message])
    }

    @objc func sendNativeLiveToolResponse(_ call: CAPPluginCall) {
        guard let response = call.getObject("response") else { call.reject("Resposta de ferramenta inválida.", "NATIVE_LIVE_TOOL_INVALID"); return }
        bridgeQueue.async { [weak self] in
            do {
                let results = response["functionResponses"] as? [[String: Any]] ?? []
                let authorized = results.contains { result in
                    guard result["name"] as? String == "consultar_jarvis_core",
                          let payload = result["response"] as? [String: Any],
                          payload["ignora"] as? Bool != true else { return false }
                    let answer = payload["resposta"] as? String ?? payload["result"] as? String ?? ""
                    return !answer.isEmpty
                }
                self?.audioQueue.sync { self?.liveCoreAuthorized = authorized }
                try self?.sendLiveJson(["toolResponse": response])
                DispatchQueue.main.async { call.resolve() }
            } catch { DispatchQueue.main.async { call.reject("Não foi possível enviar a resposta da ferramenta.", "NATIVE_LIVE_TOOL_FAILED", error) } }
        }
    }

    @objc func stopNativeLive(_ call: CAPPluginCall) {
        audioQueue.async { [weak self] in
            self?.stopNativeLiveTransport(clearPlayback: true)
            DispatchQueue.main.async { call.resolve(["active": false]) }
        }
    }

    private func stopNativeLiveTransport(clearPlayback: Bool) {
        nativeLiveActive = false
        liveCoreAuthorized = false
        liveToolPending = false
        liveGeneration = UUID()
        liveSocket?.cancel(with: .goingAway, reason: nil)
        liveSocket = nil
        localSpeechActive = false
        localSpeechQuietMs = 0
        localSpeechAttackMs = 0
        guardedInputPreRoll.removeAll(keepingCapacity: true)
        outputGateLock.lock()
        outputGateUntil = Date.distantPast
        outputGateLock.unlock()
        if clearPlayback { resetPlayback() }
        bridgeQueue.async { [weak self] in self?.speakerWindow.removeAll(keepingCapacity: true) }
    }

    @objc func voiceDiagnostics(_ call: CAPPluginCall) {
        let audio = AVAudioSession.sharedInstance()
        call.resolve([
            "sampleRate": audio.sampleRate,
            "ioBufferDurationMs": Int((audio.ioBufferDuration * 1_000).rounded()),
            "inputLatencyMs": Int((audio.inputLatency * 1_000).rounded()),
            "outputLatencyMs": Int((audio.outputLatency * 1_000).rounded()),
            "route": audio.currentRoute.outputs.first?.portType.rawValue ?? "unknown",
            "nativeLiveActive": nativeLiveActive,
            "underruns": totalUnderruns,
            "prerollMs": Int(prerollSeconds * 1_000),
        ])
    }

    private func preparePlayer(rate: Double) throws {
        guard let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1) else { throw NSError(domain: "JarvisAudio", code: 1) }
        if !playerAttached {
            audioEngine.attach(player)
            audioEngine.connect(player, to: audioEngine.mainMixerNode, format: format)
            playerAttached = true
            playerRate = rate
        } else if playerRate != rate {
            resetPlayback()
            audioEngine.disconnectNodeOutput(player)
            audioEngine.connect(player, to: audioEngine.mainMixerNode, format: format)
            playerRate = rate
        }
        if !audioEngine.isRunning { try audioEngine.start() }
        if !player.isPlaying { player.play() }
    }

    private func enqueuePcm(_ incoming: Data, rate: Double) throws {
        _ = try ensureAudioSession()
        try preparePlayer(rate: rate)
        // Int16 = 2 bytes. Um pacote com número ímpar de bytes deixaria o
        // próximo desalinhado (ruído): guarda o byte que sobra para o próximo.
        var raw = pcmCarry
        raw.append(incoming)
        pcmCarry.removeAll(keepingCapacity: true)
        if raw.count % 2 == 1 { pcmCarry.append(raw.removeLast()) }
        let frames = raw.count / 2
        guard frames > 0 else { return }
        guard let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)),
              let channel = buffer.floatChannelData else {
            throw NSError(domain: "JarvisAudio", code: 2)
        }
        buffer.frameLength = buffer.frameCapacity
        raw.withUnsafeBytes { bytes in
            let samples = bytes.bindMemory(to: Int16.self)
            for index in 0..<frames { channel[0][index] = Float(Int16(littleEndian: samples[index])) / 32768 }
        }
        let seconds = Double(frames) / rate
        gateInput(for: max(0.35, seconds + prerollSeconds + 0.35))
        playerHasPendingAudio = true
        turnChunks += 1
        if pendingBuffers > 0 && heldBuffers.isEmpty { schedule(buffer); return }
        // Player vazio: começo de fala ou rede atrasou (underrun). Junta um
        // pouco antes de tocar, para não picotar.
        if drainedMidTurn { turnUnderruns += 1; totalUnderruns += 1; drainedMidTurn = false }
        heldBuffers.append(buffer)
        heldSeconds += seconds
        if heldSeconds >= prerollSeconds { flushHeld(); return }
        if !prerollScheduled {
            prerollScheduled = true
            let generation = playbackGeneration
            audioQueue.asyncAfter(deadline: .now() + prerollSeconds) { [weak self] in
                guard let self, self.playbackGeneration == generation else { return }
                self.flushHeld()
            }
        }
    }

    private func flushHeld() {
        prerollScheduled = false
        let buffers = heldBuffers
        heldBuffers.removeAll()
        heldSeconds = 0
        for buffer in buffers { schedule(buffer) }
    }

    private func schedule(_ buffer: AVAudioPCMBuffer) {
        pendingBuffers += 1
        let generation = playbackGeneration
        if !player.isPlaying { player.play() }
        player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            self?.audioQueue.async {
                guard let self, self.playbackGeneration == generation else { return }
                self.pendingBuffers = max(0, self.pendingBuffers - 1)
                guard self.pendingBuffers == 0, self.heldBuffers.isEmpty else { return }
                self.playerHasPendingAudio = false
                // Se o turno ainda não acabou e chegar mais áudio, foi underrun.
                if self.liveTurnOpen { self.drainedMidTurn = true }
                self.emit("nativePlaybackDrained", ["underruns": self.turnUnderruns, "chunks": self.turnChunks])
            }
        }
    }

    @objc func playPcm(_ call: CAPPluginCall) {
        guard let encoded = call.getString("data"), let raw = Data(base64Encoded: encoded) else { call.reject("Áudio inválido.", "INVALID_PCM"); return }
        let rate = call.getDouble("rate") ?? 24_000
        audioQueue.async { [weak self] in
            guard let self else { return }
            do {
                try self.enqueuePcm(raw, rate: rate)
                DispatchQueue.main.async { call.resolve() }
            } catch {
                DispatchQueue.main.async { call.reject("Não foi possível reproduzir o áudio nativo.", "NATIVE_PLAYBACK_FAILED", error) }
            }
        }
    }

    @objc func clearPcm(_ call: CAPPluginCall) {
        audioQueue.async { [weak self] in
            self?.liveCoreAuthorized = false
            self?.resetPlayback()
            self?.guardedInputPreRoll.removeAll(keepingCapacity: true)
            self?.releaseInputGate()
            DispatchQueue.main.async { call.resolve() }
        }
    }

    @objc private func audioRouteChanged(_ note: Notification) {
        let audio = AVAudioSession.sharedInstance()
        emit("nativeAudioRoute", [
            "route": audio.currentRoute.outputs.first?.portType.rawValue ?? "unknown",
            "sampleRate": audio.sampleRate,
            "ioBufferDurationMs": Int((audio.ioBufferDuration * 1_000).rounded()),
        ])
    }

    @objc private func audioInterrupted(_ note: Notification) {
        let raw = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue ?? 0
        guard let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        if type == .began {
            audioQueue.async { [weak self] in self?.player.pause(); self?.audioSessionReady = false }
            emit("nativeAudioInterruption", ["state": "began"])
            return
        }
        let optionsRaw = (note.userInfo?[AVAudioSessionInterruptionOptionKey] as? NSNumber)?.uintValue ?? 0
        let shouldResume = AVAudioSession.InterruptionOptions(rawValue: optionsRaw).contains(.shouldResume)
        audioQueue.async { [weak self] in
            guard let self else { return }
            if shouldResume {
                _ = try? self.configureAudioSession()
                if self.playerHasPendingAudio && !self.player.isPlaying { self.player.play() }
            }
            self.emit("nativeAudioInterruption", ["state": "ended", "shouldResume": shouldResume])
        }
    }

    @objc func authenticateOwner(_ call: CAPPluginCall) {
        let context = LAContext(); var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) else { call.reject("Face ID não está disponível neste iPhone.", "BIOMETRICS_UNAVAILABLE", error); return }
        context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: call.getString("reason") ?? "Confirme sua identidade para usar o JARVIS.") { success, evaluationError in
            DispatchQueue.main.async { if success { call.resolve(["verified": true, "biometry": "faceId"]) } else { call.reject("Identidade não confirmada.", "BIOMETRICS_FAILED", evaluationError) } }
        }
    }

    @objc func scanNfc(_ call: CAPPluginCall) {
        guard NFCNDEFReaderSession.readingAvailable else { call.unavailable("NFC não está disponível neste iPhone."); return }
        nfcCall = call
        let session = NFCNDEFReaderSession(delegate: self, queue: nil, invalidateAfterFirstRead: true)
        session.alertMessage = "Aproxime uma etiqueta NFC do iPhone."
        nfcSession = session; session.begin()
    }

    @objc func openDialer(_ call: CAPPluginCall) {
        let number = (call.getString("number") ?? "").filter { $0.isNumber || $0 == "+" || $0 == "*" || $0 == "#" }
        guard !number.isEmpty, let url = URL(string: "tel://\(number)") else { call.reject("Número de telefone inválido.", "INVALID_PHONE"); return }
        DispatchQueue.main.async {
            guard UIApplication.shared.canOpenURL(url) else { call.unavailable("O discador não está disponível."); return }
            // iOS provides the confirmation UI. The app can never dial silently.
            UIApplication.shared.open(url) { opened in call.resolve(["opened": opened]) }
        }
    }

    /// A interface confirma que abriu: a versão baixada vira "boa".
    @objc func webReady(_ call: CAPPluginCall) {
        let defaults = UserDefaults.standard
        if let loaded = defaults.string(forKey: JarvisBridgeViewController.loadedKey),
           defaults.string(forKey: JarvisBridgeViewController.pendingKey) == loaded {
            defaults.removeObject(forKey: JarvisBridgeViewController.pendingKey)
        }
        call.resolve()
    }

    @objc func appInfo(_ call: CAPPluginCall) {
        call.resolve([
            "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            "build": JarvisBridgeViewController.embeddedBuild,
            "nativeApi": JarvisBridgeViewController.nativeApi,
            "webBuild": UserDefaults.standard.string(forKey: JarvisBridgeViewController.loadedKey) ?? "",
        ])
    }

    @objc func capabilities(_ call: CAPPluginCall) {
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0"
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        call.resolve(["nfc": NFCNDEFReaderSession.readingAvailable, "faceId": LAContext().biometryType == .faceID, "backgroundAudio": true, "nativePush": true, "nativeLive": true, "voiceProcessing": true, "nativeBuild": build, "nativeVersion": version, "dialerRequiresUserGesture": true])
    }

    public func readerSession(_ session: NFCNDEFReaderSession, didInvalidateWithError error: Error) {
        let call = nfcCall; nfcCall = nil; nfcSession = nil
        let nsError = error as NSError
        guard nsError.code != NFCReaderError.readerSessionInvalidationErrorUserCanceled.rawValue else { return }
        DispatchQueue.main.async { call?.reject("Leitura NFC encerrada.", "NFC_SCAN_FAILED", error) }
    }

    public func readerSession(_ session: NFCNDEFReaderSession, didDetectNDEFs messages: [NFCNDEFMessage]) {
        let records = messages.flatMap(\.records).map { ["type": $0.typeNameFormat.rawValue, "identifier": $0.identifier.base64EncodedString(), "payload": $0.payload.base64EncodedString()] }
        let call = nfcCall; nfcCall = nil; nfcSession = nil
        DispatchQueue.main.async { call?.resolve(["records": records]) }
    }
}
