import React, { useState } from 'react';
import { QrCode, PhoneCall, Bell, ShieldCheck, ArrowLeft, Sparkles, MessageSquare } from 'lucide-react';
import { WEB_ABOUT_CONTACT_CONFIG } from '../config/aboutContact';

interface AboutUsProps {
  setActiveTab?: (tab: string) => void;
  onContactClick?: () => void;
}

const FEATURE_ICON_MAP = {
  qr: QrCode,
  call: PhoneCall,
  bell: Bell,
  shield: ShieldCheck,
};

export default function AboutUs({ setActiveTab, onContactClick }: AboutUsProps) {
  const [founderPhotoError, setFounderPhotoError] = useState(false);
  const [failedLogos, setFailedLogos] = useState<Record<string, boolean>>({});
  const { brandName, founder, whatGetNotifyeDoes, investors } = WEB_ABOUT_CONTACT_CONFIG;

  const handleBack = () => {
    if (setActiveTab) {
      setActiveTab(localStorage.getItem('userToken') ? 'dashboard' : 'home');
    } else {
      window.location.href = '/';
    }
  };

  const handleContactNavigate = () => {
    if (onContactClick) {
      onContactClick();
    } else if (setActiveTab) {
      setActiveTab('contact');
    } else {
      window.location.href = '/contact';
    }
  };

  return (
    <div
      style={{
        width: '100%',
        minHeight: '100%',
        backgroundColor: '#0B0B0E',
        color: '#F8FAFC',
        padding: '24px 16px 56px',
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          maxWidth: '780px',
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '20px',
        }}
      >
        <div>
          <button
            type="button"
            onClick={handleBack}
            aria-label="Go back"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              minHeight: '44px',
              padding: '10px 18px',
              borderRadius: '999px',
              backgroundColor: 'rgba(246, 211, 101, 0.12)',
              border: '1px solid rgba(246, 211, 101, 0.25)',
              color: '#F6D365',
              fontWeight: 700,
              fontSize: '14px',
              cursor: 'pointer',
            }}
          >
            <ArrowLeft size={16} /> Back
          </button>
        </div>

        {/* 1. Founder & Story Hero */}
        <section
          style={{
            backgroundColor: '#141418',
            border: '1px solid rgba(246, 211, 101, 0.42)',
            borderRadius: '24px',
            padding: '36px 28px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            boxShadow: '0 20px 40px rgba(0, 0, 0, 0.45)',
          }}
        >
          <div
            style={{
              width: '112px',
              height: '112px',
              borderRadius: '50%',
              padding: '3px',
              border: '2px solid #F6D365',
              backgroundColor: '#070709',
              marginBottom: '18px',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {!founderPhotoError ? (
              <img
                src={founder.photoPath}
                alt={founder.photoAlt}
                onError={() => setFounderPhotoError(true)}
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: '50%',
                  objectFit: 'cover',
                }}
              />
            ) : (
              <span
                role="img"
                aria-label={founder.photoAlt}
                style={{
                  fontFamily: 'Georgia, serif',
                  fontSize: '30px',
                  fontWeight: 700,
                  color: '#F6D365',
                }}
              >
                {founder.initials}
              </span>
            )}
          </div>

          <h1
            style={{
              margin: '0 0 6px',
              fontFamily: 'Georgia, serif',
              fontSize: '32px',
              fontWeight: 700,
              color: '#F8FAFC',
            }}
          >
            {brandName}
          </h1>
          <div style={{ fontSize: '17px', fontWeight: 700, color: '#F6D365', marginBottom: '10px' }}>
            {founder.name}
          </div>
          <div
            style={{
              display: 'inline-block',
              padding: '6px 14px',
              borderRadius: '999px',
              backgroundColor: 'rgba(246, 211, 101, 0.12)',
              border: '1px solid rgba(246, 211, 101, 0.25)',
              color: '#F6D365',
              fontSize: '13px',
              fontWeight: 700,
              marginBottom: '18px',
            }}
          >
            {founder.title}
          </div>
          <p
            style={{
              margin: 0,
              maxWidth: '600px',
              fontSize: '15px',
              lineHeight: 1.65,
              color: '#9CA3AF',
            }}
          >
            {founder.story}
          </p>
        </section>

        {/* 2. What GetNotifye Does */}
        <section
          style={{
            backgroundColor: '#141418',
            border: '1px solid rgba(246, 211, 101, 0.22)',
            borderRadius: '22px',
            padding: '28px 24px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '20px' }}>
            <Sparkles size={20} color="#F6D365" />
            <h2
              style={{
                margin: 0,
                fontFamily: 'Georgia, serif',
                fontSize: '22px',
                fontWeight: 700,
                color: '#F8FAFC',
              }}
            >
              What GetNotifye does
            </h2>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: '16px',
            }}
          >
            {whatGetNotifyeDoes.map((item) => {
              const Icon = FEATURE_ICON_MAP[item.icon];
              return (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '14px',
                    padding: '14px',
                    borderRadius: '16px',
                    backgroundColor: '#1A1A20',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                  }}
                >
                  <div
                    style={{
                      width: '40px',
                      height: '40px',
                      flexShrink: 0,
                      borderRadius: '12px',
                      backgroundColor: 'rgba(246, 211, 101, 0.12)',
                      border: '1px solid rgba(246, 211, 101, 0.22)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Icon size={20} color="#F6D365" />
                  </div>
                  <div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: '#F8FAFC', marginBottom: '4px' }}>
                      {item.title}
                    </div>
                    <div style={{ fontSize: '13.5px', lineHeight: 1.5, color: '#9CA3AF' }}>
                      {item.description}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 3. Backed By (rendered ONLY when investors array is non-empty) */}
        {investors.length > 0 && (
          <section
            style={{
              backgroundColor: '#141418',
              border: '1px solid rgba(246, 211, 101, 0.22)',
              borderRadius: '20px',
              padding: '20px 24px',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                fontSize: '11px',
                fontWeight: 700,
                letterSpacing: '1.8px',
                color: '#D4AF37',
                marginBottom: '14px',
              }}
            >
              BACKED BY
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '10px' }}>
              {investors.map((inv) => (
                <div
                  key={inv.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 14px',
                    borderRadius: '999px',
                    backgroundColor: '#1A1A20',
                    border: '1px solid rgba(255, 255, 255, 0.14)',
                  }}
                >
                  {!failedLogos[inv.id] && inv.logoPath ? (
                    <img
                      src={inv.logoPath}
                      alt={inv.alt}
                      onError={() => setFailedLogos((p) => ({ ...p, [inv.id]: true }))}
                      style={{ width: '24px', height: '24px', objectFit: 'contain', borderRadius: '4px' }}
                    />
                  ) : (
                    <span
                      style={{
                        width: '24px',
                        height: '24px',
                        borderRadius: '50%',
                        backgroundColor: 'rgba(246, 211, 101, 0.14)',
                        color: '#F6D365',
                        fontSize: '11px',
                        fontWeight: 800,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {inv.name.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <span style={{ fontSize: '13.5px', fontWeight: 600, color: '#F8FAFC' }}>{inv.name}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 4. Bottom Contact CTA */}
        <div>
          <button
            type="button"
            onClick={handleContactNavigate}
            aria-label="Contact us"
            style={{
              width: '100%',
              minHeight: '52px',
              padding: '15px 24px',
              borderRadius: '16px',
              border: 'none',
              background: 'linear-gradient(135deg, #F6D365 0%, #D4AF37 100%)',
              color: '#0B0B0E',
              fontSize: '16px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '10px',
              boxShadow: '0 10px 25px rgba(212, 175, 55, 0.2)',
            }}
          >
            <MessageSquare size={18} /> Contact us
          </button>
        </div>
      </div>
    </div>
  );
}
