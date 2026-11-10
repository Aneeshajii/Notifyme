import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, KeyboardAvoidingView, Platform, Alert, ActivityIndicator, Image, Linking
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useAuth } from '../../context/AuthContext';
import { WEB_APP_URL } from '../../constants/config';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import * as AppleAuthentication from 'expo-apple-authentication';

import * as AuthSession from 'expo-auth-session';
import api from '../../services/api';
import * as SecureStore from 'expo-secure-store';

WebBrowser.maybeCompleteAuthSession();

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
      const redirectUri = AuthSession.makeRedirectUri({
        scheme: 'getnotifye',
        path: 'auth'
      });

      const authUrl = `${WEB_APP_URL}/auth-mobile.html?redirect=${encodeURIComponent(redirectUri)}`;
      const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);

      if (result.type === 'success' && result.url) {
        const extractParam = (url: string, param: string) => {
          const match = url.match(new RegExp(`[?&]${param}=([^&]+)`));
          return match ? decodeURIComponent(match[1]) : null;
        };

        const token = extractParam(result.url, 'token');
        const refreshToken = extractParam(result.url, 'refreshToken');
        const userStr = extractParam(result.url, 'user');

        if (token && userStr) {
          const userData = JSON.parse(userStr);
          await setAuthenticatedSession(userData, token, refreshToken || undefined);
          return;
        } else if (token) {
          await handleGoogleLoginWithBackend(token);
          return;
        }
      }
    } catch (e: any) {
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

  const handleEmailAuth = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password || (isRegister && (!name || !lastName))) return Alert.alert('Error', 'Please fill in all fields');
    setIsLoading(true);
    try {
      if (isRegister) {
        const res = await api.post('/auth/register', { email: cleanEmail, password, name, lastName });
        if (res.data?.accessToken && typeof res.data.accessToken === 'string') {
          await SecureStore.setItemAsync('userToken', res.data.accessToken);
        }
        if (res.data?.refreshToken && typeof res.data.refreshToken === 'string') {
          await SecureStore.setItemAsync('refreshToken', res.data.refreshToken);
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
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.inner}>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>


          <View style={styles.logoContainer}>
            <View style={styles.logoBadge}>
              <Image
                source={require('../../assets/logo.png')}
                style={styles.brandLogo}
                resizeMode="contain"
              />
            </View>
          </View>



          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Ionicons name="shield" size={32} color="#4f46e5" />
            </View>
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
                    placeholderTextColor="#cbd5e1"
                    value={resetOtp}
                    onChangeText={setResetOtp}
                    keyboardType="number-pad"
                    maxLength={6}
                  />

                  <TextInput
                    style={styles.input}
                    placeholder="New Password"
                    placeholderTextColor="#cbd5e1"
                    value={newPassword}
                    onChangeText={setNewPassword}
                    secureTextEntry
                  />

                  <TouchableOpacity 
                    style={[styles.primaryBtn, { backgroundColor: '#4f46e5' }]} 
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
                      <Text style={{ color: '#64748b', fontSize: 13 }}>Resend Code</Text>
                    </TouchableOpacity>

                    <TouchableOpacity onPress={() => { setIsForgotPassword(false); setIsResetOtp(false); }}>
                      <Text style={{ color: '#4f46e5', fontSize: 13, fontWeight: '700' }}>Back to Sign In</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : (
                <>
                  <TextInput
                    style={styles.input}
                    placeholder="Email Address"
                    placeholderTextColor="#cbd5e1"
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />

                  <TouchableOpacity 
                    style={[styles.primaryBtn, { backgroundColor: '#4f46e5' }]} 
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
            ) : (
              <>
                {isRegister && (
                  <>
                    <TextInput
                      style={styles.input}
                      placeholder="First Name"
                      placeholderTextColor="#cbd5e1"
                      value={name}
                      onChangeText={setName}
                      autoCapitalize="words"
                    />
                    <TextInput
                      style={styles.input}
                      placeholder="Last Name"
                      placeholderTextColor="#cbd5e1"
                      value={lastName}
                      onChangeText={setLastName}
                      autoCapitalize="words"
                    />
                  </>
                )}

                <TextInput
                  style={styles.input}
                  placeholder="Email Address"
                  placeholderTextColor="#cbd5e1"
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                />

                <TextInput
                  style={styles.input}
                  placeholder="Password"
                  placeholderTextColor="#cbd5e1"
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
                    <Text style={{ color: '#4f46e5', fontSize: 13, fontWeight: '600' }}>Forgot Password?</Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity 
                  style={[styles.primaryBtn, { backgroundColor: isRegister ? '#4f46e5' : '#0f172a' }]} 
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
                    buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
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
                  <Ionicons name="logo-google" size={20} color="#0f172a" />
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
  container: { flex: 1, backgroundColor: '#f8fafc' },
  inner: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  logoContainer: { alignItems: 'center', marginBottom: 28 },
  logoBadge: {
    backgroundColor: '#000000',
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 8,
  },
  brandLogo: { width: 180, height: 50 },
  card: {
    backgroundColor: 'white', borderRadius: 24, padding: 32,
    shadowColor: '#000', shadowOffset: { width: 0, height: 25 },
    shadowOpacity: 0.1, shadowRadius: 50, elevation: 12,
    alignItems: 'center'
  },
  cardHeader: { marginBottom: 16 },
  cardTitle: { fontSize: 24, fontWeight: '700', color: '#0f172a', marginBottom: 8, textAlign: 'center' },
  cardSubtitle: { fontSize: 14, color: '#64748b', marginBottom: 24, textAlign: 'center', paddingHorizontal: 10 },
  input: {
    width: '100%', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 12,
    padding: 12, fontSize: 16, color: '#0f172a', backgroundColor: 'white',
    marginBottom: 12
  },
  primaryBtn: {
    width: '100%', borderRadius: 12, padding: 12,
    alignItems: 'center', marginTop: 4
  },
  primaryBtnText: { color: 'white', fontSize: 16, fontWeight: '700' },
  divider: { flexDirection: 'row', alignItems: 'center', marginVertical: 16 },
  dividerLine: { flex: 1, height: 1, backgroundColor: '#e2e8f0' },
  dividerText: { marginHorizontal: 12, color: '#cbd5e1', fontSize: 14 },
  appleBtn: {
    width: '100%',
    height: 48,
    marginBottom: 12,
  },
  googleBtn: {
    width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 12, padding: 12, marginBottom: 16
  },
  googleBtnText: { color: '#0f172a', fontSize: 16, fontWeight: '600', marginLeft: 8 },
  switchBtn: { alignItems: 'center', paddingVertical: 8 },
  switchText: { fontSize: 14, color: '#64748b' },
  switchLink: { color: '#4f46e5', fontWeight: '700' },
});
