import React from 'react';
import { Shield, Lock, Eye, BookOpen, Compass, Zap, Search, User, Phone, CreditCard, Bell, Smartphone, Activity, Briefcase, Users, HelpCircle, ShieldCheck, Heart, Sparkles, Globe, Fingerprint, MessageSquare } from 'lucide-react';

export default function AboutUs({ setActiveTab }: { setActiveTab?: (tab: string) => void }) {
  const features = [
    { title: 'QR Management', desc: 'Securely generate and track your tags.', icon: <Search size={24} color="#4f46e5" /> },
    { title: 'Secure Messaging', desc: 'End-to-end encrypted chats.', icon: <MessageSquare size={24} color="#10b981" /> },
    { title: 'Audio Calling', desc: 'High quality anonymous calls.', icon: <Phone size={24} color="#3b82f6" /> },
    { title: 'Video Calling', desc: 'Face to face, completely secure.', icon: <Smartphone size={24} color="#8b5cf6" /> },
    { title: 'Privacy Controls', desc: 'You decide what is visible.', icon: <Eye size={24} color="#f59e0b" /> },
    { title: 'Scan History', desc: 'Detailed logs of every scan.', icon: <Activity size={24} color="#6366f1" /> },
    { title: 'Notifications', desc: 'Instant alerts on all devices.', icon: <Bell size={24} color="#ec4899" /> },
    { title: 'Support Center', desc: '24/7 dedicated assistance.', icon: <HelpCircle size={24} color="#14b8a6" /> },
    { title: 'Subscriptions', desc: 'Flexible premium plans.', icon: <CreditCard size={24} color="#f59e0b" /> },
    { title: 'Multi-device', desc: 'Sync across all platforms.', icon: <Globe size={24} color="#06b6d4" /> },
    { title: 'Google Sign-In', desc: 'Fast, secure authentication.', icon: <Fingerprint size={24} color="#4f46e5" /> }
  ];

  const values = [
    { name: 'Trust', icon: <ShieldCheck size={20} color="#4f46e5" /> },
    { name: 'Privacy', icon: <Eye size={20} color="#4f46e5" /> },
    { name: 'Innovation', icon: <Sparkles size={20} color="#4f46e5" /> },
    { name: 'Security', icon: <Lock size={20} color="#4f46e5" /> },
    { name: 'Simplicity', icon: <Sparkles size={20} color="#4f46e5" /> },
    { name: 'Reliability', icon: <Activity size={20} color="#4f46e5" /> },
    { name: 'Accessibility', icon: <Globe size={20} color="#4f46e5" /> },
  ];

  const handleBack = () => {
    if (setActiveTab) {
      setActiveTab(localStorage.getItem('userToken') ? 'dashboard' : 'home');
    } else {
      window.location.href = '/';
    }
  };

  return (
    <div style={{ 
      width: '100%', 
      maxWidth: '1100px', 
      margin: '0 auto', 
      display: 'flex', 
      flexDirection: 'column', 
      gap: '40px', 
      padding: '16px',
      boxSizing: 'border-box'
    }}>
      
      {/* 1. Hero Section */}
      <section style={{ 
        width: '100%',
        padding: '48px 24px', 
        background: 'white', 
        borderRadius: '24px', 
        boxShadow: '0 10px 40px -10px rgba(0,0,0,0.05)', 
        border: '1px solid #f1f5f9',
        position: 'relative', 
        overflow: 'hidden', 
        display: 'flex', 
        flexDirection: 'column', 
        alignItems: 'center',
        textAlign: 'center',
        boxSizing: 'border-box'
      }}>
        {/* Navigation / Back Button */}
        <div style={{ width: '100%', display: 'flex', justifyContent: 'flex-start', marginBottom: '24px', zIndex: 10 }}>
          <button 
            type="button"
            onClick={handleBack}
            style={{ 
              background: 'rgba(79,70,229,0.08)', 
              color: '#4f46e5', 
              border: 'none', 
              padding: '10px 20px', 
              borderRadius: '100px', 
              fontWeight: '700', 
              cursor: 'pointer', 
              display: 'flex', 
              alignItems: 'center', 
              gap: '8px',
              fontSize: '14px',
              transition: 'background 0.2s'
            }}
          >
            ← Back
          </button>
        </div>

        <div style={{ position: 'absolute', top: '-100px', right: '-100px', width: '300px', height: '300px', background: 'radial-gradient(circle, rgba(79,70,229,0.1) 0%, rgba(255,255,255,0) 70%)', borderRadius: '50%', pointerEvents: 'none' }}></div>
        <div style={{ position: 'absolute', bottom: '-100px', left: '-100px', width: '300px', height: '300px', background: 'radial-gradient(circle, rgba(16,185,129,0.1) 0%, rgba(255,255,255,0) 70%)', borderRadius: '50%', pointerEvents: 'none' }}></div>
        
        <div style={{ marginBottom: '24px' }}>
          <div style={{ background: '#0f172a', padding: '20px', borderRadius: '20px', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)', display: 'inline-flex' }}>
            <Shield size={48} color="white" />
          </div>
        </div>
        <h1 style={{ fontSize: 'clamp(28px, 4vw, 44px)', fontWeight: '800', color: '#0f172a', marginBottom: '12px', letterSpacing: '-0.5px', lineHeight: '1.2' }}>About GetNotifye</h1>
        <h2 style={{ fontSize: 'clamp(18px, 2.5vw, 22px)', color: '#4f46e5', fontWeight: '600', marginBottom: '20px' }}>Simple. Private. Secure.</h2>
        <p style={{ fontSize: 'clamp(15px, 2vw, 17px)', color: '#64748b', maxWidth: '680px', margin: '0 auto', lineHeight: '1.6' }}>
          GetNotifye is a privacy-first communication platform that allows people to connect securely through smart QR codes without exposing their personal contact information.
        </p>
      </section>

      {/* 2, 3, 4. Story, Mission, Vision */}
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '24px' }}>
        <div style={{ padding: '32px 28px', background: 'white', borderRadius: '20px', boxShadow: '0 4px 16px rgba(0,0,0,0.03)', border: '1px solid #f1f5f9', display: 'flex', flexDirection: 'column' }}>
          <h3 style={{ fontSize: '20px', color: '#0f172a', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '12px', fontWeight: '700' }}>
            <BookOpen size={24} color="#4f46e5" /> Our Story
          </h3>
          <p style={{ color: '#64748b', lineHeight: '1.6', fontSize: '15px', margin: 0 }}>
            GetNotifye was built with a simple idea: people should be reachable when necessary without exposing their personal phone numbers or email addresses.<br/><br/>
            Whether someone finds your wallet, keys, vehicle, luggage, or any valuable item, GetNotifye makes it easy for them to contact you securely while keeping you in complete control of your privacy.
          </p>
        </div>

        <div style={{ padding: '32px 28px', background: 'white', borderRadius: '20px', boxShadow: '0 4px 16px rgba(0,0,0,0.03)', border: '1px solid #f1f5f9', display: 'flex', flexDirection: 'column' }}>
          <h3 style={{ fontSize: '20px', color: '#0f172a', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '12px', fontWeight: '700' }}>
            <Compass size={24} color="#10b981" /> Our Mission
          </h3>
          <p style={{ color: '#64748b', lineHeight: '1.6', fontSize: '15px', margin: 0 }}>
            Our mission is to make communication safer, smarter, and more private for everyone through innovative QR-based technology.
          </p>
        </div>

        <div style={{ padding: '32px 28px', background: 'white', borderRadius: '20px', boxShadow: '0 4px 16px rgba(0,0,0,0.03)', border: '1px solid #f1f5f9', display: 'flex', flexDirection: 'column' }}>
          <h3 style={{ fontSize: '20px', color: '#0f172a', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '12px', fontWeight: '700' }}>
            <Eye size={24} color="#f59e0b" /> Our Vision
          </h3>
          <p style={{ color: '#64748b', lineHeight: '1.6', fontSize: '15px', margin: 0 }}>
            Our vision is to become one of the world's most trusted privacy-first QR communication platforms by delivering secure, simple, and reliable experiences for everyone.
          </p>
        </div>
      </section>

      {/* 5. How it Works */}
      <section style={{ textAlign: 'center' }}>
        <h2 style={{ fontSize: 'clamp(24px, 3.5vw, 32px)', marginBottom: '32px', color: '#0f172a', fontWeight: '800' }}>How GetNotifye Works</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '600px', margin: '0 auto', textAlign: 'left' }}>
          {[
            { title: 'Create your QR.', icon: <Search size={20} color="#4f46e5" /> },
            { title: 'Attach it to your belongings.', icon: <Briefcase size={20} color="#4f46e5" /> },
            { title: 'Someone scans it.', icon: <Smartphone size={20} color="#4f46e5" /> },
            { title: 'They securely contact you.', icon: <MessageSquare size={20} color="#4f46e5" /> },
            { title: 'Your privacy remains protected.', icon: <ShieldCheck size={20} color="#10b981" /> },
          ].map((step, idx) => (
            <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '16px', background: 'white', padding: '16px 20px', borderRadius: '16px', boxShadow: '0 4px 12px rgba(0,0,0,0.03)', border: '1px solid #f1f5f9' }}>
              <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '50%', flexShrink: 0 }}>{step.icon}</div>
              <div>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '2px' }}>Step {idx + 1}</div>
                <div style={{ fontSize: '16px', fontWeight: '600', color: '#0f172a' }}>{step.title}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 6. Why Choose GetNotifye */}
      <section style={{ textAlign: 'center' }}>
        <h2 style={{ fontSize: 'clamp(24px, 3.5vw, 32px)', marginBottom: '32px', color: '#0f172a', fontWeight: '800' }}>Why Choose GetNotifye</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '24px' }}>
          {[
            { title: 'Privacy First', desc: 'Your personal phone number and email remain protected.', icon: <Shield size={36} color="#4f46e5" /> },
            { title: 'Secure Communication', desc: 'Chat and communicate safely without risk.', icon: <Lock size={36} color="#10b981" /> },
            { title: 'Smart QR Technology', desc: 'Generate QR codes for all your belongings.', icon: <Zap size={36} color="#f59e0b" /> },
            { title: 'User Controlled', desc: 'You decide what information is visible to scanners.', icon: <User size={36} color="#3b82f6" /> },
            { title: 'Reliable', desc: 'Built for everyday use with high reliability.', icon: <Activity size={36} color="#8b5cf6" /> },
            { title: 'Easy to Use', desc: 'Simple enough for users of every age.', icon: <Heart size={36} color="#ec4899" /> },
          ].map((item, idx) => (
            <div key={idx} style={{ 
              display: 'flex', 
              flexDirection: 'column', 
              alignItems: 'center', 
              textAlign: 'center',
              background: 'white',
              padding: '36px 24px',
              borderRadius: '20px',
              boxShadow: '0 4px 16px rgba(0,0,0,0.03)',
              border: '1px solid #f1f5f9'
            }}>
              <div style={{ marginBottom: '16px' }}>{item.icon}</div>
              <h3 style={{ margin: '0 0 10px 0', fontSize: '18px', fontWeight: '700', color: '#0f172a' }}>{item.title}</h3>
              <p style={{ margin: 0, color: '#64748b', fontSize: '14px', lineHeight: '1.5' }}>{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 7. Privacy Promise */}
      <section style={{ 
        background: '#0f172a', 
        color: 'white', 
        textAlign: 'center', 
        padding: '56px 32px',
        borderRadius: '24px',
        boxShadow: '0 10px 30px -10px rgba(15,23,42,0.3)',
        border: '1px solid #1e293b'
      }}>
        <ShieldCheck size={56} color="#10b981" style={{ margin: '0 auto 20px' }} />
        <h2 style={{ fontSize: 'clamp(24px, 3.5vw, 32px)', color: 'white', marginBottom: '16px', fontWeight: '800' }}>Your Privacy Comes First</h2>
        <p style={{ fontSize: 'clamp(15px, 2vw, 18px)', color: '#cbd5e1', maxWidth: '600px', margin: '0 auto', lineHeight: '1.6' }}>
          GetNotifye never shares your personal information without your permission.<br/><br/>
          You decide what others can see.<br/>
          You stay in complete control.
        </p>
      </section>

      {/* 8. Core Features */}
      <section style={{ textAlign: 'center' }}>
        <h2 style={{ fontSize: 'clamp(24px, 3.5vw, 32px)', marginBottom: '32px', color: '#0f172a', fontWeight: '800' }}>Core Features</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px', textAlign: 'left' }}>
          {features.map((f, i) => (
            <div key={i} style={{ background: 'white', padding: '20px', borderRadius: '16px', display: 'flex', alignItems: 'flex-start', gap: '16px', border: '1px solid #f1f5f9', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.02)' }}>
              <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '12px', flexShrink: 0 }}>{f.icon}</div>
              <div>
                <h4 style={{ margin: '0 0 4px', fontSize: '15px', color: '#0f172a', fontWeight: 'bold' }}>{f.title}</h4>
                <p style={{ margin: 0, fontSize: '13px', color: '#64748b', lineHeight: '1.4' }}>{f.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 9. Our Values */}
      <section style={{ textAlign: 'center' }}>
        <h2 style={{ fontSize: 'clamp(24px, 3.5vw, 32px)', marginBottom: '32px', color: '#0f172a', fontWeight: '800' }}>Our Values</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', justifyContent: 'center' }}>
          {values.map((v, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'white', padding: '12px 20px', borderRadius: '100px', boxShadow: '0 4px 12px rgba(0,0,0,0.04)', border: '1px solid #f1f5f9', fontWeight: '600', color: '#334155', fontSize: '14px' }}>
              {v.icon} {v.name}
            </div>
          ))}
        </div>
      </section>

      {/* 10. Built for Everyone */}
      <section style={{ 
        padding: '48px 24px', 
        background: 'white', 
        borderRadius: '24px', 
        boxShadow: '0 10px 30px -10px rgba(0,0,0,0.05)',
        border: '1px solid #f1f5f9',
        textAlign: 'center'
      }}>
        <Users size={48} color="#4f46e5" style={{ margin: '0 auto 20px' }} />
        <h2 style={{ fontSize: 'clamp(24px, 3.5vw, 32px)', marginBottom: '16px', color: '#0f172a', fontWeight: '800' }}>Built for Everyone</h2>
        <p style={{ fontSize: 'clamp(15px, 2vw, 17px)', color: '#64748b', maxWidth: '600px', margin: '0 auto 24px', lineHeight: '1.6' }}>
          The GetNotifye interface is intentionally simple and user-friendly, ensuring that anyone can secure their belongings with ease.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '8px' }}>
          {['Students', 'Families', 'Professionals', 'Senior Citizens', 'Travelers', 'Businesses'].map((aud, i) => (
            <span key={i} style={{ background: '#e0e7ff', color: '#4f46e5', padding: '6px 16px', borderRadius: '100px', fontWeight: '700', fontSize: '13px' }}>{aud}</span>
          ))}
        </div>
      </section>

      {/* Footer */}
      <footer style={{ 
        background: 'white', 
        padding: '36px 24px', 
        borderRadius: '24px', 
        boxShadow: '0 4px 20px rgba(0,0,0,0.02)', 
        border: '1px solid #f1f5f9',
        display: 'flex', 
        flexDirection: 'column', 
        alignItems: 'center', 
        textAlign: 'center' 
      }}>
        <div style={{ background: '#000000', padding: '10px 22px', borderRadius: '16px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: '14px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
          <img src="/logo-header.png" alt="GetNotifye" style={{ height: '30px', width: 'auto', objectFit: 'contain' }} />
        </div>
        <p style={{ color: '#64748b', marginBottom: '20px', fontWeight: '500', fontSize: '13px' }}>Protecting your privacy, one QR at a time.</p>

        <div style={{ color: '#94a3b8', fontSize: '12px', borderTop: '1px solid #f1f5f9', paddingTop: '20px', width: '100%' }}>
          &copy; {new Date().getFullYear()} GetNotifye. All rights reserved.
        </div>
      </footer>
    </div>
  );
}
