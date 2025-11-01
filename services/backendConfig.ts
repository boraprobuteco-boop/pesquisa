// services/backendConfig.ts
const BASE_URL = 'https://jsonbase.com';
const LOCAL_STORAGE_KEY = 'surveyAdminKey';
// Migrado para um proxy CORS mais estável e mantido pela comunidade para resolver falhas de comunicação.
const CORS_PROXY_PREFIX = 'https://proxy.cors.sh/';


/**
 * Obtém a chave única para este administrador do armazenamento local ou cria uma nova.
 * @returns A chave de administrador única.
 */
export const getAdminKey = (): string => {
    let key = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!key) {
        key = crypto.randomUUID();
        localStorage.setItem(LOCAL_STORAGE_KEY, key);
    }
    return key;
};

// Helper to build the final proxied URL
const buildUrl = (key: string): string => {
    if (!key) {
        throw new Error("A key is required to build the backend URL.");
    }
    const targetUrl = `${BASE_URL}/${key}`;
    // Este proxy funciona melhor sem que a URL de destino seja codificada.
    return `${CORS_PROXY_PREFIX}${targetUrl}`;
}

/**
 * URL para a lista/índice de todas as pesquisas (metadados).
 * Chave: adminKey
 */
export const getSurveyListUrl = (adminKey: string): string => {
    return buildUrl(adminKey);
};

/**
 * URL para os dados completos de uma pesquisa específica.
 * Chave: adminKey_survey_surveyId
 */
export const getSurveyDetailUrl = (adminKey: string, surveyId: string): string => {
    return buildUrl(`${adminKey}_survey_${surveyId}`);
};

/**
 * URL para todas as respostas de uma pesquisa específica.
 * Chave: adminKey_responses_surveyId
 */
export const getSurveyResponsesUrl = (adminKey:string, surveyId: string): string => {
    return buildUrl(`${adminKey}_responses_${surveyId}`);
};
