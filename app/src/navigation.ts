import { createNavigationContainerRef } from '@react-navigation/native';

export type RootStackParamList = {
  Library: undefined;
  Reader: { storyId: number };
  Settings: undefined;
  AO3Browser: { storyId?: number; url?: string };
};

export const navigationRef = createNavigationContainerRef<RootStackParamList>();
