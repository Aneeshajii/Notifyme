import React, { useState, useEffect, memo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Linking,
  Platform,
  Alert
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../services/api';
import { THEME } from '../constants/theme';

export const MyStickerOrderCard: React.FC = memo(() => {
  const [order, setOrder] = useState<any>(null);
  const [hasPhysicalSub, setHasPhysicalSub] = useState(false);
  const [loading, setLoading] = useState(true);

  const fetchOrder = async () => {
    try {
      const res = await api.get('/subscriptions/my-sticker-order');
      if (res.data) {
        setHasPhysicalSub(Boolean(res.data.hasPhysicalSubscription));
        if (res.data.hasOrder && res.data.order) {
          setOrder(res.data.order);
        } else {
          setOrder(null);
        }
      }
    } catch (err: any) {
      console.log('Mobile sticker order fetch notice:', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrder();
  }, []);

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return 'Pending dispatch';
    try {
      return new Date(dateStr).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
      });
    } catch {
      return dateStr;
    }
  };

  const handleTrackSticker = () => {
    if (order?.trackingUrl) {
      Linking.openURL(order.trackingUrl).catch(() => {
        Alert.alert('Unable to Open', 'Could not open tracking URL.');
      });
    } else if (order?.trackingNumber && order?.trackingNumber !== 'N/A') {
      Alert.alert('AWB Tracking Number', `Your tracking number is: ${order.trackingNumber}\nCourier: ${order.courierCompany || 'Courier Service'}`);
    }
  };

  const renderStatusBadge = (status: string) => {
    const s = status || 'Order Processing';
    let bgColor = '#f8fafc';
    let textColor = '#475569';
    let icon = 'time-outline' as any;

    switch (s) {
      case 'Address Pending':
        bgColor = '#fef2f2';
        textColor = '#dc2626';
        icon = 'alert-circle-outline';
        break;
      case 'Order Processing':
        bgColor = '#fff7ed';
        textColor = '#ea580c';
        icon = 'hourglass-outline';
        break;
      case 'Ready for Dispatch':
        bgColor = '#fef9c3';
        textColor = '#ca8a04';
        icon = 'cube-outline';
        break;
      case 'Dispatched':
        bgColor = '#e0e7ff';
        textColor = '#4f46e5';
        icon = 'paper-plane-outline';
        break;
      case 'In Transit':
        bgColor = '#f0fdfa';
        textColor = '#0d9488';
        icon = 'navigate-outline';
        break;
      case 'Out for Delivery':
        bgColor = '#fdf4ff';
        textColor = '#a21caf';
        icon = 'bicycle-outline';
        break;
      case 'Delivered':
        bgColor = '#ecfdf5';
        textColor = '#059669';
        icon = 'checkmark-circle-outline';
        break;
      default:
        break;
    }

    return (
      <View style={[styles.badge, { backgroundColor: bgColor }]}>
        <Ionicons name={icon} size={13} color={textColor} />
        <Text style={[styles.badgeText, { color: textColor }]}>{s}</Text>
      </View>
    );
  };

  if (!loading && !hasPhysicalSub && !order) {
    return null;
  }

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={styles.iconBox}>
            <Ionicons name="car-outline" size={20} color={THEME.gold} />
          </View>
          <View>
            <Text style={styles.title}>My QR Sticker Order</Text>
            {order && <Text style={styles.orderNum}>Order #{order.orderNumber}</Text>}
          </View>
        </View>

        <TouchableOpacity onPress={fetchOrder} style={styles.refreshBtn}>
          <Ionicons name="refresh-outline" size={15} color={THEME.gold} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={{ paddingVertical: 18, alignItems: 'center' }}>
          <ActivityIndicator size="small" color={THEME.gold} />
        </View>
      ) : !order ? (
        <View style={styles.emptyNotice}>
          <Ionicons name="information-circle-outline" size={18} color={THEME.gold} />
          <Text style={styles.emptyNoticeText}>
            Your physical QR sticker order will be prepared as soon as your delivery address is verified.
          </Text>
        </View>
      ) : (
        <View style={styles.content}>
          {/* Status Row */}
          <View style={styles.statusRow}>
            <View>
              <Text style={styles.label}>DISPATCH STATUS</Text>
              {renderStatusBadge(order.deliveryStatus)}
            </View>

            {/* Track My QR Sticker Button */}
            {order.trackingUrl ? (
              <TouchableOpacity style={styles.trackBtn} onPress={handleTrackSticker}>
                <Ionicons name="paper-plane-outline" size={14} color={THEME.inkOnGold} />
                <Text style={styles.trackBtnText}>Track My QR Sticker</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {/* Details Table */}
          <View style={styles.detailsGrid}>
            <View style={styles.detailItem}>
              <Text style={styles.label}>SUBSCRIPTION</Text>
              <Text style={styles.valueHighlight}>{order.subscriptionPlan}</Text>
            </View>

            <View style={styles.detailItem}>
              <Text style={styles.label}>ORDER DATE</Text>
              <Text style={styles.value}>{formatDate(order.orderDate)}</Text>
            </View>

            <View style={styles.detailItem}>
              <Text style={styles.label}>COURIER COMPANY</Text>
              <Text style={styles.value}>{order.courierCompany || 'Pending dispatch'}</Text>
            </View>

            <View style={styles.detailItem}>
              <Text style={styles.label}>TRACKING / AWB</Text>
              <Text style={[styles.value, { fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace', fontWeight: '700' }]}>
                {order.trackingNumber || 'Pending'}
              </Text>
            </View>

            <View style={styles.detailItem}>
              <Text style={styles.label}>DISPATCH DATE</Text>
              <Text style={styles.value}>
                {order.dispatchDate ? formatDate(order.dispatchDate) : 'Preparing parcel'}
              </Text>
            </View>
          </View>

          {/* Address */}
          <View style={styles.addressBox}>
            <Ionicons name="location-outline" size={16} color={THEME.gold} style={{ marginTop: 1 }} />
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>DELIVERY ADDRESS</Text>
              <Text style={styles.addressText}>{order.deliveryAddress}</Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 22,
    padding: 18,
    marginBottom: 22,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    fontFamily: THEME.serifFont,
    fontSize: 17,
    fontWeight: '700',
    color: THEME.textPrimary,
  },
  orderNum: {
    fontSize: 12,
    color: THEME.textSecondary,
    marginTop: 1,
  },
  refreshBtn: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
  },
  emptyNotice: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    borderRadius: 12,
    padding: 12,
  },
  emptyNoticeText: {
    flex: 1,
    fontSize: 12.5,
    color: THEME.textPrimary,
    lineHeight: 17,
  },
  content: {
    gap: 12,
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: THEME.surfaceElevated,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  label: {
    fontSize: 10,
    fontWeight: '700',
    color: THEME.goldDark,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    alignSelf: 'flex-start',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  trackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.gold,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  trackBtnText: {
    color: THEME.inkOnGold,
    fontSize: 12,
    fontWeight: '700',
  },
  detailsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  detailItem: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: THEME.surfaceElevated,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  value: {
    fontSize: 12.5,
    fontWeight: '600',
    color: THEME.textPrimary,
  },
  valueHighlight: {
    fontSize: 12.5,
    fontWeight: '700',
    color: THEME.gold,
  },
  addressBox: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: THEME.surfaceElevated,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  addressText: {
    fontSize: 12.5,
    color: THEME.textSecondary,
    lineHeight: 17,
  },
});

export default MyStickerOrderCard;
