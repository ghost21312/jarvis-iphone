# Browser audio compatibility

`echo-guard.ts` is the explicit web workaround for unreliable acoustic echo
cancellation. It pauses microphone delivery during speaker playback and a short
tail. It prevents self-interruption but does not support speaking over JARVIS.
It cannot distinguish a television from the owner.

Browser-only capture, PCM resampling and Web Audio scheduling remain marked
methods in `../voice.ts`. They are fallbacks, not the native iOS audio engine.

The TestFlight path lives in `apps/ios/ios/App/App/JarvisNativePlugin.swift`:
AVAudioSession, VoiceProcessingIO, native PCM playback and direct Live socket.
It owns its output gate independently. Shared React UI/Core contracts stay in
the mobile app. Do not remove the web folder to ship iOS: select native transport
by capability, and retain the web fallback only for browser testing.

Physical iPhone validation is required for speaker echo, quiet speech, television,
Bluetooth, silent switch and Low Power Mode. No software-only test proves AEC.
