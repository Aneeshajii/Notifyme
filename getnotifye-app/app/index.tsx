import { View } from 'react-native';
import { Redirect } from 'expo-router';
import { useAuth } from '../context/AuthContext';

export default function Index() {
  const { isLoading, isAuthenticated, user } = useAuth();

  if (isLoading) {
    return <View style={{ flex: 1, backgroundColor: '#0B0B0E' }} />;
  }

  if (isAuthenticated) {
    const needsOnboarding = user && (!user.tags || user.tags.length === 0);
    return (
      <Redirect
        href={needsOnboarding ? '/(auth)/onboarding' : '/(app)/(tabs)/dashboard'}
      />
    );
  }

  return <Redirect href="/(auth)/login" />;
}
