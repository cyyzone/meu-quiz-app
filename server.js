require('dotenv').config(); // Carrega variáveis de ambiente do .env
const express = require('express'); 
const http = require('http');
const socketIo = require('socket.io');
const mongoose = require('mongoose');
const path = require('path');
const session = require('express-session'); // Importa a biblioteca de sessão

const app = express();
const server = http.createServer(app);
const io = socketIo(server);
const PORT = process.env.PORT || 3000;
const QUESTION_DURATION = 50000;
const SCOREBOARD_DURATION = 15000;

const dbURI = process.env.DB_URI;
mongoose.connect(dbURI)
    .then(() => console.log('Conectado ao MongoDB com sucesso!'))
    .catch((err) => console.error('Erro ao conectar ao MongoDB:', err));

const quizSchema = new mongoose.Schema({
    title: String,
    questions: [{
        title: String,
        options: [String],
        correctAnswer: Number,
        questionType: { type: String, default: 'multiple_choice' }
    }]
});
const Quiz = mongoose.model('Quiz', quizSchema);

// NOVO SCHEMA 1: Guarda o registro de cada partida jogada
const gameSessionSchema = new mongoose.Schema({
    quizId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz' }, // Referência ao quiz que foi jogado
    playedAt: { type: Date, default: Date.now }, // Data em que foi jogado
    playerCount: Number // Quantos jogadores participaram
});
const GameSession = mongoose.model('GameSession', gameSessionSchema);


// NOVO SCHEMA 2: Guarda as estatísticas de cada pergunta individualmente
const questionStatSchema = new mongoose.Schema({
    quizId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz' },
    questionIndex: Number,
    // Agora guardamos um array com o resultado de cada partida
    gameResults: [{
        totalAnswers: Number,
        incorrectAnswers: Number
    }]
});
const QuestionStat = mongoose.model('QuestionStat', questionStatSchema);

// --- CONFIGURAÇÃO DE LOGIN E SESSÃO ---
app.use(session({
    secret: process.env.SESSION_SECRET, // Usa o segredo do .env
    resave: false,
    saveUninitialized: true,
    cookie: { secure: 'auto' } // 'auto' funciona bem para Render (HTTPS) e localhost (HTTP)
}));

// Middleware para processar dados de formulário (necessário para o login)
app.use(express.urlencoded({ extended: true }));

// Rota para processar a tentativa de login do formulário
app.post('/login', (req, res) => {
    const { password } = req.body;
    if (password === process.env.ADMIN_PASSWORD) {
        req.session.isAdmin = true; // Marca a sessão como "admin" se a senha estiver correta
        res.redirect('/admin-panel.html'); // Redireciona para o painel
    } else {
        res.redirect('/login.html?error=1'); // Redireciona de volta com um erro
    }
});

// Middleware de segurança: a função "gatekeeper"
function isAdmin(req, res, next) {
    if (req.session.isAdmin) {
        return next(); // Se for admin, permite o acesso
    }
    res.redirect('/login.html'); // Se não for, envia para a página de login
}

// Protege as rotas do admin com o middleware "isAdmin"
app.get('/admin-panel.html', isAdmin, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin-panel.html'));
});

app.get('/admin.html', isAdmin, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Serve todos os outros arquivos estáticos da pasta 'public'
app.use(express.static('public'));

// NOVA ROTA DE API PARA BUSCAR ESTATÍSTICAS
// Em server.js, substitua a rota da API de estatísticas

app.get('/api/quiz/:quizId/stats', isAdmin, async (req, res) => {
    try {
        const quizId = req.params.quizId;
        const playCount = await GameSession.countDocuments({ quizId: quizId });
        const questionStats = await QuestionStat.find({ quizId: quizId });
        const quiz = await Quiz.findById(quizId);
        
        // --- NOVA LÓGICA DE CÁLCULO DA MÉDIA ---
        const formattedStats = quiz.questions.map((question, index) => {
            const stat = questionStats.find(s => s.questionIndex === index);
            
            if (!stat || stat.gameResults.length === 0) {
                return { questionTitle: question.title, averageErrorRate: '0.0' };
            }

            // 1. Calcula o percentual de erro para cada partida e soma tudo
            const sumOfErrorRates = stat.gameResults.reduce((sum, result) => {
                const errorRateForGame = (result.incorrectAnswers / result.totalAnswers) * 100;
                return sum + errorRateForGame;
            }, 0);

            // 2. Tira a média
            const averageErrorRate = sumOfErrorRates / stat.gameResults.length;

            return {
                questionTitle: question.title,
                averageErrorRate: averageErrorRate.toFixed(1)
            };
        });
        // --- FIM DA NOVA LÓGICA ---

        res.json({
            playCount: playCount,
            stats: formattedStats
        });

    } catch (err) {
        res.status(500).json({ error: "Erro ao buscar estatísticas." });
    }
});

const games = {};

// Função que mostra os resultados da rodada e agenda a próxima
// Em server.js, substitua a função showRoundResults inteira
async function showRoundResults(gameCode) {
    const game = games[gameCode];
    if (!game) return;

    if (game.roundTimer) {
        clearTimeout(game.roundTimer);
    }

    const currentQuestion = game.quiz.questions[game.currentState.questionIndex];
    
    // --- NOVA LÓGICA DE REGISTRO DE ESTATÍSTICAS ---
    const correctCount = game.answeredPlayers.filter(pId => {
        const player = game.players.find(p => p.id === pId);
        return player && player.lastScoreIncrease > 0; 
    }).length;
    
    const incorrectCount = game.answeredPlayers.length - correctCount;
    const totalAnswers = game.answeredPlayers.length;

    // Só registra se alguém respondeu
    if (totalAnswers > 0) {
        // Adiciona um novo objeto de resultado ao array 'gameResults'
        await QuestionStat.findOneAndUpdate(
            { quizId: game.quiz._id, questionIndex: game.currentState.questionIndex },
            { 
                $push: { // O comando '$push' adiciona um item a um array
                    gameResults: { 
                        totalAnswers: totalAnswers,
                        incorrectAnswers: incorrectCount 
                    }
                } 
            },
            { upsert: true }
        );
    }
    // --- FIM DA NOVA LÓGICA ---

    io.to(gameCode).emit('showResults', {
        correctAnswerIndex: currentQuestion.correctAnswer,
        players: game.players
    });

    game.nextRoundTimer = setTimeout(() => {
        game.currentState.questionIndex++;
        handleGameRound(gameCode);
    }, SCOREBOARD_DURATION);
}

// Função que controla o ciclo de uma rodada de pergunta
function handleGameRound(gameCode) {
    const game = games[gameCode];
    if (!game) return;
    const questionIndex = game.currentState.questionIndex;
   if (questionIndex >= game.quiz.questions.length) {
    // --- LÓGICA DE REGISTRO DE SESSÃO ---
    const session = new GameSession({
        quizId: game.quiz._id,
        playerCount: game.players.length
    });
    session.save(); // Salva a sessão no DB
    // --- FIM DA LÓGICA ---
    
    io.to(gameCode).emit('gameEnd', game.players);
    delete games[gameCode];
    return;
}
    const currentQuestion = game.quiz.questions[questionIndex];
    game.answeredPlayers = [];
    game.currentState.startTime = Date.now();
    io.to(gameCode).emit('nextQuestion', { question: currentQuestion, duration: QUESTION_DURATION });
    game.roundTimer = setTimeout(() => { showRoundResults(gameCode); }, QUESTION_DURATION);
}

io.on('connection', (socket) => {
    console.log('Um novo usuário se conectou!', socket.id);

    // --- GERENCIAMENTO DE QUIZZES (CRUD) ---
    socket.on('createQuiz', async (quizData) => {
        try {
            const newQuiz = new Quiz(quizData);
            await newQuiz.save();
            socket.emit('quizSavedSuccessfully');
        } catch (err) { console.error('Erro ao salvar o quiz:', err); }
    });

    socket.on('updateQuiz', async ({ quizId, quizData }) => {
        try {
            await Quiz.findByIdAndUpdate(quizId, quizData);
            socket.emit('quizSavedSuccessfully');
        } catch (err) { console.error('Erro ao atualizar o quiz:', err); }
    });

    socket.on('deleteQuiz', async (quizId) => {
        try {
            await Quiz.findByIdAndDelete(quizId);
            const quizzes = await Quiz.find({}, 'title');
            io.emit('savedQuizzesList', quizzes);
        } catch (err) { console.error('Erro ao excluir o quiz:', err); }
    });

    socket.on('getQuizForEdit', async (quizId) => {
        try {
            const quiz = await Quiz.findById(quizId);
            socket.emit('quizDataForEdit', quiz);
        } catch (err) { console.error('Erro ao buscar quiz para edição:', err); }
    });
    
    socket.on('getSavedQuizzes', async () => {
        try {
            const quizzes = await Quiz.find({}, 'title');
            socket.emit('savedQuizzesList', quizzes);
        } catch (err) { console.error("Erro ao buscar quizzes salvos:", err); }
    });

    // --- LÓGICA DE JOGO ---
    socket.on('startGameFromDB', async (quizId) => {
        try {
            const quiz = await Quiz.findById(quizId);
            if (quiz) {
                const gameCode = Math.floor(10000 + Math.random() * 90000).toString();
                games[gameCode] = {
                    quiz: quiz.toObject(),
                    players: [],
                    hostId: socket.id,
                    currentState: { questionIndex: -1 }, 
                    answeredPlayers: [],
                    roundTimer: null,
                    nextRoundTimer: null
                };
                socket.join(gameCode);
                socket.emit('quizCreated', gameCode);
            }
        } catch (err) { console.error("Erro ao iniciar jogo a partir do DB:", err); }
    });

    socket.on('startGame', (gameCode) => {
        const game = games[gameCode];
        if (game && game.hostId === socket.id) {
            if (game.currentState.questionIndex !== -1) { return; }
            io.to(gameCode).emit('gameStarted');
            game.currentState.questionIndex = 0;
            setTimeout(() => {
                handleGameRound(gameCode);
            }, 100);
        }
    });
    
    socket.on('joinGame', ({ gameCode, nickname }) => {
        if (games[gameCode]) {
            const game = games[gameCode];
            socket.join(gameCode);
            game.players.push({ id: socket.id, name: nickname, score: 0 });
            socket.emit('joinSuccess', { gameCode, players: game.players });
            socket.to(gameCode).emit('updatePlayerList', game.players);
        } else {
            socket.emit('joinError', 'Código do jogo não encontrado.');
        }
    });
    
    socket.on('playerRejoin', ({ gameCode, nickname }) => {
        const game = games[gameCode];
        if (game) {
            let player = game.players.find(p => p.name === nickname);
            if (!player) {
                player = { id: socket.id, name: nickname, score: 0 };
                game.players.push(player);
                io.to(gameCode).emit('updatePlayerList', game.players);
            } else {
                player.id = socket.id;
            }
            socket.join(gameCode);
        }
    });
    

socket.on('submitAnswer', ({ gameCode, answerIndex }) => {
    const game = games[gameCode];
    if (!game) return;
    const player = game.players.find(p => p.id === socket.id);
    if (!player || game.answeredPlayers.includes(socket.id)) { return; }
    
    player.lastScoreIncrease = 0; // Reseta o marcador
    game.answeredPlayers.push(socket.id);
    io.to(gameCode).emit('updateAnswerCount', game.answeredPlayers.length, game.players.length);
    
    const question = game.quiz.questions[game.currentState.questionIndex];
    if (answerIndex === question.correctAnswer) {
        const timeTaken = Date.now() - game.currentState.startTime;
        const points = Math.round((1 - (timeTaken / QUESTION_DURATION)) * 500) + 500;
        player.score += points;
        player.lastScoreIncrease = points; // Marca que o jogador ganhou pontos
    }

    if (game.players.length > 0 && game.answeredPlayers.length === game.players.length) {
        showRoundResults(gameCode);
    }
});

    socket.on('disconnect', () => {
        for (const gameCode in games) {
            const game = games[gameCode];
            const playerIndex = game.players.findIndex(p => p.id === socket.id);
            if (playerIndex !== -1) {
                game.players.splice(playerIndex, 1);
                io.to(gameCode).emit('updatePlayerList', game.players);
                break;
            }
        }
    });
});

server.listen(PORT, () => {
    console.log(`Servidor rodando na porta http://localhost:${PORT}`);
});