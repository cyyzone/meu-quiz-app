const socket = io();

// Visões da Página
const quizListView = document.getElementById('quiz-list-view');
const gameLobbyView = document.getElementById('game-lobby-view');
const adminGameView = document.getElementById('admin-game-view');

// Elementos do Lobby
const gameLinkInput = document.getElementById('game-link-input');
const playerList = document.getElementById('admin-player-list');
const startGameBtn = document.getElementById('start-game-btn');

// Elementos do Jogo (Tela do Apresentador)
const questionTitle = document.getElementById('admin-question-title');
const answerCount = document.getElementById('admin-answer-count');
const optionsContainer = document.getElementById('admin-options-container');
const answerRevealView = document.getElementById('admin-answer-reveal-view');
const correctAnswerText = document.getElementById('correct-answer-text');
const resultsView = document.getElementById('admin-results-view');
const scoreboard = document.getElementById('admin-scoreboard');
const gameOverView = document.getElementById('admin-game-over-view');
const winnerName = document.getElementById('admin-winner-name');
const finalScoreboard = document.getElementById('admin-final-scoreboard');

const nextQuestionBtn = document.getElementById('next-question-btn');

let currentAdminGameCode = '';
let currentHostKey = '';
let currentQuestionData = null;

// --- FLUXO INICIAL E GERENCIAMENTO DE QUIZZES ---
socket.emit('getSavedQuizzes');

socket.on('savedQuizzesList', (quizzes) => {
    const quizListContainer = document.getElementById('quiz-list-container');
    quizListContainer.innerHTML = '';
    if (!quizzes || quizzes.length === 0) {
        quizListContainer.innerHTML = '<p>Nenhum quiz salvo ainda. Crie um!</p>';
        return;
    }
    quizzes.forEach(quiz => {
    const quizItem = document.createElement('div');
    quizItem.classList.add('quiz-item'); 
    quizItem.innerHTML = `
    <h3>${quiz.title}</h3>
    <div class="quiz-item-buttons">
        <button class="button start-quiz-btn" data-quiz-id="${quiz._id}">Iniciar</button>
        <button class="button edit-quiz-btn" data-quiz-id="${quiz._id}">Editar</button>
        <button class="button delete-quiz-btn" data-quiz-id="${quiz._id}">Excluir</button>
        <a href="/analytics.html?quizId=${quiz._id}" class="button">Estatísticas</a>
    </div>
`;
    quizListContainer.appendChild(quizItem);
});

    document.querySelectorAll('.start-quiz-btn').forEach(button => button.addEventListener('click', (event) => socket.emit('startGameFromDB', event.target.dataset.quizId)));
    document.querySelectorAll('.edit-quiz-btn').forEach(button => button.addEventListener('click', (event) => { window.location.href = `/admin.html?edit=${event.target.dataset.quizId}`; }));
    document.querySelectorAll('.delete-quiz-btn').forEach(button => button.addEventListener('click', (event) => { if (confirm('Tem certeza?')) { socket.emit('deleteQuiz', event.target.dataset.quizId); } }));
});

// --- LÓGICA DO LOBBY ---
socket.on('quizCreated', (gameCode, hostKey) => {
    currentAdminGameCode = gameCode;
    currentHostKey = hostKey;
    const fullLink = `${window.location.origin}/join.html?code=${gameCode}`;
    gameLinkInput.value = fullLink;
    quizListView.style.display = 'none';
    adminGameView.style.display = 'none';
    gameLobbyView.style.display = 'block';
});

gameLinkInput.addEventListener('click', () => {
    gameLinkInput.select();
    document.execCommand('copy');
    alert('Link copiado para a área de transferência!');
});

socket.on('updatePlayerList', (players) => {
    playerList.innerHTML = '';
    if (players) {
        players.forEach(player => {
            const li = document.createElement('li');
            li.textContent = player.name;
            playerList.appendChild(li);
        });
    }
});

startGameBtn.addEventListener('click', () => {
    socket.emit('startGame', currentAdminGameCode);
    startGameBtn.disabled = true;
    startGameBtn.textContent = 'Jogo em andamento...';
});

// --- LISTENERS PARA ACOMPANHAR O JOGO---
socket.on('gameStarted', () => {
    gameLobbyView.style.display = 'none';
    adminGameView.style.display = 'block';
});

socket.on('nextQuestion', (data) => {
    currentQuestionData = data.question;
    resultsView.style.display = 'none';
    answerRevealView.style.display = 'none';
    gameOverView.style.display = 'none';
    clearTimeout(nextQuestionRetry);
    nextQuestionBtn.style.display = 'none';
    questionTitle.style.display = 'block';
    answerCount.style.display = 'block';
    optionsContainer.style.display = 'grid';
    setQuizText(questionTitle, currentQuestionData.title);
    answerCount.textContent = `Respostas: 0 / ${playerList.children.length}`;
    optionsContainer.innerHTML = '';
    currentQuestionData.options.forEach(option => {
        const button = document.createElement('button');
        setQuizText(button, option);
        button.classList.add('option-btn');
        button.disabled = true;
        optionsContainer.appendChild(button);
    });
});

socket.on('updateAnswerCount', (count, total) => {
    answerCount.textContent = `Respostas: ${count} / ${total}`;
});

socket.on('showResults', ({ correctAnswerIndex, comment, players }) => {
    // 1. Esconde os elementos da pergunta
    questionTitle.style.display = 'none';
    optionsContainer.style.display = 'none';
    answerCount.style.display = 'none';

    // 2. Mostra a resposta correta e o comentário
    if (currentQuestionData) {
        setQuizText(correctAnswerText, currentQuestionData.options[correctAnswerIndex]);
        const adminComment = document.getElementById('admin-answer-comment');
        setQuizText(adminComment, comment || '');
        adminComment.style.display = comment ? 'block' : 'none';
        answerRevealView.style.display = 'block';
    }

    // 3. Mostra o placar logo abaixo
    scoreboard.innerHTML = '';
    if (players) {
        players.sort((a, b) => b.score - a.score).forEach(player => {
            const li = document.createElement('li');
            li.textContent = `${player.name}: ${player.score}`;
            scoreboard.appendChild(li);
        });
    }
    resultsView.style.display = 'block';
});

// O jogo fica pausado até o apresentador liberar a próxima pergunta
socket.on('waitingForHost', ({ isLastQuestion }) => {
    nextQuestionBtn.textContent = isLastQuestion ? 'Ver resultado final 🏆' : 'Próxima pergunta ▶';
    nextQuestionBtn.disabled = false;
    nextQuestionBtn.style.display = 'inline-block';
});

let nextQuestionRetry = null;
nextQuestionBtn.addEventListener('click', () => {
    nextQuestionBtn.disabled = true;
    socket.emit('nextQuestionRequest', { gameCode: currentAdminGameCode, hostKey: currentHostKey });
    // Se em 5 segundos a próxima pergunta não chegar, libera o botão para tentar de novo
    clearTimeout(nextQuestionRetry);
    nextQuestionRetry = setTimeout(() => { nextQuestionBtn.disabled = false; }, 5000);
});

socket.on('nextQuestionError', (message) => {
    clearTimeout(nextQuestionRetry);
    nextQuestionBtn.disabled = false;
    alert(message);
});

// Se a conexão cair e voltar, avisa o servidor que este painel continua sendo o apresentador
socket.on('connect', () => {
    if (currentAdminGameCode && currentHostKey) {
        socket.emit('hostRejoin', { gameCode: currentAdminGameCode, hostKey: currentHostKey });
    }
});

socket.on('gameEnd', (players) => {
    questionTitle.style.display = 'none';
    optionsContainer.style.display = 'none';
    answerRevealView.style.display = 'none';
    resultsView.style.display = 'none';
    nextQuestionBtn.style.display = 'none';
    gameOverView.style.display = 'block';
    const sortedPlayers = players.sort((a, b) => b.score - a.score);
    if (sortedPlayers.length > 0) {
        winnerName.textContent = `Vencedor: ${sortedPlayers[0].name}!`;
    }
    finalScoreboard.innerHTML = '';
    sortedPlayers.forEach(player => {
        const li = document.createElement('li');
        li.textContent = `${player.name}: ${player.score}`;
        finalScoreboard.appendChild(li);
    });
});