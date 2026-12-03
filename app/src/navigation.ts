import { createNavigationContainerRef } from '@react-navigation/native';

/** A story to refresh from AO3 inside the app. */
export type UpdateItem = { id: number; url: string; title: string; version: number };

export type RootStackParamList = {
  Library: undefined;
  Reader: { storyId: number };
  Settings: undefined;
  AO3Browser: { storyId?: number; url?: string; queue?: UpdateItem[] };
};

export const navigationRef = createNavigationContainerRef<RootStackParamList>();
