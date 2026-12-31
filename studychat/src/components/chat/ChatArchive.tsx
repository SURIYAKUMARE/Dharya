import React, {useState} from 'react';
import {unpack,pack,remember,saveArchive,combine} from '../../services/chatArchive';
import {PERMITTED_CONVERSATIONS} from '../../services/chatSyncService';
import type {ExtendedChatMessage as Msg} from '../../services/supabaseClient';

export function ChatArchive({user,local,restore,close}:{user:string;local:Msg[];restore:(items:Msg[])=>void;close:()=>void}){
 const [pass,setPass]=useState(''),[file,setFile]=useState<File>(),[busy,setBusy]=useState(false),[status,setStatus]=useState('');
 async function run(mode:'backup'|'restore'|'open'){
  setBusy(true);
  try{
   const code=pass.trim();
   if(!code)throw Error('Enter the restore code.');
   if(mode==='backup'){
    if(code.length<12)throw Error('Choose at least 12 characters. Keep this code separately.');
    setStatus('Reading both conversations…');
    const out=await pack(user,code,local,setStatus);
    const name=await saveArchive(out.file);
    setStatus('Downloads • '+name+' • '+out.count+' messages. '+(out.missing?out.missing+' unavailable attachment references. Keep the originals.':'Available files included.'));
   }else{
    setStatus('Checking encrypted file…');
    const source=mode==='open'?await remember(user):file;
    if(!source)throw Error('Choose a .ehb file first.');
    const items=await unpack(source,code,user);
    if(!items.length)throw Error('No messages found for this account.');
    if(mode==='restore')await remember(user,source);
    restore(items);
    const all=PERMITTED_CONVERSATIONS.flatMap(c=>combine([],items,c.id));
    const missing=all.filter(m=>['image','video','document','voice'].includes(m.type||'')&&(!m.mediaUrl||!m.mediaUrl.startsWith('data:'))).length;
    setStatus(items.length+' messages restored • '+all.filter(m=>m.possibleCopy).length+' possible copies • '+missing+' files unavailable offline. Close to view chats.');
   }
   setPass('');
  }catch(e){setStatus(e instanceof Error?e.message:'Failed. Keep the original file and retry.')}
  finally{setBusy(false)}
 }
 return <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
 <section className="bg-white text-slate-900 w-full max-w-sm p-5 rounded-3xl max-h-[85vh] overflow-y-auto shadow-xl">
 <div className="flex items-center justify-between"><h2 className="font-bold text-lg">Backup &amp; restore</h2><button disabled={busy} className="p-2 text-teal-700 font-semibold" onClick={close}>Close</button></div>
 <p className="text-sm text-slate-600 my-2">Back up both chats and available files. Deleted, private and view-once messages are excluded. Keep the code separately.</p>
 <input type="password" className="border rounded-xl p-3 w-full my-2" placeholder="Backup password or restore code" autoComplete="off" value={pass} onChange={e=>setPass(e.target.value)}/>
 <button disabled={busy} className="rounded-xl bg-teal-700 w-full p-3 text-white font-semibold" onClick={()=>run('backup')}>Save encrypted backup</button>
 <hr className="my-4"/><p className="text-sm">Choose a .ehb file. Restoring keeps current messages. Reopen with the code after restarting.</p>
 <input type="file" className="w-full my-3 text-sm" disabled={busy} onChange={e=>setFile(e.target.files?.[0])}/>
 <button disabled={busy||!file} className="w-full rounded-xl bg-teal-700 disabled:opacity-40 text-white p-3 font-semibold" onClick={()=>run('restore')}>Restore file</button>
 <button disabled={busy} onClick={()=>run('open')} className="text-teal-700 w-full p-3 font-semibold">Unlock last backup</button>
 {status&&<p role="status" className="bg-slate-100 rounded-xl p-3 text-sm break-words">{status}</p>}
 </section></div>
}
