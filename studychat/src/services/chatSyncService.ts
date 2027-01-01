import { attachmentPath, storedSource } from './chatMedia';
import { getSupabase, ExtendedChatMessage } from './supabaseClient';
import { crossDeviceSync } from './crossDeviceSyncService';

export const CHAT_ID = 'dharya-surya-sadhana';
export const STUDY_GROUP_CHAT_ID = 'engineering-study-circle';

export interface ConversationInfo {
  id: string;
  name: string;
  type: 'direct' | 'group';
  participants: ('surya' | 'sadhana')[];
  description?: string;
  isPinned?: boolean;
  avatar?: string;
}

export const PERMITTED_CONVERSATIONS: ConversationInfo[] = [
  {
    id: 'dharya-surya-sadhana',
    name: 'Sadhana',
    type: 'direct',
    participants: ['surya', 'sadhana'],
    description: 'Private 1-to-1 conversation',
    isPinned: true,
  },
  {
    id: 'engineering-study-circle',
    name: 'Engineering Study Circle',
    type: 'group',
    participants: ['surya', 'sadhana'],
    description: 'B.Tech Core Subjects, GATE & Semester Discussion',
    isPinned: false,
  },
];

/**
 * Converts a Supabase PostgreSQL row to an ExtendedChatMessage
 */
export function rowToMessage(row: any): ExtendedChatMessage {
  const sender: 'surya' | 'sadhana' =
    row.sender_id === 'dharya' || row.sender_id === 'surya' ? 'surya' : 'sadhana';

  const createdAtMs = row.created_at ? new Date(row.created_at).getTime() : Date.now();
  const timeStr = new Date(createdAtMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  let msgType: 'text' | 'image' | 'video' | 'voice' | 'poll' | 'document' | 'contact' = 'text';
  if (row.poll_question) msgType = 'poll';
  else if (row.media_type === 'image') msgType = 'image';
  else if (row.media_type === 'video') msgType = 'video';
  else if (row.media_type === 'voice' || row.media_type === 'audio') msgType = 'voice';
  else if (row.media_type === 'document') msgType = 'document';
  else if (row.media_type === 'contact') msgType = 'contact';

  let replyToObj: { id: string; sender: string; text: string } | undefined = undefined;
  if (row.reply_to) {
    if (typeof row.reply_to === 'object') {
      replyToObj = row.reply_to;
    } else if (typeof row.reply_to === 'string') {
      try {
        replyToObj = JSON.parse(row.reply_to);
      } catch {
        replyToObj = { id: row.reply_to, sender: '', text: '' };
      }
    }
  } else if (row.formatted_content?.replyTo) {
    replyToObj = row.formatted_content.replyTo;
  }

  let pollObj: ExtendedChatMessage['poll'] = undefined;
  if (row.poll_question && Array.isArray(row.poll_options)) {
    pollObj = {
      question: row.poll_question,
      options: row.poll_options,
      pollType: (row.poll_type as any) || 'single',
    };
  }

  const status: 'sending' | 'sent' | 'delivered' | 'read' | 'failed' =
    row.status === 'read'
      ? 'read'
      : row.status === 'delivered'
      ? 'delivered'
      : row.status === 'failed'
      ? 'failed'
      : row.status === 'sending'
      ? 'sending'
      : 'sent';

  const isStarred = Array.isArray(row.starred_by) && row.starred_by.length > 0;
  const deletedForAll = !!row.deleted_for_all;
  const paths = row.formatted_content?.attachmentPaths;
  const album = row.formatted_content?.mediaUrls;
  const storedAlbum = Array.isArray(paths) && paths.length>1
    ? paths.map((path,i)=>storedSource(album?.[i],path)).filter((s):s is string=>!!s)
    : album;
  const deletedFor = Array.isArray(row.deleted_for) ? row.deleted_for : [];

  return {
    id: String(row.id),
    chatId: row.chat_id || CHAT_ID,
    sender,
    text: deletedForAll ? 'This message was deleted' : row.content || '',
    time: timeStr,
    timestamp: createdAtMs,
    read: status === 'read',
    status,
    type: msgType,
    mediaUrl: deletedForAll ? undefined : (paths ? storedSource(row.media_url,paths[0]) : row.media_url || undefined),
    mediaUrls: deletedForAll ? undefined : (storedAlbum || undefined),
    thumbnailUrl: deletedForAll ? undefined : (row.media_thumb || undefined),
    reactions:
      typeof row.reactions === 'object' && row.reactions !== null ? row.reactions : {},
    replyTo: replyToObj,
    isViewOnce: !!row.view_once,
    isOpened: Array.isArray(row.viewed_by) && row.viewed_by.length > 0,
    transcript: row.formatted_content?.transcript || undefined,
    isPinned: !!row.pinned,
    isStarred,
    isEdited: !!row.edited_at,
    editedAt: row.edited_at || undefined,
    deletedFor,
    deletedForAll,
    fileSizeKb: row.media_size ? Math.round(row.media_size / 1024) : undefined,
    duration: row.media_duration ? Math.floor(row.media_duration / 60) + ':' + String(row.media_duration % 60).padStart(2, '0') : undefined,
    documentName: row.media_name || undefined,
    documentSize: row.media_size
      ? row.media_size > 1048576
        ? `${(row.media_size / 1048576).toFixed(1)} MB`
        : `${Math.round(row.media_size / 1024)} KB`
      : undefined,
    documentUrl: msgType === 'document' && !deletedForAll ? row.media_url : undefined,
    audioUrl: msgType === 'voice' && !deletedForAll ? row.media_url : undefined,
    audioDuration: row.media_duration || undefined,
    poll: pollObj,
  };
}

/**
 * Converts an ExtendedChatMessage to a Supabase messages table row
 */
export function messageToRow(msg: ExtendedChatMessage, defaultChatId: string = CHAT_ID): any {
  return {
    id: msg.id,
    chat_id: msg.chatId || defaultChatId,
    sender_id: msg.sender,
    content: msg.text || '',
    formatted_content: {
      transcript: msg.transcript || null,
      replyTo: msg.replyTo || null,
      mediaUrls: msg.mediaUrls || null,
      attachmentPaths: msg.mediaUrl && (msg.type==='image'||msg.type==='video')
        ? (msg.mediaUrls?.length ? msg.mediaUrls : [msg.mediaUrl]).map(attachmentPath) : undefined,
    },
    media_url: msg.mediaUrl || msg.documentUrl || msg.audioUrl || null,
    media_type: msg.type || 'text',
    media_name: msg.documentName || null,
    media_thumb: msg.thumbnailUrl || null,
    media_size: msg.fileSizeKb ? msg.fileSizeKb * 1024 : null,
    media_duration: msg.audioDuration || (msg.duration && /^\d+(:\d{2})?$/.test(msg.duration)
      ? msg.duration.split(':').reduce((total, part) => total * 60 + Number(part), 0) : null),
    view_once: !!msg.isViewOnce,
    viewed_by: msg.isOpened ? [msg.sender === 'surya' ? 'sadhana' : 'surya'] : [],
    reply_to: null, // safely avoid FK constraint violations; preserved in formatted_content
    status: msg.status || 'sent',
    delivered_at:
      msg.status === 'delivered' || msg.status === 'read' ? new Date().toISOString() : null,
    read_at: msg.status === 'read' ? new Date().toISOString() : null,
    edited_at: msg.editedAt || (msg.isEdited ? new Date().toISOString() : null),
    deleted_for: msg.deletedFor || [],
    deleted_for_all: !!msg.deletedForAll,
    reactions: msg.reactions || {},
    starred_by: msg.isStarred ? ['all'] : [],
    pinned: !!msg.isPinned,
    poll_question: msg.poll?.question || null,
    poll_options: msg.poll?.options || null,
    poll_type: msg.poll?.pollType || 'single',
    created_at: new Date(msg.timestamp || Date.now()).toISOString(),
  };
}

/**
 * Fetch messages from Supabase for a conversation with pagination
 */
// The relay has no durable attachment history. Fetch missing rows in small
// batches and merge them without writing old messages back to the server.
export async function fetchChatChanges(chatId:string, known:Set<string>, catchUp:boolean,
  onBatch?:(batch:ExtendedChatMessage[])=>void, stopped:()=>boolean=()=>false) {
  const db=getSupabase();
  const messages:ExtendedChatMessage[]=[];
  const next=new Set(known);
  const size=100;
  const deadline=(ms:number)=>{
    if(typeof AbortSignal.timeout==='function')return AbortSignal.timeout(ms);
    const controller=new AbortController();
    setTimeout(()=>controller.abort(),ms);
    return controller.signal;
  };
  // Scan beyond the latest page on login/resume, even if old cached rows
  // surround a gap. A read receipt is not proof that this device has a copy.
  for(let start=0; !stopped(); start+=size) {
    const {data,error}=await db.from('messages')
      .select('id,deleted_for_all,deleted_for,edited_at,media_type')
      .eq('chat_id',chatId).order('created_at',{ascending:false}).order('id',{ascending:false})
      .range(start,start+size-1).abortSignal(deadline(20000));
    if(error || !data) throw Error('Could not read chat history');
    const stamps=new Map(data.map(r=>[r.id,JSON.stringify([r.id,r.deleted_for_all,r.deleted_for,r.edited_at,r.media_type])] as const));
    const missing=data.filter(r=>!next.has(stamps.get(r.id)!)).map(r=>r.id);
    for(let i=0;i<missing.length && !stopped();i+=20){
      const ids=missing.slice(i,i+20);
      const part=await db.from('messages').select('*').eq('chat_id',chatId).in('id',ids)
        .abortSignal(deadline(30000));
      if(part.error||!part.data)throw Error('Could not load chat attachments');
      const batch=part.data.map(rowToMessage);
      if(stopped())break;
      messages.push(...batch);
      onBatch?.(batch);
      // Do not checkpoint rows skipped by a partial response.
      for(const row of part.data) next.add(stamps.get(row.id)!);
      if(batch.length!==ids.length)throw Error('Incomplete message page');
    }
    if(data.length<size || (!catchUp && missing.length<size))break;
  }
  return {known:next,messages,hasMore:false};
}

export async function fetchRemoteMessages(
  chatId: string = CHAT_ID,
  limit: number = 50,
  beforeTimestamp?: number
): Promise<{ messages: ExtendedChatMessage[]; hasMore: boolean }> {
  try {
    const supabase = getSupabase();
    let query = supabase
      .from('messages')
      .select('*')
      .eq('chat_id', chatId)
      .order('created_at', { ascending: false })
      .limit(limit + 1);

    if (beforeTimestamp) {
      query = query.lt('created_at', new Date(beforeTimestamp).toISOString());
    }

    const { data, error } = await query;
    if (error) {
      console.warn('[chatSync] fetchRemoteMessages error:', error.message);
      // Fallback to high-speed Port-443 retained history bundle
      const cloudBundle = await crossDeviceSync.fetchHistoryBundle();
      if (Array.isArray(cloudBundle) && cloudBundle.length > 0) {
        return { messages: cloudBundle, hasMore: false };
      }
      return { messages: [], hasMore: false };
    }
    if (!data || !Array.isArray(data)) {
      const cloudBundle = await crossDeviceSync.fetchHistoryBundle();
      if (Array.isArray(cloudBundle) && cloudBundle.length > 0) {
        return { messages: cloudBundle, hasMore: false };
      }
      return { messages: [], hasMore: false };
    }

    const hasMore = data.length > limit;
    const rows = hasMore ? data.slice(0, limit) : data;
    const msgs = rows.reverse().map(rowToMessage);
    return { messages: msgs, hasMore };
  } catch (err) {
    console.warn('[chatSync] fetchRemoteMessages failed:', err);
    return { messages: [], hasMore: false };
  }
}

/**
 * Fetch all messages from Supabase (convenience helper)
 */
export async function fetchAllRemoteMessages(chatId: string = CHAT_ID): Promise<ExtendedChatMessage[]> {
  const result = await fetchRemoteMessages(chatId, 100);
  return result.messages;
}

/**
 * Save / upsert a single message to Supabase
 */
export async function saveRemoteMessage(msg: ExtendedChatMessage, chatId: string = CHAT_ID): Promise<boolean> {
  try {
    const supabase = getSupabase();
    const row = messageToRow(msg, chatId);
    if ((msg.type==='image' || msg.type==='video') && !msg.deletedForAll) {
      const sources:string[]=row.formatted_content.mediaUrls || [row.media_url];
      if(!sources.length || sources[0]!==row.media_url || sources.some(s=>!attachmentPath(s)))return false;
      // A retry must not overwrite a row that was committed before a timeout.
      const {error}=await supabase.from('messages').upsert(row,{onConflict:'id',ignoreDuplicates:true});
      if(error)return false;
      const {data:saved,error:readError}=await supabase.from('messages')
        .select('id,media_url,media_type,formatted_content,deleted_for_all')
        .eq('id',row.id).eq('chat_id',row.chat_id).eq('sender_id',row.sender_id).single();
      if(readError || !saved || saved.deleted_for_all || saved.media_type!==msg.type)return false;
      const persisted=saved.formatted_content?.mediaUrls || [saved.media_url];
      return attachmentPath(saved.media_url)===attachmentPath(sources[0]) &&
        Array.isArray(persisted) && persisted.length===sources.length &&
        sources.every((s,i)=>attachmentPath(s)===attachmentPath(persisted[i]) &&
          attachmentPath(s)===saved.formatted_content?.attachmentPaths?.[i]);
    }
    const { error } = await supabase.from('messages').upsert(row, { onConflict: 'id' });
    if (error) {
      console.warn('[chatSync] saveRemoteMessage error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] saveRemoteMessage failed:', err);
    return false;
  }
}

/**
 * Edit message text with audit timestamp in Supabase
 */
export async function editRemoteMessage(
  msgId: string,
  newText: string,
  senderId: 'surya' | 'sadhana'
): Promise<boolean> {
  try {
    const supabase = getSupabase();
    const allowedSenders = senderId === 'surya' ? ['surya', 'dharya'] : ['sadhana'];
    const { error } = await supabase
      .from('messages')
      .update({
        content: newText,
        edited_at: new Date().toISOString(),
      })
      .eq('id', msgId)
      .in('sender_id', allowedSenders);

    if (error) {
      console.warn('[chatSync] editRemoteMessage error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] editRemoteMessage failed:', err);
    return false;
  }
}

/**
 * Delete message for current user only ("Delete for me")
 */
export async function deleteRemoteMessageForMe(
  msgId: string,
  currentDeletedFor: string[] = [],
  userId: 'surya' | 'sadhana'
): Promise<boolean> {
  try {
    const supabase = getSupabase();
    const updated = Array.from(new Set([...currentDeletedFor, userId]));
    const { error } = await supabase
      .from('messages')
      .update({ deleted_for: updated })
      .eq('id', msgId);

    if (error) {
      console.warn('[chatSync] deleteRemoteMessageForMe error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] deleteRemoteMessageForMe failed:', err);
    return false;
  }
}

/**
 * Delete message for everyone ("Delete for everyone")
 */
export async function deleteRemoteMessageForEveryone(
  msgId: string,
  senderId: 'surya' | 'sadhana'
): Promise<boolean> {
  try {
    const supabase = getSupabase();
    const allowedSenders = senderId === 'surya' ? ['surya', 'dharya'] : ['sadhana'];
    const { error } = await supabase
      .from('messages')
      .update({
        deleted_for_all: true,
        content: 'This message was deleted',
      })
      .eq('id', msgId)
      .in('sender_id', allowedSenders);

    if (error) {
      console.warn('[chatSync] deleteRemoteMessageForEveryone error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] deleteRemoteMessageForEveryone failed:', err);
    return false;
  }
}

/**
 * Update message status (delivered / read) in Supabase
 */
export async function updateRemoteStatus(
  msgId: string,
  status: 'delivered' | 'read'
): Promise<boolean> {
  try {
    const supabase = getSupabase();
    const updateData: any = { status };
    if (status === 'read') {
      updateData.read_at = new Date().toISOString();
    } else if (status === 'delivered') {
      updateData.delivered_at = new Date().toISOString();
    }
    const query = supabase.from('messages').update(updateData).eq('id', msgId);
    const { error } = await (status==='delivered' ? query.neq('status','read') : query);
    if (error) {
      console.warn('[chatSync] updateRemoteStatus error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] updateRemoteStatus failed:', err);
    return false;
  }
}

/**
 * Mark all incoming messages from the other user as read in Supabase
 */
export async function markAllIncomingAsRead(
  currentUser: 'surya' | 'sadhana',
  chatId: string = CHAT_ID
): Promise<boolean> {
  try {
    const supabase = getSupabase();
    const partnerUser = currentUser === 'surya' ? 'sadhana' : 'surya';
    const otherSenders = partnerUser === 'surya' ? ['surya', 'dharya'] : ['sadhana'];

    const { error } = await supabase
      .from('messages')
      .update({ status: 'read', read_at: new Date().toISOString() })
      .eq('chat_id', chatId)
      .in('sender_id', otherSenders)
      .neq('status', 'read');

    if (error) {
      console.warn('[chatSync] markAllIncomingAsRead error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] markAllIncomingAsRead failed:', err);
    return false;
  }
}

/**
 * Update message reactions in Supabase
 */
export async function updateRemoteReactions(
  msgId: string,
  reactions: Record<string, string[]>
): Promise<boolean> {
  try {
    const supabase = getSupabase();
    const { error } = await supabase
      .from('messages')
      .update({ reactions })
      .eq('id', msgId);
    if (error) {
      console.warn('[chatSync] updateRemoteReactions error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] updateRemoteReactions failed:', err);
    return false;
  }
}

/**
 * Update message pinned state in Supabase
 */
export async function updateRemotePin(
  msgId: string,
  pinned: boolean
): Promise<boolean> {
  try {
    const supabase = getSupabase();
    const { error } = await supabase
      .from('messages')
      .update({
        pinned,
        pinned_at: pinned ? new Date().toISOString() : null,
      })
      .eq('id', msgId);
    if (error) {
      console.warn('[chatSync] updateRemotePin error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] updateRemotePin failed:', err);
    return false;
  }
}

/**
 * Update message starred state in Supabase
 */
export async function updateRemoteStar(
  msgId: string,
  isStarred: boolean
): Promise<boolean> {
  try {
    const supabase = getSupabase();
    const { error } = await supabase
      .from('messages')
      .update({
        starred_by: isStarred ? ['all'] : [],
      })
      .eq('id', msgId);
    if (error) {
      console.warn('[chatSync] updateRemoteStar error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] updateRemoteStar failed:', err);
    return false;
  }
}

/**
 * Update poll options / votes in Supabase
 */
export async function updateRemotePoll(
  msgId: string,
  poll: ExtendedChatMessage['poll']
): Promise<boolean> {
  try {
    const supabase = getSupabase();
    const { error } = await supabase
      .from('messages')
      .update({
        poll_question: poll?.question || null,
        poll_options: poll?.options || null,
        poll_type: poll?.pollType || 'single',
      })
      .eq('id', msgId);
    if (error) {
      console.warn('[chatSync] updateRemotePoll error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] updateRemotePoll failed:', err);
    return false;
  }
}

/**
 * Delete a message permanently from Supabase with sender authorization
 */
export async function deleteRemoteMessage(
  msgId: string,
  senderId?: 'surya' | 'sadhana'
): Promise<boolean> {
  try {
    const supabase = getSupabase();
    let query = supabase.from('messages').delete().eq('id', msgId).eq('chat_id', CHAT_ID);
    if (senderId) {
      // Check sender authorization (also account for 'dharya' alias for surya)
      const allowedSenders = senderId === 'surya' ? ['surya', 'dharya'] : ['sadhana'];
      query = query.in('sender_id', allowedSenders);
    }
    const { error } = await query;
    if (error) {
      console.warn('[chatSync] deleteRemoteMessage error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] deleteRemoteMessage failed:', err);
    return false;
  }
}

/**
 * Permanently delete all messages in the chat conversation from Supabase
 */
export async function clearRemoteChat(chatId: string = CHAT_ID): Promise<boolean> {
  try {
    const supabase = getSupabase();
    const { error } = await supabase.from('messages').delete().eq('chat_id', chatId);
    if (error) {
      console.warn('[chatSync] clearRemoteChat error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[chatSync] clearRemoteChat failed:', err);
    return false;
  }
}

/**
 * Merge local and remote message lists seamlessly without duplicates
 */
export function mergeMessages(
  localMsgs: ExtendedChatMessage[],
  remoteMsgs: ExtendedChatMessage[]
): ExtendedChatMessage[] {
  const map = new Map<string, ExtendedChatMessage>();

  // Insert remote messages first (authoritative DB data)
  for (const rm of remoteMsgs) {
    map.set(rm.id, rm);
  }

  // Merge local messages:
  for (const lm of localMsgs) {
    const existing = map.get(lm.id);
    if (!existing) {
      // Local message not in DB yet (e.g. freshly sent offline/optimistic)
      map.set(lm.id, lm);
      // Reading history must not re-send local rows or resurrect deleted messages.
    } else {
      // If local has more advanced status or reactions, preserve or merge
      const statusRank: Record<string, number> = {
        sending: 0,
        sent: 1,
        delivered: 2,
        read: 3,
      };
      const remoteRank = statusRank[existing.status || 'sent'] ?? 1;
      const localRank = statusRank[lm.status || 'sent'] ?? 1;
      const higherStatus = localRank > remoteRank ? lm.status : existing.status;

      // Merge reactions
      const mergedReactions: Record<string, string[]> = {
        ...(existing.reactions || {}),
        ...(lm.reactions || {}),
      };

      // Merge deletedFor and deletedForAll
      const mergedDeletedFor = Array.from(new Set([
        ...(existing.deletedFor || []),
        ...(lm.deletedFor || []),
      ]));
      const isDeletedForAll = !!(existing.deletedForAll || lm.deletedForAll);

      map.set(lm.id, {
        ...existing,
        status: higherStatus,
        read: higherStatus === 'read' || existing.read || lm.read,
        reactions: mergedReactions,
        isPinned: existing.isPinned !== undefined ? existing.isPinned : lm.isPinned,
        isStarred: existing.isStarred !== undefined ? existing.isStarred : lm.isStarred,
        isOpened: existing.isOpened || lm.isOpened,
        poll: existing.poll || lm.poll,
        replyTo: existing.replyTo || lm.replyTo,
        documentName: existing.documentName || lm.documentName,
        documentSize: existing.documentSize || lm.documentSize,
        documentUrl: isDeletedForAll ? undefined : (existing.documentUrl || lm.documentUrl),
        audioUrl: isDeletedForAll ? undefined : (existing.audioUrl || lm.audioUrl),
        audioDuration: existing.audioDuration || lm.audioDuration,
        mediaUrl: isDeletedForAll ? undefined : (existing.mediaUrl?.startsWith('blob:') && lm.mediaUrl && !lm.mediaUrl.startsWith('blob:') ? lm.mediaUrl : existing.mediaUrl || lm.mediaUrl),
        mediaUrls: isDeletedForAll ? undefined : (existing.mediaUrls || lm.mediaUrls),
        deletedFor: mergedDeletedFor,
        deletedForAll: isDeletedForAll,
        text: isDeletedForAll ? 'This message was deleted' : (existing.text || lm.text),
      });
    }
  }

  // Return sorted array
  return Array.from(map.values()).sort((a, b) => a.timestamp - b.timestamp);
}
