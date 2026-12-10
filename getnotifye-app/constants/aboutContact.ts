import type { ImageSourcePropType } from 'react-native';

export interface InvestorConfig {
  id: string;
  name: string;
  logo: ImageSourcePropType;
  alt: string;
}

export interface WhatGetNotifyeDoesItem {
  id: string;
  icon: 'qr-code-outline' | 'call-outline' | 'notifications-outline' | 'shield-checkmark-outline';
  title: string;
  description: string;
}

export const ABOUT_CONTACT_CONFIG = {
  brandName: 'GetNotifye',
  tagline: 'SIMPLE • PRIVATE • SECURE',

  founder: {
    // REPLACE: Update with real founder name, title, photo in assets/, and final 2-3 line story
    name: 'Founder Name (Update in Config)',
    title: 'Founder & CEO of GetNotifye',
    photo: require('../assets/founder-placeholder.png') as ImageSourcePropType,
    photoAlt: 'Portrait of the Founder and CEO of GetNotifye',
    initials: 'GN',
    story:
      'GetNotifye started with a simple observation: when someone needs to reach you about your vehicle, keys, luggage, or delivery, you should never have to stick your personal phone number on public display. We built GetNotifye to make everyday contact instant, private, and completely under your control.',
  },

  whatGetNotifyeDoes: [
    {
      id: 'smart-qr',
      icon: 'qr-code-outline',
      title: 'Smart QR Tags',
      description: 'Attach tamper-ready QR tags to vehicles, bags, keys, or doors so anyone can reach you in one scan.',
    },
    {
      id: 'private-calling',
      icon: 'call-outline',
      title: 'Private Calling Without Sharing Your Number',
      description: 'Receive real-time voice calls and messages securely without ever revealing your phone number or email.',
    },
    {
      id: 'instant-notifications',
      icon: 'notifications-outline',
      title: 'Real-Time Notifications',
      description: 'Get immediate push and lock-screen alerts when someone scans your tag or needs urgent attention.',
    },
    {
      id: 'privacy-first',
      icon: 'shield-checkmark-outline',
      title: 'Privacy-First Controls',
      description: 'Pause any tag anytime, block abusive scanners in one tap, and decide exactly how people reach you.',
    },
  ] as WhatGetNotifyeDoesItem[],

  // Leave empty ([]) to hide the "Backed by" section completely until investors are added.
  investors: [] as InvestorConfig[],

  contact: {
    headerTitle: "We're here to help",
    responseTimeNote: 'We reply within 24 hours',
    // REPLACE: Update with real business contact channels (never commit personal phone numbers)
    supportEmail: 'support@getnotifye-placeholder.example',
    whatsappDisplay: '+91 00000 00000 (Placeholder Business WhatsApp)',
    whatsappNumberE164: '910000000000',
    whatsappPrefillText: 'Hi GetNotifye team, I have a question regarding GetNotifye.',
    instagramHandle: '@getnotifye.official',
    instagramUrl: 'https://www.instagram.com/getnotifye.official/',
  },

  legal: {
    // REPLACE: Update with registered company entity, business address, and DPDP Grievance Officer details
    companyName: 'GetNotifye Technologies Private Limited (Placeholder Entity)',
    companyAddress: 'Placeholder Business Address, Street / Tech Park, City, State - 000000, India',
    grievanceOfficer: {
      heading: 'Grievance Officer (Indian IT Rules / DPDP Act)',
      name: 'Grievance Officer Name (Update in Config)',
      email: 'grievance@getnotifye-placeholder.example',
      responseTime: 'Acknowledgement within 24 hours; resolution within 15 business days',
    },
  },
} as const;
