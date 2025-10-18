window.addEventListener('load', async () => {
    const urlParams = new URLSearchParams(window.location.search);
    const quizId = urlParams.get('quizId');

    if (!quizId) {
        document.getElementById('quiz-title-display').textContent = "Erro: ID do Quiz não encontrado.";
        return;
    }

    try {
        const response = await fetch(`/api/quiz/${quizId}/stats`);
        const data = await response.json();

        if (data.error) {
            throw new Error(data.error);
        }

        document.getElementById('play-count').textContent = data.playCount;

        const statsContainer = document.getElementById('stats-container');
        statsContainer.innerHTML = ''; // Limpa o container

        if(data.stats.length === 0){
            statsContainer.innerHTML = "<p>Nenhuma estatística registrada para este quiz ainda.</p>";
        }

        data.stats.forEach(stat => {
    const statItem = document.createElement('div');
    statItem.classList.add('stat-item'); // <-- USA A NOVA CLASSE
    statItem.innerHTML = `
    <p style="font-weight: bold; margin: 0;">${stat.questionTitle}</p>
    <p style="margin: 0;">Média de Erros por Partida: <strong style="color: var(--feedback-wrong);">${stat.averageErrorRate}%</strong></p>
`;
    statsContainer.appendChild(statItem);
});

    } catch (err) {
        document.getElementById('stats-container').innerHTML = `<p style="color: red;">${err.message}</p>`;
    }
});