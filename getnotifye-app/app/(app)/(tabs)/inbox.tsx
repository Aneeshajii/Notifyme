import React, { useState, useRef, useEffect, useCallback, useMemo, memo } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, FlatList,
  TextInput, KeyboardAvoidingView, Keyboard, LayoutAnimation, Platform, RefreshControl, Animated, Image, Linking, Modal, Alert
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
// expo-av dynamically loaded
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../../context/AuthContext';
import api from '../../../services/api';
import { ApplePressable, LiquidScreen, LiquidBottomSheet, LiquidListItem } from '../../../components/AppleMotion';
import { setActiveConversationId } from '../../../services/notifications';
import { THEME, GOLD_GRADIENT } from '../../../constants/theme';
import { LinearGradient } from 'expo-linear-gradient';

// Helper for relative time (e.g., "10m ago")
const getRelativeTime = (dateStr: string) => {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
};

// Helper for WhatsApp-style message time (e.g., "10:45 AM")
const formatMessageTime = (dateStr?: string) => {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
  } catch {
    return '';
  }
};

const WAVEFORM_HEIGHTS = [10, 18, 12, 22, 14, 20, 26, 16, 22, 12, 18, 14, 20, 10];

const ConversationRowItem = memo(({ item, index, onOpen }: { item: any; index: number; onOpen: (c: any) => void }) => {
  const preview = useMemo(() => {
    if (item.lastMessage.mediaType === 'call_event') {
      try {
        const d = JSON.parse(item.lastMessage.content);
        const isMissed = d.type === 'missed' || d.type === 'rejected';
        const isCellular = d.type === 'cellular';
        return isMissed ? '📞 Missed voice call' : (isCellular ? '📞 Direct cellular call' : '📞 Voice call');
      } catch {
        return '📞 Voice call';
      }
    }
    if (item.lastMessage.mediaType === 'audio') return '🎵 Voice message';
    if (item.lastMessage.mediaType === 'image') return '📷 Photo';
    if (item.lastMessage.latitude && item.lastMessage.longitude) return '📍 Location';
    return item.lastMessage.content || 'Attachment';
  }, [item.lastMessage]);

  return (
    <LiquidListItem index={index}>
    <ApplePressable onPress={() => onOpen(item)} activeScale={0.98} style={styles.convRowPressable}>
      <View style={styles.convRow}>
        <View style={styles.unreadIndicatorContainer}>
          {item.unread > 0 && <View style={styles.unreadDot} />}
        </View>
        <View style={styles.convAvatar}>
          <Ionicons name="person" size={22} color={THEME.gold} />
        </View>
        <View style={styles.convInfo}>
          <View style={styles.convTop}>
            <Text style={styles.convName} numberOfLines={1}>
              {item.scannerName || item.lastMessage.senderInfo || 'Anonymous Scanner'}
            </Text>
            <Text style={[styles.convTime, item.unread > 0 && { color: THEME.gold, fontWeight: '600' }]}>
              {getRelativeTime(item.lastMessage.createdAt)}
            </Text>
          </View>
          <Text style={styles.convPreview} numberOfLines={2}>
            {preview}
          </Text>
        </View>
      </View>
    </ApplePressable>
    </LiquidListItem>
  );
});

const MessageBubble = memo(({
  item,
  isPlayingThisAudio,
  onToggleAudio
}: {
  item: any;
  isPlayingThisAudio: boolean;
  onToggleAudio: (id: string, url: string) => void;
}) => {
  const isOwner = item.senderRole === 'owner';
  const hasLocation = item.latitude && item.longitude;
  const isAudio = item.mediaType === 'audio' || (item.mediaUrl && /\.(mp3|m4a|webm|ogg|wav)(\?|$)/i.test(item.mediaUrl));

  return (
    <View style={[styles.bubble, isOwner ? styles.bubbleOwner : styles.bubbleScanner]}>
      {item.mediaType === 'call_event' ? (
        (() => {
          let callData = { type: 'completed', duration: 0 };
          try { callData = JSON.parse(item.content); } catch (e) {}
          const isMissed = callData.type === 'missed' || callData.type === 'rejected';
          const isCellular = callData.type === 'cellular';

          const formatDuration = (seconds: number) => {
            if (!seconds) return '';
            const m = Math.floor(seconds / 60);
            const s = seconds % 60;
            if (m > 0) return `${m} min ${s} sec`;
            return `${s} sec`;
          };

          return (
            <View style={styles.callEventRow}>
              <View style={[
                styles.callEventIconCircle,
                isMissed ? styles.callEventMissedCircle : (isCellular ? { backgroundColor: '#eff6ff' } : styles.callEventCompletedCircle)
              ]}>
                <Ionicons
                  name={isMissed ? "call-outline" : "call"}
                  size={18}
                  color={isMissed ? "#ef4444" : (isCellular ? "#2563eb" : "#22c55e")}
                  style={isMissed ? { transform: [{ rotate: '135deg' }] } : undefined}
                />
              </View>
              <View style={styles.callEventTextContainer}>
                <Text style={[styles.callEventTitle, isMissed && styles.callEventTitleMissed, isOwner && styles.callEventTitleOwner]}>
                  {isMissed ? 'Missed voice call' : (isCellular ? 'Direct cellular call' : 'Voice call')}
                </Text>
                <Text style={[styles.callEventSub, isOwner && styles.callEventSubOwner]}>
                  {callData.duration > 0 ? formatDuration(callData.duration) : (isCellular ? 'Masked cellular bridge' : (isMissed ? 'No answer' : 'Voice call'))}
                </Text>
              </View>
            </View>
          );
        })()
      ) : (
        <>
          {item.mediaType === 'image' && !!item.mediaUrl && (
            <Image source={{ uri: item.mediaUrl }} style={styles.bubbleImage} />
          )}
          {isAudio && !!item.mediaUrl && (
            <ApplePressable
              style={[
                styles.audioBubble,
                isOwner ? styles.audioBubbleOwner : styles.audioBubbleScanner
              ]}
              onPress={() => onToggleAudio(item.id, item.mediaUrl)}
              activeScale={0.96}
            >
              <View style={[
                styles.audioPlayBtn,
                isOwner ? styles.audioPlayBtnOwner : styles.audioPlayBtnScanner
              ]}>
                <Ionicons
                  name={isPlayingThisAudio ? "pause" : "play"}
                  size={18}
                  color={isOwner ? THEME.gold : THEME.inkOnGold}
                  style={{ marginLeft: isPlayingThisAudio ? 0 : 2 }}
                />
              </View>
              <View style={styles.audioMeta}>
                <View style={styles.audioWaveform}>
                  {WAVEFORM_HEIGHTS.map((h, i) => (
                    <View
                      key={i}
                      style={[
                        styles.audioWaveBar,
                        { height: h },
                        isOwner ? styles.audioWaveBarOwner : styles.audioWaveBarScanner,
                        isPlayingThisAudio && { opacity: (i % 2 === 0 ? 0.95 : 0.45) }
                      ]}
                    />
                  ))}
                </View>
                <Text style={[styles.audioLabel, isOwner ? styles.audioLabelOwner : styles.audioLabelScanner]}>
                  {isPlayingThisAudio ? "Playing..." : "Voice Note • Tap to play"}
                </Text>
              </View>
            </ApplePressable>
          )}
          {hasLocation && (
            <ApplePressable 
              onPress={() => Linking.openURL(Platform.OS === 'ios' ? `maps:0,0?q=${item.latitude},${item.longitude}` : `geo:0,0?q=${item.latitude},${item.longitude}`)}
              activeScale={0.96}
            >
              <View style={styles.locationBubble}>
                <Ionicons name="location" size={20} color={isOwner ? THEME.inkOnGold : THEME.gold} />
                <Text style={[styles.locationText, isOwner && { color: THEME.inkOnGold }]}>View Location</Text>
              </View>
            </ApplePressable>
          )}
          {!!item.content && (!isAudio || item.content !== 'Voice Message') && (
            <Text style={[styles.bubbleText, isOwner && styles.bubbleTextOwner, isAudio && { marginTop: 4 }]}>
              {item.content}
            </Text>
          )}
        </>
      )}
      <View style={[styles.bubbleTimeRow, isOwner ? styles.bubbleTimeRowOwner : styles.bubbleTimeRowScanner]}>
        <Text style={[styles.bubbleTimeText, isOwner ? styles.bubbleTimeTextOwner : styles.bubbleTimeTextScanner]}>
          {formatMessageTime(item.createdAt)}
        </Text>
        {isOwner && (
          <Ionicons name="checkmark-done" size={14} color={THEME.inkMutedOnGold} style={{ marginLeft: 3 }} />
        )}
      </View>
    </View>
  );
});

export default function InboxScreen() {
  const insets = useSafeAreaInsets();
  const { user, tags, messages, fetchTagsAndMessages, socket } = useAuth();
  const { conversationId, tagId } = useLocalSearchParams<{ conversationId?: string; tagId?: string }>();
  const [selectedConv, setSelectedConv] = useState<any>(null);
  const [optionsSheetMode, setOptionsSheetMode] = useState<'closed' | 'main' | 'report'>('closed');
  const [reportingAbuse, setReportingAbuse] = useState(false);
  const [convMessages, setConvMessages] = useState<any[]>([]);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [recording, setRecording] = useState<any>(null);
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const soundRef = useRef<any>(null);
  const flatListRef = useRef<FlatList>(null);
  const chatBodyRef = useRef<View>(null);
  const [androidKeyboardPadding, setAndroidKeyboardPadding] = useState(0);

  // Telegram-style smooth keyboard lift inside the chat Modal across Android & iOS
  useEffect(() => {
    if (!selectedConv) {
      setAndroidKeyboardPadding(0);
      return;
    }

    if (Platform.OS === 'android') {
      const showSub = Keyboard.addListener('keyboardDidShow', (e) => {
        chatBodyRef.current?.measureInWindow((_x, y, _w, h) => {
          const containerBottom = y + h;
          const overlap = Math.max(0, Math.round(containerBottom - e.endCoordinates.screenY));
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setAndroidKeyboardPadding(overlap);
          setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 80);
        });
      });
      const hideSub = Keyboard.addListener('keyboardDidHide', () => {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setAndroidKeyboardPadding(0);
      });
      return () => {
        showSub.remove();
        hideSub.remove();
      };
    }

    const iosShowSub = Keyboard.addListener('keyboardWillShow', () => {
      setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 80);
    });
    return () => {
      iosShowSub.remove();
    };
  }, [Boolean(selectedConv)]);

  // Unload any active audio playback when screen unmounts
  useEffect(() => {
    return () => {
      if (soundRef.current) {
        try {
          if (typeof soundRef.current.pause === 'function') soundRef.current.pause();
          if (typeof soundRef.current.remove === 'function') soundRef.current.remove();
          else if (typeof soundRef.current.unloadAsync === 'function') soundRef.current.unloadAsync().catch(() => {});
        } catch {}
        soundRef.current = null;
      }
    };
  }, []);

  // Group messages by conversation
  const conversations = React.useMemo(() => {
    const tagMap = new Map();
    tags.forEach((t: any) => {
      tagMap.set(t.id, t.name);
      if (t.tagId) tagMap.set(t.tagId, t.name);
    });
    const convMap: Record<string, any> = {};
    messages.forEach((m: any) => {
      const key = m.conversationId || m.tagId;
      if (!convMap[key]) {
        convMap[key] = {
          id: key,
          conversationId: m.conversationId || (m.conversation ? m.conversation.id : (key !== m.tagId ? key : undefined)),
          tagId: m.tagId,
          tagName: tagMap.get(m.tagId) || 'Unknown Tag',
          scannerId: m.conversation?.scannerId || 'anonymous',
          scannerName: m.senderRole !== 'owner' ? (m.senderInfo || 'Anonymous Scanner') : (m.conversation?.scannerId || 'Anonymous Scanner'),
          lastMessage: m,
          unread: 0,
          messages: [],
        };
      }
      if (m.conversation?.scannerId && convMap[key].scannerId === 'anonymous') {
        convMap[key].scannerId = m.conversation.scannerId;
      }
      if (m.senderRole !== 'owner' && m.senderInfo) {
        convMap[key].scannerName = m.senderInfo;
      }
      convMap[key].messages.push(m);
      if (m.senderRole === 'scanner' && m.status !== 'read') {
        convMap[key].unread++;
      }
      if (new Date(m.createdAt) > new Date(convMap[key].lastMessage.createdAt)) {
        convMap[key].lastMessage = m;
      }
    });
    return Object.values(convMap).sort(
      (a: any, b: any) => new Date(b.lastMessage.createdAt).getTime() - new Date(a.lastMessage.createdAt).getTime()
    );
  }, [messages, tags]);

  // Synchronize active conversation with notifications handler to suppress duplicate banners
  useEffect(() => {
    if (selectedConv) {
      setActiveConversationId(selectedConv.conversationId || selectedConv.id);
    } else {
      setActiveConversationId(null);
    }
    return () => {
      setActiveConversationId(null);
    };
  }, [selectedConv]);

  const handledPushOpenKeyRef = useRef<string | null>(null);

  // If opened via push notification with conversationId or tagId param, auto-open conversation once
  useEffect(() => {
    const openKey = `${conversationId || ''}|${tagId || ''}`;
    if ((conversationId || tagId) && conversations.length > 0 && handledPushOpenKeyRef.current !== openKey) {
      const match = conversations.find((c: any) =>
        (conversationId && (c.conversationId === conversationId || c.id === conversationId)) ||
        (tagId && c.tagId === tagId)
      );
      if (match) {
        handledPushOpenKeyRef.current = openKey;
        openConversation(match);
      }
    }
  }, [conversationId, tagId, conversations]);

  // Real-time: listen for new messages on socket (strictly scoped to selected conversation)
  useEffect(() => {
    if (!socket || !selectedConv) return;
    const convId = selectedConv.conversationId || selectedConv.id;
    const handler = (msg: any) => {
      const matchesConv = (convId && msg.conversationId === convId) || (!convId && msg.tagId === selectedConv.tagId);
      if (matchesConv) {
        setConvMessages((prev) => {
          if (prev.find((m) => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
        setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 100);
      }
    };
    socket.on(`user-${user?.id}-new-message`, handler);
    if (convId) socket.on(`conversation-${convId}`, handler);
    return () => {
      socket.off(`user-${user?.id}-new-message`, handler);
      if (convId) socket.off(`conversation-${convId}`, handler);
    };
  }, [socket, selectedConv, user]);

  const stopCurrentAudio = async () => {
    if (soundRef.current) {
      try {
        if (typeof soundRef.current.pause === 'function') {
          soundRef.current.pause();
        }
        if (typeof soundRef.current.remove === 'function') {
          soundRef.current.remove();
        } else if (typeof soundRef.current.stopAsync === 'function') {
          await soundRef.current.stopAsync().catch(() => {});
          await soundRef.current.unloadAsync().catch(() => {});
        }
      } catch (e) {}
      soundRef.current = null;
    }
    setPlayingAudioId(null);
  };

  const togglePlayAudio = async (msgId: string, rawUrl: string) => {
    if (!rawUrl) {
      Alert.alert('Notice', 'Voice message audio link is missing.');
      return;
    }

    if (playingAudioId === msgId) {
      await stopCurrentAudio();
      return;
    }

    await stopCurrentAudio();

    try {
      const fullUrl = rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
        ? rawUrl
        : `https://notifyme-api-px9n.onrender.com${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;

      setPlayingAudioId(msgId);

      // 1. Try modern expo-audio (SDK 57 native standard)
      try {
        const { createAudioPlayer, setAudioModeAsync } = await import('expo-audio');
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: false,
        });

        const player = createAudioPlayer(fullUrl);
        soundRef.current = player;

        const sub = player.addListener('playbackStatusUpdate', (status: any) => {
          if (status.error) {
            console.error('Audio status error:', status.error);
            sub?.remove?.();
            stopCurrentAudio();
          } else if (status.didJustFinish) {
            sub?.remove?.();
            stopCurrentAudio();
          }
        });

        player.play();
        return;
      } catch (expoAudioErr) {
        console.warn('expo-audio playback skipped:', expoAudioErr);
      }

      // 2. Legacy fallback for custom builds where expo-av is compiled
      try {
        // @ts-ignore
        const av = await import('expo-av');
        if (av && av.Audio) {
          await av.Audio.setAudioModeAsync({
            allowsRecordingIOS: false,
            playsInSilentModeIOS: true,
            shouldDuckAndroid: true,
            playThroughEarpieceAndroid: false,
          });

          const { sound } = await av.Audio.Sound.createAsync(
            { uri: fullUrl },
            { shouldPlay: true }
          );

          soundRef.current = sound;

          sound.setOnPlaybackStatusUpdate((status: any) => {
            if (!status.isLoaded) {
              if (status.error) {
                console.error('Audio playback status error:', status.error);
                stopCurrentAudio();
              }
            } else if (status.didJustFinish) {
              stopCurrentAudio();
            }
          });
          return;
        }
      } catch (avErr) {
        console.warn('expo-av fallback unavailable:', avErr);
      }

      throw new Error('No compatible audio player found in this environment.');
    } catch (e) {
      console.error('Audio playback failed:', e);
      setPlayingAudioId(null);
      Alert.alert('Audio Error', 'Could not play voice message.');
    }
  };

  const openConversation = async (conv: any) => {
    await stopCurrentAudio();
    setSelectedConv(conv);
    const msgs = conv.messages.sort(
      (a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
    setConvMessages(msgs);
    setTimeout(() => flatListRef.current?.scrollToEnd({ animated: false }), 100);
  };

  const closeConversation = async () => {
    setOptionsSheetMode('closed');
    await stopCurrentAudio();
    setSelectedConv(null);
  };

  const handleChatOptions = () => {
    if (!selectedConv) return;
    Keyboard.dismiss();
    setOptionsSheetMode('main');
  };

  const submitAbuseReport = async (scannerId: string, reason: string) => {
    if (reportingAbuse) return;
    setReportingAbuse(true);
    try {
      await api.post('/auth/report-abuse', {
        senderId: scannerId,
        messageId: selectedConv?.lastMessage?.id,
        reason
      });
      setOptionsSheetMode('closed');
      Alert.alert(
        'Report Received',
        'Thank you for helping keep GetNotifye safe. Our moderation team reviews flagged content within 24 hours.'
      );
    } catch {
      Alert.alert('Unable to Submit Report', 'Please try again in a moment.');
    } finally {
      setReportingAbuse(false);
    }
  };

  const sendReply = async (textToSend = replyText, type = 'text', mediaUrl: string | null = null, lat: number | null = null, lng: number | null = null) => {
    if (!textToSend.trim() && !mediaUrl && !lat) return;
    if (!selectedConv) return;
    setSending(true);
    setReplyText('');
    try {
      const convId = selectedConv.conversationId || (selectedConv.id !== selectedConv.tagId ? selectedConv.id : undefined);
      const res = await api.post('/messages/send', {
        conversationId: convId,
        tagId: selectedConv.tagId,
        content: textToSend,
        senderRole: 'owner',
        senderInfo: user?.name || 'Owner',
        mediaUrl: mediaUrl,
        mediaType: type !== 'text' && type !== 'location' ? type : null,
        latitude: lat,
        longitude: lng
      });

      const newMsg = res.data.messageData || res.data;
      if (newMsg && newMsg.id) {
        setConvMessages((prev) => {
          if (prev.find((m) => m.id === newMsg.id)) return prev;
          return [...prev, newMsg];
        });
        setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 100);
      }
      if (user) {
        fetchTagsAndMessages(user.id);
      }
    } catch (err: any) {
      console.error('Failed to send message:', err);
      let errMsg = err.response?.data?.error || err.response?.data?.message || err.message || 'Failed to send message';
      if (err.response?.status === 401) {
        errMsg = 'Your session has expired. Please log out and log back in.';
      }
      if (typeof Alert !== 'undefined' && Alert?.alert) {
        Alert.alert('Error', errMsg);
      } else if (typeof alert === 'function') {
        alert(errMsg);
      }
      setReplyText(textToSend);
    } finally {
      setSending(false);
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

  const pickImage = async () => {
    if (!handleFeatureCheck('allowImageUpload', 'Image Sharing')) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
      quality: 0.7,
    });
    if (!result.canceled && result.assets && result.assets.length > 0) {
      const asset = result.assets[0];
      setSending(true);
      try {
        const formData = new FormData();
        formData.append('media', {
          uri: asset.uri,
          name: asset.fileName || 'upload.jpg',
          type: asset.mimeType || 'image/jpeg'
        } as any);
        const uploadRes = await api.post('/messages/upload', formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        if (uploadRes.data.url) {
          await sendReply('', 'image', uploadRes.data.url);
        }
      } catch (e) {
        console.error(e);
        alert('Failed to send image');
      } finally {
        setSending(false);
      }
    }
  };

  const shareLocation = async () => {
    if (!handleFeatureCheck('allowLocationShare', 'Location Sharing')) return;
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      alert('Permission to access location was denied');
      return;
    }
    setSending(true);
    try {
      const loc = await Location.getCurrentPositionAsync({});
      await sendReply('My Location', 'location', null, loc.coords.latitude, loc.coords.longitude);
    } catch (e) {
      console.error(e);
      alert('Failed to get location');
    } finally {
      setSending(false);
    }
  };

  const startRecording = async () => {
    if (!handleFeatureCheck('allowVoiceNotes', 'Voice Notes')) return;
    try {
      // 1. Try modern expo-audio
      try {
        const { AudioModule, setAudioModeAsync, requestRecordingPermissionsAsync, RecordingPresets } = await import('expo-audio');
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted) {
          Alert.alert('Microphone Permission', 'Microphone access is required to record voice notes.');
          return;
        }

        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });

        const recorder = new AudioModule.AudioRecorder(RecordingPresets.HIGH_QUALITY);
        await recorder.prepareToRecordAsync();
        recorder.record();
        setRecording(recorder);
        return;
      } catch (expoAudioErr) {
        console.warn('expo-audio recording unavailable, falling back:', expoAudioErr);
      }

      // 2. Fallback to expo-av if present in environment
      try {
        // @ts-ignore
        const av = await import('expo-av');
        if (av && av.Audio) {
          const perm = await av.Audio.requestPermissionsAsync();
          if (perm.status !== 'granted') {
            Alert.alert('Microphone Permission', 'Microphone permission required');
            return;
          }
          await av.Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
          const { recording } = await av.Audio.Recording.createAsync(av.Audio.RecordingOptionsPresets.HIGH_QUALITY);
          setRecording(recording);
          return;
        }
      } catch (avErr) {}

      Alert.alert('Recording Notice', 'Audio recording is not supported in this Expo environment.');
    } catch (err) {
      console.error(err);
      Alert.alert('Error', 'Audio recording not supported in current environment.');
    }
  };

  const stopRecording = async () => {
    if (!recording) return;
    const currentRec = recording;
    setRecording(null);
    setSending(true);
    try {
      let uri: string | null = null;
      if (typeof currentRec.stopAndUnloadAsync === 'function') {
        // legacy expo-av
        await currentRec.stopAndUnloadAsync();
        uri = currentRec.getURI();
      } else if (typeof currentRec.stop === 'function') {
        // modern expo-audio
        await currentRec.stop();
        uri = currentRec.uri;
      }

      if (!uri) throw new Error('No audio URI generated');
      const formData = new FormData();
      formData.append('media', {
        uri,
        name: 'voice-message.m4a',
        type: 'audio/m4a'
      } as any);
      const uploadRes = await api.post('/messages/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      if (uploadRes.data.url) {
        await sendReply('', 'audio', uploadRes.data.url);
      }
    } catch (e) {
      console.error(e);
      Alert.alert('Error', 'Failed to send voice message');
    } finally {
      setSending(false);
    }
  };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    if (user) await fetchTagsAndMessages(user.id);
    setRefreshing(false);
  }, [user]);

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <LinearGradient
        colors={['rgba(246, 211, 101, 0.10)', 'rgba(11, 11, 14, 0)']}
        style={styles.ambientGlow}
        pointerEvents="none"
      />
      <LiquidScreen>
        <View style={styles.screenHeader}>
          <Text style={styles.screenTitle}>Messages</Text>
        </View>
        {conversations.length === 0 ? (
          <View style={styles.emptyBox}>
            <View style={styles.emptyIconCircle}>
              <Ionicons name="chatbubbles-outline" size={34} color={THEME.gold} />
            </View>
            <Text style={styles.emptyTitle}>No messages yet</Text>
            <Text style={styles.emptySubtitle}>When someone scans your QR and messages you, it will appear here.</Text>
          </View>
        ) : (
          <FlatList
            data={conversations}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ paddingBottom: 112 + insets.bottom, paddingTop: 4 }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={THEME.gold} />}
            initialNumToRender={10}
            maxToRenderPerBatch={10}
            windowSize={5}
            removeClippedSubviews={Platform.OS === 'android'}
            renderItem={({ item, index }) => (
              <ConversationRowItem item={item} index={index} onOpen={openConversation} />
            )}
          />
        )}
      </LiquidScreen>

      {/* Full-screen Chat Modal: Prevents bottom Tab Bar from blocking input bar & keyboard */}
      <Modal
        visible={!!selectedConv}
        animationType="slide"
        presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : undefined}
        onRequestClose={closeConversation}
      >
        {selectedConv && (
          <SafeAreaView style={styles.chatContainer} edges={Platform.OS === 'ios' ? ['bottom'] : ['top', 'bottom']}>
            <View style={styles.chatHeader}>
              <ApplePressable onPress={closeConversation} style={styles.backBtn} activeScale={0.94}>
                <Ionicons name="chevron-back" size={26} color={THEME.gold} />
                <Text style={styles.backBtnText}>Back</Text>
              </ApplePressable>
              <View style={styles.chatHeaderInfo}>
                <Text style={styles.chatName} numberOfLines={1}>{selectedConv.scannerName || selectedConv.lastMessage.senderInfo || 'Anonymous Scanner'}</Text>
                <Text style={styles.chatTag}>Tag: {selectedConv.tagName}</Text>
              </View>
              <ApplePressable onPress={handleChatOptions} style={styles.chatMenuBtn} activeScale={0.9}>
                <Ionicons name="ellipsis-horizontal" size={22} color={THEME.gold} />
              </ApplePressable>
            </View>
            <View
              ref={chatBodyRef}
              style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? androidKeyboardPadding : 0 }}
            >
              <KeyboardAvoidingView
                style={{ flex: 1 }}
                enabled={Platform.OS === 'ios'}
                behavior="padding"
                keyboardVerticalOffset={Platform.OS === 'ios' ? 10 : 0}
              >
                <FlatList
                  ref={flatListRef}
                  data={convMessages}
                  keyExtractor={(item) => item.id}
                  contentContainerStyle={styles.chatContent}
                  keyboardShouldPersistTaps="handled"
                  initialNumToRender={15}
                  maxToRenderPerBatch={10}
                  windowSize={7}
                  removeClippedSubviews={Platform.OS === 'android'}
                  renderItem={({ item }) => (
                    <MessageBubble
                      item={item}
                      isPlayingThisAudio={playingAudioId === item.id}
                      onToggleAudio={togglePlayAudio}
                    />
                  )}
                />
                <View style={styles.inputBar}>
                  <ApplePressable style={styles.iconBtn} onPress={recording ? stopRecording : startRecording} activeScale={0.88}>
                    <Ionicons name="mic" size={22} color={recording ? THEME.danger : THEME.gold} />
                  </ApplePressable>
                  <ApplePressable style={styles.iconBtn} onPress={pickImage} activeScale={0.88}>
                    <Ionicons name="image" size={22} color={THEME.gold} />
                  </ApplePressable>
                  <ApplePressable style={styles.iconBtn} onPress={shareLocation} activeScale={0.88}>
                    <Ionicons name="location" size={22} color={THEME.gold} />
                  </ApplePressable>
                  <TextInput
                    style={styles.chatInput}
                    placeholder="Type a message..."
                    placeholderTextColor={THEME.textMuted}
                    value={replyText}
                    onChangeText={setReplyText}
                    multiline
                    maxLength={1000}
                    onFocus={() => {
                      setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 120);
                    }}
                  />
                  <ApplePressable
                    style={[styles.sendBtn, !replyText.trim() && styles.sendBtnDisabled]}
                    onPress={() => sendReply(replyText)}
                    disabled={!replyText.trim() || sending}
                    activeScale={0.9}
                  >
                    <Ionicons name="arrow-up" size={18} color={!replyText.trim() ? THEME.textMuted : THEME.inkOnGold} />
                  </ApplePressable>
                </View>
              </KeyboardAvoidingView>
            </View>
          </SafeAreaView>
        )}

        {/* Conversation Options Bottom Sheet (Black & Gold Theme) */}
        <LiquidBottomSheet
          visible={optionsSheetMode !== 'closed'}
          onClose={() => { if (!reportingAbuse) setOptionsSheetMode('closed'); }}
        >
          <View style={[styles.optionsSheet, { paddingBottom: Math.max(insets.bottom, 20) + 8 }]}>
            <View style={styles.optionsGrabber} />
            <Text style={styles.optionsTitle} numberOfLines={1}>
              {optionsSheetMode === 'report'
                ? 'Report Conversation'
                : (selectedConv?.scannerName || 'Anonymous Scanner')}
            </Text>
            <Text style={styles.optionsSubtitle}>
              {optionsSheetMode === 'report'
                ? 'Choose a reason for our moderation team'
                : 'Conversation safety options'}
            </Text>

            {optionsSheetMode === 'main' ? (
              <View style={styles.optionsGroup}>
                <ApplePressable
                  style={styles.optionsRow}
                  activeScale={0.98}
                  onPress={() => setOptionsSheetMode('report')}
                >
                  <View style={styles.optionsIconWrap}>
                    <Ionicons name="flag-outline" size={20} color={THEME.gold} />
                  </View>
                  <View style={styles.optionsTextCol}>
                    <Text style={styles.optionsRowTitle}>Report Abuse</Text>
                    <Text style={styles.optionsRowHint}>Flag spam, scam, or inappropriate messages</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
                </ApplePressable>
              </View>
            ) : (
              <View style={styles.optionsGroup}>
                {[
                  { label: 'Spam or Scam', icon: 'mail-unread-outline' as const, value: 'Spam or Scam' },
                  { label: 'Harassment or Abuse', icon: 'shield-outline' as const, value: 'Harassment or Inappropriate Content' },
                ].map((opt, idx) => {
                  const sid = selectedConv?.scannerId || selectedConv?.lastMessage?.conversation?.scannerId || 'anonymous';
                  return (
                    <ApplePressable
                      key={opt.value}
                      style={[styles.optionsRow, idx > 0 && styles.optionsRowDivider]}
                      activeScale={0.98}
                      disabled={reportingAbuse}
                      onPress={() => submitAbuseReport(sid, opt.value)}
                    >
                      <View style={styles.optionsIconWrap}>
                        <Ionicons name={opt.icon} size={20} color={THEME.gold} />
                      </View>
                      <Text style={[styles.optionsRowTitle, { flex: 1 }]}>{opt.label}</Text>
                      <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
                    </ApplePressable>
                  );
                })}
                <ApplePressable
                  style={[styles.optionsRow, styles.optionsRowDivider]}
                  activeScale={0.98}
                  disabled={reportingAbuse}
                  onPress={() => setOptionsSheetMode('main')}
                >
                  <View style={styles.optionsIconWrap}>
                    <Ionicons name="arrow-back-outline" size={20} color={THEME.textSecondary} />
                  </View>
                  <Text style={[styles.optionsRowTitle, { color: THEME.textSecondary }]}>Back</Text>
                </ApplePressable>
              </View>
            )}

            <ApplePressable
              style={styles.optionsCancelBtn}
              activeScale={0.98}
              disabled={reportingAbuse}
              onPress={() => setOptionsSheetMode('closed')}
            >
              <Text style={styles.optionsCancelText}>Cancel</Text>
            </ApplePressable>
          </View>
        </LiquidBottomSheet>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  ambientGlow: { position: 'absolute', top: 0, left: 0, right: 0, height: 240 },
  screenHeader: {
    paddingHorizontal: 22,
    paddingTop: 14,
    paddingBottom: 14,
  },
  screenTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 30,
    fontWeight: '700',
    color: THEME.textPrimary,
    letterSpacing: -0.4,
  },
  chatContainer: { flex: 1, backgroundColor: THEME.bg },
  emptyBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 },
  emptyIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  emptyTitle: { fontFamily: THEME.serifFont, fontSize: 22, fontWeight: '700', color: THEME.textPrimary, marginBottom: 8 },
  emptySubtitle: { fontSize: 14, color: THEME.textSecondary, textAlign: 'center', lineHeight: 20 },

  convRowPressable: {
    backgroundColor: 'transparent',
  },
  convRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surface,
    marginHorizontal: 18,
    marginBottom: 10,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    paddingRight: 16,
    paddingVertical: 14,
  },
  unreadIndicatorContainer: {
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: THEME.gold,
  },
  convAvatar: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },
  convInfo: {
    flex: 1,
  },
  convTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  convName: { fontSize: 16, fontWeight: '700', color: THEME.textPrimary, flex: 1, marginRight: 8, letterSpacing: -0.2 },
  convTime: { fontSize: 13, color: THEME.textSecondary },
  convPreview: { fontSize: 14, color: THEME.textSecondary, lineHeight: 19, paddingRight: 12 },

  // Chat View Styles
  chatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surface,
    paddingHorizontal: 10,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: THEME.goldBorder,
  },
  backBtn: { flexDirection: 'row', alignItems: 'center', padding: 4 },
  backBtnText: { fontSize: 16, fontWeight: '600', color: THEME.gold, marginLeft: -2 },
  chatHeaderInfo: { flex: 1, alignItems: 'center', paddingHorizontal: 8 },
  chatMenuBtn: { padding: 6, alignItems: 'center', justifyContent: 'center' },
  chatName: { fontFamily: THEME.serifFont, fontSize: 18, fontWeight: '700', color: THEME.textPrimary },
  chatTag: { fontSize: 12, color: THEME.goldDark, marginTop: 2, fontWeight: '600' },

  chatContent: { padding: 16, gap: 12, flexGrow: 1, backgroundColor: THEME.bg },
  bubble: {
    maxWidth: '78%',
    borderRadius: 20,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  bubbleScanner: {
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    alignSelf: 'flex-start',
    borderBottomLeftRadius: 4,
  },
  bubbleOwner: {
    backgroundColor: THEME.goldDark,
    alignSelf: 'flex-end',
    borderBottomRightRadius: 4,
  },
  bubbleText: { fontSize: 15.5, color: THEME.textPrimary, lineHeight: 22 },
  bubbleTextOwner: { color: THEME.inkOnGold, fontWeight: '500' },
  bubbleTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    alignSelf: 'flex-end',
    marginTop: 4,
    marginLeft: 14,
  },
  bubbleTimeRowScanner: { justifyContent: 'flex-end' },
  bubbleTimeRowOwner: { justifyContent: 'flex-end' },
  bubbleTimeText: { fontSize: 11, lineHeight: 13 },
  bubbleTimeTextScanner: { color: THEME.textMuted },
  bubbleTimeTextOwner: { color: THEME.inkMutedOnGold },
  bubbleImage: {
    width: 200,
    height: 200,
    borderRadius: 16,
    marginBottom: 4,
    resizeMode: 'cover',
  },
  locationBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(246, 211, 101, 0.14)',
    padding: 8,
    borderRadius: 12,
    gap: 6,
    marginBottom: 4,
  },
  locationText: { fontSize: 14, fontWeight: '600', color: THEME.gold },

  audioBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 2,
    gap: 10,
    minWidth: 190,
  },
  audioBubbleScanner: {},
  audioBubbleOwner: {},
  audioPlayBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  audioPlayBtnScanner: { backgroundColor: THEME.gold },
  audioPlayBtnOwner: { backgroundColor: THEME.inkOnGold },
  audioMeta: { flex: 1, justifyContent: 'center' },
  audioWaveform: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 24,
  },
  audioWaveBar: { width: 3, borderRadius: 2 },
  audioWaveBarScanner: { backgroundColor: THEME.goldDark },
  audioWaveBarOwner: { backgroundColor: THEME.inkMutedOnGold },
  audioLabel: { fontSize: 11, fontWeight: '600', marginTop: 2 },
  audioLabelScanner: { color: THEME.textSecondary },
  audioLabelOwner: { color: THEME.inkMutedOnGold },

  callEventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 2,
    minWidth: 170,
  },
  callEventIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    justifyContent: 'center',
    alignItems: 'center',
  },
  callEventMissedCircle: { backgroundColor: THEME.dangerTint },
  callEventCompletedCircle: { backgroundColor: THEME.successTint },
  callEventTextContainer: { flex: 1 },
  callEventTitle: { fontSize: 15, fontWeight: '700', color: THEME.textPrimary },
  callEventTitleMissed: { color: THEME.danger },
  callEventTitleOwner: { color: THEME.inkOnGold },
  callEventSub: { fontSize: 12, color: THEME.textSecondary, marginTop: 2 },
  callEventSubOwner: { color: THEME.inkMutedOnGold },

  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surface,
    paddingHorizontal: 12,
    paddingVertical: 10,
    paddingBottom: Platform.OS === 'ios' ? 12 : 10,
    borderTopWidth: 1,
    borderTopColor: THEME.goldBorder,
    gap: 8,
  },
  iconBtn: { padding: 4 },
  chatInput: {
    flex: 1,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 15.5,
    color: THEME.textPrimary,
    maxHeight: 100,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: THEME.gold,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendBtnDisabled: { backgroundColor: THEME.surfaceElevated },
  optionsSheet: {
    backgroundColor: THEME.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: THEME.goldBorder,
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  optionsGrabber: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(246, 211, 101, 0.35)',
    alignSelf: 'center',
    marginBottom: 16,
  },
  optionsTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 20,
    fontWeight: '700',
    color: THEME.textPrimary,
    textAlign: 'center',
  },
  optionsSubtitle: {
    fontSize: 13,
    color: THEME.textSecondary,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 16,
  },
  optionsGroup: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    overflow: 'hidden',
  },
  optionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
  },
  optionsRowDivider: {
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
  },
  optionsIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionsTextCol: {
    flex: 1,
  },
  optionsRowTitle: {
    fontSize: 15.5,
    fontWeight: '600',
    color: THEME.textPrimary,
  },
  optionsRowHint: {
    fontSize: 12.5,
    color: THEME.textSecondary,
    marginTop: 2,
  },
  optionsCancelBtn: {
    marginTop: 12,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    paddingVertical: 14,
    alignItems: 'center',
  },
  optionsCancelText: {
    fontSize: 15.5,
    fontWeight: '600',
    color: THEME.textPrimary,
  },
});


