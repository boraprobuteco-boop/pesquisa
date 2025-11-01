import { Survey, SurveyResponse } from '../types';
import { getSurveyListUrl, getSurveyDetailUrl, getSurveyResponsesUrl } from './backendConfig';

// Estrutura de dados para o índice de pesquisas
type SurveyListItem = Pick<Survey, 'id' | 'topic' | 'createdAt' | 'published'>;
type SurveyList = { [id: string]: SurveyListItem };

// --- FUNÇÕES AUXILIARES GENÉRICAS ---

/**
 * Wrapper genérico de fetch com tratamento robusto de erros.
 * Retorna null se o recurso não for encontrado (404).
 */
async function fetchData<T>(url: string): Promise<T | null> {
    try {
        const response = await fetch(url);

        if (response.status === 404) {
            return null; // Não encontrado é um estado válido e vazio.
        }
        if (!response.ok) {
            throw new Error(`O servidor de dados retornou um erro (${response.status}). Por favor, tente novamente mais tarde.`);
        }
        
        return await response.json() as T;

    } catch(error) {
        if (error instanceof Error && error.message.includes('servidor')) throw error;
        if (error instanceof SyntaxError) throw new Error('O servidor de dados retornou uma resposta inválida.');
        // Este é o erro mais comum para problemas de rede/offline.
        throw new Error('Falha na comunicação. Verifique sua conexão com a internet e tente novamente.');
    }
}

/**
 * Wrapper genérico de escrita com tratamento robusto de erros.
 */
async function writeData(url: string, data: unknown): Promise<void> {
    try {
        const response = await fetch(url, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        if (!response.ok) {
             if (response.status >= 500) {
                 throw new Error('O servidor de dados parece estar com problemas. Tente novamente mais tarde.');
            }
            throw new Error(`Ocorreu um erro ao salvar os dados (Código: ${response.status}).`);
        }
    } catch (error) {
        if (error instanceof Error && (error.message.includes('servidor') || error.message.includes('salvar'))) throw error;
        throw new Error('Falha na comunicação. Não foi possível salvar os dados. Verifique sua conexão com a internet.');
    }
}

// --- API PÚBLICA ---

/**
 * PUBLISH SURVEY: Publica os detalhes completos da pesquisa em sua própria URL
 * e atualiza a lista de pesquisas do administrador.
 */
export const publishSurvey = async (survey: Survey, adminKey: string): Promise<void> => {
    // 1. Salva os detalhes completos da pesquisa na sua URL dedicada.
    const detailUrl = getSurveyDetailUrl(adminKey, survey.id);
    await writeData(detailUrl, survey);

    // 2. Atualiza a lista de pesquisas (índice) com os metadados.
    const listUrl = getSurveyListUrl(adminKey);
    const surveyList = await fetchData<SurveyList>(listUrl) || {};
    
    surveyList[survey.id] = {
        id: survey.id,
        topic: survey.topic,
        createdAt: survey.createdAt,
        published: true,
    };
    await writeData(listUrl, surveyList);
};

/**
 * GET PUBLISHED SURVEY: Busca uma única pesquisa de forma hiper eficiente.
 * Usado pelo celular coletor para carregar a pesquisa.
 */
export const getPublishedSurvey = async (surveyId: string, adminKey: string): Promise<Survey | null> => {
    const detailUrl = getSurveyDetailUrl(adminKey, surveyId);
    return await fetchData<Survey>(detailUrl);
};

/**
 * SYNC RESPONSES: Sincroniza respostas para uma pesquisa específica.
 * Muito mais eficiente e seguro contra perda de dados.
 */
export const syncResponses = async (responsesToSync: SurveyResponse[], adminKey: string): Promise<string[]> => {
    if (responsesToSync.length === 0 || !adminKey) return [];

    // Agrupa respostas por surveyId para lidar com múltiplos surveys de uma vez
    const responsesBySurvey: { [surveyId: string]: SurveyResponse[] } = {};
    for (const response of responsesToSync) {
        if (!responsesBySurvey[response.surveyId]) {
            responsesBySurvey[response.surveyId] = [];
        }
        responsesBySurvey[response.surveyId].push(response);
    }

    // Processa a sincronização para cada pesquisa em paralelo
    const syncPromises = Object.entries(responsesBySurvey).map(async ([surveyId, responses]) => {
        const url = getSurveyResponsesUrl(adminKey, surveyId);
        const existingResponses = await fetchData<SurveyResponse[]>(url) || [];
        
        // Usa um Map para adicionar novas respostas e evitar duplicatas
        const responsesById = new Map(existingResponses.map(r => [r.id, r]));
        responses.forEach(r => responsesById.set(r.id, r));
        
        const updatedResponses = Array.from(responsesById.values());
        await writeData(url, updatedResponses);
    });

    await Promise.all(syncPromises);

    return responsesToSync.map(r => r.id);
};

/**
 * FETCH ALL ADMIN DATA: Busca todas as pesquisas e respostas para o painel do administrador.
 * Menos eficiente, mas adequado para o painel de controle que precisa da visão geral.
 */
export const fetchAllAdminData = async (adminKey: string): Promise<{ surveys: Survey[], responses: SurveyResponse[] }> => {
    const surveyList = await fetchData<SurveyList>(getSurveyListUrl(adminKey));
    if (!surveyList) {
        return { surveys: [], responses: [] };
    }

    const surveyIds = Object.keys(surveyList);
    if (surveyIds.length === 0) {
        return { surveys: [], responses: [] };
    }

    // Busca todos os detalhes das pesquisas e todas as respostas em paralelo
    const surveyDetailsPromises = surveyIds.map(id => getPublishedSurvey(id, adminKey));
    const surveyResponsesPromises = surveyIds.map(id => fetchData<SurveyResponse[]>(getSurveyResponsesUrl(adminKey, id)));

    const allSurveyDetails = (await Promise.all(surveyDetailsPromises)).filter((s): s is Survey => s !== null);
    const allSurveyResponses = (await Promise.all(surveyResponsesPromises)).flat().filter((r): r is SurveyResponse => r !== null);
    
    return { surveys: allSurveyDetails, responses: allSurveyResponses };
};
