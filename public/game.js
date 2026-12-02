const socket = io();

// Elementos das Views
const questionView = document.getElementById('question-view');
const resultsView = document.getElementById('results-view');
const gameOverView = document.getElementById('game-over-view');

// Elementos da Pergunta
const questionTitle = document.getElementById('question-title');
const optionsContainer = document.getElementById('options-container');
const timerDisplay = document.getElementById('timer');
const answerComment = document.getElementById('answer-comment');

// Elementos dos Resultados
const scoreboard = document.getElementById('scoreboard');
const finalScoreboard = document.getElementById('final-scoreboard');

const gameCode = sessionStorage.getItem('gameCode');
const nickname = sessionStorage.getItem('nickname');
if (!gameCode || !nickname) {
    window.location.href = 'join.html';
}

// Carregando os sons
const correctSound = new Audio('/sounds/correct-6033.mp3');
const wrongSound = new Audio('/sounds/buzzer-or-wrong-answer-20582.mp3');
const tickSound = new Audio('/sounds/cronometro-27638.mp3');
const victorySound = new Audio('/sounds/claps-29454.mp3');
tickSound.loop = true;

function playSound(sound) {
    sound.play().catch(() => { /* navegador pode bloquear som sem interação */ });
}

function stopAllSounds() {
    [tickSound, correctSound, wrongSound].forEach(sound => {
        sound.pause();
        sound.currentTime = 0;
    });
}

let timerInterval;
let selectedAnswerIndex = null; // Guarda a resposta do jogador

function showOnly(view) {
    [questionView, resultsView, gameOverView].forEach(v => { v.style.display = v === view ? 'block' : 'none'; });
}

function renderScoreboard(listElement, players) {
    listElement.innerHTML = '';
    (players || []).slice().sort((a, b) => b.score - a.score).forEach(player => {
        const li = document.createElement('li');
        li.textContent = `${player.name}: ${player.score}`;
        listElement.appendChild(li);
    });
}

function startTimer(remainingMs) {
    clearInterval(timerInterval);
    const endTime = Date.now() + remainingMs;
    const update = () => {
        const secondsLeft = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
        timerDisplay.textContent = `Tempo: ${secondsLeft}`;
        if (secondsLeft <= 0) { clearInterval(timerInterval); }
    };
    update();
    timerInterval = setInterval(update, 1000);
}

// Monta a pergunta na tela. answered = índice já respondido (ao reconectar) ou null
function renderQuestion(question, answered = null) {
    selectedAnswerIndex = answered;
    showOnly(questionView);
    setQuizText(questionTitle, question.title);
    answerComment.style.display = 'none';
    answerComment.textContent = '';
    timerDisplay.textContent = '';
    optionsContainer.innerHTML = '';

    question.options.forEach((option, index) => {
        const button = document.createElement('button');
        setQuizText(button, option);
        button.classList.add('option-btn');
        if (answered !== null) {
            button.disabled = true;
            if (index === answered) button.classList.add('selected-answer');
        }
        button.onclick = () => {
            selectedAnswerIndex = index; // Guarda o índice da resposta clicada
            document.querySelectorAll('.option-btn').forEach(btn => btn.disabled = true);
            socket.emit('submitAnswer', { gameCode, answerIndex: index });
            button.classList.add('selected-answer'); // Feedback visual de seleção
        };
        optionsContainer.appendChild(button);
    });
}

function startQuestion(question, remainingMs, answered = null) {
    renderQuestion(question, answered);
    stopAllSounds();
    if (answered === null && remainingMs > 0) playSound(tickSound);
    startTimer(remainingMs);
}

// Mostra resposta certa/errada, comentário e placar
function renderResults({ correctAnswerIndex, comment, players }, withSound) {
    clearInterval(timerInterval);
    stopAllSounds();

    let answeredCorrectly = false;
    optionsContainer.querySelectorAll('.option-btn').forEach((btn, index) => {
        btn.disabled = true;
        if (index === correctAnswerIndex) {
            btn.classList.add('correct-answer');
            if (index === selectedAnswerIndex) answeredCorrectly = true;
        } else if (index === selectedAnswerIndex) {
            btn.classList.add('wrong-answer');
        }
    });

    if (withSound && selectedAnswerIndex !== null) {
        playSound(answeredCorrectly ? correctSound : wrongSound);
    }

    if (comment) {
        setQuizText(answerComment, comment);
        answerComment.style.display = 'block';
    }

    // A resposta e o comentário ficam na tela; o placar aparece logo abaixo.
    // O jogo só segue quando o apresentador liberar a próxima pergunta.
    timerDisplay.textContent = '';
    renderScoreboard(scoreboard, players);
    resultsView.style.display = 'block';
}

function renderGameOver(players, withSound) {
    clearInterval(timerInterval);
    stopAllSounds();
    if (withSound) playSound(victorySound);
    showOnly(gameOverView);

    const sortedPlayers = (players || []).slice().sort((a, b) => b.score - a.score);
    if (sortedPlayers.length > 0) {
        document.getElementById('winner-name').textContent = `Vencedor: ${sortedPlayers[0].name}!`;
    }
    renderScoreboard(finalScoreboard, sortedPlayers);
}

function renderWaiting(message) {
    clearInterval(timerInterval);
    showOnly(questionView);
    questionTitle.textContent = message;
    optionsContainer.innerHTML = '';
    answerComment.style.display = 'none';
    timerDisplay.textContent = '';
}

// --- CONEXÃO / RECONEXÃO ---
socket.on('connect', () => {
    socket.emit('playerRejoin', { gameCode, nickname });
});

// Servidor informa em que ponto o jogo está (ao abrir a página ou reconectar)
socket.on('syncState', (state) => {
    switch (state.phase) {
        case 'lobby':
            window.location.href = 'lobby.html';
            break;
        case 'question':
            startQuestion(state.question, state.remaining, state.selectedAnswerIndex);
            break;
        case 'results':
            renderQuestion(state.question, state.selectedAnswerIndex);
            renderResults(state, false);
            break;
        case 'ended':
            renderGameOver(state.players, false);
            break;
        default:
            renderWaiting('Preparando a próxima pergunta...');
    }
});

socket.on('gameNotFound', () => {
    renderWaiting('Este jogo não está mais disponível.');
    timerDisplay.innerHTML = '<a href="/" class="button">Voltar ao Início</a>';
    sessionStorage.removeItem('gameCode');
});

socket.on('disconnect', () => {
    timerDisplay.textContent = 'Conexão perdida. Reconectando...';
});

// --- EVENTOS DO JOGO ---
socket.on('nextQuestion', (data) => {
    startQuestion(data.question, data.duration);
});

socket.on('showResults', (data) => {
    renderResults(data, true);
});

socket.on('gameEnd', (players) => {
    renderGameOver(players, true);
});

socket.on('gameCancelled', () => {
    renderWaiting('O apresentador encerrou este jogo.');
    timerDisplay.innerHTML = '<a href="/" class="button">Voltar ao Início</a>';
    sessionStorage.removeItem('gameCode');
});
