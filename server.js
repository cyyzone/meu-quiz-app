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
// Os jogos ficam na memória do servidor. Cada jogador é identificado pelo NOME
// (e não pelo socket.id, que muda a cada reconexão), então quem cai e volta
// mantém a pontuação.
const games = {};
const ENDED_GAME_TTL = 30 * 60 * 1000; // jogo encerrado fica disponível 30 min para quem reconectar

function normalizeName(name) {
    return String(name || '').trim().toLowerCase();
}

function findPlayerByName(game, name) {
    const key = normalizeName(name);
    return game.players.find(p => normalizeName(p.name) === key);
}

// Lista enviada para as telas (sem dados internos)
function publicPlayers(game) {
    return game.players.map(p => ({ name: p.name, score: p.score, connected: p.connected }));
}

function connectedCount(game) {
    return game.players.filter(p => p.connected).length;
}

function publicQuestion(question) {
    const { title, options, questionType } = question;
    return { title, options, questionType };
}

function broadcastPlayers(gameCode) {
    const game = games[gameCode];
    if (!game) return;
    io.to(gameCode).emit('updatePlayerList', publicPlayers(game));
    if (game.phase === 'question') {
        io.to(gameCode).emit('updateAnswerCount', game.answeredNames.length, connectedCount(game));
    }
}

function resultsPayload(game) {
    const question = game.quiz.questions[game.currentState.questionIndex];
    return {
        correctAnswerIndex: question.correctAnswer,
        comment: question.comment || '',
        players: publicPlayers(game),
        isLastQuestion: game.currentState.questionIndex >= game.quiz.questions.length - 1
    };
}

// Estado atual do jogo para alguém que acabou de (re)conectar
function stateFor(game, playerName = null) {
    const player = playerName ? findPlayerByName(game, playerName) : null;
    const base = { phase: game.phase, gameCode: game.code, players: publicPlayers(game) };

    if (game.phase === 'question' || game.phase === 'results') {
        const question = game.quiz.questions[game.currentState.questionIndex];
        base.question = publicQuestion(question);
        base.questionNumber = game.currentState.questionIndex + 1;
        base.totalQuestions = game.quiz.questions.length;
        base.selectedAnswerIndex = player && player.answerIndex !== undefined ? player.answerIndex : null;
    }
    if (game.phase === 'question') {
        const elapsed = Date.now() - game.currentState.startTime;
        base.remaining = Math.max(0, game.currentState.duration - elapsed);
        base.answeredCount = game.answeredNames.length;
        base.connectedCount = connectedCount(game);
    }
    if (game.phase === 'results') {
        Object.assign(base, resultsPayload(game));
    }
    return base;
}

async function showRoundResults(gameCode) {
    const game = games[gameCode];
    if (!game || game.phase !== 'question') return; // evita mostrar o resultado duas vezes
    game.phase = 'results';
    if (game.roundTimer) { clearTimeout(game.roundTimer); }

    const totalAnswers = game.answeredNames.length;
    const correctCount = game.answeredNames.filter(name => {
        const player = findPlayerByName(game, name);
        return player && player.lastScoreIncrease > 0;
    }).length;
    const incorrectCount = totalAnswers - correctCount;

    if (totalAnswers > 0) {
        try {
            await QuestionStat.findOneAndUpdate(
                { quizId: game.quiz._id, questionIndex: game.currentState.questionIndex },
                { $push: { gameResults: { totalAnswers: totalAnswers, incorrectAnswers: incorrectCount } } },
                { upsert: true }
            );
        } catch (err) { console.error('Erro ao salvar estatística da pergunta:', err); }
    }

    // O jogo fica pausado aqui até o apresentador clicar em "Próxima pergunta"
    io.to(gameCode).emit('showResults', resultsPayload(game));
}

function handleGameRound(gameCode) {
    const game = games[gameCode];
    if (!game) return;
    const questionIndex = game.currentState.questionIndex;

    if (questionIndex >= game.quiz.questions.length) {
        game.phase = 'ended';
        new GameSession({ quizId: game.quiz._id, playerCount: game.players.length })
            .save()
            .catch(err => console.error('Erro ao salvar sessão do jogo:', err));
        io.to(gameCode).emit('gameEnd', publicPlayers(game));
        setTimeout(() => { delete games[gameCode]; }, ENDED_GAME_TTL);
        return;
    }

    const currentQuestion = game.quiz.questions[questionIndex];
    game.answeredNames = [];
    game.players.forEach(p => { p.lastScoreIncrease = 0; delete p.answerIndex; });
    game.phase = 'question';
    game.currentState.startTime = Date.now();
    game.currentState.duration = getQuestionDuration(game.quiz);

    io.to(gameCode).emit('nextQuestion', {
        question: publicQuestion(currentQuestion),
        duration: game.currentState.duration,
        questionNumber: questionIndex + 1,
        totalQuestions: game.quiz.questions.length,
        connectedCount: connectedCount(game)
    });
    game.roundTimer = setTimeout(() => { showRoundResults(gameCode); }, game.currentState.duration);
}

// Coloca o jogador (novo ou que voltou) na partida e devolve o objeto dele
function attachPlayer(game, socket, nickname) {
    let player = findPlayerByName(game, nickname);
    if (player) {
        player.id = socket.id;
        player.connected = true;
    } else {
        player = { id: socket.id, name: String(nickname).trim(), score: 0, lastScoreIncrease: 0, connected: true };
        game.players.push(player);
    }
    socket.join(game.code);
    socket.data.gameCode = game.code;
    socket.data.playerName = player.name;
    return player;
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
                let gameCode;
                do { gameCode = Math.floor(10000 + Math.random() * 90000).toString(); } while (games[gameCode]);
                games[gameCode] = {
                    code: gameCode,
                    quiz: quiz.toObject(), players: [], hostId: socket.id,
                    currentState: { questionIndex: -1 },
                    answeredNames: [], roundTimer: null, phase: 'lobby',
                    hostKey: crypto.randomBytes(16).toString('hex') // identifica o apresentador mesmo se a conexão cair
                };
                socket.join(gameCode);
                socket.emit('quizCreated', gameCode, games[gameCode].hostKey);
            }
        } catch (err) { console.error("Erro ao iniciar jogo a partir do DB:", err); }
    });

    socket.on('startGame', (payload) => {
        // aceita o formato antigo (só o código) e o novo ({ gameCode, hostKey })
        const { gameCode, hostKey } = typeof payload === 'object' && payload ? payload : { gameCode: payload };
        const game = games[gameCode];
        if (!game || game.phase !== 'lobby') { return; }
        if (game.hostKey !== hostKey && game.hostId !== socket.id) { return; }
        game.hostId = socket.id;
        game.phase = 'transition';
        io.to(gameCode).emit('gameStarted');
        game.currentState.questionIndex = 0;
        setTimeout(() => { handleGameRound(gameCode); }, 100);
    });

    // Apresentador reconectou ou recarregou a página: volta a controlar o jogo
    socket.on('hostRejoin', ({ gameCode, hostKey } = {}) => {
        const game = games[gameCode];
        if (!game || game.hostKey !== hostKey) {
            socket.emit('hostGameNotFound');
            return;
        }
        game.hostId = socket.id;
        socket.join(gameCode);
        console.log(`Apresentador reconectado ao jogo ${gameCode}`);
        socket.emit('hostState', stateFor(game));
    });

    // Apresentador libera a próxima pergunta (ou o resultado final)
    socket.on('nextQuestionRequest', ({ gameCode, hostKey } = {}) => {
        const game = games[gameCode];
        let problem = null;
        if (!game) problem = 'Jogo não encontrado (o servidor pode ter reiniciado).';
        else if (game.hostKey !== hostKey) problem = 'Este painel não é o apresentador deste jogo.';
        if (problem) {
            console.log(`Próxima pergunta recusada (${gameCode}): ${problem}`);
            socket.emit('nextQuestionError', problem);
            return;
        }
        if (game.phase !== 'results') { return; } // clique duplicado: ignora
        game.hostId = socket.id;
        game.phase = 'transition';
        game.currentState.questionIndex++;
        handleGameRound(gameCode);
    });

    // Apresentador encerra (ou cancela) o jogo a qualquer momento
    socket.on('endGame', ({ gameCode, hostKey } = {}) => {
        const game = games[gameCode];
        if (!game || game.hostKey !== hostKey) { return; }
        if (game.roundTimer) { clearTimeout(game.roundTimer); }
        socket.leave(gameCode); // o painel já volta para a lista de quizzes sozinho
        if (game.phase === 'lobby' || game.phase === 'ended') {
            io.to(gameCode).emit('gameCancelled');
        } else {
            // Partida em andamento: jogadores veem o placar final
            io.to(gameCode).emit('gameEnd', publicPlayers(game));
        }
        console.log(`Jogo ${gameCode} encerrado pelo apresentador`);
        delete games[gameCode];
    });

    // Entrada pela tela "join" (primeira vez ou voltando depois de fechar a aba)
    socket.on('joinGame', ({ gameCode, nickname } = {}) => {
        const game = games[gameCode];
        const name = String(nickname || '').trim();
        if (!game || game.phase === 'ended') {
            socket.emit('joinError', 'Código do jogo não encontrado.');
            return;
        }
        if (!name) {
            socket.emit('joinError', 'Digite um apelido.');
            return;
        }
        const existing = findPlayerByName(game, name);
        if (existing && existing.connected) {
            socket.emit('joinError', 'Já existe um jogador conectado com esse apelido. Se for você, aguarde alguns segundos e tente de novo, ou escolha outro apelido.');
            return;
        }
        const player = attachPlayer(game, socket, name);
        socket.emit('joinSuccess', {
            gameCode,
            nickname: player.name,
            players: publicPlayers(game),
            started: game.phase !== 'lobby',
            rejoined: !!existing
        });
        broadcastPlayers(gameCode);
    });

    // Página do lobby/jogo (re)conectou: devolve o jogador ao ponto atual da partida
    socket.on('playerRejoin', ({ gameCode, nickname } = {}) => {
        const game = games[gameCode];
        if (!game || !nickname) {
            socket.emit('gameNotFound');
            return;
        }
        attachPlayer(game, socket, nickname);
        socket.emit('syncState', stateFor(game, nickname));
        broadcastPlayers(gameCode);
    });

    socket.on('submitAnswer', ({ gameCode, answerIndex } = {}) => {
        const game = games[gameCode];
        if (!game || game.phase !== 'question') return; // ignora respostas fora do tempo
        const player = game.players.find(p => p.id === socket.id);
        if (!player || game.answeredNames.includes(normalizeName(player.name))) { return; }

        game.answeredNames.push(normalizeName(player.name));
        player.answerIndex = answerIndex;
        player.lastScoreIncrease = 0;

        const question = game.quiz.questions[game.currentState.questionIndex];
        if (answerIndex === question.correctAnswer) {
            const timeTaken = Date.now() - game.currentState.startTime;
            const duration = game.currentState.duration;
            const points = Math.max(500, Math.round((1 - (timeTaken / duration)) * 500) + 500);
            player.score += points;
            player.lastScoreIncrease = points;
        }

        io.to(gameCode).emit('updateAnswerCount', game.answeredNames.length, connectedCount(game));
        const allAnswered = game.players.filter(p => p.connected)
            .every(p => game.answeredNames.includes(normalizeName(p.name)));
        if (allAnswered) {
            showRoundResults(gameCode);
        }
    });

    socket.on('disconnect', () => {
        const { gameCode, playerName } = socket.data || {};
        const game = games[gameCode];
        if (!game || !playerName) return;
        const player = findPlayerByName(game, playerName);
        // Só marca offline se este era o socket atual do jogador
        // (ao trocar de página, a conexão nova pode chegar antes da antiga cair)
        if (!player || player.id !== socket.id) return;
        player.connected = false;
        broadcastPlayers(gameCode);
        // Se todos que ainda estão conectados já responderam, não precisa esperar o tempo acabar
        if (game.phase === 'question' && connectedCount(game) > 0) {
            const allAnswered = game.players.filter(p => p.connected)
                .every(p => game.answeredNames.includes(normalizeName(p.name)));
            if (allAnswered) showRoundResults(gameCode);
        }
    });
});

server.listen(PORT, () => {
    console.log(`Servidor rodando na porta http://localhost:${PORT}`);
});