const socket = io();

console.log('DEBUG: join.js carregado com sucesso.');

const joinForm = document.getElementById('join-form');
const gameCodeInput = document.getElementById('game-code-input');
const nicknameInput = document.getElementById('nickname-input');
const errorMessage = document.getElementById('error-message');

window.addEventListener('load', () => {
    const urlParams = new URLSearchParams(window.location.search);
    const gameCodeFromURL = urlParams.get('code');
    if (gameCodeFromURL) {
        gameCodeInput.value = gameCodeFromURL;
        nicknameInput.focus();
    }
});

if (joinForm) {
    console.log('DEBUG: Formulário de join encontrado. Adicionando listener...');
    joinForm.addEventListener('submit', (e) => {
        e.preventDefault();
        console.log('DEBUG: Botão "Entrar" clicado!');
        
        const gameCode = gameCodeInput.value;
        const nickname = nicknameInput.value;

        console.log(`DEBUG: Enviando evento "joinGame" para o servidor com os dados:`, { gameCode, nickname });
        socket.emit('joinGame', { gameCode, nickname });
    });
} else {
    console.error('ERRO: Formulário com id "join-form" não foi encontrado.');
}


socket.on('joinSuccess', ({ gameCode, players }) => {
    console.log('DEBUG: Servidor respondeu com "joinSuccess". Redirecionando...');
    sessionStorage.setItem('gameCode', gameCode);
    sessionStorage.setItem('nickname', nicknameInput.value);
    sessionStorage.setItem('initialPlayers', JSON.stringify(players));
    
    window.location.href = 'lobby.html';
});

socket.on('joinError', (message) => {
    console.error('DEBUG: Servidor respondeu com "joinError":', message);
    errorMessage.textContent = message;
});