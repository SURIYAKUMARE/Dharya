import React,{useEffect,useState} from 'react';
import {freshMediaUrl} from '../../services/chatMedia';

type Props={source?:string; thumbnail?:string; video?:boolean; expanded?:boolean};
export function ChatPreview({source,thumbnail,video,expanded}:Props){
  const [url,setUrl]=useState(source);
  const [failed,setFailed]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [pending,setPending]=useState(false);
  const [preview,setPreview]=useState(false);
  useEffect(()=>{
    let current=true;
    setFailed(false);setPreview(false);setPending(false);
    if(!source||source.startsWith('blob:')){setUrl(undefined);setFailed(true);return}
    setUrl(source);setPending(false);
    if(attempt){
      setPending(true);
      freshMediaUrl(source).then(next=>{if(current)setUrl(next)}).catch(()=>{if(current)setFailed(true)}).finally(()=>{if(current)setPending(false)});
    }
    return ()=>{current=false};
  },[source,attempt]);
  useEffect(()=>{
    if(!failed && !preview)return;
    const retry=()=>setAttempt(n=>n+1);
    window.addEventListener('online',retry);
    return ()=>window.removeEventListener('online',retry);
  },[failed,preview]);
  const thumb=thumbnail?.startsWith('data:image/')?thumbnail:undefined;
  function error(){
    if(!attempt && source?.includes('/object/sign/enghub-chat/')){setAttempt(1);return}
    if(!video && thumb && url!==thumb){setUrl(thumb);setPreview(true);return}
    setFailed(true);
  }
  if(pending)return <div className="p-6 text-sm text-white bg-slate-800">Loading…</div>;
  if(failed||!url)return <div className="w-full p-4 text-sm text-center text-white bg-slate-800" onClick={e=>e.stopPropagation()}>
    {thumb&&<img className="w-full max-h-52 object-contain mb-2" src={thumb} alt="Preview"/>}
    <p>{video?'Video':'Photo'} unavailable</p>
    {source&&!source.startsWith('blob:')&&<button type="button" className="mt-2 px-4 py-2 rounded-full bg-white text-teal-800 font-semibold" onClick={()=>setAttempt(n=>n+1)}>Retry</button>}
  </div>;
  const size=expanded?'max-h-[75vh] max-w-full object-contain rounded-xl':'w-full min-h-32 max-h-80 object-contain rounded-xl';
  return video?<video data-chat-preview="1" key={url} controls playsInline autoPlay={!!expanded} preload="metadata" src={url} poster={thumb} onError={error} className={size} onClick={e=>e.stopPropagation()}/>:
    <><img data-chat-preview="1" src={url} alt="Photo" onError={error} className={size}/>{preview&&<span className="absolute left-2 bottom-2 bg-black/70 text-white text-xs px-2 py-1 rounded">Preview</span>}</>;
}
