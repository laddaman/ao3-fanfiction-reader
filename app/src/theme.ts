import { useColorScheme } from 'react-native';

/** App colors that follow the phone's light/dark setting, always with readable contrast. */
export function useColors() {
  const dark = useColorScheme() === 'dark';
  return dark
    ? { dark, bg: '#121212', card: '#1E1E1E', text: '#F2F2F2', muted: '#A8A8A8', border: '#3A3A3A',
        inputBg: '#1E1E1E', inputText: '#FFFFFF', placeholder: '#8A8A8A', accent: '#8AB4F8', warn: '#FFB74D' }
    : { dark, bg: '#FFFFFF', card: '#FFFFFF', text: '#111111', muted: '#555555', border: '#BDBDBD',
        inputBg: '#FFFFFF', inputText: '#000000', placeholder: '#757575', accent: '#1A5FB4', warn: '#B35C00' };
}
