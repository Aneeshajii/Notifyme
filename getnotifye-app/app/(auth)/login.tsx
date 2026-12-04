import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, KeyboardAvoidingView, Platform, Alert, ActivityIndicator, Image, Linking
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useAuth } from '../../context/AuthContext';
import { WEB_APP_URL } from '../../constants/config';
import * as WebBrowser from 'expo-web-browser';
import * as AppleAuthentication from 'expo-apple-authentication';
import { GoogleSignin, statusCodes } from '@react-native-google-signin/google-signin';

import * as AuthSession from 'expo-auth-session';
import api from '../../services/api';
import * as SecureStore from 'expo-secure-store';

const GOOGLE_WEB_CLIENT_ID = '908105327441-30fotv2b3e8omgono9r41gjqrq4dvo0u.apps.googleusercontent.com';

GoogleSignin.configure({
  webClientId: GOOGLE_WEB_CLIENT_ID,
  offlineAccess: false,
});

export default function LoginScreen() {
  const { login, loginWithGoogle, loginWithApple, setAuthenticatedSession } = useAuth();
  const [isRegister, setIsRegister] = useState(false);
  const [isOtp, setIsOtp] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [registrationToken, setRegistrationToken] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [lastName, setLastName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isForgotPassword, setIsForgotPassword] = useState(false);
  const [isResetOtp, setIsResetOtp] = useState(false);
  const [resetOtp, setResetOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const onGoogleBtnPress = async () => {
    setIsLoading(true);
    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const response = await GoogleSignin.signIn();
      const idToken = response.data?.idToken || (response as any).idToken;

      if (idToken) {
        await loginWithGoogle(idToken);
        return;
      } else {
        Alert.alert('Sign-In Error', 'No authorization token returned from Google.');
      }
    } catch (e: any) {
      if (e.code === statusCodes.SIGN_IN_CANCELLED) {
        // User voluntarily dismissed the Google picker
        return;
      }
      if (e.code === statusCodes.IN_PROGRESS) {
        return;
      }
      console.error('Google Sign-In Error:', e);
      Alert.alert('Sign-In Error', e.message || 'Google Sign-In could not be completed.');
    } finally {
      setIsLoading(false);
    }
  };

  const onAppleBtnPress = async () => {
    try {
      const isAvailable = await AppleAuthentication.isAvailableAsync();
      if (!isAvailable) {
        Alert.alert('Notice', 'Apple Sign-In is only available on iOS devices.');
        return;
      }
      setIsLoading(true);
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });

      if (credential.identityToken) {
        await loginWithApple(credential.identityToken);
      } else {
        Alert.alert('Error', 'Apple Sign-In did not return a valid identity token.');
      }
    } catch (e: any) {
      if (e.code === 'ERR_REQUEST_CANCELED') {
        return;
      }
      console.error('Apple Sign-In Error:', e);
      Alert.alert('Sign-In Error', e.message || 'Apple Sign-In could not be completed.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleLoginWithBackend = async (token: string) => {
    setIsLoading(true);
    try {
      await loginWithGoogle(token);
    } catch (err: any) {
      console.error(err);
      Alert.alert('Error', err.response?.data?.message || 'Google Sign-In failed on backend');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendResetCode = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return Alert.alert('Error', 'Please enter your email address');
    setIsLoading(true);
    try {
      const res = await api.post('/auth/forgot-password', { email: cleanEmail });
      Alert.alert('Code Sent', res.data.message || 'A 6-digit reset code has been sent to your email.');
      setIsResetOtp(true);
    } catch (err: any) {
      Alert.alert('Error', err.response?.data?.error || err.response?.data?.message || err.message || 'Failed to send reset code');
    } finally {
      setIsLoading(false);
    }
  };

  const handleResetPassword = async () => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanOtp = resetOtp.trim();
    if (!cleanEmail || !cleanOtp || !newPassword) return Alert.alert('Error', 'Please fill in all fields');
    if (cleanOtp.length !== 6) return Alert.alert('Error', 'Please enter a valid 6-digit code');
    setIsLoading(true);
    try {
      const res = await api.post('/auth/reset-password', {
        email: cleanEmail,
        otp: cleanOtp,
        newPassword
      });
      Alert.alert('Success', res.data.message || 'Password has been successfully reset! Logging in...');
      try {
        await login(cleanEmail, newPassword);
      } catch (loginErr) {
        setIsForgotPassword(false);
        setIsResetOtp(false);
        setPassword(newPassword);
      }
    } catch (err: any) {
      Alert.alert('Error', err.response?.data?.error || err.response?.data?.message || err.message || 'Invalid or expired reset code');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyRegistrationOtp = async () => {
    if (!otpCode.trim() || otpCode.trim().length !== 6) {
      return Alert.alert('Error', 'Please enter the 6-digit verification code sent to your email.');
    }
    setIsLoading(true);
    try {
      const res = await api.post('/auth/verify-registration', {
        registrationToken,
        otp: otpCode.trim(),
      });
      if (res.data?.accessToken && res.data?.user) {
        await setAuthenticatedSession(res.data.accessToken, res.data.refreshToken, res.data.user);
        setIsOtp(false);
        setOtpCode('');
        setRegistrationToken('');
      } else {
        throw new Error('Verification succeeded but session tokens were missing.');
      }
    } catch (err: any) {
      Alert.alert('Verification Failed', err.response?.data?.message || err.message || 'Invalid or expired OTP code.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleEmailAuth = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password || (isRegister && (!name || !lastName))) return Alert.alert('Error', 'Please fill in all fields');
    setIsLoading(true);
    try {
      if (isRegister) {
        const res = await api.post('/auth/register', { email: cleanEmail, password, name, lastName });
        if (res.data?.requiresOtp && res.data?.registrationToken) {
          setRegistrationToken(res.data.registrationToken);
          setOtpCode('');
          setIsOtp(true);
          Alert.alert('Verify Email', 'We sent a 6-digit verification code to your email address.');
          return;
        }
        if (res.data?.accessToken && res.data?.user) {
          await setAuthenticatedSession(res.data.accessToken, res.data.refreshToken, res.data.user);
          return;
        }
        await login(cleanEmail, password);
      } else {
        await login(cleanEmail, password);
      }
    } catch (err: any) {
      Alert.alert('Error', err.response?.data?.message || err.message || 'Authentication failed');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.inner}>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

          <View style={styles.logoContainer}>
            <Image
              source={require('../../assets/logo.png')}
              style={styles.brandLogo}
              resizeMode="contain"
            />
            <Text style={styles.brandTagline}>We Simplify your daily lyf</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {isForgotPassword ? (isResetOtp ? 'New Password' : 'Reset Password') : isOtp ? 'Verify Email' : isRegister ? 'Create Account' : 'Login to continue'}
            </Text>
            <Text style={styles.cardSubtitle}>
              {isForgotPassword ? (isResetOtp ? `Enter the 6-digit code sent to ${email} and choose your new password.` : 'Enter your email address to receive a 6-digit verification code.') : isOtp ? 'We sent a 6-digit code to your email' : isRegister ? 'Join GetNotifye today' : 'Please log in to use this feature and manage your GetNotifye account.'}
            </Text>

            {isForgotPassword ? (
              isResetOtp ? (
                <>
                  <TextInput
                    style={[styles.input, { letterSpacing: 4, textAlign: 'center', fontSize: 18, fontWeight: '700' }]}
                    placeholder="6-digit Code"
                    placeholderTextColor="#64748b"
                    value={resetOtp}
                    onChangeText={setResetOtp}
                    keyboardType="number-pad"
                    maxLength={6}
                  />

                  <TextInput
                    style={styles.input}
                    placeholder="New Password (10-128 chars)"
                    placeholderTextColor="#64748b"
                    value={newPassword}
                    onChangeText={setNewPassword}
                    secureTextEntry
                  />

                  <TouchableOpacity 
                    style={[styles.primaryBtn, { backgroundColor: '#6366f1' }]} 
                    onPress={handleResetPassword} 
                    disabled={isLoading}
                  >
                    {isLoading ? (
                      <ActivityIndicator color="white" />
                    ) : (
                      <Text style={styles.primaryBtnText}>Reset Password</Text>
                    )}
                  </TouchableOpacity>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', width: '100%', marginTop: 14 }}>
                    <TouchableOpacity onPress={handleSendResetCode} disabled={isLoading}>
                      <Text style={{ color: '#94a3b8', fontSize: 13 }}>Resend Code</Text>
                    </TouchableOpacity>

                    <TouchableOpacity onPress={() => { setIsForgotPassword(false); setIsResetOtp(false); }}>
                      <Text style={{ color: '#818cf8', fontSize: 13, fontWeight: '700' }}>Back to Sign In</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : (
                <>
                  <TextInput
                    style={styles.input}
                    placeholder="Email Address"
                    placeholderTextColor="#64748b"
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />

                  <TouchableOpacity 
                    style={[styles.primaryBtn, { backgroundColor: '#6366f1' }]} 
                    onPress={handleSendResetCode} 
                    disabled={isLoading}
                  >
                    {isLoading ? (
                      <ActivityIndicator color="white" />
                    ) : (
                      <Text style={styles.primaryBtnText}>Send Reset Code</Text>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.switchBtn}
                    onPress={() => { setIsForgotPassword(false); setIsResetOtp(false); }}
                  >
                    <Text style={styles.switchText}>
                      Remember your password? <Text style={styles.switchLink}>Sign In</Text>
                    </Text>
                  </TouchableOpacity>
                </>
              )
            ) : isOtp ? (
              <>
                <TextInput
                  style={[styles.input, { letterSpacing: 6, textAlign: 'center', fontSize: 20, fontWeight: '700' }]}
                  placeholder="6-digit OTP"
                  placeholderTextColor="#64748b"
                  value={otpCode}
                  onChangeText={setOtpCode}
                  keyboardType="number-pad"
                  maxLength={6}
                />

                <TouchableOpacity
                  style={[styles.primaryBtn, { backgroundColor: '#6366f1' }]}
                  onPress={handleVerifyRegistrationOtp}
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <ActivityIndicator color="white" />
                  ) : (
                    <Text style={styles.primaryBtnText}>Verify & Create Account</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.switchBtn}
                  onPress={() => { setIsOtp(false); setOtpCode(''); }}
                >
                  <Text style={styles.switchText}>
                    Wrong email? <Text style={styles.switchLink}>Go Back</Text>
                  </Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                {isRegister && (
                  <>
                    <TextInput
                      style={styles.input}
                      placeholder="First Name"
                      placeholderTextColor="#64748b"
                      value={name}
                      onChangeText={setName}
                      autoCapitalize="words"
                    />
                    <TextInput
                      style={styles.input}
                      placeholder="Last Name"
                      placeholderTextColor="#64748b"
                      value={lastName}
                      onChangeText={setLastName}
                      autoCapitalize="words"
                    />
                  </>
                )}

                <TextInput
                  style={styles.input}
                  placeholder="Email Address"
                  placeholderTextColor="#64748b"
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                />

                <TextInput
                  style={styles.input}
                  placeholder={isRegister ? 'Password (10-128 chars)' : 'Password'}
                  placeholderTextColor="#64748b"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                />

                {!isRegister && (
                  <TouchableOpacity
                    style={{ alignSelf: 'flex-end', marginTop: -4, marginBottom: 12 }}
                    onPress={() => {
                      setIsForgotPassword(true);
                      setIsResetOtp(false);
                      setIsRegister(false);
                    }}
                  >
                    <Text style={{ color: '#818cf8', fontSize: 13, fontWeight: '600' }}>Forgot Password?</Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity 
                  style={[styles.primaryBtn, { backgroundColor: '#6366f1' }]} 
                  onPress={handleEmailAuth} 
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <ActivityIndicator color="white" />
                  ) : (
                    <Text style={styles.primaryBtnText}>{isRegister ? 'Create Account' : 'Sign In'}</Text>
                  )}
                </TouchableOpacity>

                <View style={styles.divider}>
                  <View style={styles.dividerLine} />
                  <Text style={styles.dividerText}>OR</Text>
                  <View style={styles.dividerLine} />
                </View>

                {Platform.OS === 'ios' && (
                  <AppleAuthentication.AppleAuthenticationButton
                    buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                    buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
                    cornerRadius={12}
                    style={styles.appleBtn}
                    onPress={onAppleBtnPress}
                  />
                )}

                <TouchableOpacity 
                  style={styles.googleBtn} 
                  onPress={onGoogleBtnPress}
                  disabled={isLoading}
                >
                  <Ionicons name="logo-google" size={20} color="#ffffff" />
                  <Text style={styles.googleBtnText}>Continue with Google</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.switchBtn}
                  onPress={() => setIsRegister(!isRegister)}
                >
                  <Text style={styles.switchText}>
                    {isRegister ? 'Already have an account? ' : "Don't have an account? "}
                    <Text style={styles.switchLink}>{isRegister ? 'Sign In' : 'Sign Up'}</Text>
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#05070a' },
  inner: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  logoContainer: { alignItems: 'center', marginBottom: 26 },
  brandLogo: { width: 220, height: 60 },
  brandTagline: {
    color: '#94a3b8',
    fontSize: 13.5,
    fontStyle: 'italic',
    fontWeight: '600',
    marginTop: 8,
    letterSpacing: 0.5,
  },
  card: {
    backgroundColor: '#0e1422',
    borderRadius: 24,
    padding: 26,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 25 },
    shadowOpacity: 0.35,
    shadowRadius: 50,
    elevation: 12,
    alignItems: 'center',
  },
  cardTitle: { fontSize: 22, fontWeight: '700', color: '#ffffff', marginBottom: 8, textAlign: 'center' },
  cardSubtitle: { fontSize: 13.5, color: '#94a3b8', marginBottom: 22, textAlign: 'center', paddingHorizontal: 6, lineHeight: 19 },
  input: {
    width: '100%',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 12,
    padding: 13,
    fontSize: 15,
    color: '#ffffff',
    backgroundColor: '#182133',
    marginBottom: 12,
  },
  primaryBtn: {
    width: '100%',
    borderRadius: 12,
    padding: 13,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryBtnText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  divider: { flexDirection: 'row', alignItems: 'center', marginVertical: 16 },
  dividerLine: { flex: 1, height: 1, backgroundColor: 'rgba(255, 255, 255, 0.1)' },
  dividerText: { marginHorizontal: 12, color: '#64748b', fontSize: 13, fontWeight: '600' },
  appleBtn: {
    width: '100%',
    height: 48,
    marginBottom: 12,
  },
  googleBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    backgroundColor: '#182133',
    borderRadius: 12,
    padding: 13,
    marginBottom: 16,
  },
  googleBtnText: { color: '#ffffff', fontSize: 15, fontWeight: '600', marginLeft: 10 },
  switchBtn: { alignItems: 'center', paddingVertical: 8 },
  switchText: { fontSize: 14, color: '#94a3b8' },
  switchLink: { color: '#818cf8', fontWeight: '700' },
});
