import React, { useState, useEffect, memo } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Alert,
  Platform,
  KeyboardAvoidingView
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../services/api';
import { THEME } from '../constants/theme';

interface MobileDeliveryAddressModalProps {
  visible: boolean;
  onSuccess: () => void;
}

const MobileDeliveryAddressModalComponent: React.FC<MobileDeliveryAddressModalProps> = ({
  visible,
  onSuccess,
}) => {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [houseFlatBuilding, setHouseFlatBuilding] = useState('');
  const [streetLocality, setStreetLocality] = useState('');
  const [landmark, setLandmark] = useState('');
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [state, setState] = useState('Kerala');
  const [country, setCountry] = useState('India');
  const [pincode, setPincode] = useState('');

  const [loading, setLoading] = useState(false);
  const [fetchingInitial, setFetchingInitial] = useState(false);

  useEffect(() => {
    if (visible) {
      setFetchingInitial(true);
      api.get('/subscriptions/delivery-address')
        .then(res => {
          const addr = res.data?.address;
          if (addr) {
            if (addr.fullName) setFullName(addr.fullName);
            if (addr.phone) setPhone(addr.phone);
            if (addr.houseFlatBuilding) setHouseFlatBuilding(addr.houseFlatBuilding);
            if (addr.streetLocality) setStreetLocality(addr.streetLocality);
            if (addr.landmark) setLandmark(addr.landmark);
            if (addr.city) setCity(addr.city);
            if (addr.district) setDistrict(addr.district);
            if (addr.state) setState(addr.state);
            if (addr.country) setCountry(addr.country || 'India');
            if (addr.pincode) setPincode(addr.pincode);
          }
        })
        .catch(err => {
          console.log('Delivery address fetch notice:', err.message);
        })
        .finally(() => {
          setFetchingInitial(false);
        });
    }
  }, [visible]);

  const handleSubmit = async () => {
    if (!fullName.trim() || fullName.trim().length < 2) {
      Alert.alert('Required', 'Please enter recipient full name (at least 2 characters).');
      return;
    }

    const cleanedPhone = phone.replace(/\s+/g, '').replace(/^(\+91)/, '');
    if (!/^\d{10}$/.test(cleanedPhone)) {
      Alert.alert('Required', 'Please enter a valid 10-digit mobile number.');
      return;
    }

    if (!houseFlatBuilding.trim()) {
      Alert.alert('Required', 'Please enter House Name / Flat / Building Name.');
      return;
    }

    if (!streetLocality.trim()) {
      Alert.alert('Required', 'Please enter Street / Locality.');
      return;
    }

    if (!city.trim()) {
      Alert.alert('Required', 'Please enter City / Town.');
      return;
    }

    if (!district.trim()) {
      Alert.alert('Required', 'Please enter District.');
      return;
    }

    if (!state.trim()) {
      Alert.alert('Required', 'Please enter State.');
      return;
    }

    const cleanedPincode = pincode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanedPincode)) {
      Alert.alert('Required', 'Please enter a valid 6-digit postal PIN code.');
      return;
    }

    setLoading(true);
    try {
      const payload = {
        fullName: fullName.trim(),
        phone: cleanedPhone,
        houseFlatBuilding: houseFlatBuilding.trim(),
        streetLocality: streetLocality.trim(),
        landmark: landmark.trim(),
        city: city.trim(),
        district: district.trim(),
        state: state.trim(),
        country: country.trim() || 'India',
        pincode: cleanedPincode
      };

      const res = await api.post('/subscriptions/delivery-address', payload);
      if (res.data?.success) {
        Alert.alert(
          'Address Confirmed! 🚚',
          'Your delivery address has been saved. Your physical GetNotifye QR sticker will be prepared and dispatched shortly.',
          [{ text: 'Continue', onPress: onSuccess }]
        );
      } else {
        Alert.alert('Error', res.data?.error || 'Failed to save address.');
      }
    } catch (err: any) {
      const msg = err.response?.data?.error || err.response?.data?.message || err.message || 'Error saving address';
      Alert.alert('Submission Error', msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : undefined}
      transparent={false}
      onRequestClose={() => {}}
    >
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: THEME.bg }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.iconContainer}>
            <Ionicons name="cube-outline" size={28} color={THEME.gold} />
          </View>
          <View style={{ flex: 1, marginLeft: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.headerTitle}>Delivery Address</Text>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>MANDATORY</Text>
              </View>
            </View>
            <Text style={styles.headerSubtitle}>
              Your subscription includes a physical GetNotifye QR sticker! Please enter your complete delivery address to receive your sticker.
            </Text>
          </View>
        </View>

        {fetchingInitial ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <ActivityIndicator size="large" color={THEME.gold} />
            <Text style={{ marginTop: 12, color: THEME.textSecondary, fontSize: 14 }}>Loading address...</Text>
          </View>
        ) : (
          <ScrollView
            style={styles.scrollContent}
            contentContainerStyle={{ padding: 20, paddingBottom: 50 }}
            keyboardShouldPersistTaps="handled"
          >
            {/* Full Name */}
            <Text style={styles.label}>Recipient Full Name <Text style={{ color: '#ef4444' }}>*</Text></Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Rahul Sharma"
              placeholderTextColor="#94a3b8"
              value={fullName}
              onChangeText={setFullName}
            />

            {/* Mobile Number */}
            <Text style={styles.label}>Mobile Number (for Courier Contact) <Text style={{ color: '#ef4444' }}>*</Text></Text>
            <TextInput
              style={styles.input}
              placeholder="10-digit mobile number"
              placeholderTextColor="#94a3b8"
              keyboardType="phone-pad"
              maxLength={10}
              value={phone}
              onChangeText={(t) => setPhone(t.replace(/\D/g, ''))}
            />

            {/* House / Flat / Building */}
            <Text style={styles.label}>House Name / Flat / Building Name <Text style={{ color: '#ef4444' }}>*</Text></Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Flat 402, Green Valley Apartments"
              placeholderTextColor="#94a3b8"
              value={houseFlatBuilding}
              onChangeText={setHouseFlatBuilding}
            />

            {/* Street / Locality */}
            <Text style={styles.label}>Street / Locality <Text style={{ color: '#ef4444' }}>*</Text></Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. MG Road, Anna Nagar"
              placeholderTextColor="#94a3b8"
              value={streetLocality}
              onChangeText={setStreetLocality}
            />

            {/* Landmark */}
            <Text style={styles.label}>Landmark <Text style={{ color: '#94a3b8', fontWeight: '400' }}>(Optional)</Text></Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Near City Hospital, Opp. Petrol Pump"
              placeholderTextColor="#94a3b8"
              value={landmark}
              onChangeText={setLandmark}
            />

            {/* City & District */}
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>City / Town <Text style={{ color: '#ef4444' }}>*</Text></Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Kochi"
                  placeholderTextColor="#94a3b8"
                  value={city}
                  onChangeText={setCity}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>District <Text style={{ color: '#ef4444' }}>*</Text></Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Ernakulam"
                  placeholderTextColor="#94a3b8"
                  value={district}
                  onChangeText={setDistrict}
                />
              </View>
            </View>

            {/* State & Pincode */}
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>State <Text style={{ color: '#ef4444' }}>*</Text></Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Kerala"
                  placeholderTextColor="#94a3b8"
                  value={state}
                  onChangeText={setState}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>PIN Code <Text style={{ color: '#ef4444' }}>*</Text></Text>
                <TextInput
                  style={[styles.input, { fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace', fontWeight: '700' }]}
                  placeholder="6-digit PIN"
                  placeholderTextColor="#94a3b8"
                  keyboardType="numeric"
                  maxLength={6}
                  value={pincode}
                  onChangeText={(t) => setPincode(t.replace(/\D/g, ''))}
                />
              </View>
            </View>

            {/* Country */}
            <Text style={styles.label}>Country</Text>
            <TextInput
              style={[styles.input, { backgroundColor: THEME.inputBg, color: THEME.textSecondary }]}
              editable={false}
              value="India"
            />

            {/* Notice */}
            <View style={styles.noticeBox}>
              <Ionicons name="information-circle-outline" size={20} color={THEME.gold} style={{ marginTop: 1 }} />
              <Text style={styles.noticeText}>
                Your address is securely stored and used only for shipping your physical vehicle QR sticker. You can track your dispatch directly in your account.
              </Text>
            </View>

            {/* Submit Button */}
            <TouchableOpacity
              style={[styles.submitButton, loading && { opacity: 0.7 }]}
              onPress={handleSubmit}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color={THEME.inkOnGold} size="small" />
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="checkmark-circle-outline" size={20} color={THEME.inkOnGold} />
                  <Text style={styles.submitButtonText}>Save Address & Continue</Text>
                </View>
              )}
            </TouchableOpacity>
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  header: {
    backgroundColor: THEME.surface,
    borderBottomWidth: 1,
    borderBottomColor: THEME.goldBorder,
    padding: 20,
    paddingTop: Platform.OS === 'ios' ? 56 : 28,
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconContainer: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontFamily: THEME.serifFont,
    color: THEME.textPrimary,
    fontSize: 20,
    fontWeight: '700',
  },
  badge: {
    backgroundColor: THEME.gold,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  badgeText: {
    color: THEME.inkOnGold,
    fontSize: 10,
    fontWeight: '800',
  },
  headerSubtitle: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    marginTop: 4,
    lineHeight: 17,
  },
  scrollContent: {
    flex: 1,
    backgroundColor: THEME.bg,
  },
  label: {
    fontSize: 12.5,
    fontWeight: '700',
    color: THEME.goldDark,
    marginBottom: 6,
    marginTop: 12,
  },
  input: {
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: THEME.textPrimary,
  },
  noticeBox: {
    flexDirection: 'row',
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    borderRadius: 12,
    padding: 12,
    gap: 10,
    marginTop: 18,
  },
  noticeText: {
    flex: 1,
    fontSize: 12.5,
    color: THEME.textSecondary,
    lineHeight: 17,
  },
  submitButton: {
    backgroundColor: THEME.gold,
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 22,
  },
  submitButtonText: {
    color: THEME.inkOnGold,
    fontSize: 16,
    fontWeight: '700',
  },
});

export const MobileDeliveryAddressModal: React.FC<MobileDeliveryAddressModalProps> = MobileDeliveryAddressModalComponent;
export default MobileDeliveryAddressModal;
