import React, { useState, useEffect, useRef, useCallback } from 'react';
import { crossDeviceSync } from '../../services/crossDeviceSyncService';
import { pushNotificationService } from '../../services/pushNotificationService';
import {
  Phone,
  PhoneOff,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  RotateCcw,
  Lock,
  Sparkles,
  Shield,
  CheckCircle,
} from 'lucide-react';

interface WhatsAppCallModalProps {
  callType: 'audio' | 'video' | 'screen';
  displayStream?: MediaStream | null;
  minimized?: boolean;
  onShowMessages?: () => void;
  partnerName: string;
  partnerUser: 'surya' | 'sadhana';
  currentUser: 'surya' | 'sadhana';
  isIncoming?: boolean;
  incomingOffer?: any;
  callId?: string;
  onClose: (durationSecs: number, status: 'completed' | 'missed' | 'declined') => void;
  channelRef: React.MutableRefObject<any>;
}

// Configurable STUN and TURN relay servers
export function getRtcConfiguration(): RTCConfiguration {
  const metaEnv = (import.meta as any).env || {};
  const envStun = (metaEnv.VITE_STUN_SERVER as string)?.trim();
  const envTurn = (metaEnv.VITE_TURN_SERVER as string)?.trim();
  const envTurnUser = (metaEnv.VITE_TURN_USERNAME as string)?.trim();
  const envTurnPass = (metaEnv.VITE_TURN_PASSWORD as string)?.trim();

  const servers: RTCIceServer[] = [];

  if (envStun) {
    servers.push({ urls: envStun });
  }

  if (envTurn) {
    const customTurn: RTCIceServer = { urls: envTurn };
    if (envTurnUser) customTurn.username = envTurnUser;
    if (envTurnPass) customTurn.credential = envTurnPass;
    servers.push(customTurn);
  }

  // Reliable global fallback STUN & TURN
  servers.push(
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    }
  );

  return {
    iceServers: servers,
    iceCandidatePoolSize: 10,
  };
}

// Embed the first ICE candidates in SDP so an incoming modal cannot miss them.
export function waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(resolve => {
    const done = () => { clearTimeout(timeout); pc.removeEventListener('icegatheringstatechange', check); resolve(); };
    const check = () => { if (pc.iceGatheringState === 'complete') done(); };
    const timeout = window.setTimeout(done, 2500);
    pc.addEventListener('icegatheringstatechange', check);
    check();
  });
}

export const WhatsAppCallModal: React.FC<WhatsAppCallModalProps> = ({
  callType,
  displayStream, minimized = false, onShowMessages,
  partnerName,
  partnerUser,
  currentUser,
  isIncoming = false,
  incomingOffer,
  callId,
  onClose,
  channelRef,
}) => {
  const callIdRef = useRef(callId || crypto.randomUUID());
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closeCall = useCallback((duration: number, status: 'completed' | 'missed' | 'declined') => {
    onCloseRef.current(duration, status);
  }, []);
  const generationRef = useRef(0);
  const acceptingRef = useRef(false);
  const offerRetryRef = useRef<number | null>(null);
  const answerPayloadRef = useRef<any>(null);
  const answerAppliedRef = useRef(false);
  const flippingRef = useRef(false);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const disconnectTimerRef = useRef<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [callError, setCallError] = useState<string | null>(null);

  // Call Lifecycle States
  const [callStatus, setCallStatus] = useState<'incoming' | 'calling' | 'ringing' | 'connecting' | 'connected' | 'ended'>(
    isIncoming ? 'incoming' : 'calling'
  );
  const [durationSecs, setDurationSecs] = useState<number>(0);

  // Audio/Video Controls
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(callType === 'audio');
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [hasCameraAccess, setHasCameraAccess] = useState(false);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);

  // WebRTC & Media Element Refs
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteAudioStreamRef = useRef<MediaStream | null>(null);
  const speakerOnRef = useRef(true);
  const playbackAttemptRef = useRef(0);

  const durationTimerRef = useRef<number | null>(null);
  const ringtoneTimerRef = useRef<number | null>(null);
  const callTimeoutRef = useRef<number | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const isCleaningUpRef = useRef<boolean>(false);
  const callBroadcastRef = useRef<BroadcastChannel | null>(null);

  // Keep voice on an audio-only stream. Rebind it when the incoming/active UI changes.
  const resumeRemoteAudio = useCallback(() => {
    const element = remoteAudioRef.current;
    const stream = remoteAudioStreamRef.current;
    if (!element || !stream?.getAudioTracks().length || isCleaningUpRef.current) return;
    const attempt = ++playbackAttemptRef.current;
    if (element.srcObject !== stream) element.srcObject = stream;
    element.defaultMuted = false;
    element.muted = !speakerOnRef.current;
    element.volume = 1;
    void element.play().then(() => {
      if (attempt === playbackAttemptRef.current) setPlaybackBlocked(false);
    }).catch((error: unknown) => {
      if (attempt !== playbackAttemptRef.current || isCleaningUpRef.current) return;
      // A newer playback request can interrupt an older one while tracks arrive.
      if ((error as { name?: string })?.name !== 'AbortError') setPlaybackBlocked(true);
    });
  }, []);

  const bindRemoteAudio = useCallback((element: HTMLAudioElement | null) => {
    playbackAttemptRef.current += 1;
    remoteAudioRef.current = element;
    if (element) resumeRemoteAudio();
  }, [resumeRemoteAudio]);

  const enableCallAudio = () => {
    speakerOnRef.current = true;
    setIsSpeakerOn(true);
    resumeRemoteAudio();
  };

  const handleToggleSpeaker = () => {
    speakerOnRef.current = !speakerOnRef.current;
    setIsSpeakerOn(speakerOnRef.current);
    resumeRemoteAudio();
  };

  // High-reliability signaling sender
  const sendSignal = useCallback((event: string, payload: any) => {
    payload = { ...payload, callId: callIdRef.current };
    try {
      crossDeviceSync.publish(event, payload);
    } catch {}

    try {
      channelRef.current?.send({
        type: 'broadcast',
        event,
        payload,
      });
    } catch {}

    try {
      callBroadcastRef.current?.postMessage({
        event,
        payload,
      });
    } catch {}

    try {
      localStorage.setItem('whatsapp_call_signal', JSON.stringify({
        event,
        payload,
        timestamp: Date.now() + Math.random(),
      }));
    } catch {}
  }, [channelRef]);

  // Web Audio Ringtone generator (WhatsApp-style ringing chime)
  const playRingtoneTone = useCallback(() => {
    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([200, 100, 200]);
      }
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      const playTone = (freq: number, delay: number, dur: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);
        gain.gain.setValueAtTime(0.04, ctx.currentTime + delay);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + delay);
        osc.stop(ctx.currentTime + delay + dur);
      };

      window.setTimeout(() => { void ctx.close(); }, 1800);
      if (isIncoming) {
        playTone(523.25, 0, 0.4); // C5
        playTone(659.25, 0.2, 0.4); // E5
        playTone(783.99, 0.4, 0.6); // G5
      } else {
        playTone(440, 0, 1.2);
        playTone(480, 0, 1.2);
      }
    } catch {}
  }, [isIncoming]);

  // Cleanly stop media tracks and timers
  const cleanupMediaAndTimers = useCallback(() => {
    if (isCleaningUpRef.current) return;
    isCleaningUpRef.current = true;

    generationRef.current += 1;
    if (offerRetryRef.current) clearInterval(offerRetryRef.current);
    if (durationTimerRef.current) clearInterval(durationTimerRef.current);
    durationTimerRef.current = null;
    if (ringtoneTimerRef.current) clearInterval(ringtoneTimerRef.current);
    if (callTimeoutRef.current) clearTimeout(callTimeoutRef.current);
    if (disconnectTimerRef.current) clearTimeout(disconnectTimerRef.current);
    playbackAttemptRef.current += 1;
    remoteAudioStreamRef.current = null;
    remoteStreamRef.current = null;
    pendingCandidatesRef.current = [];
    [remoteAudioRef.current, remoteVideoRef.current, localVideoRef.current].forEach(element => {
      if (element) { element.pause(); element.srcObject = null; }
    });

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      localStreamRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.ontrack = null;
      pcRef.current.onicecandidate = null;
      try { pcRef.current.close(); } catch {}
      pcRef.current = null;
    }
  }, []);



  // Never substitute silent/generated tracks for denied microphone access.
  const getLocalMedia = async (mode: 'user' | 'environment'): Promise<MediaStream> => {
    if (callType === 'screen') {
      const stream = isIncoming ? new MediaStream() : displayStream;
      if (!stream || (!isIncoming && !stream.getVideoTracks().some(track => track.readyState === 'live'))) throw new Error('Screen sharing stopped. Start sharing again.');
      localStreamRef.current = stream;
      if (!isIncoming) {
        stream.getVideoTracks().forEach(track => { track.onended = () => handleEndCall(false); });
        if (!stream.getAudioTracks().length) setNotice('No screen audio was shared. Choose a browser tab and enable Share tab audio to include sound.');
      }
      setHasCameraAccess(stream.getVideoTracks().length > 0);
      return stream;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Calling requires HTTPS and a browser with microphone support.');
    }
    const generation = generationRef.current;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: callType === 'video' ? { facingMode: mode } : false,
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      if (callType !== 'video') throw error;
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }
    if (generation !== generationRef.current || isCleaningUpRef.current) {
      stream.getTracks().forEach(track => track.stop());
      throw new Error('Call cancelled.');
    }
    localStreamRef.current = stream;
    const hasVideo = stream.getVideoTracks().length > 0;
    setHasCameraAccess(hasVideo);
    setIsVideoOff(!hasVideo);
    if (callType === 'video' && !hasVideo) setNotice('Camera unavailable. Continuing with audio only.');
    return stream;
  };

  const failCall = (error: unknown) => {
    cleanupMediaAndTimers();
    sendSignal('call_ended', { from: currentUser, to: partnerUser, durationSecs: 0 });
    const name = error instanceof Error ? error.name : '';
    const message = name === 'NotAllowedError' ? 'Microphone access was blocked. Allow microphone access in your browser settings and try again.'
      : name === 'NotFoundError' ? 'No microphone was found. Connect a microphone and try again.'
      : name === 'NotReadableError' ? 'Your microphone or camera is busy. Close other apps using it and try again.'
      : error instanceof Error ? error.message : 'Could not connect the call. Check camera and microphone permissions.';
    setCallError(message);
    setCallStatus('ended');
  };

  // Start live call duration timer
  const startCallTimer = useCallback(() => {
    if (ringtoneTimerRef.current) clearInterval(ringtoneTimerRef.current);
    if (callTimeoutRef.current) clearTimeout(callTimeoutRef.current);
    setCallStatus('connected');

    if (!durationTimerRef.current) {
      durationTimerRef.current = window.setInterval(() => {
        setDurationSecs((prev) => prev + 1);
      }, 1000);
    }
  }, []);

  // Setup WebRTC PeerConnection
  const createPeerConnection = (stream: MediaStream): RTCPeerConnection => {
    if (pcRef.current) {
      try { pcRef.current.close(); } catch {}
    }

    const pc = new RTCPeerConnection(getRtcConfiguration());
    pcRef.current = pc;

    stream.getTracks().forEach((track) => {
      try { pc.addTrack(track, stream); } catch {}
    });

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendSignal('webrtc_ice_candidate', {
          from: currentUser,
          to: partnerUser,
          candidate: {
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex,
            usernameFragment: event.candidate.usernameFragment,
          },
        });
      }
    };

    pc.ontrack = (event) => {
      const rStream = remoteStreamRef.current || new MediaStream();
      if (!rStream.getTracks().some(track => track.id === event.track.id)) rStream.addTrack(event.track);
      remoteStreamRef.current = rStream;

      if (remoteVideoRef.current && callType !== 'audio') {
        remoteVideoRef.current.srcObject = rStream;
        remoteVideoRef.current.play().catch(() => {});
        if (event.track.kind === 'video') {
          setHasRemoteVideo(true);
        }
      }
      if (event.track.kind === 'audio') {
        const audioStream = remoteAudioStreamRef.current || new MediaStream();
        if (!audioStream.getTracks().some(track => track.id === event.track.id)) audioStream.addTrack(event.track);
        remoteAudioStreamRef.current = audioStream;
        event.track.onunmute = resumeRemoteAudio;
        resumeRemoteAudio();
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        if (disconnectTimerRef.current) clearTimeout(disconnectTimerRef.current);
        disconnectTimerRef.current = null;
        setNotice(null);
        startCallTimer();
      } else if (pc.connectionState === 'disconnected') {
        setNotice('Connection interrupted. Trying to reconnect...');
        if (!disconnectTimerRef.current) disconnectTimerRef.current = window.setTimeout(() => {
          if (pc.connectionState === 'disconnected') failCall(new Error('Connection lost. Please call again.'));
        }, 15000);
      } else if (pc.connectionState === 'failed') {
        failCall(new Error('Connection failed. Please try calling again.'));
      }
    };

    return pc;
  };

  // Attach local stream to self-camera video element whenever mounted
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current && callType !== 'audio') {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play().catch(() => {});
    }
  }, [hasCameraAccess, callType, callStatus, isVideoOff]);

  // Ensure remote stream is consistently attached whenever connected or stream updates
  useEffect(() => {
    if (remoteStreamRef.current) {
      if (remoteVideoRef.current && callType !== 'audio') {
        remoteVideoRef.current.srcObject = remoteStreamRef.current;
        remoteVideoRef.current.play().catch(() => {});
      }
      resumeRemoteAudio();
    }
  }, [callStatus, callType, hasRemoteVideo, resumeRemoteAudio]);

  // ── CALL LIFECYCLE ──
  useEffect(() => {
    let isMounted = true;
    const generation = ++generationRef.current;
    isCleaningUpRef.current = false;
    answerAppliedRef.current = false;

    const setupCall = async () => {
      if (!isIncoming) {
        // ── OUTGOING CALL SETUP ──
        playRingtoneTone();
        ringtoneTimerRef.current = window.setInterval(playRingtoneTone, 3500);

        // 35s timeout: no answer -> missed call
        callTimeoutRef.current = window.setTimeout(() => {
          if (isMounted) {
            handleEndCall(true);
          }
        }, 35000);

        const stream = await getLocalMedia(facingMode);
        if (!isMounted) return;
        const pc = createPeerConnection(stream);

        try {
          const offer = await pc.createOffer({
            offerToReceiveAudio: true,
            offerToReceiveVideo: callType === 'video',
          });
          await pc.setLocalDescription(offer);
          await waitForIceGathering(pc);
          if (!isMounted || isCleaningUpRef.current) return;

          // Broadcast call offer with explicit SDP object
          const offerPayload = {
            from: currentUser,
            to: partnerUser,
            caller: currentUser,
            recipient: partnerUser,
            callType,
            offer: {
              type: pc.localDescription?.type || offer.type,
              sdp: pc.localDescription?.sdp || offer.sdp,
            },
            timestamp: Date.now(),
          };
          sendSignal('call_offer', offerPayload);
          pushNotificationService?.notifyCall?.('call', currentUser, partnerUser, callIdRef.current);
          offerRetryRef.current = window.setInterval(() => {
            if (!isCleaningUpRef.current && !answerAppliedRef.current) sendSignal('call_offer', offerPayload);
          }, 3000);
        } catch (err) {
          if (isMounted) failCall(err);
        }
      } else {
        // ── INCOMING CALL SETUP ──
        playRingtoneTone();
        ringtoneTimerRef.current = window.setInterval(playRingtoneTone, 2800);

        callTimeoutRef.current = window.setTimeout(() => {
          if (isMounted) {
            handleDeclineIncomingCall();
          }
        }, 35000);
      }
    };

    setupCall().catch(error => { if (isMounted) failCall(error); });

    // ── UNIFIED SIGNAL HANDLER ──
    const handleSignal = async (event: string, payload: any) => {
      if (!payload || isCleaningUpRef.current || payload.from !== partnerUser || payload.to !== currentUser || (payload.callId && payload.callId !== callIdRef.current)) return;

      if (event === 'call_ringing' && !isIncoming && !answerAppliedRef.current) setCallStatus('ringing');
      // The caller retries a lost offer/answer exchange until it receives the answer.
      if (event === 'call_offer' && isIncoming && answerPayloadRef.current) {
        sendSignal('call_accepted', answerPayloadRef.current);
      }

      // 1. Call accepted / answer by recipient
      if (
        (event === 'call_accepted' || event === 'call:accepted' || event === 'call:answer') &&
        (payload.to === currentUser || payload.recipient === currentUser || payload.caller === currentUser)
      ) {
        if (isIncoming || !payload.answer || answerAppliedRef.current) return;
        answerAppliedRef.current = true;
        if (offerRetryRef.current) clearInterval(offerRetryRef.current);
        if (ringtoneTimerRef.current) clearInterval(ringtoneTimerRef.current);
        if (callTimeoutRef.current) clearTimeout(callTimeoutRef.current);

        if (payload.answer && pcRef.current) {
          try {
            if (pcRef.current.signalingState === 'have-local-offer') {
              const desc = new RTCSessionDescription({
                type: payload.answer.type || 'answer',
                sdp: payload.answer.sdp || payload.answer,
              });
              await pcRef.current.setRemoteDescription(desc);

              // Drain queued ICE candidates
              while (pendingCandidatesRef.current.length > 0) {
                const cand = pendingCandidatesRef.current.shift();
                if (cand && pcRef.current) {
                  await pcRef.current.addIceCandidate(cand).catch(() => {});
                }
              }
            }
          } catch (e) {
            failCall(e);
            return;
          }
        }
        if (!isCleaningUpRef.current) {
          if (pcRef.current?.connectionState === 'connected') return;
          setCallStatus('connecting');
          callTimeoutRef.current = window.setTimeout(() => failCall(new Error('Connection timed out. Please try again.')), 30000);
        }
      }

      // 2. ICE Candidate received
      if (
        (event === 'webrtc_ice_candidate' || event === 'call:ice-candidate') &&
        (payload.to === currentUser || payload.from === partnerUser) &&
        payload.candidate
      ) {
        try {
          const candInit = payload.candidate.candidate ? payload.candidate : { candidate: payload.candidate };
          const cand = new RTCIceCandidate(candInit);
          if (pcRef.current && pcRef.current.remoteDescription) {
            pcRef.current.addIceCandidate(cand).catch(() => {});
          } else {
            pendingCandidatesRef.current.push(cand);
          }
        } catch {}
      }

      // 3. Partner declined
      if (
        (event === 'call_declined' || event === 'call:rejected' || event === 'call:busy') &&
        (payload.to === currentUser || payload.caller === currentUser || payload.recipient === partnerUser)
      ) {
        cleanupMediaAndTimers();
        setCallStatus('ended');
        setTimeout(() => closeCall(0, 'declined'), 300);
      }

      // 4. Partner ended
      if (
        (event === 'call_ended' || event === 'call:ended' || event === 'call:cancelled') &&
        (payload.to === currentUser || payload.from === partnerUser || !payload.to)
      ) {
        cleanupMediaAndTimers();
        setCallStatus('ended');
        setTimeout(() => closeCall(payload.durationSecs || 0, 'completed'), 300);
      }
    };

    // BroadcastChannel listener
    try {
      callBroadcastRef.current = new BroadcastChannel('dharya_call_signaling');
      callBroadcastRef.current.onmessage = (e) => {
        if (e.data?.event && e.data?.payload) {
          handleSignal(e.data.event, e.data.payload);
        }
      };
    } catch {}

    // CustomEvent listener
    const onCustomEvent = (e: any) => {
      const detail = e?.detail;
      if (detail?.event && detail?.payload) {
        handleSignal(detail.event, detail.payload);
      }
    };
    window.addEventListener('whatsapp_call_signal', onCustomEvent);

    // Cross-tab StorageEvent listener
    const onStorageEvent = (e: StorageEvent) => {
      if (e.key === 'whatsapp_call_signal' && e.newValue) {
        try {
          const { event, payload } = JSON.parse(e.newValue);
          handleSignal(event, payload);
        } catch {}
      }
    };
    window.addEventListener('storage', onStorageEvent);

    return () => {
      isMounted = false;
      if (generationRef.current === generation) generationRef.current += 1;
      window.removeEventListener('whatsapp_call_signal', onCustomEvent);
      window.removeEventListener('storage', onStorageEvent);
      if (callBroadcastRef.current) {
        try {
          callBroadcastRef.current.close();
        } catch {}
        callBroadcastRef.current = null;
      }
      cleanupMediaAndTimers();
    };
  }, [isIncoming, currentUser, partnerUser, callType, startCallTimer, cleanupMediaAndTimers, playRingtoneTone, sendSignal, closeCall]);

  // Accept incoming call
  const handleAcceptIncomingCall = async () => {
    if (acceptingRef.current || isCleaningUpRef.current) return;
    acceptingRef.current = true;
    setCallStatus('connecting');
    const generation = generationRef.current;
    if (ringtoneTimerRef.current) clearInterval(ringtoneTimerRef.current);
    if (callTimeoutRef.current) clearTimeout(callTimeoutRef.current);

    try {
      const stream = await getLocalMedia(facingMode);
      const pc = createPeerConnection(stream);
      if (!incomingOffer) throw new Error('The call invitation has expired. Please call again.');
      if (incomingOffer) {
        const desc = new RTCSessionDescription({
          type: incomingOffer.type || 'offer',
          sdp: incomingOffer.sdp || incomingOffer,
        });
        await pc.setRemoteDescription(desc);

        // Drain queued ICE candidates
        while (pendingCandidatesRef.current.length > 0) {
          const cand = pendingCandidatesRef.current.shift();
          if (cand) {
            await pc.addIceCandidate(cand).catch(() => {});
          }
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await waitForIceGathering(pc);
        if (generation !== generationRef.current || isCleaningUpRef.current) return;

        answerPayloadRef.current = {
          from: currentUser,
          to: partnerUser,
          caller: partnerUser,
          recipient: currentUser,
          answer: {
            type: pc.localDescription?.type || answer.type,
            sdp: pc.localDescription?.sdp || answer.sdp,
          },
          timestamp: Date.now(),
        };
        sendSignal('call_accepted', answerPayloadRef.current);
      } else {
        sendSignal('call_accepted', {
          from: currentUser,
          to: partnerUser,
          caller: partnerUser,
          recipient: currentUser,
          timestamp: Date.now(),
        });
      }
    } catch (err) {
      if (generation === generationRef.current && !isCleaningUpRef.current) failCall(err);
      return;
    }

    if (isCleaningUpRef.current) return;
    if (pcRef.current?.connectionState === 'connected') return;
    setCallStatus('connecting');
    callTimeoutRef.current = window.setTimeout(() => failCall(new Error('Connection timed out. Please try again.')), 30000);
  };



  // Decline incoming call
  const handleDeclineIncomingCall = () => {
    cleanupMediaAndTimers();
    sendSignal('call_declined', {
      from: currentUser,
      to: partnerUser,
      caller: partnerUser,
      recipient: currentUser,
    });
    closeCall(0, 'declined');
  };

  // End active call
  const handleEndCall = (isMissed = false) => {
    cleanupMediaAndTimers();
    setCallStatus('ended');

    const finalDuration = durationSecs;
    sendSignal('call_ended', {
      from: currentUser,
      to: partnerUser,
      caller: currentUser,
      recipient: partnerUser,
      durationSecs: finalDuration,
    });

    if (!isIncoming && (isMissed || (!answerAppliedRef.current && finalDuration === 0))) {
      pushNotificationService?.notifyCall?.('missed_call', currentUser, partnerUser, callIdRef.current);
    }

    setTimeout(() => {
      closeCall(finalDuration, isMissed ? 'missed' : 'completed');
    }, 350);
  };

  // Toggle Microphone Mute
  const handleToggleMute = () => {
    if (localStreamRef.current) {
      const audioTracks = localStreamRef.current.getAudioTracks();
      audioTracks.forEach((t) => {
        t.enabled = isMuted;
      });
    }
    setIsMuted(!isMuted);
  };

  // Toggle Video Camera
  const handleToggleVideo = () => {
    if (!localStreamRef.current?.getVideoTracks().length) {
      setNotice('Camera unavailable. Check camera permissions and start a new video call.');
      return;
    }
    if (localStreamRef.current) {
      const videoTracks = localStreamRef.current.getVideoTracks();
      videoTracks.forEach((t) => {
        t.enabled = isVideoOff;
      });
    }
    setIsVideoOff(!isVideoOff);
  };

  // Flip Camera (Front / Back on Mobile)
  const handleFlipCamera = async () => {
    if (flippingRef.current || !localStreamRef.current || !pcRef.current) return;
    flippingRef.current = true;
    const nextMode = facingMode === 'user' ? 'environment' : 'user';
    const stream = localStreamRef.current;
    let replacement: MediaStream | null = null;
    try {
      replacement = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: nextMode } }, audio: false });
      if (isCleaningUpRef.current || stream !== localStreamRef.current) return;
      const track = replacement.getVideoTracks()[0];
      const sender = pcRef.current?.getSenders().find(s => s.track?.kind === 'video');
      if (!track || !sender) return;
      track.enabled = !isVideoOff;
      await sender.replaceTrack(track);
      stream.getVideoTracks().forEach(old => { stream.removeTrack(old); old.stop(); });
      stream.addTrack(track);
      replacement = null;
      setFacingMode(nextMode);
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
    } catch {
      setNotice('Could not switch cameras. Your current camera is still active.');
      // Keep the current camera and microphone when no alternate camera exists.
    } finally {
      replacement?.getTracks().forEach(track => track.stop());
      flippingRef.current = false;
    }
  };

  const noticeBanner = notice || playbackBlocked ? <div role="status" className="absolute top-36 inset-x-4 z-40 rounded-xl bg-black/80 p-3 text-center text-sm text-white">{notice}{playbackBlocked && <button className="block mx-auto rounded-full bg-[#00a884] px-4 py-2 mt-2" onClick={enableCallAudio}>Tap to hear the call</button>}<button aria-label="Dismiss notification" className="ml-3 underline" onClick={() => setNotice(null)}>Dismiss</button></div> : null;

  const formatDuration = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  };

  // ── 1. INCOMING CALL SCREEN ──
  if (callError) {
    return <div role="alert" className="fixed inset-0 z-50 bg-[#091516] text-white flex flex-col items-center justify-center gap-6 p-8 text-center">
      <PhoneOff className="w-12 h-12 text-rose-500" />
      <h2 className="text-xl font-bold">Call could not connect</h2>
      <p>{callError}</p>
      <p>Check your connection and camera or microphone permissions, then try again.</p>
      <button className="rounded-full bg-[#00a884] px-6 py-3" onClick={() => closeCall(0, 'declined')}>Close</button>
    </div>;
  }

  if (callStatus === 'incoming') {
    return (
      <div className="fixed inset-0 z-50 bg-[#091516] flex flex-col justify-between p-6 sm:p-10 text-center text-white select-none animate-in fade-in duration-200 overflow-hidden">
        {/* Permanent audio & video tags so refs are never null */}
        <audio ref={bindRemoteAudio} onLoadedMetadata={resumeRemoteAudio} autoPlay playsInline className="hidden" />
        <video ref={remoteVideoRef} muted autoPlay playsInline className="hidden" />

        {noticeBanner}
      {/* Subtle WhatsApp Calling Watermark Pattern */}
        <div
          className="absolute inset-0 pointer-events-none opacity-[0.04]"
          style={{
            backgroundImage: `url("data:image/svg+xml,%3Csvg width='80' height='80' viewBox='0 0 80 80' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M14 16c2.5 0 4.5-2 4.5-4.5S16.5 7 14 7s-4.5 2-4.5 4.5 2 4.5 4.5 4.5zm40 20c2.5 0 4.5-2 4.5-4.5S56.5 27 54 27s-4.5 2-4.5 4.5 2 4.5 4.5 4.5zm-30 24c2.5 0 4.5-2 4.5-4.5S26.5 51 24 51s-4.5 2-4.5 4.5 2 4.5 4.5 4.5z' fill='%23ffffff'/%3E%3C/svg%3E")`,
          }}
        />

        {/* Top Branding & Status */}
        <div className="pt-8 space-y-2.5 relative z-10">
          <div className="inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-xs text-[#25d366] font-medium backdrop-blur-md">
            <Lock className="w-3.5 h-3.5" />
            <span>Private call</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">{partnerName}</h2>
          <p className="text-sm font-medium text-[#25d366] animate-pulse flex items-center justify-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#25d366] animate-ping" />
            <span>Incoming {callType === 'screen' ? 'Screen Share' : callType === 'video' ? 'Video Call' : 'Voice Call'}...</span>
          </p>
        </div>

        {/* Center Animated Avatar with Pulsing Waves */}
        <div className="relative my-auto flex items-center justify-center z-10">
          <div className="absolute w-56 h-56 rounded-full bg-[#25d366]/10 animate-ping" style={{ animationDuration: '2.5s' }} />
          <div className="absolute w-44 h-44 rounded-full bg-[#25d366]/20 animate-pulse" />
          <div className="relative w-32 h-32 rounded-full bg-gradient-to-tr from-[#00a884] to-[#128c7e] text-white font-bold text-5xl flex items-center justify-center shadow-2xl border-4 border-[#25d366]/40 ring-8 ring-white/5">
            {partnerName[0]}
          </div>
        </div>

        {/* Bottom Accept / Decline Controls */}
        <div className="pb-10 space-y-6 relative z-10">
          <div className="flex items-center justify-center gap-12 sm:gap-20">
            {/* Decline Button */}
            <div className="flex flex-col items-center gap-2">
              <button
                onClick={handleDeclineIncomingCall}
                className="w-16 h-16 rounded-full bg-[#ea0038] hover:bg-[#d00030] active:scale-90 text-white flex items-center justify-center shadow-[0_0_24px_rgba(234,0,56,0.5)] transition-all cursor-pointer"
                aria-label="Decline" title="Decline"
              >
                <PhoneOff className="w-7 h-7" />
              </button>
              <span className="text-xs text-[#8696a0] font-medium">Decline</span>
            </div>

            {/* Accept Button */}
            <div className="flex flex-col items-center gap-2">
              <button
                onClick={handleAcceptIncomingCall}
                className="w-16 h-16 rounded-full bg-[#25d366] hover:bg-[#20ba59] active:scale-90 text-white flex items-center justify-center shadow-[0_0_28px_rgba(37,211,102,0.6)] transition-all animate-bounce cursor-pointer"
                aria-label="Accept" title="Accept"
              >
                <Phone className="w-7 h-7" />
              </button>
              <span className="text-xs text-[#25d366] font-medium">Accept</span>
            </div>
          </div>
          <p className="text-[11px] text-[#8696a0]">Only answer calls you expect.</p>
        </div>
      </div>
    );
  }

  // ── 2. ACTIVE VIDEO CALL SCREEN ──
  if (callType === 'screen') {
    return <section aria-label="Screen sharing" className={minimized ? 'hidden' : 'fixed inset-0 z-50 bg-[#070e10] text-white flex flex-col'}>
      <audio ref={bindRemoteAudio} onLoadedMetadata={resumeRemoteAudio} autoPlay playsInline />
      <nav aria-label="Chat navigation" className="flex items-center gap-3 p-4 bg-[#202c33]">
        <button onClick={onShowMessages} className="rounded-lg px-4 py-2 bg-white/10">Messages</button>
        <span className="rounded-lg px-4 py-2 bg-[#008069]" aria-current="page">Screen Share</span>
        <button onClick={() => handleEndCall(false)} className="ml-auto rounded-lg px-4 py-2 bg-red-600">Stop</button>
      </nav>
      <p className="p-3 text-center text-sm">{isIncoming ? partnerName + ' is sharing their screen' : 'Your screen is shared'} · Screen sound only · Microphone off</p>
      <p role="status" className="text-center text-sm text-gray-300">{callStatus === 'connected' ? 'Connected' : 'Waiting for connection…'}</p>
      {noticeBanner}
      <video ref={isIncoming ? remoteVideoRef : localVideoRef} autoPlay playsInline muted className="w-full flex-1 min-h-0 object-contain" />
    </section>;
  }

  if (callType === 'video') {
    return (
      <div className="fixed inset-0 z-50 bg-[#070e10] flex flex-col justify-between overflow-hidden select-none">
        {noticeBanner}
        {/* Hidden permanent audio element for remote stream */}
        <audio ref={bindRemoteAudio} onLoadedMetadata={resumeRemoteAudio} autoPlay playsInline className="hidden" />

        {/* Full-Screen Remote Video Stream or High-Tech Avatar Screen */}
        <div className="absolute inset-0 z-0 bg-[#070e10] flex items-center justify-center">
          {/* Always mount video element in DOM so remoteVideoRef is never null */}
          <video
            ref={remoteVideoRef} muted
            autoPlay
            playsInline
            className={`w-full h-full object-cover transition-opacity duration-300 ${
              callStatus === 'connected' && hasRemoteVideo ? 'opacity-100 z-10' : 'opacity-0 pointer-events-none'
            }`}
          />

          {/* Ambient Avatar fallback when remote video is not connected or waiting */}
          {(!hasRemoteVideo || callStatus !== 'connected') && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-tr from-[#091516] via-[#112423] to-[#071312] p-4 text-center">
              <div className="w-32 h-32 rounded-full bg-gradient-to-tr from-[#00a884] to-[#128c7e] text-white font-bold text-5xl flex items-center justify-center shadow-2xl border-4 border-[#25d366]/30 animate-pulse">
                {partnerName[0]}
              </div>
              <div className="mt-4 text-center z-20 space-y-1">
                <h3 className="text-xl font-bold text-white">{partnerName}</h3>
                <p className="text-xs text-[#25d366] font-medium capitalize animate-pulse">
                  {callStatus === 'connected' ? 'Connected • Live Audio' : `${callStatus}...`}
                </p>


              </div>
            </div>
          )}
        </div>

        {/* Top Header Bar */}
        <div className="relative z-20 p-4 sm:p-6 bg-gradient-to-b from-black/80 via-black/40 to-transparent flex items-center justify-between text-white">
          <div className="flex items-center gap-3">
            <div className="flex flex-col text-left">
              <h3 className="text-base font-bold text-white drop-shadow">{partnerName}</h3>
              <div className="flex items-center gap-1.5 text-xs text-white/80">
                <Lock className="w-3 h-3 text-[#25d366]" />
                <span>
                  {callStatus === 'connected' ? formatDuration(durationSecs) : `${callStatus}...`}
                </span>

              </div>
            </div>
          </div>

          <div className="px-3 py-1 rounded-full bg-black/50 backdrop-blur border border-white/20 text-[10px] font-black tracking-widest text-[#25d366] flex items-center gap-1 shadow-lg">
            <Sparkles className="w-3 h-3 text-[#25d366]" />
            <span>HD VIDEO</span>
          </div>
        </div>

        {/* Floating Self Camera View (Picture-in-Picture) */}
        <div className="absolute top-20 right-4 sm:right-6 z-30 w-28 h-40 sm:w-36 sm:h-48 rounded-2xl overflow-hidden shadow-2xl border-2 border-white/30 bg-black/80 backdrop-blur flex items-center justify-center transition-all">
          {!isVideoOff && hasCameraAccess ? (
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className="w-full h-full object-cover -scale-x-100"
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-white/70 p-2 text-center">
              <VideoOff className="w-6 h-6 mb-1 text-rose-400" />
              <span className="text-[10px] font-medium">Camera Off</span>
            </div>
          )}

          {/* Camera Flip Button on Self Preview */}
          <button
            onClick={handleFlipCamera}
            className="absolute bottom-2 right-2 p-1.5 rounded-full bg-black/70 text-white hover:bg-black/90 transition-colors shadow cursor-pointer"
            aria-label="Flip Camera" title="Flip Camera"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Bottom Call Control Action Pill Bar */}
        <div className="relative z-20 pb-8 sm:pb-10 pt-4 bg-gradient-to-t from-black/90 via-black/50 to-transparent flex flex-col items-center gap-4">
          <div className="flex items-center gap-2 sm:gap-5 bg-[#182229]/90 backdrop-blur-xl border border-white/15 px-3 sm:px-6 py-3 rounded-full shadow-2xl">
            {/* Flip Camera */}
            <button
              onClick={handleFlipCamera}
              className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white flex items-center justify-center transition-all cursor-pointer"
              aria-label="Flip Camera" title="Flip Camera"
            >
              <RotateCcw className="w-5 h-5" />
            </button>

            {/* Video Camera On/Off */}
            <button
              onClick={handleToggleVideo}
              className={`w-11 h-11 rounded-full flex items-center justify-center transition-all active:scale-95 cursor-pointer ${
                isVideoOff ? 'bg-rose-600 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
              title={isVideoOff ? 'Turn Camera On' : 'Turn Camera Off'}
            >
              {isVideoOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
            </button>

            {/* Microphone Mute/Unmute */}
            <button
              onClick={handleToggleMute}
              className={`w-11 h-11 rounded-full flex items-center justify-center transition-all active:scale-95 cursor-pointer ${
                isMuted ? 'bg-rose-600 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
              title={isMuted ? 'Unmute Microphone' : 'Mute Microphone'}
            >
              {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>

            <button
              onClick={handleToggleSpeaker}
              aria-label={isSpeakerOn ? 'Mute call audio' : 'Enable call audio'}
              aria-pressed={isSpeakerOn}
              title={isSpeakerOn ? 'Mute call audio' : 'Enable call audio'}
              className="w-11 h-11 rounded-full bg-white/10 text-white flex items-center justify-center"
            >
              {isSpeakerOn ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
            </button>

            {/* Red End Call Button */}
            <button
              onClick={() => handleEndCall(false)}
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-[#ea0038] hover:bg-[#d00030] active:scale-90 text-white flex items-center justify-center shadow-[0_0_24px_rgba(234,0,56,0.6)] transition-all ml-2 cursor-pointer"
              aria-label="End Call" title="End Call"
            >
              <Phone className="w-6 h-6 rotate-[135deg]" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── 3. ACTIVE AUDIO CALL SCREEN ──
  return (
    <div className="fixed inset-0 z-50 bg-[#091516] flex flex-col justify-between p-6 sm:p-10 text-center text-white select-none animate-in fade-in duration-200 overflow-hidden">
      {/* Subtle WhatsApp Calling Watermark Pattern */}
      <div
        className="absolute inset-0 pointer-events-none opacity-[0.04]"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg width='80' height='80' viewBox='0 0 80 80' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M14 16c2.5 0 4.5-2 4.5-4.5S16.5 7 14 7s-4.5 2-4.5 4.5 2 4.5 4.5 4.5zm40 20c2.5 0 4.5-2 4.5-4.5S56.5 27 54 27s-4.5 2-4.5 4.5 2 4.5 4.5 4.5zm-30 24c2.5 0 4.5-2 4.5-4.5S26.5 51 24 51s-4.5 2-4.5 4.5 2 4.5 4.5 4.5z' fill='%23ffffff'/%3E%3C/svg%3E")`,
        }}
      />

      {noticeBanner}
      {/* Hidden media elements for remote stream */}
      <audio ref={bindRemoteAudio} onLoadedMetadata={resumeRemoteAudio} autoPlay playsInline />
      <video ref={remoteVideoRef} muted autoPlay playsInline className="hidden" />

      {/* Top Header Bar */}
      <div className="pt-6 space-y-2 relative z-10">
        <div className="inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-xs text-[#25d366] font-medium backdrop-blur-md">
          <Lock className="w-3.5 h-3.5" />
          <span>Voice Call • End-to-End Encrypted</span>
        </div>
        <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">{partnerName}</h2>
        <p className="text-sm font-medium text-[#25d366]">
          {callStatus === 'connected' ? formatDuration(durationSecs) : `${callStatus}...`}
        </p>


      </div>

      {/* Center Animated Profile Avatar & Soundwaves */}
      <div className="relative my-auto flex flex-col items-center justify-center z-10">
        {/* Ripple Wave Rings */}
        <div className="relative flex items-center justify-center">
          {callStatus === 'connected' && (
            <>
              <div className="absolute w-56 h-56 rounded-full bg-[#25d366]/10 animate-ping" style={{ animationDuration: '2.5s' }} />
              <div className="absolute w-44 h-44 rounded-full bg-[#25d366]/20 animate-pulse" />
            </>
          )}
          <div className="relative w-32 h-32 rounded-full bg-gradient-to-tr from-[#00a884] to-[#128c7e] text-white font-bold text-5xl flex items-center justify-center shadow-2xl border-4 border-[#25d366]/40 ring-8 ring-white/5">
            {partnerName[0]}
          </div>
        </div>

        {/* Live Audio Waves Simulator */}
        {callStatus === 'connected' && (
          <div className="flex items-center gap-1.5 mt-8 h-8">
            {[40, 75, 55, 90, 60, 100, 70, 85, 45, 95, 65, 80, 50].map((height, idx) => (
              <div
                key={idx}
                className="w-1.5 bg-[#25d366] rounded-full animate-pulse shadow-[0_0_6px_#25d366]"
                style={{
                  height: `${isMuted ? 15 : height}%`,
                  animationDuration: `${0.4 + (idx % 4) * 0.2}s`,
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Bottom Action Control Pill Bar */}
      <div className="pb-8 sm:pb-12 space-y-4 relative z-10">
        <div className="flex items-center justify-center gap-4 sm:gap-6 bg-[#182229]/90 backdrop-blur-xl border border-white/10 px-8 py-3.5 rounded-full shadow-2xl max-w-sm mx-auto">
          {/* Mute Microphone */}
          <button
            onClick={handleToggleMute}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-all active:scale-95 cursor-pointer ${
              isMuted ? 'bg-rose-600 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
            title={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          {/* Speaker On/Off */}
          <button
            onClick={handleToggleSpeaker}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-all active:scale-95 cursor-pointer ${
              !isSpeakerOn ? 'bg-amber-600 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
            title={isSpeakerOn ? 'Mute Speaker' : 'Turn On Speaker'}
          >
            {isSpeakerOn ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
          </button>

          {/* Red End Call Button */}
          <button
            onClick={() => handleEndCall(false)}
            className="w-14 h-14 rounded-full bg-[#ea0038] hover:bg-[#d00030] active:scale-90 text-white flex items-center justify-center shadow-[0_0_24px_rgba(234,0,56,0.6)] transition-all ml-2 cursor-pointer"
            aria-label="End Call" title="End Call"
          >
            <Phone className="w-6 h-6 rotate-[135deg]" />
          </button>
        </div>
      </div>
    </div>
  );
};
