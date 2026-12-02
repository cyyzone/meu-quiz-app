const socket = io();

const gameCodeDisplay = document.getElementById('game-code-display');
const playerList = document.getElementById('player-list');

const gameCode = sessionStorage.getItem('gameCode');
const nickname = sessionStorage.getItem('nickname');

if (!gameCode || !nickname) {
    window.location.href = 'join.html';
}

gameCodeDisplay.textContent = gameCode;

// Desenha a lista de jogadores na tela (quem caiu aparece como offline)
function renderPlayerList(players) {
    playerList.innerHTML = '';
    if (players && Array.isArray(players)) {
        players.forEach(player => {
            const li = document.createElement('li');
            li.textContent = player.connected === false ? `${player.name} (offline)` : player.name;
            playerList.appendChild(li);
        });
    }
}

// Lista inicial salva na tela de entrada
try {
    renderPlayerList(JSON.parse(sessionStorage.getItem('initialPlayers')));
    sessionStorage.removeItem('initialPlayers');
} catch (error) {
    console.error("Erro ao processar lista de jogadores iniciais:", error);
}

socket.on('connect', () => {
    socket.emit('playerRejoin', { gameCode, nickname });
});

// Se o jogo já começou (ex.: reconectou no meio), vai direto para a tela do jogo
socket.on('syncState', (state) => {
    renderPlayerList(state.players);
    if (state.phase !== 'lobby') {
        window.location.href = 'game.html';
    }
});

socket.on('gameNotFound', () => {
    alert('Este jogo não está mais disponível.');
    sessionStorage.removeItem('gameCode');
    window.location.href = 'join.html';
});

socket.on('updatePlayerList', (players) => {
    renderPlayerList(players);
});

socket.on('nextQuestion', () => {
    window.location.href = 'game.html';
});

socket.on('gameCancelled', () => {
    alert('O apresentador cancelou este jogo.');
    sessionStorage.removeItem('gameCode');
    window.location.href = '/';
});
