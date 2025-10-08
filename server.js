const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const mongoose = require('mongoose');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);
const PORT = process.env.PORT || 3000;
const QUESTION_DURATION = 40000; // 40 segundos para responder
const SCOREBOARD_DURATION = 10000; // 10 segundos para ver o placar

// MANTENHA A SUA STRING DE CONEXÃO AQUI
const dbURI = "mongodb+srv://jenyffersouza611_db_user:2nu9ESVNRNihKu8z@cluster0.iobngzr.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0";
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

app.use(express.static('public'));
const games = {};

// Função que mostra os resultados da rodada e agenda a próxima
function showRoundResults(gameCode) {
    const game = games[gameCode];
    if (!game) return;

    // Garante que o timer principal da pergunta seja cancelado
    if (game.roundTimer) {
        clearTimeout(game.roundTimer);
    }

    const currentQuestion = game.quiz.questions[game.currentState.questionIndex];
    console.log(`Mostrando resultados para a pergunta ${game.currentState.questionIndex + 1}`);
    
    io.to(gameCode).emit('showResults', {
        correctAnswerIndex: currentQuestion.correctAnswer,
        players: game.players
    });

    // Agenda o início da próxima rodada após o tempo do placar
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
        io.to(gameCode).emit('gameEnd', game.players);
        delete games[gameCode];
        return;
    }

    const currentQuestion = game.quiz.questions[questionIndex];
    game.answeredPlayers = [];
    game.currentState.startTime = Date.now();
    
    // Envia a pergunta e a duração para o cliente
    io.to(gameCode).emit('nextQuestion', { question: currentQuestion, duration: QUESTION_DURATION });
    
    // Inicia o timer principal para o fim da rodada atual e guarda a referência
    game.roundTimer = setTimeout(() => {
        showRoundResults(gameCode);
    }, QUESTION_DURATION);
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
        
        game.answeredPlayers.push(socket.id);
        io.to(gameCode).emit('updateAnswerCount', game.answeredPlayers.length, game.players.length);
        
        const question = game.quiz.questions[game.currentState.questionIndex];
        if (answerIndex === question.correctAnswer) {
            const timeTaken = Date.now() - game.currentState.startTime;
            const points = Math.round((1 - (timeTaken / QUESTION_DURATION)) * 500) + 500;
            player.score += points;
        }

        if (game.players.length > 0 && game.answeredPlayers.length === game.players.length) {
            console.log(`Todos responderam! Finalizando a rodada do jogo ${gameCode} antecipadamente.`);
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