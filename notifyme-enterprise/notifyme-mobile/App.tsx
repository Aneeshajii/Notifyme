import React, { useState } from 'react';
import { StyleSheet, Text, View, TextInput, TouchableOpacity, ScrollView, SafeAreaView, StatusBar } from 'react-native';

export default function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  
  if (!isLoggedIn) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar barStyle="light-content" />
        <View style={styles.loginCard}>
          <Text style={styles.brand}>🛡️ NotifyMe</Text>
          <Text style={styles.title}>Enterprise Access</Text>
          <Text style={styles.subtitle}>Sign in to manage your secure privacy tags on the go.</Text>
          
          <TextInput 
            style={styles.input} 
            placeholder="Email Address" 
            placeholderTextColor="#94a3b8"
          />
          <TextInput 
            style={styles.input} 
            placeholder="Password" 
            secureTextEntry
            placeholderTextColor="#94a3b8"
          />
          
          <TouchableOpacity style={styles.button} onPress={() => setIsLoggedIn(true)}>
            <Text style={styles.buttonText}>Sign In Securely</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.brandSmall}>🛡️ NotifyMe</Text>
        <TouchableOpacity onPress={() => setIsLoggedIn(false)}>
          <Text style={{color: '#ef4444', fontWeight: 'bold'}}>Sign Out</Text>
        </TouchableOpacity>
      </View>
      
      <ScrollView style={styles.content}>
        <View style={styles.headerActions}>
          <Text style={styles.pageTitle}>My Privacy Tags</Text>
          <TouchableOpacity style={styles.newTagBtn}>
            <Text style={styles.buttonText}>+ New Tag</Text>
          </TouchableOpacity>
        </View>
        
        <View style={styles.tagCard}>
          <View style={styles.tagHeader}>
            <View style={styles.statusDot} />
            <Text style={styles.statusText}>Active</Text>
          </View>
          <Text style={styles.tagName}>My Tesla Model 3</Text>
          <Text style={styles.tagDetail}>Plate: OPT-123</Text>
          
          <View style={styles.qrPlaceholder}>
            <Text style={{color: '#cbd5e1', fontWeight: 'bold'}}>QR Code Encrypted</Text>
            <Text style={{color: '#64748b', fontSize: 12, marginTop: 4}}>ID: aB9x2Z</Text>
          </View>
        </View>

        <View style={[styles.tagCard, { marginTop: 16 }]}>
          <View style={styles.tagHeader}>
            <View style={[styles.statusDot, { backgroundColor: '#f59e0b' }]} />
            <Text style={[styles.statusText, { color: '#f59e0b' }]}>Do Not Disturb</Text>
          </View>
          <Text style={styles.tagName}>House Keys</Text>
          <Text style={styles.tagDetail}>Luggage / Keys</Text>
          
          <View style={styles.qrPlaceholder}>
            <Text style={{color: '#cbd5e1', fontWeight: 'bold'}}>QR Code Encrypted</Text>
            <Text style={{color: '#64748b', fontSize: 12, marginTop: 4}}>ID: xT7m9Q</Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f172a' },
  loginCard: { flex: 1, justifyContent: 'center', padding: 32 },
  brand: { fontSize: 32, fontWeight: '900', color: '#10b981', marginBottom: 16 },
  brandSmall: { fontSize: 20, fontWeight: '900', color: '#10b981' },
  title: { fontSize: 32, fontWeight: 'bold', color: '#f8fafc', marginBottom: 8 },
  subtitle: { fontSize: 16, color: '#94a3b8', marginBottom: 32, lineHeight: 24 },
  
  input: { 
    backgroundColor: '#1e293b', 
    color: '#f8fafc', 
    padding: 16, 
    borderRadius: 12, 
    marginBottom: 16, 
    fontSize: 16, 
    borderWidth: 1, 
    borderColor: '#334155' 
  },
  
  button: { 
    backgroundColor: '#10b981', 
    padding: 16, 
    borderRadius: 12, 
    alignItems: 'center', 
    marginTop: 8,
    shadowColor: '#10b981',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5
  },
  buttonText: { color: '#ffffff', fontSize: 16, fontWeight: 'bold' },
  
  header: { 
    flexDirection: 'row', 
    justifyContent: 'space-between', 
    alignItems: 'center', 
    padding: 24, 
    borderBottomWidth: 1, 
    borderBottomColor: '#1e293b' 
  },
  
  content: { padding: 24 },
  headerActions: { 
    flexDirection: 'row', 
    justifyContent: 'space-between', 
    alignItems: 'center', 
    marginBottom: 24 
  },
  pageTitle: { fontSize: 24, fontWeight: 'bold', color: '#f8fafc' },
  
  newTagBtn: { 
    backgroundColor: '#3b82f6', 
    paddingHorizontal: 16, 
    paddingVertical: 8, 
    borderRadius: 100 
  },
  
  tagCard: { 
    backgroundColor: '#1e293b', 
    borderRadius: 20, 
    padding: 24, 
    borderWidth: 1, 
    borderColor: '#334155' 
  },
  tagHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  statusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#10b981', marginRight: 8 },
  statusText: { color: '#10b981', fontWeight: 'bold', fontSize: 12, textTransform: 'uppercase' },
  tagName: { fontSize: 20, fontWeight: 'bold', color: '#f8fafc', marginBottom: 4 },
  tagDetail: { color: '#94a3b8', marginBottom: 16 },
  
  qrPlaceholder: { 
    backgroundColor: '#0f172a', 
    height: 120, 
    borderRadius: 12, 
    alignItems: 'center', 
    justifyContent: 'center', 
    borderWidth: 1, 
    borderColor: '#334155', 
    borderStyle: 'dashed' 
  }
});
