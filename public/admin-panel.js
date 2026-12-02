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

const HOST_STORAGE_KEY = 'hostGame';

let currentAdminGameCode = '';
let currentHostKey = '';
let currentQuestionData = null;
let nextQuestionRetry = null;

// Se a página foi recarregada no meio de um jogo, recupera o jogo salvo no navegador
try {
    const savedGame = JSON.parse(localStorage.getItem(HOST_STORAGE_KEY));
    if (savedGame && savedGame.gameCode && savedGame.hostKey) {
        currentAdminGameCode = savedGame.gameCode;
        currentHostKey = savedGame.hostKey;
    }
} catch (e) { /* nada salvo */ }

function saveHostGame() {
    try { localStorage.setItem(HOST_STORAGE_KEY, JSON.stringify({ gameCode: currentAdminGameCode, hostKey: currentHostKey })); } catch (e) { /* ignora */ }
}

function clearHostGame() {
    currentAdminGameCode = '';
    currentHostKey = '';
    try { localStorage.removeItem(HOST_STORAGE_KEY); } catch (e) { /* ignora */ }
}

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

// --- FUNÇÕES QUE DESENHAM CADA TELA ---
function showView(view) {
    [quizListView, gameLobbyView, adminGameView].forEach(v => { v.style.display = v === view ? 'block' : 'none'; });
}

function renderScoreboard(listElement, players) {
    listElement.innerHTML = '';
    (players || []).slice().sort((a, b) => b.score - a.score).forEach(player => {
        const li = document.createElement('li');
        li.textContent = `${player.name}: ${player.score}${player.connected === false ? ' (offline)' : ''}`;
        listElement.appendChild(li);
    });
}

function renderPlayerList(players) {
    playerList.innerHTML = '';
    (players || []).forEach(player => {
        const li = document.createElement('li');
        li.textContent = player.connected === false ? `${player.name} (offline)` : player.name;
        playerList.appendChild(li);
    });
}

function showLobby(players) {
    gameLinkInput.value = `${window.location.origin}/join.html?code=${currentAdminGameCode}`;
    startGameBtn.disabled = false;
    startGameBtn.textContent = 'Iniciar Jogo para Todos!';
    renderPlayerList(players);
    showView(gameLobbyView);
}

function renderQuestion(question, answered, total) {
    currentQuestionData = question;
    showView(adminGameView);
    document.getElementById('end-game-ingame-btn').style.display = 'inline-block';
    resultsView.style.display = 'none';
    answerRevealView.style.display = 'none';
    gameOverView.style.display = 'none';
    clearTimeout(nextQuestionRetry);
    nextQuestionBtn.style.display = 'none';
    questionTitle.style.display = 'block';
    answerCount.style.display = 'block';
    optionsContainer.style.display = 'grid';
    setQuizText(questionTitle, question.title);
    answerCount.textContent = `Respostas: ${answered || 0} / ${total || 0}`;
    optionsContainer.innerHTML = '';
    question.options.forEach(option => {
        const button = document.createElement('button');
        setQuizText(button, option);
        button.classList.add('option-btn');
        button.disabled = true;
        optionsContainer.appendChild(button);
    });
}

function renderResults({ correctAnswerIndex, comment, players, isLastQuestion }) {
    showView(adminGameView);
    gameOverView.style.display = 'none';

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

    // 3. Placar logo abaixo
    renderScoreboard(scoreboard, players);
    resultsView.style.display = 'block';

    // 4. Jogo pausado: botão para liberar a próxima pergunta
    clearTimeout(nextQuestionRetry);
    nextQuestionBtn.textContent = isLastQuestion ? 'Ver resultado final 🏆' : 'Próxima pergunta ▶';
    nextQuestionBtn.disabled = false;
    nextQuestionBtn.style.display = 'inline-block';
}

function renderGameOver(players) {
    showView(adminGameView);
    document.getElementById('end-game-ingame-btn').style.display = 'none';
    questionTitle.style.display = 'none';
    optionsContainer.style.display = 'none';
    answerCount.style.display = 'none';
    answerRevealView.style.display = 'none';
    resultsView.style.display = 'none';
    nextQuestionBtn.style.display = 'none';
    gameOverView.style.display = 'block';
    const sortedPlayers = (players || []).slice().sort((a, b) => b.score - a.score);
    winnerName.textContent = sortedPlayers.length > 0 ? `Vencedor: ${sortedPlayers[0].name}!` : '';
    renderScoreboard(finalScoreboard, sortedPlayers);
}

// --- LÓGICA DO LOBBY ---
socket.on('quizCreated', (gameCode, hostKey) => {
    currentAdminGameCode = gameCode;
    currentHostKey = hostKey;
    saveHostGame();
    showLobby([]);
});

gameLinkInput.addEventListener('click', () => {
    gameLinkInput.select();
    document.execCommand('copy');
    alert('Link copiado para a área de transferência!');
});

socket.on('updatePlayerList', (players) => {
    renderPlayerList(players);
});

startGameBtn.addEventListener('click', () => {
    socket.emit('startGame', { gameCode: currentAdminGameCode, hostKey: currentHostKey });
    startGameBtn.disabled = true;
    startGameBtn.textContent = 'Jogo em andamento...';
});

// --- ACOMPANHAR O JOGO ---
socket.on('gameStarted', () => {
    showView(adminGameView);
});

socket.on('nextQuestion', (data) => {
    renderQuestion(data.question, 0, data.connectedCount);
});

socket.on('updateAnswerCount', (count, total) => {
    answerCount.textContent = `Respostas: ${count} / ${total}`;
});

socket.on('showResults', (data) => {
    renderResults(data);
});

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

socket.on('gameEnd', (players) => {
    clearHostGame();
    renderGameOver(players);
});

// --- RECONEXÃO DO APRESENTADOR ---
// Ao conectar (abrir/recarregar a página ou a internet voltar), retoma o jogo em andamento
socket.on('connect', () => {
    if (currentAdminGameCode && currentHostKey) {
        socket.emit('hostRejoin', { gameCode: currentAdminGameCode, hostKey: currentHostKey });
    }
});

socket.on('hostState', (state) => {
    switch (state.phase) {
        case 'lobby':
            showLobby(state.players);
            break;
        case 'question':
            renderQuestion(state.question, state.answeredCount, state.connectedCount);
            break;
        case 'results':
            renderQuestion(state.question, 0, 0);
            renderResults(state);
            break;
        case 'ended':
            clearHostGame();
            renderGameOver(state.players);
            break;
        default:
            showView(adminGameView);
    }
});

// O jogo salvo não existe mais (terminou há muito tempo ou o servidor reiniciou)
socket.on('hostGameNotFound', () => {
    const hadGame = !!currentAdminGameCode;
    clearHostGame();
    showView(quizListView);
    if (hadGame) alert('O jogo anterior não está mais disponível (ele terminou ou o servidor reiniciou).');
});

// --- ENCERRAR / CANCELAR O JOGO ---
// Permite sair do jogo atual a qualquer momento (lobby ou partida em andamento)
document.querySelectorAll('.end-game-btn').forEach(button => {
    button.addEventListener('click', () => {
        const inLobby = gameLobbyView.style.display !== 'none';
        const message = inLobby
            ? 'Cancelar este jogo? Os jogadores que entraram serão avisados.'
            : 'Encerrar este jogo agora? Os jogadores verão o placar final.';
        if (!confirm(message)) return;
        socket.emit('endGame', { gameCode: currentAdminGameCode, hostKey: currentHostKey });
        // Sai do jogo no painel mesmo que o servidor não responda
        clearHostGame();
        showView(quizListView);
        socket.emit('getSavedQuizzes');
    });
});
