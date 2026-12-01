require('dotenv').config(); // Garanta que esta seja a PRIMEIRA linha
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const mongoose = require('mongoose');
const path = require('path');
const crypto = require('crypto');
const session = require('express-session');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);
const PORT = process.env.PORT || 3000;
const DEFAULT_QUESTION_SECONDS = 50; // usado quando o quiz não tem tempo configurado

// Tempo de cada pergunta (em ms) de acordo com a configuração do quiz
function getQuestionDuration(quiz) {
    const seconds = Number(quiz && quiz.timeLimit);
    return (seconds >= 5 && seconds <= 300 ? seconds : DEFAULT_QUESTION_SECONDS) * 1000;
}

const dbURI = process.env.DB_URI;
mongoose.connect(dbURI)
    .then(() => console.log('Conectado ao MongoDB com sucesso!'))
    .catch((err) => console.error('Erro ao conectar ao MongoDB:', err));

// --- MODELOS DO BANCO DE DADOS ---
const quizSchema = new mongoose.Schema({
    title: String,
    timeLimit: { type: Number, default: DEFAULT_QUESTION_SECONDS }, // segundos por pergunta
    questions: [{
        title: String,
        options: [String],
        correctAnswer: Number,
        comment: { type: String, default: '' },
        questionType: { type: String, default: 'multiple_choice' }
    }]
});
const Quiz = mongoose.model('Quiz', quizSchema);

const gameSessionSchema = new mongoose.Schema({
    quizId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz' },
    playedAt: { type: Date, default: Date.now },
    playerCount: Number
});
const GameSession = mongoose.model('GameSession', gameSessionSchema);

const questionStatSchema = new mongoose.Schema({
    quizId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz' },
    questionIndex: Number,
    gameResults: [{
        totalAnswers: Number,
        incorrectAnswers: Number
    }]
});
const QuestionStat = mongoose.model('QuestionStat', questionStatSchema);

// --- CONFIGURAÇÃO DE SESSÃO E MIDDLEWARES ---
app.use(session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: true,
    cookie: { secure: 'auto' }
}));

app.use(express.urlencoded({ extended: true }));


// =================================================================
// ROTAS ESPECÍFICAS (DEVEM VIR ANTES DE 'express.static')
// =================================================================
app.post('/login', (req, res) => {
    const { password } = req.body;
    if (password === process.env.ADMIN_PASSWORD) {
        req.session.isAdmin = true;
        res.redirect('/admin-panel.html');
    } else {
        res.redirect('/login.html?error=1');
    }
});

app.get('/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) { return console.error("Erro ao fazer logout:", err); }
        res.redirect('/');
    });
});

function isAdmin(req, res, next) {
    if (req.session.isAdmin) { return next(); }
    res.redirect('/login.html');
}

app.get('/admin-panel.html', isAdmin, (req, res) => { res.sendFile(path.join(__dirname, 'public', 'admin-panel.html')); });
app.get('/admin.html', isAdmin, (req, res) => { res.sendFile(path.join(__dirname, 'public', 'admin.html')); });

// ROTA DA API DE ESTATÍSTICAS (NO LUGAR CORRETO)
app.get('/api/quiz/:quizId/stats', isAdmin, async (req, res) => {
    try {
        const quizId = req.params.quizId;
        const playCount = await GameSession.countDocuments({ quizId: quizId });
        const questionStats = await QuestionStat.find({ quizId: quizId });
        const quiz = await Quiz.findById(quizId);
        
        const formattedStats = quiz.questions.map((question, index) => {
            const stat = questionStats.find(s => s.questionIndex === index);
            if (!stat || stat.gameResults.length === 0) {
                return { questionTitle: question.title, averageErrorRate: '0.0' };
            }
            const sumOfErrorRates = stat.gameResults.reduce((sum, result) => {
                const errorRateForGame = (result.incorrectAnswers / result.totalAnswers) * 100;
                return sum + errorRateForGame;
            }, 0);
            const averageErrorRate = sumOfErrorRates / stat.gameResults.length;
            return {
                questionTitle: question.title,
                averageErrorRate: averageErrorRate.toFixed(1)
            };
        });

        res.json({
            playCount: playCount,
            stats: formattedStats
        });

    } catch (err) {
        res.status(500).json({ error: "Erro ao buscar estatísticas." });
    }
});
// =================================================================


// SERVE ARQUIVOS ESTÁTICOS (DEVE VIR DEPOIS DAS ROTAS ESPECÍFICAS)
app.use(express.static('public'));


// --- LÓGICA DO JOGO E SOCKET.IO ---
const games = {};

async function showRoundResults(gameCode) {
    const game = games[gameCode];
    if (!game || game.phase !== 'question') return; // evita mostrar o resultado duas vezes
    game.phase = 'results';
    if (game.roundTimer) { clearTimeout(game.roundTimer); }

    const currentQuestion = game.quiz.questions[game.currentState.questionIndex];
    
    const correctCount = game.answeredPlayers.filter(pId => {
        const player = game.players.find(p => p.id === pId);
        return player && player.lastScoreIncrease > 0; 
    }).length;
    
    const incorrectCount = game.answeredPlayers.length - correctCount;
    const totalAnswers = game.answeredPlayers.length;

    if (totalAnswers > 0) {
        await QuestionStat.findOneAndUpdate(
            { quizId: game.quiz._id, questionIndex: game.currentState.questionIndex },
            { $push: { gameResults: { totalAnswers: totalAnswers, incorrectAnswers: incorrectCount } } },
            { upsert: true }
        );
    }

    io.to(gameCode).emit('showResults', {
        correctAnswerIndex: currentQuestion.correctAnswer,
        comment: currentQuestion.comment || '',
        players: game.players
    });

    // O jogo fica pausado aqui até o apresentador clicar em "Próxima pergunta"
    const isLastQuestion = game.currentState.questionIndex >= game.quiz.questions.length - 1;
    io.to(game.hostId).emit('waitingForHost', { isLastQuestion });
}

function handleGameRound(gameCode) {
    const game = games[gameCode];
    if (!game) return;
    const questionIndex = game.currentState.questionIndex;
    if (questionIndex >= game.quiz.questions.length) {
        const session = new GameSession({
            quizId: game.quiz._id,
            playerCount: game.players.length
        });
        session.save();
        
        io.to(gameCode).emit('gameEnd', game.players);
        delete games[gameCode];
        return;
    }
    const currentQuestion = game.quiz.questions[questionIndex];
    game.answeredPlayers = [];
    game.phase = 'question';
    game.currentState.startTime = Date.now();
    const { title, options, questionType } = currentQuestion;
    const duration = getQuestionDuration(game.quiz);
    io.to(gameCode).emit('nextQuestion', { question: { title, options, questionType }, duration });
    game.roundTimer = setTimeout(() => { showRoundResults(gameCode); }, duration);
}

io.on('connection', (socket) => {
    console.log('Um novo usuário se conectou!', socket.id);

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

    socket.on('startGameFromDB', async (quizId) => {
        try {
            const quiz = await Quiz.findById(quizId);
            if (quiz) {
                const gameCode = Math.floor(10000 + Math.random() * 90000).toString();
                games[gameCode] = {
                    quiz: quiz.toObject(), players: [], hostId: socket.id,
                    currentState: { questionIndex: -1 }, 
                    answeredPlayers: [], roundTimer: null, phase: 'lobby',
                    hostKey: crypto.randomBytes(16).toString('hex') // identifica o apresentador mesmo se a conexão cair
                };
                socket.join(gameCode);
                socket.emit('quizCreated', gameCode, games[gameCode].hostKey);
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
    
    // Apresentador libera a próxima pergunta (ou o resultado final)
    // Apresentador reconectou (o socket.id muda a cada reconexão)
    socket.on('hostRejoin', ({ gameCode, hostKey } = {}) => {
        const game = games[gameCode];
        if (!game || game.hostKey !== hostKey) { return; }
        game.hostId = socket.id;
        socket.join(gameCode);
        console.log(`Apresentador reconectado ao jogo ${gameCode}`);
        if (game.phase === 'results') {
            const isLastQuestion = game.currentState.questionIndex >= game.quiz.questions.length - 1;
            socket.emit('waitingForHost', { isLastQuestion });
        }
    });

    socket.on('nextQuestionRequest', ({ gameCode, hostKey } = {}) => {
        const game = games[gameCode];
        let problem = null;
        if (!game) problem = 'Jogo não encontrado (o servidor pode ter reiniciado).';
        else if (game.hostKey !== hostKey) problem = 'Este painel não é o apresentador deste jogo.';
        else if (game.phase !== 'results') problem = null; // clique duplicado: ignora sem erro
        if (problem) {
            console.log(`Próxima pergunta recusada (${gameCode}): ${problem}`);
            socket.emit('nextQuestionError', problem);
            return;
        }
        if (game.phase !== 'results') { return; }
        game.hostId = socket.id;
        game.phase = 'transition';
        game.currentState.questionIndex++;
        handleGameRound(gameCode);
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
        if (!game || game.phase !== 'question') return; // ignora respostas fora do tempo
        const player = game.players.find(p => p.id === socket.id);
        if (!player || game.answeredPlayers.includes(socket.id)) { return; }
        
        player.lastScoreIncrease = 0;
        game.answeredPlayers.push(socket.id);
        io.to(gameCode).emit('updateAnswerCount', game.answeredPlayers.length, game.players.length);
        
        const question = game.quiz.questions[game.currentState.questionIndex];
        if (answerIndex === question.correctAnswer) {
            const timeTaken = Date.now() - game.currentState.startTime;
            const duration = getQuestionDuration(game.quiz);
            const points = Math.max(500, Math.round((1 - (timeTaken / duration)) * 500) + 500);
            player.score += points;
            player.lastScoreIncrease = points;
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