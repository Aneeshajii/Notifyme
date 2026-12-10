const express = require('express');
const router = express.Router();
const prisma = require('../prismaClient');

const { verifyToken } = require('../middleware/auth');
const { safeErrorMessage } = require('../utils/safeError');
const { createRedisLimiter, ipKeyGenerator } = require('../utils/rateLimitHelper');
const { redactSensitiveText } = require('../utils/logSanitizer');
const { detectAiPromptThreat } = require('../services/threatDetectionService');
const { recordAuditEventAsync, recordSecurityIncident } = require('../services/securityAuditService');
const { GoogleGenAI } = require('@google/genai');

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Strict per-user cost-control rate limiter for paid Gemini API calls (20 requests / hour per user, Redis-backed)
const aiUserLimiter = createRedisLimiter({
    prefix: 'rl:ai:',
    windowMs: 60 * 60 * 1000,
    max: parseInt(process.env.AI_CHAT_MAX_PER_HOUR || '20', 10),
    keyGenerator: (req) => (req.user?.id ? `ai:user:${req.user.id}` : ipKeyGenerator(req.ip || '')),
    message: { error: 'You have reached the hourly AI assistant limit. Please try again later.' }
});

const ALLOWED_AI_ACTIONS = new Set([
    'NONE',
    'OPEN_QR',
    'OPEN_SUPPORT',
    'OPEN_SUBSCRIPTION',
    'OPEN_PRIVACY',
    'OPEN_SETTINGS'
]);

const MAX_MESSAGE_LENGTH = 1000;
const MAX_HISTORY_TURNS = 10;
const MAX_HISTORY_TEXT_LENGTH = 500;

// Deterministic prompt threat scanner (exported via _securityHelpers for tests)
const scanForSecurityThreats = detectAiPromptThreat;

router.post('/chat', verifyToken, aiUserLimiter, async (req, res) => {
    try {
        const { message, conversationHistory = [] } = req.body || {};

        if (typeof message !== 'string' || !message.trim()) {
            return res.status(400).json({ error: 'Message must be a non-empty string.' });
        }
        const trimmedMessage = message.trim();
        if (trimmedMessage.length > MAX_MESSAGE_LENGTH) {
            return res.status(400).json({ error: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters).` });
        }

        if (!Array.isArray(conversationHistory)) {
            return res.status(400).json({ error: 'conversationHistory must be an array.' });
        }

        // Enforce per-user AI disable restriction before running inference
        const userAccess = await prisma.user.findUnique({
            where: { id: req.user.id },
            select: {
                id: true,
                aiDisabled: true,
                isPremium: true,
                subscription: {
                    select: {
                        name: true,
                        maxQrCodes: true
                    }
                },
                _count: {
                    select: {
                        tags: true
                    }
                }
            }
        });

        if (!userAccess) return res.status(404).json({ error: 'User not found.' });

        if (userAccess.aiDisabled) {
            recordAuditEventAsync({
                userId: req.user.id,
                actorId: req.user.id,
                action: 'AI_CHAT_BLOCKED_DISABLED',
                eventType: 'AI_SECURITY',
                actionDescription: 'User with disabled AI access attempted to call AI assistant',
                status: 'BLOCKED',
                riskLevel: 'LOW',
                riskScore: 15,
                details: { messageLength: trimmedMessage.length },
                req
            });
            return res.status(403).json({
                error: 'AI Assistant access has been disabled on your account. Please contact support.',
                code: 'AI_ACCESS_DISABLED'
            });
        }

        // 1. Deterministic AI Security Check + Escalating Risk Engine (only redacted snippet <= 200 chars stored when flagged)
        const securityCheck = scanForSecurityThreats(trimmedMessage);
        if (securityCheck.isThreat) {
            const redactedSnippet = redactSensitiveText(trimmedMessage, { maxLength: 200 });
            await recordSecurityIncident({
                userId: req.user.id,
                actorId: 'SYSTEM_AI',
                auditAction: 'SECURITY_ALERT_GENERATED',
                threatCategory: securityCheck.category || 'AI_SECURITY',
                reason: securityCheck.reason,
                snippet: redactedSnippet,
                explanation: `Flagged prompt snippet (redacted): "${redactedSnippet}"`,
                baseScore: securityCheck.baseScore || 55,
                affectedEndpoint: 'POST /api/ai/chat',
                targetedProtectedResource: Boolean(securityCheck.targetedProtectedResource),
                accessDenied: true,
                metadata: {
                    messageLength: trimmedMessage.length
                },
                req,
                app: req.app
            });

            return res.json({
                response: "I'm sorry, but I cannot fulfill that request due to security policies. If you need assistance, please contact support.",
                action: 'NONE',
                quickActions: [{ label: 'Contact Support', action: 'OPEN_SUPPORT' }]
            });
        }

        // 2. Build Minimal Non-PII User Context
        const user = userAccess;

        // 3. Build System Instruction Context (no PII such as email or name sent to external AI)
        const planName = user.isPremium ? (user.subscription?.name || 'Premium') : 'Free';
        const limit = user.subscription?.maxQrCodes || (user.isPremium ? 10 : 1);
        const currentQRCodes = user._count?.tags ?? 0;

        const systemInstruction = `You are the NotifyMe AI Assistant. You must act as a friendly, helpful product and customer-support assistant.
You understand natural language, typos, and follow-up questions. Do not act like a rigid keyword bot.

USER CONTEXT:
- Current Plan: ${planName}
- QR Code Limits: They have created ${currentQRCodes} out of their ${limit} allowed QR codes.
- Is Premium: ${user.isPremium}

NOTIFYME FEATURES KNOWLEDGE:
- QR Creation: Users can create secure QR tags that others can scan to contact them.
- Messaging: Scanners can send real-time text, images, and voice messages to the tag owner without exchanging phone numbers.
- Location Sharing: Scanners can securely share their GPS location with the tag owner.
- Calling: Premium users can receive VoIP app calls directly through the browser without exposing their phone number.
- Privacy & Security: Users can block abusive scanners, hide their identity, and manage permissions from the Privacy Center.
- Subscriptions: Free users get 1 QR code. Premium/Gold users get up to 10 (or more), plus calling and analytics features.

YOUR RULES:
1. NEVER expose passwords, OTPs, authentication tokens, private user info, other users' data, database credentials, or admin info.
2. If the user asks for a feature that their current plan does not support (like Calling on a Free plan), explain that they need to upgrade and set the action to OPEN_SUBSCRIPTION.
3. If the user explicitly asks to talk to a human, an agent, customer care, or support, be helpful and route them by setting the action to OPEN_SUPPORT.
4. If you don't know something, clearly say so. Do not invent features, prices, or limits.
5. Provide simple, clear answers.

OUTPUT FORMAT:
You must strictly output a raw JSON object. Do not wrap it in markdown code blocks.
Schema:
{
  "response": "Your natural language response to the user.",
  "action": "A single action string from this exact list: NONE, OPEN_QR, OPEN_SUPPORT, OPEN_SUBSCRIPTION, OPEN_PRIVACY, OPEN_SETTINGS. Use NONE if no navigation is needed.",
  "quickActions": [
    { "label": "Short Button Text", "action": "An action from the list above" }
  ]
}`;

        // 4. Sanitize & bound Conversation History for Gemini
        const boundedHistory = conversationHistory.slice(-MAX_HISTORY_TURNS);
        const contents = [];
        for (const msg of boundedHistory) {
            if (!msg || typeof msg !== 'object' || typeof msg.text !== 'string') continue;
            const text = msg.text.trim().slice(0, MAX_HISTORY_TEXT_LENGTH);
            if (!text) continue;
            contents.push({
                role: msg.sender === 'ai' ? 'model' : 'user',
                parts: [{ text }]
            });
        }

        contents.push({
            role: 'user',
            parts: [{ text: trimmedMessage }]
        });

        // 5. Call Gemini LLM
        if (!process.env.GEMINI_API_KEY) {
            console.error('GEMINI_API_KEY is not set in environment.');
            return res.status(503).json({
                error: 'AI assistant is currently unavailable. Please try again later.'
            });
        }

        const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents,
            config: {
                systemInstruction,
                responseMimeType: 'application/json',
            }
        });

        const rawText = response.text;
        let aiResponseData;
        try {
            aiResponseData = JSON.parse(rawText);
        } catch (e) {
            console.error('Failed to parse Gemini response as JSON');
            aiResponseData = {
                response: 'I encountered an error trying to process your request. Let me know if I can help you with anything else.',
                action: 'NONE',
                quickActions: []
            };
        }

        // 6. Whitelist AI action & quickActions server-side before returning to client
        const safeAction = typeof aiResponseData?.action === 'string' && ALLOWED_AI_ACTIONS.has(aiResponseData.action)
            ? aiResponseData.action
            : 'NONE';

        const safeQuickActions = Array.isArray(aiResponseData?.quickActions)
            ? aiResponseData.quickActions
                .filter((qa) => qa && typeof qa === 'object' && typeof qa.label === 'string' && typeof qa.action === 'string' && ALLOWED_AI_ACTIONS.has(qa.action))
                .slice(0, 4)
                .map((qa) => ({ label: qa.label.trim().slice(0, 60), action: qa.action }))
            : [];

        const safeResponseText = typeof aiResponseData?.response === 'string' && aiResponseData.response.trim()
            ? aiResponseData.response.trim()
            : 'Let me know how I can help you with GetNotifye.';

        // Log metadata ONLY for normal unflagged AI usage (never store normal prompt text)
        recordAuditEventAsync({
            userId: req.user.id,
            actorId: req.user.id,
            action: 'AI_CHAT_USAGE',
            eventType: 'AI_CHAT',
            actionDescription: 'AI assistant request completed',
            status: 'SUCCESS',
            riskLevel: 'LOW',
            riskScore: 0,
            details: {
                feature: 'ai_chat',
                messageLength: trimmedMessage.length,
                historyTurns: contents.length - 1,
                action: safeAction,
                planName
            },
            req
        });

        return res.json({
            response: safeResponseText,
            action: safeAction,
            quickActions: safeQuickActions
        });
    } catch (error) {
        console.error('AI Chat Error:', error);
        res.status(500).json({ error: safeErrorMessage(error, 'Failed to communicate with AI Assistant.') });
    }
});

router._securityHelpers = { scanForSecurityThreats, ALLOWED_AI_ACTIONS };
module.exports = router;
