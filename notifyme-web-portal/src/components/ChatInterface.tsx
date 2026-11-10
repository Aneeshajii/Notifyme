import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { socket } from '../socket';
import { Send, Image, Mic, Check, CheckCheck, Clock, Trash2, Ban, BadgeCheck, ShieldCheck, ChevronLeft, MicOff, Paperclip, MapPin, Play, Pause, Phone, PhoneOff } from 'lucide-react';

const GetNotifyeLogo = ({ size = 48 }: { size?: number }) => (
    <div style={{ width: size, height: size, borderRadius: '50%', background: '#000000', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden', boxShadow: '0 2px 4px rgba(0,0,0,0.15)' }}>
        <img src="/logo.png" alt="GetNotifye" style={{ width: size * 0.72, height: size * 0.72, objectFit: 'contain' }} />
    </div>
);

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

function WebAudioPlayer({ url, isOwner }: { url: string; isOwner: boolean }) {
    const audioRef = React.useRef<HTMLAudioElement | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [duration, setDuration] = useState(0);
    const [currentTime, setCurrentTime] = useState(0);
    const [playbackRate, setPlaybackRate] = useState(1);

    const fullUrl = url.startsWith('http') ? url : `${API_BASE.replace('/api', '')}${url}`;

    useEffect(() => {
        const audio = new Audio(fullUrl);
        audioRef.current = audio;

        const updateDuration = () => {
            if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration)) {
                setDuration(audio.duration);
            }
        };
        const handleTimeUpdate = () => {
            setCurrentTime(audio.currentTime);
        };
        const handleEnded = () => {
            setIsPlaying(false);
            setCurrentTime(0);
        };

        audio.addEventListener('loadedmetadata', updateDuration);
        audio.addEventListener('durationchange', updateDuration);
        audio.addEventListener('canplaythrough', updateDuration);
        audio.addEventListener('timeupdate', handleTimeUpdate);
        audio.addEventListener('ended', handleEnded);

        return () => {
            audio.pause();
            audio.removeEventListener('loadedmetadata', updateDuration);
            audio.removeEventListener('durationchange', updateDuration);
            audio.removeEventListener('canplaythrough', updateDuration);
            audio.removeEventListener('timeupdate', handleTimeUpdate);
            audio.removeEventListener('ended', handleEnded);
        };
    }, [fullUrl]);

    const togglePlay = () => {
        if (!audioRef.current) return;
        if (isPlaying) {
            audioRef.current.pause();
            setIsPlaying(false);
        } else {
            audioRef.current.playbackRate = playbackRate;
            audioRef.current.play().then(() => {
                setIsPlaying(true);
            }).catch(() => {
                setIsPlaying(false);
            });
        }
    };

    const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
        const newTime = parseFloat(e.target.value);
        setCurrentTime(newTime);
        if (audioRef.current) {
            audioRef.current.currentTime = newTime;
        }
    };

    const toggleSpeed = () => {
        const speeds = [1, 1.5, 2];
        const nextSpeed = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length];
        setPlaybackRate(nextSpeed);
        if (audioRef.current) {
            audioRef.current.playbackRate = nextSpeed;
        }
    };

    const formatTime = (secs: number) => {
        if (!secs || isNaN(secs) || !isFinite(secs)) return '0:00';
        const m = Math.floor(secs / 60);
        const s = Math.floor(secs % 60);
        return `${m}:${s < 10 ? '0' : ''}${s}`;
    };

    return (
        <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            minWidth: '200px',
            maxWidth: '260px',
            padding: '2px 0'
        }}>
            <button
                onClick={togglePlay}
                type="button"
                style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '50%',
                    background: isOwner ? '#00a884' : '#54656f',
                    border: 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    flexShrink: 0,
                    color: 'white',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.12)'
                }}
            >
                {isPlaying ? <Pause size={16} fill="white" /> : <Play size={16} fill="white" style={{ marginLeft: '2px' }} />}
            </button>

            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                <div style={{ width: '100%', display: 'flex', alignItems: 'center' }}>
                    <input
                        type="range"
                        min="0"
                        max={duration || 100}
                        step="0.05"
                        value={currentTime}
                        onChange={handleSeek}
                        style={{
                            width: '100%',
                            height: '4px',
                            cursor: 'pointer',
                            accentColor: isOwner ? '#00a884' : '#54656f',
                            margin: 0
                        }}
                    />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', color: '#667781' }}>
                    <span>{formatTime(isPlaying ? currentTime : (duration || currentTime))}</span>
                    <button
                        onClick={toggleSpeed}
                        type="button"
                        style={{
                            background: 'rgba(0,0,0,0.06)',
                            border: 'none',
                            borderRadius: '10px',
                            padding: '1px 5px',
                            fontSize: '10px',
                            fontWeight: '600',
                            color: '#54656f',
                            cursor: 'pointer'
                        }}
                    >
                        {playbackRate}x
                    </button>
                </div>
            </div>

            <div style={{ flexShrink: 0, color: isOwner ? '#00a884' : '#8696a0' }}>
                <Mic size={16} />
            </div>
        </div>
    );
}

export default function ChatInterface({ messages, setMessages, user, fetchTagsAndMessages, onChatStateChange }: any) {
    const [selectedChat, setSelectedChat] = useState<string | null>(null);
    const [replyText, setReplyText] = useState('');
    const [showBlocked, setShowBlocked] = useState(false);
    const [blockedUsers, setBlockedUsers] = useState<any[]>([]);
    
    useEffect(() => {
        if (onChatStateChange) {
            onChatStateChange(!!selectedChat);
        }
    }, [selectedChat, onChatStateChange]);

    const [isRecording, setIsRecording] = useState<boolean>(false);
    const [recordingTime, setRecordingTime] = useState<number>(0);
    const [typingUsers, setTypingUsers] = useState<Set<string>>(new Set());
    const typingTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);

    const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
    const audioChunksRef = React.useRef<Blob[]>([]);
    const fileInputRef = React.useRef<HTMLInputElement>(null);
    const messagesEndRef = React.useRef<HTMLDivElement>(null);

    const [touchStartX, setTouchStartX] = useState<number | null>(null);
    const handleTouchStart = (e: React.TouchEvent) => setTouchStartX(e.touches[0].clientX);
    const handleTouchEnd = (e: React.TouchEvent) => {
        if (touchStartX === null) return;
        if (e.changedTouches[0].clientX - touchStartX > 100) setSelectedChat(null);
        setTouchStartX(null);
    };

    const fetchBlockedUsers = async () => {
        try {
            const token = localStorage.getItem('userToken');
            const res = await axios.get(`${API_BASE}/messages/blocked`, { headers: { Authorization: `Bearer ${token}` } });
            setBlockedUsers(res.data);
        } catch (err) {}
    };

    const handleUnblock = async (scannerId: string) => {
        try {
            const token = localStorage.getItem('userToken');
            await axios.post(`${API_BASE}/messages/unblock`, { scannerId }, { headers: { Authorization: `Bearer ${token}` } });
            fetchBlockedUsers();
        } catch (err) {}
    };

    // Group messages by Conversation
    const chats = messages.reduce((acc: any, msg: any) => {
        if (!msg.tag || !msg.conversationId) return acc;
        
        const key = msg.conversationId;
        if (!acc[key]) {
            acc[key] = { 
                conversationId: msg.conversationId, 
                tag: msg.tag, 
                scanner: msg.conversation?.scannerId || 'Anonymous',
                msgs: [] 
            };
        }
        // Use scanner's senderInfo for display name if available
        if (msg.senderRole !== 'owner' && msg.senderInfo && msg.senderInfo !== 'Anonymous') {
            acc[key].scanner = msg.senderInfo;
        }
        acc[key].msgs.push(msg);
        return acc;
    }, {});

    // Sort msgs in each chat by time, and create chatList sorted by latest message time
    const chatList = Object.keys(chats).map(k => {
        const sortedMsgs = chats[k].msgs.sort((a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        const lastMsg = sortedMsgs[sortedMsgs.length - 1];
        return { 
            key: k, 
            ...chats[k], 
            msgs: sortedMsgs,
            lastMsg,
            lastMsgTime: new Date(lastMsg.createdAt).getTime()
        };
    }).sort((a, b) => b.lastMsgTime - a.lastMsgTime);
    const activeChat = selectedChat ? chats[selectedChat] : null;

    const handleBlockUser = async () => {
        if (!activeChat) return;
        if (activeChat.scanner === 'ADMIN') {
            alert('Cannot block Master Admin');
            return;
        }
        if (!window.confirm(`Are you sure you want to block ${activeChat.scanner}?`)) return;
        try {
            const token = localStorage.getItem('userToken');
            await axios.post(`${API_BASE}/messages/block`, { scannerId: activeChat.scanner }, { headers: { Authorization: `Bearer ${token}` } });
            alert('User blocked');
            setSelectedChat(null);
            fetchTagsAndMessages(user.id);
        } catch (err: any) {
            alert(err.response?.data?.error || 'Failed to block user');
        }
    };

    const handleDeleteChat = async () => {
        if (!activeChat) return;
        if (!window.confirm('Are you sure you want to delete this chat?')) return;
        try {
            const token = localStorage.getItem('userToken');
            await axios.delete(`${API_BASE}/messages/conversation/${activeChat.conversationId}`, { headers: { Authorization: `Bearer ${token}` } });
            alert('Chat deleted');
            setSelectedChat(null);
            fetchTagsAndMessages(user.id);
        } catch (err: any) {
            alert(err.response?.data?.error || 'Failed to delete chat');
        }
    };

    const handleSendReply = async (text: string = replyText, type: 'text'|'image'|'audio'|'location' = 'text', mediaUrl: string|null = null, lat: number|null = null, lng: number|null = null) => {
        if (!text.trim() && !mediaUrl && !lat) return;
        if (!activeChat) return;
        
        // Optimistic UI Update
        const tempId = 'temp-' + Date.now();
        const optimisticMsg = {
            id: tempId,
            content: text,
            senderInfo: user.name || 'Owner',
            senderRole: 'owner',
            tag: activeChat.tag,
            conversationId: activeChat.conversationId,
            conversation: { scannerId: activeChat.scanner },
            mediaUrl,
            mediaType: type !== 'text' && type !== 'location' ? type : null,
            latitude: lat,
            longitude: lng,
            createdAt: new Date().toISOString(),
            status: 'sending' // New sending state
        };
        
        if (setMessages) setMessages((prev: any[]) => [...prev, optimisticMsg]);
        if (text === replyText) setReplyText('');
        
        try {
            await axios.post(`${API_BASE}/messages/send`, {
                content: text,
                senderInfo: user.name || 'Owner',
                senderRole: 'owner',
                tagId: activeChat.tag.id,
                conversationId: activeChat.conversationId,
                mediaUrl,
                mediaType: type !== 'text' && type !== 'location' ? type : null,
                latitude: lat,
                longitude: lng
            });
            fetchTagsAndMessages(user.id);
        } catch (error) {
            alert('Failed to send reply');
            if (setMessages) setMessages((prev: any[]) => prev.filter(m => m.id !== tempId));
        }
    };

    const uploadMedia = async (file: File | Blob, ext: string = 'jpg'): Promise<string|null> => {
        const formData = new FormData();
        formData.append('media', file, `upload.${ext}`);
        try {
            const res = await axios.post(`${API_BASE}/messages/upload`, formData);
            return res.data.url;
        } catch (err) {
            alert('Failed to upload media.');
            return null;
        }
    };

        const handleFeatureCheck = (featureKey: string, featureName: string) => {
        if (!user?.isPremium || !user?.subscription) {
            alert('Upgrade to Premium to use ' + featureName + '.');
            return false;
        }
        if (!user.subscription[featureKey]) {
            alert('Your current plan does not support ' + featureName + '. Please upgrade your plan.');
            return false;
        }
        return true;
    };

    const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!handleFeatureCheck('allowImageUpload', 'Image Sharing')) return;
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            const url = await uploadMedia(file, file.name.split('.').pop() || 'jpg');
            if (url) {
                await handleSendReply('', 'image', url);
            }
        }
    };

    const shareLocation = async () => {
        if (!handleFeatureCheck('allowLocationShare', 'Location Sharing')) return;
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(async (position) => {
                await handleSendReply("My Location", 'location', null, position.coords.latitude, position.coords.longitude);
            }, () => {
                alert('Location access denied.');
            });
        } else {
            alert('Geolocation is not supported by this browser.');
        }
    };

    const toggleRecording = async () => {
        if (isRecording) {
            if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
                try {
                    mediaRecorderRef.current.requestData();
                } catch(e) {}
                mediaRecorderRef.current.stop();
            }
            setIsRecording(false);
            setRecordingTime(0);
        } else {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: false,
                        noiseSuppression: false,
                        autoGainControl: true
                    }
                });

                // Select best supported MIME type for current browser (iOS Safari vs Android Chrome)
                let mimeType = '';
                if (typeof MediaRecorder.isTypeSupported === 'function') {
                    if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
                        mimeType = 'audio/webm;codecs=opus';
                    } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
                        mimeType = 'audio/mp4';
                    } else if (MediaRecorder.isTypeSupported('audio/webm')) {
                        mimeType = 'audio/webm';
                    } else if (MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')) {
                        mimeType = 'audio/ogg;codecs=opus';
                    }
                }

                const mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
                mediaRecorderRef.current = mediaRecorder;
                audioChunksRef.current = [];
                
                mediaRecorder.ondataavailable = (e) => {
                    if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
                };
                
                mediaRecorder.onstop = async () => {
                    const finalMime = mediaRecorder.mimeType || mimeType || 'audio/webm';
                    let ext = 'webm';
                    if (finalMime.includes('mp4') || finalMime.includes('m4a') || finalMime.includes('aac')) {
                        ext = 'mp4';
                    } else if (finalMime.includes('ogg')) {
                        ext = 'ogg';
                    }
                    
                    const audioBlob = new Blob(audioChunksRef.current, { type: finalMime });
                    stream.getTracks().forEach(t => t.stop());
                    
                    if (audioBlob.size < 100) {
                        alert("Audio recording was too short or failed. Please try again.");
                        return;
                    }
                    
                    const url = await uploadMedia(audioBlob, ext);
                    if (url) await handleSendReply('Voice Message', 'audio', url);
                };
                
                // Flush audio chunks every 250ms to prevent buffer truncation on mobile browsers
                mediaRecorder.start(250);
                setIsRecording(true);
                setRecordingTime(0);
            } catch (err) {
                alert('Microphone access denied. Please allow microphone permissions in your browser settings.');
            }
        }
    };

    useEffect(() => {
        let interval: any;
        if (isRecording) interval = setInterval(() => setRecordingTime(prev => prev + 1), 1000);
        return () => clearInterval(interval);
    }, [isRecording]);

    useEffect(() => {
        const handleTyping = (data: any) => {
            setTypingUsers(prev => new Set(prev).add(data.from));
        };
        const handleStopTyping = (data: any) => {
            setTypingUsers(prev => {
                const newSet = new Set(prev);
                newSet.delete(data.from);
                return newSet;
            });
        };

        socket.on('typing', handleTyping);
        socket.on('stop-typing', handleStopTyping);

        return () => {
            socket.off('typing', handleTyping);
            socket.off('stop-typing', handleStopTyping);
        };
    }, []);

    const handleReplyChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setReplyText(e.target.value);
        if (activeChat) {
            socket.emit('typing', { to: activeChat.scanner, from: user.id, tagId: activeChat.tag.id });
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            typingTimeoutRef.current = setTimeout(() => {
                socket.emit('stop-typing', { to: activeChat.scanner, from: user.id, tagId: activeChat.tag.id });
            }, 2000);
        }
    };

    useEffect(() => {
        if (selectedChat) {
            messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }
    }, [selectedChat, activeChat?.msgs?.length]);

    return (
        <div className={`chat-layout ${selectedChat ? 'has-active-chat' : ''}`}>
            {/* Sidebar (Chat List) */}
            <div className={`chat-sidebar ${selectedChat ? 'mobile-hidden' : ''}`}>
                <div style={{ padding: '12px 16px', background: '#f0f2f5', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #d1d7db' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{ width: '40px', height: '40px', borderRadius: '50%', background: '#dfe5e7', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', color: '#54656f' }}>
                            {user?.name?.charAt(0) || 'O'}
                        </div>
                        <span style={{ fontWeight: '500', color: '#111b21' }}>Chats</span>
                    </div>
                    <button onClick={() => { fetchBlockedUsers(); setShowBlocked(true); }} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#54656f' }} title="Blocked Users">
                        <Ban size={20} />
                    </button>
                </div>
                
                <div style={{ overflowY: 'auto', flex: 1, background: 'white' }}>
                    {chatList.map((chat: any) => (
                        <div 
                            key={chat.key} 
                            onClick={() => setSelectedChat(chat.key)}
                            style={{ 
                                display: 'flex', 
                                alignItems: 'center', 
                                padding: '12px 16px', 
                                cursor: 'pointer', 
                                background: selectedChat === chat.key ? '#f0f2f5' : 'white',
                                transition: 'background 0.2s'
                            }}
                            onMouseOver={(e) => { if(selectedChat !== chat.key) e.currentTarget.style.background = '#f5f6f6' }}
                            onMouseOut={(e) => { if(selectedChat !== chat.key) e.currentTarget.style.background = 'white' }}
                        >
                            <div style={{ flexShrink: 0, marginRight: '12px' }}>
                                {chat.scanner === 'ADMIN' ? (
                                    <GetNotifyeLogo size={48} />
                                ) : (
                                    <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: '#dfe5e7', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                                        <img src={`https://api.dicebear.com/6.x/initials/svg?seed=${chat.scanner}&backgroundColor=00a884`} alt="avatar" style={{ width: '100%', height: '100%' }} />
                                    </div>
                                )}
                            </div>
                            <div style={{ flex: 1, borderBottom: '1px solid #f2f2f2', paddingBottom: '12px', minWidth: 0 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '2px' }}>
                                    <span style={{ fontWeight: '500', color: '#111b21', fontSize: '16px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                        {chat.scanner === 'ADMIN' ? 'GetNotifye' : chat.scanner}
                                        {chat.scanner === 'ADMIN' && <BadgeCheck size={16} color="#1d9bf0" style={{ flexShrink: 0 }} />}
                                    </span>
                                    <span style={{ fontSize: '12px', color: '#667781' }}>{new Date(chat.lastMsg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    {typingUsers.has(chat.scanner) ? (
                                        <span style={{ fontSize: '14px', color: '#25d366', fontWeight: 'bold' }}>typing...</span>
                                    ) : (
                                        <>
                                            {chat.lastMsg.senderRole === 'owner' && (
                                                <CheckCheck size={16} color={chat.lastMsg.status === 'read' ? '#53bdeb' : '#8696a0'} />
                                            )}
                                            <span style={{ fontSize: '14px', color: '#667781', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {(() => {
                                                    if (chat.lastMsg.mediaType === 'call_event') {
                                                        try {
                                                            const d = JSON.parse(chat.lastMsg.content);
                                                            return (d.type === 'missed' || d.type === 'rejected') ? '📞 Missed voice call' : '📞 Voice call';
                                                        } catch {
                                                            return '📞 Voice call';
                                                        }
                                                    }
                                                    if (chat.lastMsg.mediaType === 'audio') return '🎵 Voice message';
                                                    if (chat.lastMsg.mediaType === 'image') return '📷 Photo';
                                                    if (chat.lastMsg.latitude && chat.lastMsg.longitude) return '📍 Location';
                                                    return chat.lastMsg.content || 'Attachment';
                                                })()}
                                            </span>
                                        </>
                                    )}
                                </div>
                            </div>
                        </div>
                    ))}
                    {chatList.length === 0 && <div style={{ padding: '32px', textAlign: 'center', color: '#8696a0' }}>No active conversations.</div>}
                </div>
            </div>

            {/* Chat Area */}
            <div 
                className={`chat-main ${!selectedChat ? 'mobile-hidden' : ''}`}
                onTouchStart={handleTouchStart}
                onTouchEnd={handleTouchEnd}
            >
                {activeChat ? (
                    <>
                        {/* Chat Header */}
                        <div style={{ padding: '10px 14px', background: '#f0f2f5', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #d1d7db', flexShrink: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                                <button className="chat-back-btn" onClick={() => setSelectedChat(null)} title="Back to conversations">
                                    <ChevronLeft size={24} />
                                </button>
                                {activeChat.scanner === 'ADMIN' ? (
                                    <GetNotifyeLogo size={40} />
                                ) : (
                                    <div style={{ width: '40px', height: '40px', borderRadius: '50%', overflow: 'hidden', flexShrink: 0 }}>
                                        <img src={`https://api.dicebear.com/6.x/initials/svg?seed=${activeChat.scanner}&backgroundColor=00a884`} alt="avatar" style={{ width: '100%', height: '100%' }} />
                                    </div>
                                )}
                                <div style={{ minWidth: 0, flex: 1 }}>
                                    <h3 style={{ margin: 0, fontSize: '16px', color: '#111b21', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                        {activeChat.scanner === 'ADMIN' ? 'GetNotifye' : activeChat.scanner}
                                        {activeChat.scanner === 'ADMIN' && <BadgeCheck size={16} color="#1d9bf0" />}
                                    </h3>
                                    <div style={{ fontSize: '12px', color: typingUsers.has(activeChat.scanner) ? '#25d366' : '#667781', fontWeight: typingUsers.has(activeChat.scanner) ? 'bold' : 'normal', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                        {typingUsers.has(activeChat.scanner) ? 'typing...' : (activeChat.scanner === 'ADMIN' ? 'Official Business Account' : `Tag: ${activeChat.tag.name}`)}
                                    </div>
                                </div>
                            </div>
                            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexShrink: 0 }}>
                                <button onClick={handleBlockUser} style={{ background: 'transparent', color: '#54656f', border: 'none', cursor: 'pointer', padding: '6px', borderRadius: '50%' }} title="Block"><Ban size={20} /></button>
                                <button onClick={handleDeleteChat} style={{ background: 'transparent', color: '#ef4444', border: 'none', cursor: 'pointer', padding: '6px', borderRadius: '50%' }} title="Delete Chat"><Trash2 size={20} /></button>
                            </div>
                        </div>

                        {/* Chat Messages */}
                        <div style={{ flex: 1, padding: '16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', backgroundImage: 'radial-gradient(#cbd5e1 1.5px, transparent 0)', backgroundSize: '24px 24px', backgroundColor: '#efeae2' }}>
                            <div style={{ alignSelf: 'center', background: '#ffeecd', color: '#54656f', padding: '6px 12px', borderRadius: '8px', fontSize: '12px', marginBottom: '12px', boxShadow: '0 1px 0.5px rgba(11,20,26,.13)' }}>
                                Messages are end-to-end encrypted for this session.
                            </div>
                            {activeChat.msgs.map((m: any, index: number) => {
                                const isOwner = m.senderRole === 'owner';
                                const prevMsg = index > 0 ? activeChat.msgs[index-1] : null;
                                const isFirstInGroup = !prevMsg || prevMsg.senderRole !== m.senderRole;
                                
                                return (
                                    <div key={m.id} style={{ 
                                        alignSelf: isOwner ? 'flex-end' : 'flex-start', 
                                        maxWidth: '75%', 
                                        background: isOwner ? '#d9fdd3' : (activeChat.scanner === 'ADMIN' ? '#f0f7ff' : 'white'), 
                                        padding: '6px 10px 4px 10px', 
                                        borderRadius: '8px', 
                                        borderTopRightRadius: isOwner && isFirstInGroup ? '0' : '8px',
                                        borderTopLeftRadius: !isOwner && isFirstInGroup ? '0' : '8px',
                                        boxShadow: '0 1px 0.5px rgba(11,20,26,.13)',
                                        position: 'relative',
                                        marginTop: isFirstInGroup ? '6px' : '0',
                                        border: (!isOwner && activeChat.scanner === 'ADMIN') ? '1px solid #cce4ff' : 'none',
                                        display: 'flex',
                                        flexDirection: 'column'
                                    }}>
                                        {!isOwner && activeChat.scanner === 'ADMIN' && isFirstInGroup && (
                                            <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#1d9bf0', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                GetNotifye <BadgeCheck size={12} color="#1d9bf0" />
                                            </div>
                                        )}
                                        {m.mediaType === 'call_event' ? (
                                            (() => {
                                                let callData = { type: 'completed', duration: 0 };
                                                try { callData = JSON.parse(m.content); } catch (e) {}
                                                
                                                const isMissed = callData.type === 'missed' || callData.type === 'rejected';
                                                
                                                const formatDuration = (seconds: number) => {
                                                    if (!seconds) return '';
                                                    const m = Math.floor(seconds / 60);
                                                    const s = seconds % 60;
                                                    if (m > 0) return `${m} min ${s} sec`;
                                                    return `${s} sec`;
                                                };
                                                
                                                return (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '4px', opacity: 0.9 }}>
                                                        <div style={{ width: '40px', height: '40px', borderRadius: '50%', background: isMissed ? '#fee2e2' : '#dcfce7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                            {isMissed ? <PhoneOff size={20} color="#ef4444" /> : <Phone size={20} color="#22c55e" />}
                                                        </div>
                                                        <div>
                                                            <div style={{ fontWeight: 'bold', color: isMissed ? '#ef4444' : '#111b21', fontSize: '15px' }}>
                                                                {isOwner ? (isMissed ? 'Missed outgoing call' : 'Outgoing voice call') : (isMissed ? 'Missed voice call' : 'Voice call')}
                                                            </div>
                                                            {callData.duration > 0 && (
                                                                <div style={{ fontSize: '13px', color: '#667781', marginTop: '2px' }}>
                                                                    {formatDuration(callData.duration)}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            })()
                                        ) : (
                                            <>
                                                {m.mediaType === 'image' && m.mediaUrl && (
                                                    <div style={{ marginBottom: '6px', borderRadius: '8px', overflow: 'hidden' }}>
                                                        <img src={m.mediaUrl.startsWith('http') ? m.mediaUrl : `${API_BASE.replace('/api', '')}${m.mediaUrl}`} alt="Attached" style={{ maxWidth: '100%', maxHeight: '240px', objectFit: 'cover' }} />
                                                    </div>
                                                )}
                                                {m.mediaType === 'audio' && m.mediaUrl && (
                                                    <div style={{ marginBottom: '4px' }}>
                                                        <WebAudioPlayer url={m.mediaUrl} isOwner={isOwner} />
                                                    </div>
                                                )}
                                                {m.latitude && m.longitude && (
                                                    <a href={`https://maps.google.com/?q=${m.latitude},${m.longitude}`} target="_blank" rel="noreferrer" style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'inherit', textDecoration: 'none', background: 'rgba(0,0,0,0.05)', padding: '8px', borderRadius: '8px', marginBottom: '6px' }}>
                                                        <MapPin size={20} />
                                                        <div style={{ fontSize: '13px', fontWeight: 'bold' }}>View Location</div>
                                                    </a>
                                                )}
                                                {m.content && m.mediaType !== 'audio' && m.content !== 'Voice Message' && (
                                                    <div style={{ fontSize: '14.2px', color: '#111b21', lineHeight: '19px', wordWrap: 'break-word', paddingRight: '46px', paddingBottom: '2px' }}>
                                                        {m.content}
                                                    </div>
                                                )}
                                            </>
                                        )}
                                        
                                        <div style={{ 
                                            fontSize: '11px', 
                                            color: '#667781', 
                                            alignSelf: 'flex-end',
                                            display: 'flex', 
                                            alignItems: 'center', 
                                            gap: '4px',
                                            marginTop: '2px'
                                        }}>
                                            {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                            {isOwner && (
                                                m.status === 'sending' ? (
                                                    <Clock size={12} color="#8696a0" style={{ marginBottom: '-1px' }} />
                                                ) : (
                                                    <CheckCheck size={15} color={m.status === 'read' ? '#53bdeb' : '#8696a0'} style={{ marginBottom: '-1px' }} />
                                                )
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                            <div ref={messagesEndRef} />
                        </div>

                        {/* Input Area */}
                        <div style={{ 
                            padding: '8px 12px', 
                            background: '#f0f2f5', 
                            display: 'flex', 
                            gap: '8px', 
                            alignItems: 'center', 
                            borderTop: '1px solid #d1d7db',
                            flexShrink: 0
                        }}>
                            <input type="file" ref={fileInputRef} onChange={handleFileChange} style={{ display: 'none' }} accept="image/*,audio/*" />
                            <button onClick={() => fileInputRef.current?.click()} style={{ background: 'transparent', border: 'none', color: '#54656f', cursor: 'pointer', padding: '6px', display: 'flex', alignItems: 'center' }} title="Attach media"><Paperclip size={22} /></button>
                            <button onClick={shareLocation} style={{ background: 'transparent', border: 'none', color: '#54656f', cursor: 'pointer', padding: '6px', display: 'flex', alignItems: 'center' }} title="Share Location"><MapPin size={22} /></button>
                            
                            {isRecording ? (
                                <div style={{ flex: 1, background: 'white', borderRadius: '24px', padding: '9px 16px', display: 'flex', alignItems: 'center', gap: '8px', color: '#ef4444', fontWeight: 'bold', boxShadow: '0 1px 2px rgba(0,0,0,0.06)' }}>
                                    <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#ef4444', animation: 'pulse 1s infinite' }}></div>
                                    Recording {recordingTime}s
                                </div>
                            ) : (
                                <div style={{ flex: 1, background: 'white', borderRadius: '24px', padding: '9px 16px', display: 'flex', alignItems: 'center', boxShadow: '0 1px 2px rgba(0,0,0,0.06)' }}>
                                    <input 
                                        type="text" 
                                        placeholder="Type a message" 
                                        value={replyText}
                                        onChange={handleReplyChange}
                                        onKeyDown={e => e.key === 'Enter' && handleSendReply()}
                                        style={{ flex: 1, border: 'none', outline: 'none', fontSize: '15px', background: 'transparent', color: '#111b21' }} 
                                    />
                                </div>
                            )}
                            
                            {replyText.trim() || isRecording ? (
                                <button 
                                    onClick={() => isRecording ? toggleRecording() : handleSendReply()} 
                                    style={{ 
                                        width: '42px', 
                                        height: '42px', 
                                        borderRadius: '50%', 
                                        background: isRecording ? '#ef4444' : '#00a884', 
                                        border: 'none', 
                                        color: 'white', 
                                        cursor: 'pointer', 
                                        display: 'flex', 
                                        alignItems: 'center', 
                                        justifyContent: 'center',
                                        flexShrink: 0,
                                        boxShadow: '0 1px 2px rgba(0,0,0,0.15)'
                                    }}
                                    title={isRecording ? "Stop & Send Audio" : "Send"}
                                >
                                    <Send size={18} />
                                </button>
                            ) : (
                                <button 
                                    onClick={toggleRecording} 
                                    style={{ 
                                        width: '42px', 
                                        height: '42px', 
                                        borderRadius: '50%', 
                                        background: '#00a884', 
                                        border: 'none', 
                                        color: 'white', 
                                        cursor: 'pointer', 
                                        display: 'flex', 
                                        alignItems: 'center', 
                                        justifyContent: 'center',
                                        flexShrink: 0,
                                        boxShadow: '0 1px 2px rgba(0,0,0,0.15)'
                                    }}
                                    title="Record Voice Note"
                                >
                                    <Mic size={20} />
                                </button>
                            )}
                        </div>
                    </>
                ) : (
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#f0f2f5', color: '#667781', textAlign: 'center', borderBottom: '6px solid #25d366' }}>
                        <h1 style={{ fontWeight: '300', color: '#41525d', fontSize: '32px', marginBottom: '16px' }}>GetNotifye Web</h1>
                        <p style={{ fontSize: '14px', maxWidth: '400px', lineHeight: '20px' }}>
                            Send and receive messages securely without sharing your phone number.<br/>
                            End-to-end encryption ensures your privacy.
                        </p>
                    </div>
                )}
            </div>

            {/* Blocked Users Modal */}
            {showBlocked && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999 }}>
                    <div style={{ background: 'white', padding: '32px', borderRadius: '16px', width: '400px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
                            <h3 style={{ margin: 0 }}>Blocked Users</h3>
                            <button onClick={() => setShowBlocked(false)} style={{ background: 'transparent', border: 'none', fontSize: '24px', cursor: 'pointer', color: '#64748b' }}>&times;</button>
                        </div>
                        
                        {blockedUsers.length === 0 ? (
                            <div style={{ textAlign: 'center', color: '#64748b', padding: '24px 0' }}>No blocked users.</div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '300px', overflowY: 'auto' }}>
                                {blockedUsers.map(u => (
                                    <div key={u.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px', background: '#f8fafc', borderRadius: '8px' }}>
                                        <span style={{ fontWeight: 'bold' }}>{u.scannerId}</span>
                                        <button onClick={() => handleUnblock(u.scannerId)} style={{ background: '#ef4444', color: 'white', border: 'none', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold' }}>Unblock</button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}




