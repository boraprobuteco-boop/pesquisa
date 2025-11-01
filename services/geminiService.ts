import { GoogleGenAI, Type } from "@google/genai";
import { SurveyQuestion } from '../types';

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });

// FIX: Expanded schema to include 'options' for multiple-choice questions, and support for 'scale' type.
const responseSchema = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      text: {
        type: Type.STRING,
        description: 'O texto da pergunta da pesquisa.',
      },
      type: {
        type: Type.STRING,
        description: "O tipo da pergunta. Deve ser 'rating', 'text', 'multiple-choice', ou 'scale'.",
      },
      options: {
        type: Type.ARRAY,
        description: "Uma lista de opções para perguntas do tipo 'multiple-choice'.",
        items: {
          type: Type.STRING,
        },
      },
    },
    required: ['text', 'type'],
  },
};

export const generateSurveyQuestions = async (topic: string): Promise<SurveyQuestion[]> => {
  try {
    // FIX: Updated prompt to request a wider variety of question types as defined in the schema.
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `Gere de 3 a 5 perguntas para uma pesquisa de satisfação sobre "${topic}". As perguntas devem ser claras, concisas e adequadas para uma pesquisa de satisfação do cliente. Inclua uma mistura dos seguintes tipos de perguntas: 'rating' (para uma avaliação de 1 a 5 estrelas), 'text' (para feedback de texto livre), 'multiple-choice' (com 3-5 opções de resposta), e 'scale' (para uma avaliação em uma escala de 1 a 10). Para perguntas 'multiple-choice', forneça um campo 'options' com as opções.`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: responseSchema,
      }
    });

    const responseText = response.text.trim();
    if (!responseText) {
        throw new Error('Recebida uma resposta vazia do modelo de IA.');
    }
    
    const generatedQuestions = JSON.parse(responseText);

    // Add unique IDs to each question
    return generatedQuestions.map((q: Omit<SurveyQuestion, 'id'>) => ({
      ...q,
      id: crypto.randomUUID(),
    }));

  } catch (error) {
    console.error('Error generating survey questions:', error);
    if (error instanceof SyntaxError) {
        throw new Error('Falha ao analisar a resposta do modelo de IA. Por favor, tente novamente.');
    }
    if (error instanceof Error) {
        // Look for Gemini-specific error details
        const anyError = error as any;
        const info = anyError.response?.candidates?.[0]?.finishReason;
        if (info) {
            throw new Error(`Falha na geração: ${info}. Por favor, verifique seu tópico ou chave de API.`);
        }
        throw new Error(error.message || 'Ocorreu um erro desconhecido ao gerar as perguntas.');
    }
    throw new Error('Falha ao gerar as perguntas da pesquisa. Por favor, verifique o tópico e tente novamente.');
  }
};
