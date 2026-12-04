import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Bluetooth, MousePointer2, Power, ShieldCheck, WifiOff } from 'lucide-react'
import { api, CORE, type Session } from './api'
type Status='checking'|'offline'|'ready'|'authorizing'|'connecting'|'active'|'error'
type Point={ x:number;y:number; startX:number; startY:number; moved:boolean }
export function RemoteMouse({ session, onClose, verifyOwner }:{
  session: Session; onClose:()=>void; verifyOwner:()=>Promise<boolean>
}) {
  const [status,setStatus]=useState<Status>('checking')
  const [error,setError]=useState('')
  const [sensitivity,setSensitivity]=useState(1.35)
  const [countdown,setCountdown]=useState(0)
  const [screenOn,setScreenOn]=useState(false)
  const [screenBusy,setScreenBusy]=useState(false)
  const [screenImage,setScreenImage]=useState('')
  const socket=useRef<WebSocket|null>(null)
  const remote=useRef<{id:string;expiresAt:number}|null>(null)
  const seq=useRef(0)
  const points=useRef(new Map<number,Point>())
  const scheduled=useRef<ReturnType<typeof setTimeout>|null>(null)
  const longHold=useRef<ReturnType<typeof setTimeout>|null>(null)
  const tapTimer=useRef<ReturnType<typeof setTimeout>|null>(null)
  const lastTap=useRef(0)
  const pendingMove=useRef({dx:0,dy:0})
  const lastAction=useRef(Date.now())
  const mounted=useRef(true)
  const sensitivityRef=useRef(sensitivity)
  sensitivityRef.current=sensitivity
  const send=useCallback((kind:'move'|'click'|'scroll',extra:Record<string,number|string|boolean>={})=>{
    const ws=socket.current, target=remote.current
    if(!ws||ws.readyState!==WebSocket.OPEN||!target||Date.now()>target.expiresAt)return false
    if(ws.bufferedAmount>16_000 && kind==='move')return false
    lastAction.current=Date.now()
    const envelope={ protocol:1, id:crypto.randomUUID(),type:'mouse.input',
      at:new Date().toISOString(),source:session.clientId,
      payload:{sessionId:target.id,seq:++seq.current,kind,...extra} }
    ws.send(JSON.stringify(envelope))
    return true
  },[session.clientId])
  const flushMove=useCallback(()=>{
    scheduled.current=null
    const {dx,dy}=pendingMove.current
    pendingMove.current={dx:0,dy:0}
    if(Math.abs(dx)>.3||Math.abs(dy)>.3){
      const moved=send('move',{dx:Math.max(-160,Math.min(160,Math.round(dx))),
        dy:Math.max(-160,Math.min(160,Math.round(dy)))})
      if(!moved && remote.current){
        pendingMove.current.dx+=dx;pendingMove.current.dy+=dy
        scheduled.current=setTimeout(flushMove,24)
      }
    }
  },[send])
  const closeSession=useCallback(async()=>{
    const wasActive=remote.current!==null
    remote.current=null
    setScreenOn(false);setScreenImage('')
    socket.current?.close(1000,'mouse stopped');socket.current=null
    points.current.clear()
    if(scheduled.current!==null)clearTimeout(scheduled.current)
    scheduled.current=null
    if(longHold.current)clearTimeout(longHold.current)
    if(tapTimer.current)clearTimeout(tapTimer.current)
    pendingMove.current={dx:0,dy:0}
    if(mounted.current)setStatus('ready')
    if(wasActive)await api(session,'/remote-mouse/stop',{method:'POST'}).catch(()=>{})
  },[session])
  useEffect(()=>{
    mounted.current=true
    void api(session,'/remote-mouse/status',{signal:AbortSignal.timeout(6000)})
      .then(result=>{if(mounted.current)setStatus(result.online?'ready':'offline')})
      .catch(e=>{if(mounted.current){setError(String(e.message||e));setStatus('error')}})
    const visibility=()=>{if(document.hidden)void closeSession()}
    document.addEventListener('visibilitychange',visibility)
    const interval=setInterval(()=>{
      const s=remote.current
      if(!s)return
      setCountdown(Math.max(0,Math.ceil((s.expiresAt-Date.now())/1000)))
      if(Date.now()>s.expiresAt||Date.now()-lastAction.current>30_000)void closeSession()
    },1000)
    return()=>{
      mounted.current=false
      document.removeEventListener('visibilitychange',visibility)
      clearInterval(interval)
      void closeSession()
    }
  },[session,closeSession])
  async function begin() {
    if(remote.current)return
    setStatus('authorizing');setError('')
    try {
      let response
      try{response=await api(session,'/remote-mouse/start',{method:'POST'})}
      catch(e:any){
        if(e?.status!==403)throw e
        const verified=await verifyOwner()
        if(!verified)throw new Error('Confirmação do proprietário não concluída.')
        response=await api(session,'/remote-mouse/start',{method:'POST'})
      }
      if(!response?.sessionId)throw new Error('O Core não autorizou uma sessão.')
      remote.current={id:response.sessionId,expiresAt:response.expiresAt}
      seq.current=0;lastAction.current=Date.now()
      setStatus('connecting')
      const url=new URL(CORE,window.location.origin)
      url.protocol=url.protocol==='https:'?'wss:':'ws:'
      url.searchParams.set('kind','client')
      url.searchParams.set('clientId',session.clientId)
      url.searchParams.set('token',session.token)
      const ws=new WebSocket(url.toString())
      socket.current=ws
      ws.onopen=()=>{if(mounted.current)setStatus('connecting')}
      ws.onmessage=event=>{
        try{
          const msg=JSON.parse(String(event.data))
          if(msg.type==='mouse.frame' && msg.payload?.sessionId===remote.current?.id &&
            msg.payload?.mime==='image/jpeg' && typeof msg.payload?.jpeg==='string' &&
            msg.payload.jpeg.length<290_000) setScreenImage('data:image/jpeg;base64,'+msg.payload.jpeg)
          if(msg.type==='core.ack' && msg.payload?.state==='connected' && mounted.current)setStatus('active')
          if(msg.type==='mouse.ack' && msg.payload?.action==='click' &&
            msg.payload?.ok===false){setError('Clique não executado pelo Windows Node.')}
          if(msg.type==='mouse.ack' && msg.payload?.action==='start' && msg.payload?.ok===false)
            setError('O Windows recusou a sessão de mouse remoto.')
        }catch{}
      }
      ws.onerror=()=>{if(mounted.current){setError('Conexão de mouse interrompida.');setStatus('error')}}
      ws.onclose=()=>{if(mounted.current && remote.current){setError('Conexão com o PC encerrada.');void closeSession()}}
    }catch(e:any){setError(String(e?.message||e));setStatus('error');await closeSession()}
  }
  async function toggleScreen() {
    if(!remote.current||screenBusy)return
    setScreenBusy(true)
    const desired=!screenOn
    try {
      const result=await api(session,'/remote-mouse/screen',{
        method:'POST',body:JSON.stringify({enabled:desired})})
      if(!result.ok)throw Error('O Windows não autorizou a prévia da tela.')
      setScreenOn(desired)
      if(!desired)setScreenImage('')
    }catch(e:any){setError(String(e?.message||e))}
    finally{setScreenBusy(false)}
  }
  function pointerDown(e:React.PointerEvent<HTMLDivElement>) {
    if(status!=='active')return
    e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId)
    points.current.set(e.pointerId,{x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,moved:false})
    if(longHold.current)clearTimeout(longHold.current)
    if(points.current.size===1)
      longHold.current=setTimeout(()=>{
        const p=points.current.get(e.pointerId)
        if(p&&!p.moved&&points.current.size===1){
          send('click',{button:'right',double:false});p.moved=true
          if(tapTimer.current)clearTimeout(tapTimer.current)
        }
      },520)
  }
  function pointerMove(e:React.PointerEvent<HTMLDivElement>) {
    const p=points.current.get(e.pointerId);if(!p||status!=='active')return
    e.preventDefault()
    const dx=e.clientX-p.x,dy=e.clientY-p.y
    p.x=e.clientX;p.y=e.clientY
    if(Math.hypot(p.x-p.startX,p.y-p.startY)>8){
      p.moved=true
      if(longHold.current)clearTimeout(longHold.current)
    }
    if(points.current.size>1) {
      if(p.moved)send('scroll',{dx:Math.round(-dx*3),dy:Math.round(-dy*4)})
      return
    }
    pendingMove.current.dx+=dx*sensitivityRef.current
    pendingMove.current.dy+=dy*sensitivityRef.current
    if(scheduled.current===null)
      scheduled.current=setTimeout(flushMove,20)
  }
  function pointerUp(e:React.PointerEvent<HTMLDivElement>){
    const p=points.current.get(e.pointerId);if(!p)return
    e.preventDefault()
    const multi=points.current.size>1
    points.current.delete(e.pointerId)
    if(longHold.current)clearTimeout(longHold.current)
    if(multi||p.moved||status!=='active')return
    const now=Date.now()
    if(tapTimer.current && now-lastTap.current<310){
      clearTimeout(tapTimer.current);tapTimer.current=null
      send('click',{button:'left',double:true});lastTap.current=0
    }else{
      lastTap.current=now
      tapTimer.current=setTimeout(()=>{send('click',{button:'left',double:false});tapTimer.current=null},270)
    }
  }
  return <main className="remote-mouse-view" aria-label="Controle remoto do mouse">
    <header className="mouse-head"><button className="icon-button" onClick={()=>{void closeSession();onClose()}} aria-label="Voltar"><ArrowLeft/></button><div><h1>Mouse remoto</h1><small>Jarvis · Windows</small></div><button className="icon-button" disabled={!remote.current} onClick={()=>void closeSession()} aria-label="Desconectar"><Power/></button></header>
    <section className="mouse-state" role="status">
      <span className={'mouse-dot '+(status==='active'?'live':'')}/>
      <span>{({checking:'Verificando computador',offline:'PC desligado ou desconectado',ready:'Pronto para conectar',authorizing:'Confirmando autorização',connecting:'Conectando ao Windows',active:'Mouse conectado',error:'Erro de conexão'} as const)[status]}</span>
      {status==='active'&&<small>{Math.floor(countdown/60)}:{String(countdown%60).padStart(2,'0')}</small>}
    </section>
    {error&&<p className="mouse-error" role="alert">{error}</p>}
    {status!=='active'?<section className="mouse-setup"><MousePointer2 size={46}/><h2>Controle seu PC pelo iPhone</h2><p>Com o computador ligado, você pode mover o cursor, clicar e rolar usando esta tela. Acesso manual com Face ID ou passkey, válido por cinco minutos.</p><button className="primary mouse-connect" disabled={['checking','offline','authorizing','connecting'].includes(status)} onClick={()=>void begin()}><ShieldCheck size={19}/>Ativar controle do PC</button><p className="quiet">{status==='offline'?'Ligue o PC e mantenha o Windows Node conectado.':'Nenhum comando é enviado antes da autorização.'}</p><button className="settings-action" onClick={()=>{setStatus('checking');void api(session,'/remote-mouse/status').then(r=>setStatus(r.online?'ready':'offline')).catch(()=>setStatus('error'))}}>Verificar conexão</button></section>:
    <><div className="mouse-display-controls"><button disabled={screenBusy} onClick={()=>void toggleScreen()} aria-pressed={screenOn}>{screenBusy?'Conectando prévia…':screenOn?'Ocultar tela do PC':'Mostrar tela do PC (beta)'}</button><small>{screenOn?'Prévia comprimida • até 8 FPS':'A tela só será transmitida depois de ativar'}</small></div>
    <div className="mouse-touchpad" role="application" aria-label="Área sensível ao toque: arraste para mover o cursor, toque para clicar, toque duplo para dois cliques, segure para botão direito, deslize dois dedos para rolar"
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
      onPointerCancel={e=>{points.current.delete(e.pointerId);if(longHold.current)clearTimeout(longHold.current)}}
      onContextMenu={e=>e.preventDefault()}>
      {screenOn ? <img className="mouse-preview" src={screenImage||undefined} alt="Prévia ao vivo da tela do computador" draggable={false}/> : <MousePointer2 size={40} strokeWidth={1.25}/>}
      <strong>{screenOn?'Toque para controlar a tela':'Área de toque'}</strong>
      <span>{screenOn?'Prévia experimental: ainda não é vídeo de 60 FPS':'Mova o dedo para controlar o cursor'}</span>
    </div><div className="mouse-actions"><button onClick={()=>send('click',{button:'left',double:false})}>Clique esquerdo</button><button onClick={()=>send('click',{button:'right',double:false})}>Direito</button><button onClick={()=>send('click',{button:'left',double:true})}>Duplo</button></div>
    <label className="mouse-sensitivity">Sensibilidade <b>{sensitivity.toFixed(1)}x</b><input type="range" min="0.5" max="3" step="0.1" value={sensitivity} onChange={e=>setSensitivity(Number(e.target.value))}/></label>
    <p className="mouse-help">1 dedo: mover e tocar · 2 toques: clique duplo · segurar: botão direito · 2 dedos: rolar. Desconecta após 30 s sem uso.</p>
    <button className="mouse-disconnect" onClick={()=>void closeSession()}><Power size={17}/>Desconectar agora</button></>}
    <div className="mouse-footer"><Bluetooth size={14}/>Sem transmissão da tela. <WifiOff size={14}/>UAC bloqueada.</div>
  </main>
}
