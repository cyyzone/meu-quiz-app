const socket = io();

const gameCodeDisplay = document.getElementById('game-code-display');
const playerList = document.getElementById('player-list');

const gameCode = sessionStorage.getItem('gameCode');
const nickname = sessionStorage.getItem('nickname');

if (!gameCode || !nickname) {
    window.location.href = 'join.html';
}

gameCodeDisplay.textContent = gameCode;

// Função para desenhar a lista de jogadores na tela
function renderPlayerList(players) {
    playerList.innerHTML = '';
    if (players && Array.isArray(players)) {
        players.forEach(player => {
            const li = document.createElement('li');
            li.textContent = player.name;
            playerList.appendChild(li);
        });
    }
}

// Pega a lista inicial salva e já a exibe ao carregar a página
try {
    const initialPlayers = JSON.parse(sessionStorage.getItem('initialPlayers'));
    renderPlayerList(initialPlayers);
    sessionStorage.removeItem('initialPlayers'); // Limpa para não usar de novo
} catch (error) {
    console.error("Erro ao processar lista de jogadores iniciais:", error);
}


socket.on('connect', () => {
    socket.emit('playerRejoin', { gameCode, nickname });
});

// Ouve por atualizações futuras (quando outros jogadores entrarem)
socket.on('updatePlayerList', (players) => {
    renderPlayerList(players);
});

// Em public/lobby.js
socket.on('nextQuestion', (data) => {
    // Salva o objeto completo (pergunta + duração)
    sessionStorage.setItem('currentQuestionData', JSON.stringify(data));
    window.location.href = 'game.html';
});