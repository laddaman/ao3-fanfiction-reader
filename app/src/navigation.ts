import { createNavigationContainerRef } from '@react-navigation/native';

/** A story to refresh from AO3 inside the app. */
export type UpdateItem = { id: number; url: string; title: string; version: number };

export type RootStackParamList = {
  Library: undefined;
  Reader: { storyId: number };
  AO3Browser: { storyId?: number; url?: string; queue?: UpdateItem[]; force?: boolean; autoSave?: boolean };
};

export const navigationRef = createNavigationContainerRef<RootStackParamList>();
