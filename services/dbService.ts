import { SurveyResponse, Survey } from '../types';

const DB_NAME = 'SatisfactionSurveyDB';
const RESPONSES_STORE_NAME = 'responses';
const SURVEYS_STORE_NAME = 'surveys';
const DB_VERSION = 2; // Increment version for schema change

let db: IDBDatabase;

export const initDB = (): Promise<boolean> => {
  return new Promise((resolve, reject) => {
    if (db) {
      return resolve(true);
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = (event) => {
      console.error('IndexedDB error:', request.error);
      reject(false);
    };

    request.onsuccess = (event) => {
      db = request.result;
      resolve(true);
    };

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(RESPONSES_STORE_NAME)) {
        const responsesStore = db.createObjectStore(RESPONSES_STORE_NAME, { keyPath: 'id' });
        responsesStore.createIndex('synced', 'synced', { unique: false });
        responsesStore.createIndex('surveyId', 'surveyId', { unique: false });
      }
      
      if (!db.objectStoreNames.contains(SURVEYS_STORE_NAME)) {
        db.createObjectStore(SURVEYS_STORE_NAME, { keyPath: 'id' });
      }
    };
  });
};

export const addSurvey = (survey: Survey): Promise<void> => {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([SURVEYS_STORE_NAME], 'readwrite');
    const store = transaction.objectStore(SURVEYS_STORE_NAME);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    store.add(survey);
  });
};

export const updateSurvey = (survey: Survey): Promise<void> => {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([SURVEYS_STORE_NAME], 'readwrite');
        const store = transaction.objectStore(SURVEYS_STORE_NAME);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        store.put(survey);
    });
};

export const getAllSurveys = (): Promise<Survey[]> => {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([SURVEYS_STORE_NAME], 'readonly');
        const store = transaction.objectStore(SURVEYS_STORE_NAME);
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result.sort((a,b) => b.createdAt - a.createdAt));
        request.onerror = () => reject(request.error);
    });
};


export const addResponse = (response: SurveyResponse): Promise<void> => {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([RESPONSES_STORE_NAME], 'readwrite');
    const store = transaction.objectStore(RESPONSES_STORE_NAME);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    store.add(response);
  });
};

export const getAllResponses = (): Promise<SurveyResponse[]> => {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([RESPONSES_STORE_NAME], 'readonly');
    const store = transaction.objectStore(RESPONSES_STORE_NAME);
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result.sort((a,b) => b.timestamp - a.timestamp));
    request.onerror = () => reject(request.error);
  });
};

export const updateResponse = (response: SurveyResponse): Promise<void> => {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([RESPONSES_STORE_NAME], 'readwrite');
        const store = transaction.objectStore(RESPONSES_STORE_NAME);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        store.put(response);
    });
};