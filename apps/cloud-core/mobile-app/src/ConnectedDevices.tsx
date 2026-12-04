import { useEffect, useState } from 'react'
import { api, loadLocalLink, localRead, saveLocalLink, type Session } from './api'

type Device = { id:string; label:string; online:boolean; capabilities:string[]; lastSeen:string | null }
export function ConnectedDevices({ session }:{ session:Session }) {
  const [devices,setDevices]=useState<Device[]>([])
  const [error,setError]=useState('')
  const [refresh,setRefresh]=useState(0)
  const [route,setRoute]=useState('')
  const [localUrl,setLocalUrl]=useState(()=>loadLocalLink()?.url||'')
  const [localToken,setLocalToken]=useState(()=>loadLocalLink()?.token||'')
  const [localStatus,setLocalStatus]=useState('')

  useEffect(()=>{
    let cancelled=false
    api(session,'/devices').then(result=>{
      if(cancelled)return
      setDevices(result.devices||[])
      setRoute(result.source==='direct-local'?'PC direto (HTTPS)':(result.devices||[]).some((d:Device)=>d.online)?'PC ligado · execução local via Core':'Core na nuvem · PC offline')
      setError('')
    }).catch(e=>{if(!cancelled)setError(e instanceof Error?e.message:String(e))})
    return ()=>{cancelled=true}
  },[session,refresh])

  function save(){
    try {
      saveLocalLink({url:localUrl.trim(),token:localToken.trim()})
      setLocalStatus('Link salvo. Mensagens, voz e comandos vão direto ao PC quando ele responder; senão, o Core assume.')
      setRefresh(n=>n+1)
    }catch(e){setLocalStatus(e instanceof Error?e.message:String(e))}
  }
  async function test(){
    try {
      saveLocalLink({url:localUrl.trim(),token:localToken.trim()})
      const result=await localRead('/devices')
      setLocalStatus(result?.source==='direct-local'?'PC confirmado diretamente via HTTPS.':'Servidor local respondeu, mas não comprovou a origem.')
      setRefresh(n=>n+1)
    }catch(e){setLocalStatus('O PC ainda não está acessível diretamente: '+(e instanceof Error?e.message:String(e)))}
  }
  function reset(){
    saveLocalLink(null);setLocalUrl('');setLocalToken('')
    setLocalStatus('Link local desativado. Todas as operações continuam pelo Core.')
    setRefresh(n=>n+1)
  }
  return <details className="speaker-settings"><summary>Aparelhos conectados e link local</summary>
    <p>Conexão ativa: <strong>{route||'verificando'}</strong>. Quando o PC responder pelo HTTPS privado, o chat e os comandos usam a rota direta.</p>
    <p>Com o PC ligado, o Core encaminha ações autorizadas ao executor Windows, inclusive áudio no WhatsApp. Sem o PC, conversa e serviços disponíveis no Core continuam na nuvem. O transporte direto por HTTPS privado é opcional e requer pareamento.</p>
    {error&&<p role="alert">{error}</p>}
    {!error&&!devices.length&&<p>Nenhum computador pareado encontrado.</p>}
    {devices.map(device=><p key={device.id}><strong>{device.label}</strong> — {device.online?'Conectado':'Desconectado'}
      <small style={{display:'block'}}>Último contato: {device.lastSeen?new Date(device.lastSeen).toLocaleString('pt-BR'):'não informado'}</small>
    </p>)}
    <button className="settings-action" onClick={()=>setRefresh(n=>n+1)}>Atualizar aparelhos</button>

    <div style={{borderTop:'1px solid #315064',paddingTop:15,marginTop:14}}>
      <h3 style={{fontSize:15}}>Conexão prioritária ao PC</h3>
      <p>Conexão direta HTTPS, sem instalar Tailscale no iPhone: conversa por texto, voz Gemini Live e comandos passam pelo PC quando o link estiver conectado. Se o PC ficar offline, o chat tenta a nuvem (sujeita às cotas do Core). O link temporário pode mudar quando o túnel reiniciar. Escaneie o QR de pareamento exibido no PC.</p>
      <label htmlFor="jarvis-local-url">Endereço HTTPS do PC</label>
      <input id="jarvis-local-url" type="url" placeholder="https://seu-pc.sua-tailnet.ts.net"
        value={localUrl} onChange={e=>setLocalUrl(e.target.value)}
        style={{width:'100%',padding:10,boxSizing:'border-box',margin:'8px 0',background:'#0b1723',color:'#effaff',border:'1px solid #416374',borderRadius:8}}/>
      <label htmlFor="jarvis-local-token">Chave de pareamento local</label>
      <input id="jarvis-local-token" type="password" autoComplete="off" placeholder="Chave de 32+ caracteres do seu PC"
        value={localToken} onChange={e=>setLocalToken(e.target.value)}
        style={{width:'100%',padding:10,boxSizing:'border-box',margin:'8px 0',background:'#0b1723',color:'#effaff',border:'1px solid #416374',borderRadius:8}}/>
      <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
        <button className="settings-action" type="button" onClick={save}>Salvar link</button>
        <button className="settings-action" type="button" onClick={()=>void test()}>Testar PC direto</button>
        <button className="settings-action" type="button" onClick={reset}>Usar só nuvem</button>
      </div>
      {localStatus&&<p role="status">{localStatus}</p>}
    </div>
  </details>
}
