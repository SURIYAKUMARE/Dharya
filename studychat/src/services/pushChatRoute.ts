import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';

export type ChatTarget = { chatId:string; messageId:string };
export const PRIVATE_ALERT='You have a new notification';
export const LIBRARY_EVENT='enghub-library';
export function openLibrary(){
  window.dispatchEvent(new Event(LIBRARY_EVENT));
}

let refresh:((id:string)=>void)|undefined;
export function subscribeChatPush(onReceive:(id:string)=>void){
  refresh=onReceive;
  return ()=>{if(refresh===onReceive)refresh=undefined};
}
export function listenForChatPush(){
  navigator.serviceWorker?.addEventListener('message',e=>{
    if(e.data?.type===LIBRARY_EVENT)openLibrary();
  });
  if(Capacitor.getPlatform()!=='android')return;
  // Alert taps must never queue a private destination, even before sign-in.
  void PushNotifications.addListener('pushNotificationActionPerformed',openLibrary).catch(()=>{});
  void LocalNotifications.addListener('localNotificationActionPerformed',openLibrary).catch(()=>{});
  void PushNotifications.addListener('pushNotificationReceived',({data})=>{
    if(typeof data?.chatId==='string')refresh?.(data.chatId);
  }).catch(()=>{});
}
