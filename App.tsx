import React, { useState, useEffect, useCallback } from 'react';
import { Survey, SurveyQuestion, SurveyResponse, AppView } from './types';
import { initDB, getAllSurveys, addSurvey, updateSurvey, getAllResponses, addResponse, updateResponse } from './services/dbService';
import { generateSurveyQuestions } from './services/geminiService';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { publishSurvey, getPublishedSurvey, syncResponses, fetchAllAdminData } from './services/backendService';
import { getAdminKey } from './services/backendConfig';

// Helper function to get current location
const getCurrentLocation = (): Promise<{ latitude: number; longitude: number } | null> => {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        console.warn("Geolocation is not supported by this browser.");
        resolve(null);
        return;
      }
  
      navigator.geolocation.getCurrentPosition(
        (position) => {
          resolve({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          });
        },
        (error) => {
          console.warn(`Could not get location: ${error.message}`);
          resolve(null); // Resolve with null on error (e.g., permission denied)
        }
      );
    });
  };

// Componente principal que decide qual modo da aplicação renderizar
const App: React.FC = () => {
    const params = new URLSearchParams(window.location.search);
    const surveyId = params.get('surveyId');
    const adminKey = params.get('adminKey');

    if (surveyId && adminKey) {
        return <CollectorApp surveyId={surveyId} adminKey={adminKey} />;
    } else {
        return <AdminApp />;
    }
};

// MODO COLETOR: Usado nos celulares para coletar respostas
const CollectorApp: React.FC<{ surveyId: string, adminKey: string }> = ({ surveyId, adminKey }) => {
    const [survey, setSurvey] = useState<Survey | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [submitted, setSubmitted] = useState(false);
    
    useEffect(() => {
        const loadSurvey = async () => {
            try {
                await initDB();
                const fetchedSurvey = await getPublishedSurvey(surveyId, adminKey);
                if (fetchedSurvey) {
                    setSurvey(fetchedSurvey);
                } else {
                    setError("Pesquisa não encontrada ou o link é inválido.");
                }
            } catch (err: any) {
                setError(err.message || "Falha ao carregar a pesquisa.");
            } finally {
                setLoading(false);
            }
        };
        loadSurvey();
    }, [surveyId, adminKey]);

    const handleSubmitResponse = async (answers: Record<string, string | number>) => {
        if (!survey) return;
        setLoading(true);
        try {
            const location = await getCurrentLocation();
            const newResponse: SurveyResponse = {
                id: crypto.randomUUID(),
                surveyId: survey.id,
                answers,
                location,
                timestamp: Date.now(),
                synced: false,
            };
            await addResponse(newResponse);
            // Tenta sincronizar imediatamente
            await syncResponses([newResponse], adminKey);
            setSubmitted(true);
        } catch (err) {
            alert("Sua resposta foi salva localmente e será enviada assim que houver conexão.");
            setSubmitted(true); // Mesmo com erro, a resposta foi salva localmente
        } finally {
            setLoading(false);
        }
    };

    if (loading) return <div style={styles.loadingOverlay}>Carregando Pesquisa...</div>;
    if (error) return <div style={styles.errorBanner}>{error}</div>;
    if (submitted) return <div style={styles.container}><h2>Obrigado!</h2><p>Sua resposta foi registrada.</p><button style={styles.button} onClick={() => setSubmitted(false)}>Responder Novamente</button></div>;
    if (!survey) return <div style={styles.container}><h2>Pesquisa não disponível</h2></div>;

    return <SurveyTaker survey={survey} onSubmit={handleSubmitResponse} onCancel={() => {}} collectorMode={true} />;
};


// MODO ADMIN: Usado para criar e gerenciar pesquisas
const AdminApp: React.FC = () => {
    const [dbReady, setDbReady] = useState(false);
    const [surveys, setSurveys] = useState<Survey[]>([]);
    const [responses, setResponses] = useState<SurveyResponse[]>([]);
    const [currentView, setCurrentView] = useState<AppView>('dashboard');
    const [activeSurvey, setActiveSurvey] = useState<Survey | null>(null);
    const [loading, setLoading] = useState('');
    const [error, setError] = useState<string | null>(null);

    const isOnline = useOnlineStatus();
    const adminKey = getAdminKey();

    const loadData = useCallback(async () => {
        if (!dbReady) return;
        setLoading('Sincronizando dados...');
        setError(null);
        try {
            // Passo 1: Carrega os dados locais primeiro para uma atualização rápida da UI.
            const localSurveys = await getAllSurveys();
            const localResponses = await getAllResponses();
            setSurveys(localSurveys);
            setResponses(localResponses);
    
            if (isOnline) {
                // Passo 2: Busca todos os dados do backend.
                const { surveys: backendSurveys, responses: backendResponses } = await fetchAllAdminData(adminKey);
    
                // Passo 3: Combina os dados do backend com os dados locais.
                const mergedSurveys = new Map(localSurveys.map(s => [s.id, s]));
                backendSurveys.forEach(s => mergedSurveys.set(s.id, s));
    
                const mergedResponses = new Map(localResponses.map(r => [r.id, r]));
                backendResponses.forEach(r => mergedResponses.set(r.id, r));
                
                const finalSurveys = Array.from(mergedSurveys.values()).sort((a, b) => b.createdAt - a.createdAt);
                const finalResponses = Array.from(mergedResponses.values()).sort((a, b) => b.timestamp - a.timestamp);
                
                // Passo 4: Atualiza o estado da UI com os dados combinados.
                setSurveys(finalSurveys);
                setResponses(finalResponses);
    
                // Passo 5: Persiste os dados combinados de volta no IndexedDB.
                await Promise.all(finalSurveys.map(s => updateSurvey(s))); // updateSurvey funciona como "salvar ou atualizar"
                await Promise.all(finalResponses.map(r => updateResponse(r)));
    
                // Passo 6: Envia as respostas criadas offline para o backend.
                const unsyncedResponses = localResponses.filter(r => !r.synced);
                if (unsyncedResponses.length > 0) {
                     await syncResponses(unsyncedResponses, adminKey);
                     // Atualiza o estado local das respostas para 'synced: true' sem recarregar tudo.
                     const newlySyncedIds = new Set(unsyncedResponses.map(r => r.id));
                     setResponses(prev => prev.map(r => newlySyncedIds.has(r.id) ? { ...r, synced: true } : r));
                }
            }
        } catch (err: any) {
            setError(err.message || 'Falha ao sincronizar dados.');
        } finally {
            setLoading('');
        }
    }, [dbReady, isOnline, adminKey]);
    
    useEffect(() => {
        initDB().then(success => {
            if (success) setDbReady(true);
            else setError("Falha ao inicializar o banco de dados local.");
        });
    }, []);

    useEffect(() => { loadData(); }, [loadData]);

    const handleNavigate = (view: AppView, survey: Survey | null = null) => {
        setActiveSurvey(survey);
        setCurrentView(view);
        setError(null);
    };

    const handleSaveSurvey = async (survey: Survey) => {
        setLoading('Salvando pesquisa...');
        try {
            const existing = surveys.find(s => s.id === survey.id);
            if (existing) await updateSurvey(survey);
            else await addSurvey(survey);
            
            await loadData();
            handleNavigate('dashboard');
        } catch (err) {
            setError('Falha ao salvar a pesquisa.');
        } finally {
            setLoading('');
        }
    };
    
    const handleShareSurvey = async (survey: Survey) => {
        if (!isOnline) {
            setError("Você precisa estar online para publicar uma pesquisa.");
            return;
        }
        setLoading('Publicando pesquisa...');
        try {
            const surveyToPublish = { ...survey, published: true };
            await publishSurvey(surveyToPublish, adminKey);
            await updateSurvey(surveyToPublish); // Salva o estado 'published' localmente
            await loadData();
            handleNavigate('share', surveyToPublish);
        } catch (err: any)      {
            setError(err.message || 'Falha ao publicar a pesquisa.');
        } finally {
            setLoading('');
        }
    };

    const handleSubmitResponse = async (answers: Record<string, string | number>) => {
        if (!activeSurvey) return;
        const location = await getCurrentLocation();
        const newResponse: SurveyResponse = {
            id: crypto.randomUUID(),
            surveyId: activeSurvey.id,
            answers,
            location,
            timestamp: Date.now(),
            synced: false,
        };
        await addResponse(newResponse);
        await loadData();
        alert('Resposta de teste salva!');
        handleNavigate('dashboard');
    };
    
    const renderContent = () => {
        if (!dbReady) return <div>Inicializando banco de dados...</div>;
        switch (currentView) {
            case 'creator':
                return <Creator onSave={handleSaveSurvey} onCancel={() => handleNavigate('dashboard')} existingSurvey={activeSurvey}/>;
            case 'survey':
                return activeSurvey && <SurveyTaker survey={activeSurvey} onSubmit={handleSubmitResponse} onCancel={() => handleNavigate('dashboard')} />;
            case 'results':
                return activeSurvey && <Results survey={activeSurvey} responses={responses.filter(r => r.surveyId === activeSurvey.id)} onBack={() => handleNavigate('dashboard')} />;
            case 'share':
                 return activeSurvey && <Share survey={activeSurvey} adminKey={adminKey} onBack={() => handleNavigate('dashboard')} />;
            case 'dashboard':
            default:
                return <Dashboard surveys={surveys} onNavigate={handleNavigate} onShare={handleShareSurvey} />;
        }
    };

    return (
        <div style={styles.container}>
            <header style={styles.header}>
                <h1>Ferramenta de Pesquisa de Satisfação</h1>
                <div style={styles.statusIndicators}>
                    <span>{isOnline ? 'Online' : 'Offline'}</span>
                    <span style={{...styles.statusDot, backgroundColor: isOnline ? 'green' : 'red'}} />
                </div>
            </header>
            <main style={styles.main}>
                {loading && <div style={styles.loadingOverlay}>{loading}</div>}
                {error && <div style={styles.errorBanner}>{error} <button onClick={() => setError(null)}>X</button></div>}
                {renderContent()}
            </main>
        </div>
    );
};

const Dashboard: React.FC<{ surveys: Survey[], onNavigate: (view: AppView, survey: Survey | null) => void, onShare: (survey: Survey) => void }> = ({ surveys, onNavigate, onShare }) => {
    return (
        <div>
            <h2>Painel de Pesquisas</h2>
            <button style={styles.button} onClick={() => onNavigate('creator', null)}>+ Criar Nova Pesquisa</button>
            <h3 className="mt-6 mb-2 text-xl font-bold">Pesquisas Disponíveis</h3>
            {surveys.length === 0 ? (
                <p className="text-slate-500">Nenhuma pesquisa criada ainda.</p>
            ) : (
                <ul style={styles.list}>
                    {surveys.map(survey => (
                        <li key={survey.id} style={styles.listItem}>
                            <span className="font-semibold">{survey.topic} {!survey.published && <span className="text-sm font-normal text-slate-500">(Rascunho)</span>}</span>
                            <div className="flex items-center gap-2">
                                <button style={styles.buttonSecondary} onClick={() => onNavigate('creator', survey)}>Editar</button>
                                <button style={styles.buttonSecondary} onClick={() => onNavigate('results', survey)}>Resultados</button>
                                {survey.published 
                                    ? <button style={styles.button} onClick={() => onNavigate('share', survey)}>Ver Link</button>
                                    : <button style={styles.button} onClick={() => onShare(survey)}>Compartilhar</button>
                                }
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
};

const Creator: React.FC<{ onSave: (survey: Survey) => void, onCancel: () => void, existingSurvey: Survey | null }> = ({ onSave, onCancel, existingSurvey }) => {
    const [topic, setTopic] = useState(existingSurvey?.topic || '');
    const [questions, setQuestions] = useState<SurveyQuestion[]>(existingSurvey?.questions || []);
    const [generating, setGenerating] = useState(false);
    
    // State for the new question form
    const [newQuestionText, setNewQuestionText] = useState('');
    const [newQuestionType, setNewQuestionType] = useState<SurveyQuestion['type']>('text');
    const [newQuestionOptions, setNewQuestionOptions] = useState('');

    const handleGenerate = async () => {
        if (!topic) return alert("Por favor, insira um tópico.");
        setGenerating(true);
        try {
            const newQuestions = await generateSurveyQuestions(topic);
            setQuestions(prev => [...prev, ...newQuestions]);
        } catch (error: any) {
            alert(`Falha ao gerar perguntas: ${error.message}`);
        } finally {
            setGenerating(false);
        }
    };
    
    const handleAddQuestion = () => {
        if (!newQuestionText) {
            alert("O texto da pergunta não pode estar vazio.");
            return;
        }
        const newQuestion: SurveyQuestion = {
            id: crypto.randomUUID(),
            text: newQuestionText,
            type: newQuestionType,
        };
        if (newQuestionType === 'multiple-choice') {
            const options = newQuestionOptions.split('\n').filter(opt => opt.trim() !== '');
            if (options.length < 2) {
                alert("Perguntas de múltipla escolha precisam de pelo menos 2 opções.");
                return;
            }
            newQuestion.options = options;
        }
        setQuestions([...questions, newQuestion]);
        // Reset form
        setNewQuestionText('');
        setNewQuestionType('text');
        setNewQuestionOptions('');
    };

    const handleDeleteQuestion = (id: string) => {
        setQuestions(questions.filter(q => q.id !== id));
    };
    
    const handleSave = () => {
        if (!topic || questions.length === 0) return alert("A pesquisa precisa de um tópico e pelo menos uma pergunta.");
        onSave({
            id: existingSurvey?.id || crypto.randomUUID(),
            topic,
            questions,
            createdAt: existingSurvey?.createdAt || Date.now(),
            published: existingSurvey?.published || false,
        });
    };

    return (
        <div>
            <h2>{existingSurvey ? 'Editar' : 'Criar'} Pesquisa</h2>
            <input type="text" value={topic} onChange={e => setTopic(e.target.value)} placeholder="Tópico da Pesquisa (ex: 'Atendimento ao Cliente')" style={styles.input} />
            
            <div className="my-4 p-4 border rounded-md">
                <h3 className="font-bold mb-2">Perguntas da Pesquisa</h3>
                {questions.length === 0 && <p className="text-slate-500 text-sm">Nenhuma pergunta adicionada ainda.</p>}
                {questions.map((q, i) => (
                    <div key={q.id} className="flex justify-between items-center p-2 border-b">
                        <div>
                           <strong className="mr-2">{i+1}.</strong>{q.text} <span className="text-xs bg-slate-200 text-slate-600 p-1 rounded">{q.type}</span>
                           {q.options && <ul className="list-disc pl-8 text-sm text-slate-600">{q.options.map((opt, j) => <li key={j}>{opt}</li>)}</ul>}
                        </div>
                        <button onClick={() => handleDeleteQuestion(q.id)} className="text-red-500 font-bold">X</button>
                    </div>
                ))}
            </div>

            <div className="my-4 p-4 border rounded-md bg-slate-100">
                <h3 className="font-bold mb-2">Adicionar Nova Pergunta</h3>
                <input type="text" value={newQuestionText} onChange={e => setNewQuestionText(e.target.value)} placeholder="Texto da Pergunta" style={styles.input} />
                <select value={newQuestionType} onChange={e => setNewQuestionType(e.target.value as SurveyQuestion['type'])} style={styles.input}>
                    <option value="text">Texto Aberto</option>
                    <option value="rating">Avaliação (Estrelas)</option>
                    <option value="scale">Escala (0-10)</option>
                    <option value="multiple-choice">Múltipla Escolha</option>
                </select>
                {newQuestionType === 'multiple-choice' && (
                    <textarea value={newQuestionOptions} onChange={e => setNewQuestionOptions(e.target.value)} placeholder="Digite uma opção por linha" style={styles.input} rows={4}></textarea>
                )}
                <button style={styles.button} onClick={handleAddQuestion}>+ Adicionar Pergunta</button>
                <span className="mx-2">ou</span>
                <button style={styles.buttonSecondary} onClick={handleGenerate} disabled={generating || !topic}>{generating ? 'Gerando...' : 'Sugerir com IA'}</button>
            </div>
            
            <div className="mt-6">
                <button style={styles.button} onClick={handleSave}>Salvar Pesquisa</button>
                <button style={styles.buttonSecondary} onClick={onCancel}>Cancelar</button>
            </div>
        </div>
    );
};

const SurveyTaker: React.FC<{ survey: Survey, onSubmit: (answers: Record<string, string | number>) => void, onCancel: () => void, collectorMode?: boolean }> = ({ survey, onSubmit, onCancel, collectorMode = false }) => {
    const [answers, setAnswers] = useState<Record<string, string | number>>({});

    const totalQuestions = survey.questions.length;
    const answeredCount = Object.keys(answers).length;
    const progressPercentage = totalQuestions > 0 ? (answeredCount / totalQuestions) * 100 : 0;

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (Object.keys(answers).length !== survey.questions.length) return alert("Por favor, responda todas as perguntas.");
        onSubmit(answers);
    };

    const handleAnswerChange = (questionId: string, value: string | number) => setAnswers(prev => ({ ...prev, [questionId]: value }));

    return (
        <div className={collectorMode ? 'p-4' : ''}>
            <h2 className="text-2xl font-bold mb-4">{survey.topic}</h2>
            
            <div className="my-4">
                <div style={styles.progressBarContainer}>
                    <div style={{ ...styles.progressBar, width: `${progressPercentage}%` }}></div>
                </div>
                <p style={{ textAlign: 'right', fontSize: '0.9em', color: '#666', marginTop: '4px' }}>
                    {answeredCount} de {totalQuestions} respondidas
                </p>
            </div>

            <form onSubmit={handleSubmit}>
                {survey.questions.map(q => (
                    <div key={q.id} style={styles.question}>
                        <label className="font-semibold block mb-2">{q.text}</label>
                        {q.type === 'text' && <textarea style={styles.input} onChange={e => handleAnswerChange(q.id, e.target.value)} required />}
                        {q.type === 'rating' && <div className="flex gap-2">{[1,2,3,4,5].map(n => <button type="button" key={n} onClick={() => handleAnswerChange(q.id, n)} style={answers[q.id] === n ? styles.activeButton : styles.button}>{n} ★</button>)}</div>}
                        {q.type === 'scale' && <div className="flex gap-1 flex-wrap">{[...Array(10).keys()].map(n => <button type="button" key={n+1} onClick={() => handleAnswerChange(q.id, n+1)} style={answers[q.id] === n+1 ? styles.activeButton : styles.button}>{n+1}</button>)}</div>}
                        {q.type === 'multiple-choice' && q.options?.map(opt => <div key={opt} className="flex items-center gap-2 my-1"><input type="radio" id={`${q.id}-${opt}`} name={q.id} value={opt} onChange={e => handleAnswerChange(q.id, e.target.value)} required /><label htmlFor={`${q.id}-${opt}`}>{opt}</label></div>)}
                    </div>
                ))}
                <button type="submit" style={styles.button}>Enviar</button>
                {!collectorMode && <button type="button" style={styles.buttonSecondary} onClick={onCancel}>Cancelar</button>}
            </form>
        </div>
    );
};

const Results: React.FC<{ survey: Survey, responses: SurveyResponse[], onBack: () => void }> = ({ survey, responses, onBack }) => {
    return (
        <div>
            <h2>Resultados para: {survey.topic}</h2>
            <p>Total de Respostas: {responses.length}</p>
             {survey.questions.map(q => (
                <div key={q.id} style={styles.questionResult}>
                    <strong>{q.text}</strong>
                    <ul className="list-disc pl-5 mt-2">
                        {responses.map(r => r.answers[q.id] != null && (
                            <li key={r.id} className="text-sm text-slate-600">
                                {String(r.answers[q.id])}
                                {r.location && (
                                    <span className="text-xs text-slate-400 ml-2" title={`Lat: ${r.location.latitude}, Lon: ${r.location.longitude}`}>
                                        📍 ({r.location.latitude.toFixed(2)}, {r.location.longitude.toFixed(2)})
                                    </span>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            ))}
            <button style={styles.button} onClick={onBack}>Voltar ao Painel</button>
        </div>
    );
};

const Share: React.FC<{ survey: Survey, adminKey: string, onBack: () => void }> = ({ survey, adminKey, onBack }) => {
    const surveyUrl = `${window.location.origin}?surveyId=${survey.id}&adminKey=${adminKey}`;
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(surveyUrl)}`;
    
    return (
        <div>
            <h2>Compartilhar Pesquisa: {survey.topic}</h2>
            <p className="my-2">Qualquer pessoa com este link ou QR Code poderá responder à pesquisa.</p>
            <div className="my-4 text-center">
                <img src={qrUrl} alt="QR Code da Pesquisa" className="inline-block border p-2 bg-white" />
            </div>
            <p>Ou compartilhe este link:</p>
            <input type="text" readOnly value={surveyUrl} style={styles.input} onFocus={e => e.target.select()} />
            <button style={styles.button} onClick={() => navigator.clipboard.writeText(surveyUrl)}>Copiar Link</button>
            <button style={styles.buttonSecondary} onClick={onBack}>Voltar</button>
        </div>
    );
};

const styles: { [key: string]: React.CSSProperties } = {
    container: { fontFamily: 'sans-serif', maxWidth: '800px', margin: '0 auto', padding: '20px' },
    header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #ccc', paddingBottom: '10px' },
    statusIndicators: { display: 'flex', alignItems: 'center', gap: '8px' },
    statusDot: { width: '12px', height: '12px', borderRadius: '50%' },
    main: { paddingTop: '20px' },
    loadingOverlay: { position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', backgroundColor: 'rgba(0,0,0,0.5)', color: 'white', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000, fontSize: '1.2em' },
    errorBanner: { backgroundColor: '#f8d7da', color: '#721c24', padding: '10px', borderRadius: '5px', marginBottom: '10px', display: 'flex', justifyContent: 'space-between' },
    list: { listStyle: 'none', padding: 0 },
    listItem: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px', border: '1px solid #eee', marginBottom: '5px', borderRadius: '5px' },
    button: { padding: '8px 12px', margin: '5px', border: '1px solid #ccc', borderRadius: '5px', cursor: 'pointer', backgroundColor: '#e0e0e0', fontWeight: 'bold' },
    activeButton: { padding: '8px 12px', margin: '5px', border: '1px solid #007bff', borderRadius: '5px', cursor: 'pointer', backgroundColor: '#007bff', color: 'white', fontWeight: 'bold' },
    buttonSecondary: { padding: '8px 12px', margin: '5px', backgroundColor: 'transparent', border: 'none', color: '#007bff', cursor: 'pointer', fontWeight: 'bold' },
    input: { width: '100%', padding: '10px', margin: '10px 0', boxSizing: 'border-box', border: '1px solid #ccc', borderRadius: '5px' },
    question: { margin: '20px 0', padding: '15px', backgroundColor: '#f9f9f9', borderRadius: '8px' },
    questionResult: { margin: '20px 0', padding: '10px', backgroundColor: '#f9f9f9', borderRadius: '5px' },
    progressBarContainer: {
        width: '100%',
        backgroundColor: '#e0e0e0',
        borderRadius: '8px',
        height: '12px',
        overflow: 'hidden',
    },
    progressBar: {
        height: '100%',
        backgroundColor: '#007bff',
        borderRadius: '8px',
        transition: 'width 0.4s ease-in-out',
    },
};

export default App;