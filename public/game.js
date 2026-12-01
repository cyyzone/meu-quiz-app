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

// Carregando os sons
const correctSound = new Audio('/sounds/correct-6033.mp3');
const wrongSound = new Audio('/sounds/buzzer-or-wrong-answer-20582.mp3');
const tickSound = new Audio('/sounds/cronometro-27638.mp3');
const victorySound = new Audio('/sounds/claps-29454.mp3');
tickSound.loop = true;

function stopAllSounds() {
    tickSound.pause();
    tickSound.currentTime = 0;
    correctSound.pause();
    correctSound.currentTime = 0;
    wrongSound.pause();
    wrongSound.currentTime = 0;
}

let timerInterval;
let selectedAnswerIndex = null; // Guarda a resposta do jogador

// Função para exibir uma nova pergunta
function displayQuestion(question, duration) {
    selectedAnswerIndex = null;
    resultsView.style.display = 'none';
    gameOverView.style.display = 'none';
    questionView.style.display = 'block';

    questionTitle.textContent = question.title;
    answerComment.style.display = 'none';
    answerComment.textContent = '';
    optionsContainer.innerHTML = '';
    
    stopAllSounds();
    tickSound.play();

    let timeLeft = duration / 1000;
    timerDisplay.textContent = `Tempo: ${timeLeft}`;
    clearInterval(timerInterval);
    timerInterval = setInterval(() => {
        timeLeft--;
        timerDisplay.textContent = `Tempo: ${timeLeft > 0 ? timeLeft : 0}`;
        if (timeLeft <= 0) {
            clearInterval(timerInterval);
        }
    }, 1000);

    question.options.forEach((option, index) => {
        const button = document.createElement('button');
        button.textContent = option;
        button.classList.add('option-btn');
        button.onclick = () => {
            selectedAnswerIndex = index; // Guarda o índice da resposta clicada
            document.querySelectorAll('.option-btn').forEach(btn => btn.disabled = true);
            socket.emit('submitAnswer', { gameCode, answerIndex: index });
            button.classList.add('selected-answer'); // Feedback visual de seleção
        };
        optionsContainer.appendChild(button);
    });
}

socket.on('connect', () => {
    socket.emit('playerRejoin', { gameCode, nickname });
});

// Carrega a primeira pergunta
const firstQuestionData = JSON.parse(sessionStorage.getItem('currentQuestionData'));
if (firstQuestionData) {
    displayQuestion(firstQuestionData.question, firstQuestionData.duration);
    sessionStorage.removeItem('currentQuestionData');
}

// Ouve por novas perguntas
socket.on('nextQuestion', (data) => {
    displayQuestion(data.question, data.duration);
});

// =================================================================
// LÓGICA DE FEEDBACK VISUAL PARA O JOGADOR
// =================================================================
socket.on('showResults', ({ correctAnswerIndex, comment, players }) => {
    clearInterval(timerInterval);
    stopAllSounds();

    const allOptionBtns = optionsContainer.querySelectorAll('.option-btn');
    let answeredCorrectly = false;

    // Pinta os botões de acordo com a resposta
    allOptionBtns.forEach((btn, index) => {
        // Pinta a resposta correta de verde
        if (index === correctAnswerIndex) {
            btn.classList.add('correct-answer');
            if (index === selectedAnswerIndex) {
                answeredCorrectly = true; // Confirma que o jogador acertou
            }
        } 
        // Se o jogador selecionou esta resposta E ela estava errada, pinta de vermelho
        else if (index === selectedAnswerIndex) {
            btn.classList.add('wrong-answer');
        }
    });

    // Toca o som de certo ou errado (apenas se o jogador respondeu)
    if (selectedAnswerIndex !== null) {
        if (answeredCorrectly) {
            correctSound.play();
        } else {
            wrongSound.play();
        }
    }
    
    // Mostra o comentário da pergunta (se houver)
    if (comment) {
        answerComment.textContent = comment;
        answerComment.style.display = 'block';
    }

    // Aguarda alguns segundos para o jogador ver o feedback antes de mostrar o placar
    // (mais tempo quando há comentário para ler)
    setTimeout(() => {
        questionView.style.display = 'none';
        resultsView.style.display = 'block';

        scoreboard.innerHTML = '';
        if (players && Array.isArray(players)) {
            players.sort((a, b) => b.score - a.score).forEach(player => {
                const li = document.createElement('li');
                li.textContent = `${player.name}: ${player.score}`;
                scoreboard.appendChild(li);
            });
        }
    }, comment ? 9000 : 4000); // 9s com comentário, 4s sem
});


socket.on('gameEnd', (players) => {
    clearInterval(timerInterval);
    stopAllSounds();
    victorySound.play();

    questionView.style.display = 'none';
    resultsView.style.display = 'none';
    gameOverView.style.display = 'block';

    const sortedPlayers = players.sort((a, b) => b.score - a.score);

    if (sortedPlayers.length > 0) {
        const winnerName = document.getElementById('winner-name');
        winnerName.textContent = `Vencedor: ${sortedPlayers[0].name}!`;
    }

    finalScoreboard.innerHTML = '';
    sortedPlayers.forEach(player => {
        const li = document.createElement('li');
        li.textContent = `${player.name}: ${player.score}`;
        finalScoreboard.appendChild(li);
    });
});