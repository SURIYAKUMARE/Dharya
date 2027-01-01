import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import ts from 'typescript';
const compile = name => ts.transpileModule(fs.readFileSync(new URL('../src/services/'+name,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
const deliveryContext=vm.createContext({exports:{},setTimeout,clearTimeout,Promise});vm.runInContext(compile('deliveryService.ts'),deliveryContext);
const confirm=deliveryContext.exports.confirmDelivery;
assert.equal(await confirm([Promise.resolve(false),Promise.resolve(true)]),true);
assert.equal(await confirm([Promise.reject(new Error('offline')),Promise.resolve(false)]),false);
assert.equal(await confirm([new Promise(()=>{})],10),false);
assert.equal(await confirm([new Promise(()=>{}),Promise.resolve(true)],10),true);
assert.equal(await confirm([]),false);
function target(){const listeners=new Map();return {listeners,addEventListener(n,f){if(!listeners.has(n))listeners.set(n,new Set());listeners.get(n).add(f);},removeEventListener(n,f){listeners.get(n)?.delete(f);}};}
const window=target(),document={...target(),visibilityState:'visible'};const sources=[];let sends=0;
class Source {constructor(){sources.push(this);}close(){this.closed=true;}}
const timers=new Map();let next=0;const addTimer=f=>{timers.set(++next,f);return next;};
const context=vm.createContext({exports:{},window,document,EventSource:Source,sessionStorage:{getItem(){throw new Error('storage blocked');}},console:{log(){},warn(){},error(){}},crypto:{randomUUID:()=>String(++next)},AbortSignal,fetch:async()=>{sends++;return {ok:true};},setInterval:addTimer,clearInterval:id=>timers.delete(id),setTimeout:addTimer,clearTimeout:id=>timers.delete(id)});
vm.runInContext(compile('crossDeviceSyncService.ts'),context);
const service=context.exports.crossDeviceSync;
assert.match(service.getDeviceId(),/^dev_/,'storage restrictions must not crash module startup');
service.init('surya');const oldSource=sources[0];service.init('surya');assert.equal(oldSource.closed,true);
for(const group of window.listeners.values())assert.equal(group.size,1,'reinitialization must not duplicate browser handlers');
sources[1].onopen();assert.equal(service.isBrokerConnected(),true);
service.destroy();assert.equal(service.isBrokerConnected(),false);assert.equal(timers.size,0);
for(const group of window.listeners.values())assert.equal(group.size,0);
assert.equal(document.listeners.get('visibilitychange').size,0);
const count=sends;for(const f of window.listeners.get('focus'))f();assert.equal(sends,count,'destroyed service must not publish on focus');
console.log('PASS: delivery success/failure/timeout, blocked storage startup, reinit, disconnect state, listener/timer cleanup');

// Exercise the real sender with deferred transport completion.
const chatSource=fs.readFileSync(new URL('../src/components/chat/WhatsAppChatView.tsx',import.meta.url),'utf8');
const senderSource=chatSource.slice(chatSource.indexOf('  const dispatchSendMessage ='),chatSource.indexOf('  // Edit Message Action'));
const senderCode=ts.transpileModule(senderSource+'\nglobalThis.send = dispatchSendMessage;', {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
let local=[],remote=[],resolveSend;
const senderContext=vm.createContext({Promise,confirmDelivery:confirm,activeChatId:'chat',activeChatIdRef:{current:'chat'},setMessages:fn=>{local=fn(local);},persistMessages(){},chatBroadcastRef:{current:null},channelRef:{current:null},crossDeviceSync:{publish:async()=>false},saveRemoteMessage:msg=>{remote.push(msg);return new Promise(r=>{resolveSend=r;});},showToast(){},getChatStorageKey:id=>id,localStorage:{getItem:()=>null,setItem(){}}});
vm.runInContext(senderCode,senderContext);
const first=senderContext.send({id:'one',text:'hello'});
assert.equal(local[0].status,'sending');assert.equal(remote[0].status,'sent','server must not persist transient sending state');
resolveSend(false);await first;assert.equal(local[0].status,'failed');
const retry=senderContext.send(local[0]);assert.equal(local.length,1,'retry must reuse the message');
resolveSend(true);await retry;assert.equal(local[0].status,'sent');
const receipt=senderContext.send({id:'two',text:'hello again'});
local=local.map(m=>m.id==='two'?{...m,status:'read'}:m);
resolveSend(true);await receipt;assert.equal(local[1].status,'read','late send completion must preserve read receipts');
console.log('PASS: persisted message status, failed sends, duplicate-free retry, receipt preservation');

// Simulate a fresh recipient with no sender-side blob URLs or shared storage.
const history = [];
const fakeDB = {from() {
  return {
    upsert(row) { if(!history.some(r=>r.id===row.id))history.push(structuredClone(row)); return {error:null}; },
    single(){return {data:history.find(r=>r.id===this.id)};},
    select(){return this;}, eq(k,v){if(k==='id')this.id=v;return this;}, order(){return this;},
    range(start,end){return {abortSignal:()=>({data:history.slice().reverse().slice(start,end+1)})};},
    in(_,ids){return {abortSignal:()=>({data:history.filter(row=>ids.includes(row.id))})};}
  };
}};
const objects=new Map();
const SB_URL='https://offline.invalid';
const prefix=SB_URL+'/storage/v1/object/sign/enghub-chat/';
let fail=false,token=0;
fakeDB.storage={from(bucket){
  assert.equal(bucket,'enghub-chat');
  return {
    async upload(path,file){objects.set(path,new Uint8Array(await file.arrayBuffer()));return {error:null};},
    async createSignedUrl(path){return {data:{signedUrl:prefix+path+'?token='+ ++token}};}
  };
}};
const fakeClient={SB_URL,getSupabase:()=>fakeDB};
const storageContext=vm.createContext({exports:{},URL,crypto,setTimeout,clearTimeout,AbortController,
  require:()=>fakeClient,fetch:async (url,opts)=>{
    const bytes=objects.get(url.slice(prefix.length).split('?')[0]);
    const end=Math.min(bytes.length,512)-1;
    assert.equal(opts.headers.Range,'bytes=0-'+end);
    return new Response(fail?new Uint8Array(end+1):bytes.slice(0,end+1),{
      status:206,headers:{'Content-Range':'bytes 0-'+end+'/'+bytes.length}
    });
  }});
vm.runInContext(compile('chatMedia.ts'),storageContext);
const media=storageContext.exports;
const syncContext=vm.createContext({exports:{},AbortSignal,console, require:name=>name==='./chatMedia'?media:fakeClient});
const photo=new File([new Uint8Array(1000).fill(1)],'photo.jpg',{type:'image/jpeg'});
const video=new File([new Uint8Array(5000).fill(2)],'video.mp4',{type:'video/mp4'});
fail=true;
await assert.rejects(media.uploadAttachment(photo),/verify/);
fail=false;
const urls={image:await media.uploadAttachment(photo),video:await media.uploadAttachment(video)};

vm.runInContext(compile('chatSyncService.ts'),syncContext);
const sync=syncContext.exports;
for (const type of ['text','image','video']) {
  const mediaUrl=urls[type];
  assert.equal(await sync.saveRemoteMessage({
    id:'test-'+type, sender:'sadhana', type, text:type, status:'sent', mediaUrl,
    duration:type==='video'?'1:08':undefined, timestamp:1000+history.length
  }),true);
}
let recipient=[];
const firstLoad=await sync.fetchChatChanges(sync.CHAT_ID,new Set(),true,batch=>{
  recipient=sync.mergeMessages(recipient,batch);
});
assert.equal(recipient.length,3);
assert.equal(recipient[0].text,'text');
assert.equal(recipient[1].mediaUrl,urls.image);
assert.equal(recipient[2].mediaUrl,urls.video);
assert.equal(history[2].media_duration,68);
assert.equal(recipient[2].duration,'1:08');
assert.equal((await sync.fetchChatChanges(sync.CHAT_ID,firstLoad.known,false)).messages.length,0);
console.log('PASS: fresh login reads text, photo and video with correct duration and no duplicates');

// Offline catch-up must also fill gaps surrounded by older local rows and a live arrival.
for(let i=0;i<235;i++){
  history.push({...history[0],id:'offline-'+i,created_at:new Date(2000+i).toISOString(),
    sender_id:i%2?'surya':'sadhana',status:'read'});
}
for(const user of ['surya','sadhana']){
  let local=[recipient[0],sync.rowToMessage(history.at(-1))];
  const resumed=await sync.fetchChatChanges(sync.CHAT_ID,firstLoad.known,true,batch=>{
    local=sync.mergeMessages(local,batch);
  });
  assert.equal(resumed.messages.length,235);
  assert.equal(local.length,236);
  assert.equal(local.filter(m=>m.sender!==user && m.id.startsWith('offline-')).length,user==='surya'?118:117);
  assert.equal(new Set(local.map(m=>m.id)).size,local.length);
  assert.equal((await sync.fetchChatChanges(sync.CHAT_ID,resumed.known,true)).messages.length,0);
}
assert.equal((await sync.fetchChatChanges(sync.CHAT_ID,new Set(),true)).messages.length,238);
console.log('PASS: offline history gaps for both users, including read rows and more than two pages');

for(const r of history.slice(1,3)){
 const withoutLink=sync.rowToMessage({...r,media_url:null});
 const renewed=await media.freshMediaUrl(withoutLink.mediaUrl);
 assert.notEqual(renewed,r.media_url);
 assert.equal(media.attachmentPath(renewed),media.attachmentPath(r.media_url));
}
for(const invalid of ['blob:local','file:///phone',undefined]){
 assert.equal(await sync.saveRemoteMessage({...recipient[1],id:'bad',mediaUrl:invalid}),false);
}
const album={...recipient[1],id:'album',mediaUrls:[urls.image,await media.uploadAttachment(photo)]};
assert.equal(await sync.saveRemoteMessage(album),true);
assert.equal(await sync.saveRemoteMessage(album),true);
assert.equal(history.filter(r=>r.id==='album').length,1);
history.at(-1).media_url=null;
assert.equal(await sync.saveRemoteMessage(album),false);
console.log('PASS: verified uploads, corrupt file rejected, URL renewal, album retry and missing DB link');
