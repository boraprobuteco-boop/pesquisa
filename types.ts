export interface SurveyQuestion {
  id: string;
  text: string;
  type: 'rating' | 'text' | 'multiple-choice' | 'scale';
  options?: string[];
}

export interface Survey {
  id: string;
  topic: string;
  questions: SurveyQuestion[];
  createdAt: number;
  published: boolean;
}

export interface SurveyResponse {
  id: string;
  surveyId: string;
  answers: Record<string, number | string>;
  location: {
    latitude: number;
    longitude: number;
  } | null;
  timestamp: number;
  synced: boolean;
}

export type AppView = 'dashboard' | 'creator' | 'survey' | 'results' | 'share';
export type AppMode = 'admin' | 'collector';
