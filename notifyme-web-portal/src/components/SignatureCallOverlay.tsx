import React from 'react';
import { Phone, PhoneOff, Mic, MicOff, Volume2, VolumeX, Video, VideoOff, QrCode } from 'lucide-react';

export interface SignatureWebCallOverlayProps {
  visible: boolean;
  mode: 'incoming' | 'connected';
  callerName?: string;
  tagName?: string;
  isAudioConnected: boolean;
  callDuration: number;
  isMuted: boolean;
  isSpeakerOn: boolean;
  isCameraOn?: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onEndCall: () => void;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
  onToggleCamera?: () => void;
}

const formatDuration = (secs: number): string => {
  const m = Math.floor(secs / 60).toString().padStart(2, '0');
  const s = (secs % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
};

export const SignatureCallOverlay: React.FC<SignatureWebCallOverlayProps> = ({
  visible,
  mode,
  callerName,
  tagName,
  isAudioConnected,
  callDuration,
  isMuted,
  isSpeakerOn,
  isCameraOn,
  onAccept,
  onDecline,
  onEndCall,
  onToggleMute,
  onToggleSpeaker,
  onToggleCamera,
}) => {
  if (!visible) return null;

  const isIncoming = mode === 'incoming';
  const isConnected = mode === 'connected' && isAudioConnected;
  const isPulsing = isIncoming || !isAudioConnected;
  const arcDuration = mode === 'connected' && !isAudioConnected ? '0.95s' : '1.55s';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        backgroundColor: '#000000',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: 'max(28px, env(safe-area-inset-top)) 24px max(34px, env(safe-area-inset-bottom))',
        color: '#FFFFFF',
        fontFamily:
          '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif',
        boxSizing: 'border-box',
        userSelect: 'none',
      }}
    >
      {/* Top Signature GetNotifye Header */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '12px',
          paddingTop: '6px',
        }}
      >
        <img
          src="/logo-transparent.png"
          alt="GetNotifye"
          style={{ width: '92px', height: '50px', objectFit: 'contain', display: 'block' }}
        />
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 14px',
            borderRadius: '999px',
            backgroundColor: '#0A0A0B',
            border: '1px solid #222226',
          }}
        >
          <span
            style={{
              width: '6px',
              height: '6px',
              borderRadius: '50%',
              backgroundColor: isConnected ? '#22C55E' : '#A1A1AA',
            }}
          />
          <span
            style={{
              color: '#A1A1AA',
              fontSize: '12px',
              fontWeight: 500,
              letterSpacing: '0.02em',
            }}
          >
            {isConnected ? 'Internet Voice · Live' : 'Internet Voice · Private'}
          </span>
        </div>
      </div>

      {/* Centerpiece: Signal Core & Identity */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          width: '100%',
          maxWidth: '380px',
          padding: '0 8px',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: '128px',
            height: '128px',
            borderRadius: '50%',
            backgroundColor: isConnected ? '#0A0A0C' : '#070708',
            border: `1px solid ${isConnected ? '#3F3F46' : '#26262A'}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: '28px',
            transition: 'border-color 0.25s ease, background-color 0.25s ease',
          }}
        >
          <div
            style={{
              position: 'absolute',
              width: '106px',
              height: '106px',
              borderRadius: '50%',
              border: '1px solid #161618',
              pointerEvents: 'none',
            }}
          />

          <svg
            width="68"
            height="68"
            viewBox="0 0 72 72"
            style={{ overflow: 'visible', display: 'block' }}
          >
            {isPulsing && (
              <path
                d="M 19 6 A 47 47 0 0 1 66 53"
                stroke="#FFFFFF"
                strokeWidth="2.5"
                strokeLinecap="round"
                fill="none"
                style={{
                  transformOrigin: '19px 53px',
                  animation: `getnotifye-arc-wave ${arcDuration} cubic-bezier(0.25, 0.1, 0.25, 1) infinite`,
                }}
              />
            )}

            <circle cx="19" cy="53" r="6.8" fill="#FFFFFF" />

            <path
              d="M 19 32.5 A 20.5 20.5 0 0 1 39.5 53"
              stroke="#FFFFFF"
              strokeWidth="7"
              strokeLinecap="round"
              fill="none"
              style={{
                animation: isPulsing
                  ? `getnotifye-arc-inner ${arcDuration} ease-in-out infinite`
                  : 'none',
              }}
            />

            <path
              d="M 19 14.5 A 38.5 38.5 0 0 1 57.5 53"
              stroke="#FFFFFF"
              strokeWidth="7"
              strokeLinecap="round"
              fill="none"
              style={{
                animation: isPulsing
                  ? `getnotifye-arc-outer ${arcDuration} ease-in-out infinite`
                  : 'none',
              }}
            />
          </svg>
        </div>

        {/* Caller Identity */}
        <h2
          style={{
            fontSize: '32px',
            fontWeight: 700,
            color: '#FFFFFF',
            margin: '0 0 12px',
            letterSpacing: '-0.03em',
            lineHeight: 1.18,
            wordBreak: 'break-word',
          }}
        >
          {callerName || 'Anonymous Caller'}
        </h2>

        {/* Tag Badge */}
        {tagName && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              padding: '7px 14px',
              borderRadius: '999px',
              backgroundColor: '#0D0D0F',
              border: '1px solid #26262A',
              marginBottom: '20px',
              maxWidth: '90%',
            }}
          >
            <QrCode size={14} color="#A1A1AA" />
            <span
              style={{
                fontSize: '14px',
                color: '#E4E4E7',
                fontWeight: 500,
                letterSpacing: '-0.01em',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {tagName}
            </span>
          </div>
        )}

        {/* Status / Duration */}
        <div
          style={{
            minHeight: '56px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {isConnected ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                <span
                  style={{
                    width: '7px',
                    height: '7px',
                    borderRadius: '50%',
                    backgroundColor: '#22C55E',
                  }}
                />
                <span style={{ fontSize: '14px', fontWeight: 500, color: '#A1A1AA' }}>
                  Connected
                </span>
              </div>
              <span
                style={{
                  fontSize: '34px',
                  fontWeight: 700,
                  color: '#FFFFFF',
                  fontVariantNumeric: 'tabular-nums',
                  letterSpacing: '-0.02em',
                  lineHeight: 1.1,
                }}
              >
                {formatDuration(callDuration)}
              </span>
            </div>
          ) : (
            <span
              style={{
                fontSize: '16px',
                fontWeight: 500,
                color: isIncoming ? '#A1A1AA' : '#FFFFFF',
              }}
            >
              {isIncoming ? 'Incoming Internet Call' : 'Connecting Audio...'}
            </span>
          )}
        </div>
      </div>

      {/* Bottom Controls Dock */}
      <div
        style={{
          width: '100%',
          maxWidth: '340px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          paddingBottom: '6px',
        }}
      >
        {isIncoming ? (
          <div
            style={{
              display: 'flex',
              gap: '12px',
              width: '100%',
              padding: '8px',
              borderRadius: '24px',
              backgroundColor: '#09090B',
              border: '1px solid #1E1E22',
            }}
          >
            <button
              type="button"
              className="getnotifye-call-btn"
              onClick={onDecline}
              style={{
                flex: 1,
                height: '60px',
                borderRadius: '17px',
                backgroundColor: '#160B0B',
                color: '#FFFFFF',
                border: '1px solid #4A1818',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '10px',
                cursor: 'pointer',
                outline: 'none',
                fontSize: '16px',
                fontWeight: 600,
              }}
            >
              <PhoneOff size={20} color="#EF4444" />
              <span>Decline</span>
            </button>

            <button
              type="button"
              className="getnotifye-call-btn"
              onClick={onAccept}
              style={{
                flex: 1,
                height: '60px',
                borderRadius: '17px',
                backgroundColor: '#15803D',
                color: '#FFFFFF',
                border: '1px solid #22C55E',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '10px',
                cursor: 'pointer',
                outline: 'none',
                fontSize: '16px',
                fontWeight: 600,
              }}
            >
              <Phone size={20} color="#FFFFFF" />
              <span>Answer</span>
            </button>
          </div>
        ) : (
          <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', gap: '12px', width: '100%' }}>
              <button
                type="button"
                className="getnotifye-call-btn"
                onClick={onToggleMute}
                style={{
                  flex: 1,
                  height: '76px',
                  borderRadius: '20px',
                  backgroundColor: isMuted ? '#FFFFFF' : '#0E0E10',
                  color: isMuted ? '#000000' : '#FFFFFF',
                  border: `1px solid ${isMuted ? '#FFFFFF' : '#26262A'}`,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  cursor: 'pointer',
                  outline: 'none',
                }}
              >
                {isMuted ? <MicOff size={22} /> : <Mic size={22} />}
                <span
                  style={{
                    fontSize: '13px',
                    fontWeight: 600,
                    color: isMuted ? '#000000' : '#D4D4D8',
                  }}
                >
                  {isMuted ? 'Muted' : 'Mute'}
                </span>
              </button>

              <button
                type="button"
                className="getnotifye-call-btn"
                onClick={onToggleSpeaker}
                style={{
                  flex: 1,
                  height: '76px',
                  borderRadius: '20px',
                  backgroundColor: isSpeakerOn ? '#FFFFFF' : '#0E0E10',
                  color: isSpeakerOn ? '#000000' : '#FFFFFF',
                  border: `1px solid ${isSpeakerOn ? '#FFFFFF' : '#26262A'}`,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  cursor: 'pointer',
                  outline: 'none',
                }}
              >
                {isSpeakerOn ? <Volume2 size={22} /> : <VolumeX size={22} />}
                <span
                  style={{
                    fontSize: '13px',
                    fontWeight: 600,
                    color: isSpeakerOn ? '#000000' : '#D4D4D8',
                  }}
                >
                  {isSpeakerOn ? 'Speaker On' : 'Speaker'}
                </span>
              </button>

              {onToggleCamera && (
                <button
                  type="button"
                  className="getnotifye-call-btn"
                  onClick={onToggleCamera}
                  style={{
                    flex: 1,
                    height: '76px',
                    borderRadius: '20px',
                    backgroundColor: isCameraOn ? '#FFFFFF' : '#0E0E10',
                    color: isCameraOn ? '#000000' : '#FFFFFF',
                    border: `1px solid ${isCameraOn ? '#FFFFFF' : '#26262A'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                >
                  {isCameraOn ? <Video size={22} /> : <VideoOff size={22} />}
                  <span
                    style={{
                      fontSize: '13px',
                      fontWeight: 600,
                      color: isCameraOn ? '#000000' : '#D4D4D8',
                    }}
                  >
                    {isCameraOn ? 'Cam On' : 'Cam'}
                  </span>
                </button>
              )}
            </div>

            <button
              type="button"
              className="getnotifye-call-btn"
              onClick={onEndCall}
              style={{
                width: '100%',
                height: '60px',
                borderRadius: '18px',
                backgroundColor: '#B91C1C',
                color: '#FFFFFF',
                border: '1px solid #DC2626',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '10px',
                cursor: 'pointer',
                outline: 'none',
                fontSize: '16px',
                fontWeight: 600,
              }}
            >
              <PhoneOff size={20} />
              <span>End Call</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
