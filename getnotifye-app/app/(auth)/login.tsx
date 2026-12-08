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
import { THEME, GOLD_GRADIENT, CARD_SHADOW, GOLD_GLOW_SHADOW } from '../../constants/theme';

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
      <LinearGradient
        colors={['rgba(246, 211, 101, 0.14)', 'rgba(212, 175, 55, 0.04)', 'rgba(11, 11, 14, 0)']}
        locations={[0, 0.35, 0.75]}
        style={styles.ambientGlow}
        pointerEvents="none"
      />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.inner}>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

          <View style={styles.logoContainer}>
            <Text style={styles.brandWordmark}>GetNotifye</Text>
            <Text style={styles.brandTagline}>WE SIMPLIFY YOUR DAILY LYF</Text>
          </View>

          <View style={styles.card}>
            {(isForgotPassword || isOtp || isRegister) && (
              <>
                <Text style={styles.cardTitle}>
                  {isForgotPassword
                    ? isResetOtp
                      ? 'New Password'
                      : 'Reset Password'
                    : isOtp
                    ? 'Verify Email'
                    : 'Create Account'}
                </Text>
                <Text style={styles.cardSubtitle}>
                  {isForgotPassword
                    ? isResetOtp
                      ? `Enter the 6-digit code sent to ${email} and choose your new password.`
                      : 'Enter your email address to receive a 6-digit verification code.'
                    : isOtp
                    ? 'We sent a 6-digit code to your email'
                    : 'Join GetNotifye today'}
                </Text>
              </>
            )}

            {isForgotPassword ? (
              isResetOtp ? (
                <>
                  <TextInput
                    style={[styles.input, { letterSpacing: 4, textAlign: 'center', fontSize: 18, fontWeight: '700' }]}
                    placeholder="6-digit Code"
                    placeholderTextColor={THEME.textSecondary}
                    value={resetOtp}
                    onChangeText={setResetOtp}
                    keyboardType="number-pad"
                    maxLength={6}
                  />

                  <TextInput
                    style={styles.input}
                    placeholder="New Password (10-128 chars)"
                    placeholderTextColor={THEME.textSecondary}
                    value={newPassword}
                    onChangeText={setNewPassword}
                    secureTextEntry
                  />

                  <TouchableOpacity
                    style={styles.primaryBtnWrap}
                    onPress={handleResetPassword}
                    disabled={isLoading}
                    activeOpacity={0.88}
                  >
                    <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.primaryBtn}>
                      {isLoading ? (
                        <ActivityIndicator color={THEME.inkOnGold} />
                      ) : (
                        <Text style={styles.primaryBtnText}>Reset Password</Text>
                      )}
                    </LinearGradient>
                  </TouchableOpacity>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', width: '100%', marginTop: 14 }}>
                    <TouchableOpacity onPress={handleSendResetCode} disabled={isLoading}>
                      <Text style={{ color: THEME.textSecondary, fontSize: 13 }}>Resend Code</Text>
                    </TouchableOpacity>

                    <TouchableOpacity onPress={() => { setIsForgotPassword(false); setIsResetOtp(false); }}>
                      <Text style={{ color: THEME.gold, fontSize: 13, fontWeight: '700' }}>Back to Sign In</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : (
                <>
                  <TextInput
                    style={styles.input}
                    placeholder="Email Address"
                    placeholderTextColor={THEME.textSecondary}
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />

                  <TouchableOpacity
                    style={styles.primaryBtnWrap}
                    onPress={handleSendResetCode}
                    disabled={isLoading}
                    activeOpacity={0.88}
                  >
                    <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.primaryBtn}>
                      {isLoading ? (
                        <ActivityIndicator color={THEME.inkOnGold} />
                      ) : (
                        <Text style={styles.primaryBtnText}>Send Reset Code</Text>
                      )}
                    </LinearGradient>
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
                  placeholderTextColor={THEME.textSecondary}
                  value={otpCode}
                  onChangeText={setOtpCode}
                  keyboardType="number-pad"
                  maxLength={6}
                />

                <TouchableOpacity
                  style={styles.primaryBtnWrap}
                  onPress={handleVerifyRegistrationOtp}
                  disabled={isLoading}
                  activeOpacity={0.88}
                >
                  <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.primaryBtn}>
                    {isLoading ? (
                      <ActivityIndicator color={THEME.inkOnGold} />
                    ) : (
                      <Text style={styles.primaryBtnText}>Verify & Create Account</Text>
                    )}
                  </LinearGradient>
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
                      placeholderTextColor={THEME.textSecondary}
                      value={name}
                      onChangeText={setName}
                      autoCapitalize="words"
                    />
                    <TextInput
                      style={styles.input}
                      placeholder="Last Name"
                      placeholderTextColor={THEME.textSecondary}
                      value={lastName}
                      onChangeText={setLastName}
                      autoCapitalize="words"
                    />
                  </>
                )}

                <TextInput
                  style={styles.input}
                  placeholder="Email Address"
                  placeholderTextColor={THEME.textSecondary}
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                />

                <TextInput
                  style={styles.input}
                  placeholder={isRegister ? 'Password (10-128 chars)' : 'Password'}
                  placeholderTextColor={THEME.textSecondary}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                />

                {!isRegister && (
                  <TouchableOpacity
                    style={styles.forgotWrap}
                    onPress={() => {
                      setIsForgotPassword(true);
                      setIsResetOtp(false);
                      setIsRegister(false);
                    }}
                  >
                    <Text style={styles.forgotText}>Forgot Password?</Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={styles.primaryBtnWrap}
                  onPress={handleEmailAuth}
                  disabled={isLoading}
                  activeOpacity={0.88}
                >
                  <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.primaryBtn}>
                    {isLoading ? (
                      <ActivityIndicator color={THEME.inkOnGold} />
                    ) : (
                      <Text style={styles.primaryBtnText}>{isRegister ? 'Create Account' : 'Sign In'}</Text>
                    )}
                  </LinearGradient>
                </TouchableOpacity>

                <View style={styles.divider}>
                  <View style={styles.dividerLine} />
                  <Text style={styles.dividerText}>or</Text>
                  <View style={styles.dividerLine} />
                </View>

                {Platform.OS === 'ios' && (
                  <AppleAuthentication.AppleAuthenticationButton
                    buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                    buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
                    cornerRadius={14}
                    style={styles.appleBtn}
                    onPress={onAppleBtnPress}
                  />
                )}

                <TouchableOpacity
                  style={styles.googleBtn}
                  onPress={onGoogleBtnPress}
                  disabled={isLoading}
                  activeOpacity={0.85}
                >
                  <Ionicons name="logo-google" size={18} color={THEME.gold} />
                  <Text style={styles.googleBtnText}>Continue with Google</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.switchBtn}
                  onPress={() => setIsRegister(!isRegister)}
                >
                  <Text style={styles.switchText}>
                    {isRegister ? 'Already have an account? ' : 'New here? '}
                    <Text style={styles.switchLink}>{isRegister ? 'Sign In' : 'Create Account'}</Text>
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
  container: { flex: 1, backgroundColor: THEME.bg },
  ambientGlow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 360,
  },
  inner: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 22, paddingVertical: 36 },
  logoContainer: { alignItems: 'center', marginBottom: 32 },
  brandWordmark: {
    fontFamily: THEME.serifFont,
    fontSize: 38,
    fontWeight: '700',
    color: THEME.textPrimary,
    letterSpacing: -0.6,
  },
  brandTagline: {
    color: THEME.goldDark,
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 8,
    letterSpacing: 3.1,
    textAlign: 'center',
  },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 24,
    padding: 24,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    ...CARD_SHADOW,
    alignItems: 'center',
  },
  cardTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 22,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 6,
    textAlign: 'center',
  },
  cardSubtitle: {
    fontSize: 13.5,
    color: THEME.textSecondary,
    marginBottom: 20,
    textAlign: 'center',
    paddingHorizontal: 6,
    lineHeight: 19,
  },
  input: {
    width: '100%',
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 15,
    color: THEME.textPrimary,
    backgroundColor: THEME.surfaceElevated,
    marginBottom: 14,
  },
  forgotWrap: {
    alignSelf: 'flex-end',
    marginTop: -2,
    marginBottom: 16,
  },
  forgotText: {
    color: THEME.goldDark,
    fontSize: 13,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  primaryBtnWrap: {
    width: '100%',
    borderRadius: 14,
    overflow: 'hidden',
    ...GOLD_GLOW_SHADOW,
  },
  primaryBtn: {
    width: '100%',
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: THEME.inkOnGold, fontSize: 16, fontWeight: '700' },
  divider: { flexDirection: 'row', alignItems: 'center', marginVertical: 18, width: '100%' },
  dividerLine: { flex: 1, height: 1, backgroundColor: THEME.borderSubtle },
  dividerText: { marginHorizontal: 14, color: THEME.textSecondary, fontSize: 13, fontWeight: '500' },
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
    borderColor: THEME.borderLight,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    paddingVertical: 14,
    marginBottom: 14,
  },
  googleBtnText: { color: THEME.textPrimary, fontSize: 15, fontWeight: '600', marginLeft: 10 },
  switchBtn: { alignItems: 'center', paddingVertical: 6 },
  switchText: { fontSize: 13.5, color: THEME.textSecondary },
  switchLink: { color: THEME.gold, fontWeight: '700' },
});
