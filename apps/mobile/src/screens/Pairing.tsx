import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { Reactor } from '../ui/Reactor'
import { ErrorLine } from '../ui/kit'
import { normalizePairingCode, pair } from '../core/client'
import type { Session } from '../core/types'
import { haptic } from '../core/native'

const format = (value: string) => normalizePairingCode(value).slice(0, 16).replace(/(.{4})(?=.)/g, '$1-')

export function Pairing({ onPaired }: { onPaired: (session: Session) => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ready = normalizePairingCode(code).length === 16
  async function submit() {
    if (!ready || busy) return
    setBusy(true); setError('')
    try { const session = await pair(code); void haptic('success'); onPaired(session) }
    catch (failure) { void haptic('error'); setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { setBusy(false) }
  }
  return (
    <main className="pairing">
      <Reactor mode={busy ? 'connecting' : 'idle'} size={200} />
      <h1>Conectar ao Jarvis</h1>
      <p>Este iPhone ainda não está autorizado no seu Jarvis Core.</p>
      <ol>
        <li>No PC, na pasta do Jarvis, rode <code>npm run cloud:pair</code>.</li>
        <li>Digite aqui o código que aparece em <code>PAIRING_CODE=</code> (16 caracteres).</li>
      </ol>
      <form onSubmit={event => { event.preventDefault(); void submit() }}>
        <label className="field">
          <KeyRound size={18} />
          <input value={code} onChange={event => setCode(format(event.target.value))} placeholder="XXXX-XXXX-XXXX-XXXX"
            autoCapitalize="characters" autoComplete="one-time-code" autoCorrect="off" spellCheck={false} inputMode="text" aria-label="Código de pareamento" />
        </label>
        <button className="primary" type="submit" disabled={!ready || busy}>{busy ? 'Conectando…' : 'Conectar'}</button>
      </form>
      <ErrorLine text={error} />
      <small className="fine">O código vale uma vez e expira. A sessão do iPhone dura 30 dias e pode ser revogada em Ajustes.</small>
    </main>
  )
}
