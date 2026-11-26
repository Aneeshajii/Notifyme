import React, { useState, useRef, useEffect, memo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Animated,
  ActivityIndicator,
  Dimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import api from '../services/api';
import { ApplePressable, ApplePhysics } from './AppleMotion';

interface Message {
  id: string;
  text: string;
  sender: 'user' | 'ai';
  timestamp: Date;
  action?: string;
  quickActions?: { label: string; action: string }[];
}

const QUICK_PROMPTS = [
  'How do I activate my physical sticker?',
  'How many QR codes can I create?',
  'What features are in the Gold plan?',
  'How do voice calls and privacy work?',
];

interface AIAssistantModalProps {
  visible: boolean;
  onClose: () => void;
}

const AIAssistantModalComponent: React.FC<AIAssistantModalProps> = ({ visible, onClose }) => {
  const router = useRouter();
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome',
      text: "Hi! I'm your GetNotifye AI Assistant. I can help answer questions about your vehicle tags, physical QR stickers, calling features, or account plans. How can I help you today?",
      sender: 'ai',
      timestamp: new Date(),
      quickActions: [
        { label: 'Create a QR Tag', action: 'OPEN_QR' },
        { label: 'My Subscriptions', action: 'OPEN_SUBSCRIPTION' },
        { label: 'Privacy & Security', action: 'OPEN_PRIVACY' },
        { label: 'Contact Support', action: 'OPEN_SUPPORT' },
      ],
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const scrollViewRef = useRef<ScrollView>(null);
  const translateYAnim = useRef(new Animated.Value(Dimensions.get('window').height)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      Animated.parallel([
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 220,
          useNativeDriver: true,
        }),
        Animated.spring(translateYAnim, {
          toValue: 0,
          ...ApplePhysics.criticallyDamped,
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(fadeAnim, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(translateYAnim, {
          toValue: Dimensions.get('window').height,
          duration: 200,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [visible]);

  useEffect(() => {
    if (visible) {
      setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }, 100);
    }
  }, [messages, isTyping, visible]);

  const handleAction = (action?: string) => {
    if (!action || action === 'NONE') return;
    onClose();
    switch (action) {
      case 'OPEN_QR':
        router.push('/(app)/tags');
        break;
      case 'OPEN_SUBSCRIPTION':
        router.push('/(app)/subscriptions');
        break;
      case 'OPEN_SUPPORT':
        router.push('/(app)/support');
        break;
      case 'OPEN_PRIVACY':
        router.push('/(app)/privacy');
        break;
      case 'OPEN_SETTINGS':
        router.push('/(app)/profile');
        break;
      default:
        break;
    }
  };

  const handleSend = async (customText?: string) => {
    const textToSend = (customText || inputText).trim();
    if (!textToSend || isTyping) return;

    const userMsg: Message = {
      id: `user_${Date.now()}`,
      text: textToSend,
      sender: 'user',
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputText('');
    setIsTyping(true);

    try {
      const history = messages.map((m) => ({ text: m.text, sender: m.sender }));
      const res = await api.post('/ai/chat', {
        message: textToSend,
        conversationHistory: history,
      });

      const aiMsg: Message = {
        id: `ai_${Date.now()}`,
        text: res.data?.response || "I'm ready to help with your QR tags or subscription.",
        sender: 'ai',
        timestamp: new Date(),
        action: res.data?.action,
        quickActions: res.data?.quickActions || [],
      };

      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: any) {
      const errorMsg: Message = {
        id: `err_${Date.now()}`,
        text: err?.response?.data?.error || "I'm having trouble connecting right now. Please check your connection and try again.",
        sender: 'ai',
        timestamp: new Date(),
        quickActions: [{ label: 'Contact Support', action: 'OPEN_SUPPORT' }],
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsTyping(false);
    }
  };

  const clearChat = () => {
    setMessages([
      {
        id: 'welcome',
        text: "Chat cleared! How can I assist you right now?",
        sender: 'ai',
        timestamp: new Date(),
        quickActions: [
          { label: 'Create a QR Tag', action: 'OPEN_QR' },
          { label: 'My Subscriptions', action: 'OPEN_SUBSCRIPTION' },
        ],
      },
    ]);
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View style={[styles.backdrop, { opacity: fadeAnim }]}>
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />
      </Animated.View>

      <Animated.View style={[styles.sheetContainer, { transform: [{ translateY: translateYAnim }] }]}>
        <SafeAreaView style={styles.sheetSafe} edges={['top', 'bottom']}>
          {/* Top Drag Indicator */}
          <View style={styles.dragBarContainer}>
            <View style={styles.dragBar} />
          </View>

          {/* Sheet Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <LinearGradient
                colors={['#6366f1', '#8b5cf6', '#d946ef']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.avatarGradient}
              >
                <Ionicons name="sparkles" size={18} color="white" />
              </LinearGradient>
              <View>
                <Text style={styles.headerTitle}>GetNotifye AI</Text>
                <View style={styles.statusPill}>
                  <View style={styles.statusDot} />
                  <Text style={styles.statusText}>Gemini 2.5 Flash</Text>
                </View>
              </View>
            </View>

            <View style={styles.headerActions}>
              <ApplePressable onPress={clearChat} style={styles.iconBtn}>
                <Ionicons name="trash-outline" size={20} color="#94a3b8" />
              </ApplePressable>
              <ApplePressable onPress={onClose} style={[styles.iconBtn, styles.closeBtn]}>
                <Ionicons name="close" size={20} color="#cbd5e1" />
              </ApplePressable>
            </View>
          </View>

          {/* Quick Prompts Bar */}
          <View style={styles.promptsContainer}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.promptsContent}>
              {QUICK_PROMPTS.map((prompt, idx) => (
                <TouchableOpacity
                  key={idx}
                  onPress={() => handleSend(prompt)}
                  style={styles.promptChip}
                  activeOpacity={0.7}
                >
                  <Ionicons name="bulb-outline" size={13} color="#a5b4fc" style={{ marginRight: 6 }} />
                  <Text style={styles.promptChipText}>{prompt}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>

          {/* Messages ScrollView */}
          <ScrollView
            ref={scrollViewRef}
            style={styles.messagesList}
            contentContainerStyle={styles.messagesContent}
            showsVerticalScrollIndicator={false}
          >
            {messages.map((msg) => {
              const isUser = msg.sender === 'user';
              return (
                <View key={msg.id} style={[styles.messageRow, isUser ? styles.messageRowUser : styles.messageRowAI]}>
                  {!isUser && (
                    <View style={styles.aiMessageAvatar}>
                      <Ionicons name="sparkles" size={12} color="#a5b4fc" />
                    </View>
                  )}
                  <View style={[styles.messageBubble, isUser ? styles.userBubble : styles.aiBubble]}>
                    <Text style={[styles.messageText, isUser ? styles.userMessageText : styles.aiMessageText]}>
                      {msg.text}
                    </Text>

                    {/* Quick Action Buttons for AI Responses */}
                    {msg.quickActions && msg.quickActions.length > 0 && (
                      <View style={styles.quickActionsContainer}>
                        {msg.quickActions.map((qa, qIdx) => (
                          <TouchableOpacity
                            key={qIdx}
                            onPress={() => handleAction(qa.action)}
                            style={styles.quickActionButton}
                            activeOpacity={0.8}
                          >
                            <Text style={styles.quickActionText}>{qa.label}</Text>
                            <Ionicons name="arrow-forward" size={12} color="#6366f1" style={{ marginLeft: 4 }} />
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}
                  </View>
                </View>
              );
            })}

            {isTyping && (
              <View style={[styles.messageRow, styles.messageRowAI]}>
                <View style={styles.aiMessageAvatar}>
                  <Ionicons name="sparkles" size={12} color="#a5b4fc" />
                </View>
                <View style={[styles.messageBubble, styles.aiBubble, styles.typingBubble]}>
                  <ActivityIndicator size="small" color="#818cf8" />
                  <Text style={styles.typingText}>Thinking...</Text>
                </View>
              </View>
            )}
          </ScrollView>

          {/* Input Bar */}
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            keyboardVerticalOffset={Platform.OS === 'ios' ? 16 : 0}
          >
            <View style={styles.inputContainer}>
              <TextInput
                style={styles.textInput}
                placeholder="Ask about stickers, QR codes, plans..."
                placeholderTextColor="#64748b"
                value={inputText}
                onChangeText={setInputText}
                onSubmitEditing={() => handleSend()}
                returnKeyType="send"
                multiline={false}
              />
              <ApplePressable
                onPress={() => handleSend()}
                disabled={!inputText.trim() || isTyping}
                style={[
                  styles.sendButton,
                  (!inputText.trim() || isTyping) && styles.sendButtonDisabled,
                ]}
                activeScale={0.88}
              >
                <LinearGradient
                  colors={inputText.trim() ? ['#6366f1', '#4f46e5'] : ['#334155', '#1e293b']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.sendButtonGradient}
                >
                  <Ionicons name="arrow-up" size={18} color="white" />
                </LinearGradient>
              </ApplePressable>
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Animated.View>
    </Modal>
  );
};

export const AIAssistantModal: React.FC<AIAssistantModalProps> = AIAssistantModalComponent;

/**
 * Floating AI Trigger Button that appears gracefully above the tab bar.
 */
const FloatingAITriggerComponent: React.FC<{ onPress: () => void; bottomOffset?: number }> = ({ onPress, bottomOffset }) => {
  return (
    <ApplePressable
      onPress={onPress}
      activeScale={0.9}
      style={[
        styles.floatingTrigger,
        bottomOffset != null && { bottom: bottomOffset }
      ]}
    >
      <LinearGradient
        colors={['#6366f1', '#8b5cf6', '#d946ef']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.floatingTriggerGradient}
      >
        <View style={styles.assistantIconWrapper}>
          <Ionicons name="chatbubble-ellipses" size={22} color="white" />
          <View style={styles.assistantSparkleBadge}>
            <Ionicons name="sparkles" size={10} color="#fbcfe8" />
          </View>
        </View>
      </LinearGradient>
      <View style={styles.floatingTriggerGlow} />
    </ApplePressable>
  );
};

export const FloatingAITrigger: React.FC<{ onPress: () => void; bottomOffset?: number }> = FloatingAITriggerComponent;

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(11, 15, 25, 0.72)',
  },
  sheetContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: '84%',
    backgroundColor: '#0b0f19',
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -12 },
    shadowOpacity: 0.35,
    shadowRadius: 28,
    elevation: 20,
    overflow: 'hidden',
  },
  sheetSafe: {
    flex: 1,
    justifyContent: 'space-between',
  },
  dragBarContainer: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  dragBar: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatarGradient: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: '#ffffff',
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
    gap: 6,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10b981',
  },
  statusText: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '500',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  promptsContainer: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.04)',
  },
  promptsContent: {
    paddingHorizontal: 20,
    gap: 8,
  },
  promptChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(99, 102, 241, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.25)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 100,
  },
  promptChipText: {
    color: '#c7d2fe',
    fontSize: 12,
    fontWeight: '500',
  },
  messagesList: {
    flex: 1,
  },
  messagesContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 24,
    gap: 14,
  },
  messageRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  messageRowUser: {
    justifyContent: 'flex-end',
  },
  messageRowAI: {
    justifyContent: 'flex-start',
  },
  aiMessageAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(99, 102, 241, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  messageBubble: {
    maxWidth: '82%',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 20,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
  },
  userBubble: {
    backgroundColor: '#4f46e5',
    borderBottomRightRadius: 6,
  },
  aiBubble: {
    backgroundColor: 'rgba(30, 41, 59, 0.85)',
    borderTopLeftRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  messageText: {
    fontSize: 14.5,
    lineHeight: 22,
  },
  userMessageText: {
    color: '#ffffff',
    fontWeight: '500',
  },
  aiMessageText: {
    color: '#f1f5f9',
  },
  typingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
  },
  typingText: {
    color: '#818cf8',
    fontSize: 13,
    fontWeight: '500',
  },
  quickActionsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
  },
  quickActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 100,
  },
  quickActionText: {
    color: '#4f46e5',
    fontSize: 12,
    fontWeight: '600',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 14,
    backgroundColor: '#0b0f19',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
    gap: 10,
  },
  textInput: {
    flex: 1,
    backgroundColor: 'rgba(30, 41, 59, 0.75)',
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingVertical: 11,
    color: '#ffffff',
    fontSize: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  sendButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    overflow: 'hidden',
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
  sendButtonGradient: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  floatingTrigger: {
    position: 'absolute',
    bottom: 96,
    right: 18,
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 999,
    shadowColor: '#8b5cf6',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.45,
    shadowRadius: 12,
    elevation: 8,
  },
  floatingTriggerGradient: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  assistantIconWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
  },
  assistantSparkleBadge: {
    position: 'absolute',
    top: -4,
    right: -5,
  },
  floatingTriggerGlow: {
    position: 'absolute',
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1.5,
    borderColor: 'rgba(217, 70, 239, 0.35)',
  },
});
