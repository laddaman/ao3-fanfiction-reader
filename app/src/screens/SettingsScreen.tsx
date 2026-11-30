import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useState } from 'react';
import { Alert, Button, StyleSheet, Text, TextInput, View } from 'react-native';

import { api, loadSettings, saveSettings } from '../api';
import { RootStackParamList } from '../navigation';
import { registerForPush } from '../push';

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

export default function SettingsScreen({ navigation }: Props) {
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadSettings().then((s) => {
      if (s) {
        setUrl(s.url);
        setToken(s.token);
      }
    });
  }, []);

  async function save() {
    setBusy(true);
    try {
      await saveSettings({ url: url.trim(), token: token.trim() });
      await api.list(); // verifies address + token
      const pushToken = await registerForPush().catch(() => null);
      Alert.alert(
        'Connected',
        pushToken ? 'Push notifications are on.' : 'Connected, but push notifications are not set up on this device.',
      );
      navigation.goBack();
    } catch (e: any) {
      Alert.alert('Could not connect', e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.label}>Server address</Text>
      <TextInput
        style={styles.input}
        value={url}
        onChangeText={setUrl}
        placeholder="https://fanfic.example.com"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
      />
      <Text style={styles.label}>API token</Text>
      <TextInput
        style={styles.input}
        value={token}
        onChangeText={setToken}
        placeholder="API_TOKEN from the server's .env"
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
      />
      <Button title={busy ? 'Connecting…' : 'Save & connect'} onPress={save} disabled={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8 },
  label: { fontWeight: '600', marginTop: 8 },
  input: { borderWidth: 1, borderColor: '#ccc', borderRadius: 8, padding: 10, fontSize: 16 },
});
