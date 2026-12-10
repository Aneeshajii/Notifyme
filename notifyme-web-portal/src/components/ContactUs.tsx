import React from 'react';
import {
  Mail,
  MessageCircle,
  ExternalLink,
  Clock,
  LifeBuoy,
  ChevronRight,
  ArrowLeft,
} from 'lucide-react';
import { WEB_ABOUT_CONTACT_CONFIG } from '../config/aboutContact';

const InstagramGlyph = ({ size = 22, color = '#F6D365' }: { size?: number; color?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
    <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
    <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
  </svg>
);

interface ContactUsProps {
  setActiveTab?: (tab: string) => void;
}

export default function ContactUs({ setActiveTab }: ContactUsProps) {
  const { contact, legal } = WEB_ABOUT_CONTACT_CONFIG;

  const emailHref = `mailto:${contact.supportEmail}?subject=${encodeURIComponent('GetNotifye Inquiry')}`;
  const whatsappHref = `https://wa.me/${contact.whatsappNumberE164}?text=${encodeURIComponent(contact.whatsappPrefillText)}`;
  const grievanceHref = `mailto:${legal.grievanceOfficer.email}?subject=${encodeURIComponent('DPDP / Grievance Inquiry')}`;

  const handleBack = () => {
    if (setActiveTab) {
      setActiveTab(localStorage.getItem('userToken') ? 'dashboard' : 'home');
    } else {
      window.location.href = '/';
    }
  };

  const handleSupportCenter = () => {
    if (setActiveTab && localStorage.getItem('userToken')) {
      setActiveTab('support');
    } else {
      window.location.href = '/support';
    }
  };

  const channels = [
    {
      id: 'email',
      title: 'Email',
      value: contact.supportEmail,
      href: emailHref,
      ariaLabel: `Email GetNotifye at ${contact.supportEmail}`,
      Icon: Mail,
    },
    {
      id: 'whatsapp',
      title: 'WhatsApp',
      value: contact.whatsappDisplay,
      href: whatsappHref,
      ariaLabel: `Chat with GetNotifye on WhatsApp (${contact.whatsappDisplay})`,
      Icon: MessageCircle,
    },
    {
      id: 'instagram',
      title: 'Instagram',
      value: contact.instagramHandle,
      href: contact.instagramUrl,
      ariaLabel: `Visit GetNotifye on Instagram (${contact.instagramHandle})`,
      Icon: InstagramGlyph,
    },
  ];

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
          maxWidth: '720px',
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

        {/* Friendly Header + 24h SLA */}
        <header style={{ padding: '4px 0' }}>
          <h1
            style={{
              margin: '0 0 12px',
              fontFamily: 'Georgia, serif',
              fontSize: '32px',
              fontWeight: 700,
              color: '#F8FAFC',
            }}
          >
            {contact.headerTitle}
          </h1>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 14px',
              borderRadius: '999px',
              backgroundColor: 'rgba(246, 211, 101, 0.12)',
              border: '1px solid rgba(246, 211, 101, 0.25)',
              color: '#F6D365',
              fontSize: '13.5px',
              fontWeight: 600,
            }}
          >
            <Clock size={15} />
            <span>{contact.responseTimeNote}</span>
          </div>
        </header>

        {/* Tappable External Contact Cards */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} aria-label="Direct contact channels">
          {channels.map(({ id, title, value, href, ariaLabel, Icon }) => (
            <a
              key={id}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={ariaLabel}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '16px',
                minHeight: '74px',
                padding: '16px 20px',
                borderRadius: '20px',
                backgroundColor: '#141418',
                border: '1px solid rgba(246, 211, 101, 0.42)',
                textDecoration: 'none',
                color: '#F8FAFC',
                boxShadow: '0 12px 24px rgba(0, 0, 0, 0.35)',
              }}
            >
              <div
                style={{
                  width: '48px',
                  height: '48px',
                  flexShrink: 0,
                  borderRadius: '14px',
                  backgroundColor: 'rgba(246, 211, 101, 0.12)',
                  border: '1px solid rgba(246, 211, 101, 0.25)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon size={22} color="#F6D365" />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '16px', fontWeight: 700, color: '#F8FAFC', marginBottom: '2px' }}>
                  {title}
                </div>
                <div style={{ fontSize: '13.5px', color: '#9CA3AF', overflowWrap: 'anywhere' }}>{value}</div>
              </div>
              <ExternalLink size={18} color="#9CA3AF" />
            </a>
          ))}
        </section>

        {/* Redirect to Support Center (No Contact Form / No Tickets) */}
        <button
          type="button"
          onClick={handleSupportCenter}
          aria-label="Need help with your account or a problem? Visit Support Center."
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '14px',
            minHeight: '60px',
            width: '100%',
            padding: '14px 18px',
            borderRadius: '18px',
            backgroundColor: '#1A1A20',
            border: '1px solid rgba(246, 211, 101, 0.24)',
            cursor: 'pointer',
            textAlign: 'left',
          }}
        >
          <div
            style={{
              width: '40px',
              height: '40px',
              flexShrink: 0,
              borderRadius: '12px',
              backgroundColor: 'rgba(246, 211, 101, 0.12)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <LifeBuoy size={20} color="#F6D365" />
          </div>
          <span style={{ flex: 1, fontSize: '14px', lineHeight: 1.5, color: '#9CA3AF' }}>
            Need help with your account or a problem?{' '}
            <strong style={{ color: '#F6D365' }}>Visit Support Center.</strong>
          </span>
          <ChevronRight size={18} color="#F6D365" />
        </button>

        {/* Company Details & Grievance Officer */}
        <section
          style={{
            backgroundColor: '#141418',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            borderRadius: '20px',
            padding: '22px',
          }}
          aria-label="Company and Grievance Officer details"
        >
          <div
            style={{
              fontSize: '11px',
              fontWeight: 700,
              color: '#D4AF37',
              letterSpacing: '1.5px',
              marginBottom: '6px',
            }}
          >
            COMPANY DETAILS
          </div>
          <div style={{ fontSize: '15px', fontWeight: 700, color: '#F8FAFC', marginBottom: '4px' }}>
            {legal.companyName}
          </div>
          <p style={{ margin: 0, fontSize: '13.5px', color: '#9CA3AF', lineHeight: 1.55 }}>
            {legal.companyAddress}
          </p>

          <hr style={{ border: 'none', borderTop: '1px solid rgba(255, 255, 255, 0.08)', margin: '18px 0' }} />

          <div
            style={{
              fontSize: '11px',
              fontWeight: 700,
              color: '#D4AF37',
              letterSpacing: '1.5px',
              marginBottom: '8px',
            }}
          >
            {legal.grievanceOfficer.heading.toUpperCase()}
          </div>
          <div style={{ fontSize: '13.5px', color: '#F8FAFC', marginBottom: '6px' }}>
            <span style={{ color: '#9CA3AF', fontWeight: 600 }}>Officer: </span>
            {legal.grievanceOfficer.name}
          </div>
          <div style={{ marginBottom: '6px' }}>
            <a
              href={grievanceHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Email Grievance Officer at ${legal.grievanceOfficer.email}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: '44px',
                fontSize: '13.5px',
                fontWeight: 700,
                color: '#F6D365',
                textDecoration: 'underline',
              }}
            >
              {legal.grievanceOfficer.email}
            </a>
          </div>
          <div style={{ fontSize: '12.5px', color: '#6B7280', lineHeight: 1.45 }}>
            {legal.grievanceOfficer.responseTime}
          </div>
        </section>
      </div>
    </div>
  );
}
