// Top-level app entry point (must remain outside components so background/cold-start
// notification handlers and native call channels are wired before any screen renders).
import './services/notifications';
import 'expo-router/entry';
