import { getSupabase, SB_URL, LOCAL_MESSAGES_KEY, type ExtendedChatMessage as Msg } from './supabaseClient';
import { CHAT_ID, PERMITTED_CONVERSATIONS, rowToMessage } from './chatSyncService';
import { Capacitor, registerPlugin } from '@capacitor/core';

const ids = PERMITTED_CONVERSATIONS.map(c => c.id);
const encoder = new TextEncoder();
const valid = (s?:string) => !!s && (/^data:(image|video|audio)\/[\w.+-]+;base64,/i.test(s) || s.startsWith(SB_URL + '/storage/v1/'));
const visible = (m:Msg,user:string) => !m.deletedForAll && !m.deletedFor?.includes(user) && !m.isViewOnce && !m.isSecret;
type Archive = { owner:string; rows:any[]; local:Msg[]; files:Record<string,string>; created:number };
type Display = Msg & { possibleCopy?:boolean };

export function combine(live:Msg[], restored:Msg[], chat:string): Display[] {
  const map = new Map<string,Display>();
  for(const m of restored) if((m.chatId||CHAT_ID)===chat) map.set(m.id,m);
  for(const m of live) {
    const cached=map.get(m.id);
    if(cached && !m.deletedForAll && !m.isViewOnce && valid(cached.mediaUrl) && (!valid(m.mediaUrl) || cached.mediaUrl?.startsWith('data:') && m.mediaUrl?.startsWith(SB_URL))) {
      map.set(m.id,{...m, mediaUrl:cached.mediaUrl,mediaUrls:cached.mediaUrls,documentUrl:cached.documentUrl,audioUrl:cached.audioUrl});
    } else map.set(m.id,m);
  }
  const all=Array.from(map.values()).map((m):Display=>{
    if(m.deletedForAll || m.isViewOnce)return m;
    const source=m.mediaUrl || m.mediaUrls?.[0] || m.documentUrl;
    if(m.type==='document' || m.type==='text'){
      const name=m.documentName||'';
      if(source?.startsWith('data:image/') || /[.](png|jpe?g|webp|gif|heic|avif)$/i.test(name))return {...m,type:'image',mediaUrl:source};
      if(source?.startsWith('data:video/') || /[.](mp4|webm|mov|m4v|3gp|mkv)$/i.test(name))return {...m,type:'video',mediaUrl:source};
    }
    return source && source!==m.mediaUrl ? {...m,mediaUrl:source}:m;
  }).sort((a,b)=>a.timestamp-b.timestamp);
  return all.map(m=>{
    if(m.type!=='image'||m.isViewOnce||m.deletedForAll||valid(m.mediaUrl))return m;
    if(valid(m.thumbnailUrl))return {...m,mediaUrl:m.thumbnailUrl};
    const options=all.filter(o=>o.type==='image' && !o.deletedForAll && !o.isViewOnce && valid(o.mediaUrl) &&
      o.sender===m.sender && !!m.documentName && o.documentName===m.documentName && !!m.fileSizeKb && o.fileSizeKb===m.fileSizeKb &&
      Math.abs(o.timestamp-m.timestamp)<120000);
    return options.length===1 ? {...m,mediaUrl:options[0].mediaUrl,possibleCopy:true}:m;
  });
}

async function derive(pass:string,salt:Uint8Array<ArrayBuffer>) {
  const raw=await crypto.subtle.importKey('raw',encoder.encode(pass),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},raw,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function unpack(file:Blob,pass:string,user:string) {
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(new TextDecoder().decode(bytes.slice(0,4))!=='EHB1')throw Error('Select an ENGHUB .ehb backup.');
  const key=await derive(pass,bytes.slice(4,20));
  const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(20,32)},key,bytes.slice(32)).catch(()=>{throw Error('Wrong restore code or damaged file.')});
  const a:Archive=JSON.parse(new TextDecoder().decode(raw));
  if(a.owner!==user)throw Error('Sign in with the account that created this backup.');
  const messages=new Map<string,Msg>();
  for(const m of [...a.rows.map(rowToMessage),...a.local]){
    if(!m.id || !ids.includes(m.chatId||CHAT_ID) || !visible(m,user))continue;
    const lookup=(s?:string)=>s && (a.files[s]||s);
    const copy={...m, mediaUrl:lookup(m.mediaUrl),documentUrl:lookup(m.documentUrl),audioUrl:lookup(m.audioUrl),mediaUrls:m.mediaUrls?.map(s=>lookup(s)!)};
    if(!messages.has(m.id)||valid(copy.mediaUrl))messages.set(m.id,copy);
  }
  return Array.from(messages.values());
}

export async function remember(user:string, file?:Blob):Promise<Blob|undefined>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('enghub-archives',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('copies');
    req.onerror=()=>reject(Error('Cannot open device storage.'));
    req.onsuccess=()=>{
      const db=req.result;
      const tx=db.transaction('copies',file?'readwrite':'readonly');
      const store=tx.objectStore('copies');
      if(file)store.put(file,user);
      const read=store.get(user);
      tx.oncomplete=()=>{db.close();resolve(read.result)};
      tx.onabort=()=>{db.close();reject(Error('Storage full. Keep your original file.'))};
    };
  });
}
const asData=(b:Blob)=>new Promise<string>((ok,fail)=>{
 const r=new FileReader();r.onload=()=>ok(String(r.result));r.onerror=()=>fail(Error('File read failed'));r.readAsDataURL(b);
});
export async function pack(user:string,pass:string,local:Msg[],progress:(v:string)=>void) {
  const rows:any[]=[], files:Record<string,string>={};
  const messages=new Map<string,Msg>();
  const db=getSupabase();
  for(const id of ids){
    const key=id===CHAT_ID?LOCAL_MESSAGES_KEY:LOCAL_MESSAGES_KEY+'_'+id;
    for(const m of JSON.parse(localStorage.getItem(key)||'[]'))messages.set(m.id,{...m,chatId:id});
    for(let start=0;;start+=25){
      const {data,error}=await db.from('messages').select('*').eq('chat_id',id).order('id').range(start,start+24);
      if(error||!data)throw Error('Could not fetch all chats. Reconnect and retry.');
      for(const row of data){
        if(visible(rowToMessage(row),user))rows.push(row);
        else messages.delete(row.id);
      }
      if(data.length<25)break;
    }
  }
  for(const m of local)if(visible(m,user))messages.set(m.id,m);
  const hidden=new Set(rows.map(r=>r.id));
  for(const r of rows) {
    const localCopy=messages.get(r.id);
    if(localCopy?.mediaUrl===r.media_url)messages.delete(r.id);
  }
  const extras=[...messages.values()].filter(m=>visible(m,user)&&(!hidden.has(m.id)||m.mediaUrl?.startsWith('data:')));
  const media=new Set<string>();
  let missing=0;
  for(const m of [...rows.map(rowToMessage),...extras]){
    if(['image','video','voice','document'].includes(m.type||'')&&!m.mediaUrl)missing++;
    for(const s of [m.mediaUrl,m.documentUrl,m.audioUrl,...(m.mediaUrls||[])])if(s&&!s.startsWith('data:'))media.add(s);
  }
  for(const s of media){
    progress('Saving media '+(Object.keys(files).length+1)+' of '+media.size);
    try {
      if(!s.startsWith(SB_URL+'/storage/v1/'))throw Error();
      const match=s.match(/\/object\/sign\/enghub-chat\/([a-f0-9]{64}\.\w+)\?/);
      const url=match?(await db.storage.from('enghub-chat').createSignedUrl(match[1],300)).data?.signedUrl:s;
      if(!url)throw Error();
      const response=await fetch(url);
      if(!response.ok)throw Error();
      files[s]=await asData(await response.blob());
    }catch{missing++}
  }
  progress('Encrypting backup…');
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await derive(pass,salt);
  const payload=encoder.encode(JSON.stringify({owner:user,rows,local:extras,files,created:Date.now()}));
  const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,payload);
  const file=new Blob(['EHB1',salt,iv,sealed],{type:'application/octet-stream'});
  const count=(await unpack(file,pass,user)).length;
  return {file,count,missing};
}
const saver=registerPlugin<{start(opts:{name:string}):Promise<void>;chunk(opts:{data:string}):Promise<void>;finish():Promise<void>;abort():Promise<void>}>('ArchiveSaver');
export async function saveArchive(file:Blob){
  const name='ENGHUB-'+Date.now()+'.ehb';
  if(Capacitor.getPlatform()==='android'){
    await saver.start({name});
    try{
      for(let i=0;i<file.size;i+=393216)await saver.chunk({data:(await asData(file.slice(i,i+393216))).split(',')[1]});
      await saver.finish();
    }catch(e){await saver.abort();throw e}
  }else{
    const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  return name;
}
