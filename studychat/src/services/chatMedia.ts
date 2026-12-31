import { getSupabase, SB_URL } from './supabaseClient';

const bucket = 'enghub-chat';
const prefix = new URL('/storage/v1/object/sign/' + bucket + '/', SB_URL).href;
const extensions: Record<string,string> = {
  'image/jpeg':'jpg', 'image/png':'png', 'image/webp':'webp', 'image/gif':'gif',
  'image/avif':'avif', 'image/heic':'heic', 'image/heif':'heif',
  'video/mp4':'mp4', 'video/webm':'webm', 'video/quicktime':'mov',
  'video/3gpp':'3gp', 'video/x-m4v':'m4v', 'video/x-matroska':'mkv',
};

export function normalizeAttachment(file: File): File {
  const ext = file.name.split('.').pop()?.toLowerCase();
  const mime = file.type === 'image/jpg' || (!file.type && ext === 'jpeg') ? 'image/jpeg'
    : (!file.type || file.type === 'application/octet-stream')
      ? Object.keys(extensions).find(k => extensions[k] === ext) : file.type;
  return mime && mime !== file.type ? new File([file], file.name, {type:mime}) : file;
}

async function sign(path: string) {
  const { data, error } = await getSupabase().storage.from(bucket).createSignedUrl(path, 86400);
  if (error || !data?.signedUrl) throw new Error('Unable to open the uploaded file. Retry sending.');
  return data.signedUrl;
}

export async function uploadAttachment(file: File) {
  const ext = extensions[file.type];
  if (!ext || !file.size) throw new Error('Select a valid photo or video, such as JPEG or MP4.');
  const id = Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2,'0')).join('');
  const path = id + '.' + ext;
  const { error } = await getSupabase().storage.from(bucket).upload(path, file, {
    contentType: file.type, upsert: false, cacheControl: '3600',
  });
  if (error) throw new Error('Upload failed. Check your connection and retry.');
  return sign(path);
}

// Old messages keep their original URL. Renew only matching expired storage links.
const renewed = new Map<string, Promise<string>>();
export function refreshAttachment(event: Event) {
  const el = event.target;
  if (!(el instanceof HTMLImageElement || el instanceof HTMLVideoElement)) return;
  if(el.dataset.chatPreview)return;
  const src = el.src;
  if (!src.startsWith(prefix) || el.dataset.retried === src) return;
  const path = src.slice(prefix.length).split('?')[0];
  if (!/^[a-f0-9]{64}[.][a-z0-9]{2,8}$/.test(path)) return;
  if (!renewed.has(path)) {
    renewed.set(path, sign(path).finally(() => renewed.delete(path)));
  }
  void renewed.get(path)!.then(url => {
    if (el.isConnected && el.src === src) {
      el.dataset.retried = url;
      el.src = url;
    }
  }).catch(() => { /* A new render can retry after reconnection. */ });
}

export async function freshMediaUrl(src:string){
  if(!src.startsWith(prefix))return src;
  const path=src.slice(prefix.length).split('?')[0];
  if(!/^[a-f0-9]{64}[.][a-z0-9]{2,8}$/.test(path))throw Error('Invalid media path');
  return sign(path);
}
