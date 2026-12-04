import { useEffect, useState } from 'react'
import { api, post, type Session } from './api'

async function photo(file:File) {
  const url=URL.createObjectURL(file)
  try {
    const image=new Image(); image.src=url; await image.decode()
    const canvas=document.createElement('canvas'), scale=Math.min(1,1200/Math.max(image.width,image.height))
    canvas.width=Math.max(1,Math.round(image.width*scale)); canvas.height=Math.max(1,Math.round(image.height*scale))
    canvas.getContext('2d')!.drawImage(image,0,0,canvas.width,canvas.height)
    return {mime:'image/jpeg',data:canvas.toDataURL('image/jpeg',.76).split(',')[1]}
  } finally { URL.revokeObjectURL(url) }
}
export function SiteEditor({session,initialPrompt}:{session:Session;initialPrompt:string}) {
  const key='jarvis.site-task.'+session.clientId
  const [id,setId]=useState(()=>localStorage.getItem(key)||''), [prompt,setPrompt]=useState(initialPrompt), [files,setFiles]=useState<File[]>([])
  const [status,setStatus]=useState(''), [busy,setBusy]=useState(false)
  useEffect(()=>{
    if (!id) return
    let closed=false, timer:ReturnType<typeof setTimeout>
    const poll=async()=>{ try {
      const r=await api(session,'/codex/site?id='+encodeURIComponent(id)); if(closed)return
      setStatus(r.result?.summary ? r.result.summary+' '+(r.result.draft||'') : r.error || ('Tarefa: '+r.status))
      if(['queued','sent','accepted'].includes(r.status))timer=setTimeout(poll,2500)
    }catch(e){if(!closed)setStatus(e instanceof Error?e.message:String(e))} }
    void poll();return()=>{closed=true;clearTimeout(timer)}
  },[session,id])
  async function submit(){
    setBusy(true);try{
      const images=await Promise.all(files.map(photo))
      if(JSON.stringify(images).length>600000)throw Error('Reduza o tamanho das imagens e tente novamente.')
      const r=await post(session,'/codex/site',{id:crypto.randomUUID(),prompt,images})
      localStorage.setItem(key,r.id);setId(r.id);setStatus('Enviado ao PC.')
    }catch(e){setStatus(e instanceof Error?e.message:String(e))}finally{setBusy(false)}
  }
  return <details className="speaker-settings" open={initialPrompt ? true : undefined}><summary>Editar site com Codex</summary>
    <p>Ecotyres · rascunho no PC</p><label>Alteração desejada<textarea value={prompt} maxLength={6000} onChange={e=>setPrompt(e.target.value)}/></label>
    <label>Print e foto (até duas imagens)<input type="file" accept="image/*" multiple onChange={e=>setFiles(Array.from(e.target.files||[]).slice(0,2))}/></label>
    <button className="settings-action" disabled={!prompt.trim()||busy} onClick={()=>void submit()}>Criar rascunho no PC</button><p role="status">{status}</p>
    <button className="settings-action" disabled={!prompt.trim()} onClick={async()=>{try{await navigator.clipboard.writeText(prompt);setStatus('Pedido copiado. Cole no Codex na nuvem e anexe as fotos lá.')}catch{setStatus('Selecione o texto acima e copie o pedido.')}}}>Copiar pedido para a nuvem</button>
    <a href="https://chatgpt.com/codex" target="_blank" rel="noopener noreferrer">Abrir Codex na nuvem</a></details>
}
