import { createNavigationContainerRef } from '@react-navigation/native';

export type RootStackParamList = {
  Library: undefined;
  Reader: { storyId: number };
  Settings: undefined;
};

export const navigationRef = createNavigationContainerRef<RootStackParamList>();
